import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import {
  AuthService,
  hashPassword,
  type SessionRecord,
  type SqlClient,
  type SqlQueryResult,
  type UserRecord,
} from "../src/auth-service.js";
import {
  handlePortalApiRequest,
  SannasaPortalBackend,
} from "../src/api-handler.js";
import { createPortalServer } from "../src/server.js";

class InMemoryPortalAuthSqlClient implements SqlClient {
  users: UserRecord[] = [];
  sessions: SessionRecord[] = [];
  auditLogs: Array<Record<string, unknown>> = [];

  async query<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = [],
  ): Promise<SqlQueryResult<T>> {
    const q = sql.replace(/\s+/g, " ").trim().toLowerCase();

    if (
      q.startsWith("select id, email, display_name, password_hash") &&
      q.includes("where email = $1")
    ) {
      const email = String(params[0]).toLowerCase();
      const row = this.users.find((u) => u.email === email);
      return { rows: (row ? [{ ...row }] : []) as unknown as T[] };
    }

    if (
      q.startsWith("select id, email, display_name, password_hash") &&
      q.includes("where id = $1")
    ) {
      const id = String(params[0]);
      const row = this.users.find((u) => u.id === id);
      return { rows: (row ? [{ ...row }] : []) as unknown as T[] };
    }

    if (q.startsWith("update users set failed_login_attempts = 0")) {
      const [lastLoginAt, id] = params as [string, string];
      const u = this.users.find((x) => x.id === id);
      if (u) {
        u.failed_login_attempts = 0;
        u.locked_until = null;
        if (u.status === "LOCKED") u.status = "ACTIVE";
        u.last_login_at = lastLoginAt;
      }
      return { rows: [] as unknown as T[], rowCount: u ? 1 : 0 };
    }

    if (q.startsWith("insert into user_sessions")) {
      const [userId, refreshTokenHash, ipAddress, userAgent, expiresAt] =
        params as [string, string, string | null, string | null, string];
      const id = `sess-${this.sessions.length + 1}`;
      this.sessions.push({
        id,
        user_id: userId,
        refresh_token_hash: refreshTokenHash,
        ip_address: ipAddress,
        user_agent: userAgent,
        expires_at: expiresAt,
        revoked_at: null,
      });
      return { rows: [{ id }] as unknown as T[], rowCount: 1 };
    }

    if (
      q.startsWith("select id, user_id, refresh_token_hash") &&
      q.includes("where id = $1 and user_id = $2")
    ) {
      const [sid, uid] = params as [string, string];
      const row = this.sessions.find((s) => s.id === sid && s.user_id === uid);
      return { rows: (row ? [{ ...row }] : []) as unknown as T[] };
    }

    if (q.startsWith("insert into audit_logs")) {
      this.auditLogs.push({ params });
      return { rows: [] as unknown as T[], rowCount: 1 };
    }

    throw new Error(`Unhandled SQL in InMemoryPortalAuthSqlClient: ${q}`);
  }
}

function createMockReqRes(
  method: string,
  url: string,
  body?: unknown,
): {
  req: IncomingMessage;
  res: ServerResponse;
  getResult: () => { status: number; body: Record<string, unknown> };
} {
  const payload = body === undefined ? "" : JSON.stringify(body);
  const stream = Readable.from(payload ? [Buffer.from(payload)] : []);
  const req = Object.assign(stream, {
    method,
    url,
    headers: { "content-type": "application/json" },
  }) as unknown as IncomingMessage;

  let status = 200;
  const chunks: Buffer[] = [];
  const res = {
    writeHead(code: number) {
      status = code;
      return this;
    },
    end(chunk?: string | Buffer) {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      return this;
    },
  } as unknown as ServerResponse;

  return {
    req,
    res,
    getResult: () => ({
      status,
      body: JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"),
    }),
  };
}

describe("Fail-closed authentication and role authorization (TDD)", () => {
  describe("Unauthenticated requests against default portal server", () => {
    const { server } = createPortalServer();
    let baseUrl = "";

    before(async () => {
      await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", () => {
          const addr = server.address() as AddressInfo;
          baseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });
    });

    after(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it("returns 401 on all protected mutation endpoints when no credentials are provided", async () => {
      const spoofedClerk = {
        id: "spoofed-clerk",
        role: "CLERK",
        institutionId: "inst-state-edu",
      };
      const spoofedRegistrar = {
        id: "spoofed-registrar",
        role: "REGISTRAR",
        institutionId: "inst-state-edu",
      };

      const endpoints: Array<{ path: string; body: unknown }> = [
        {
          path: "/api/batches/draft-csv",
          body: {
            actor: spoofedClerk,
            csvText:
              'subject_uuid,id_commitment,credential_type,claims_json\nsubj-lk-001,commit:abc,NATIONAL_EXAM_RESULT,"{""grade"":""A""}"',
          },
        },
        {
          path: "/api/batches/draft",
          body: {
            actor: spoofedClerk,
            rows: [
              {
                subjectUuid: "subj-lk-001",
                idCommitment: "commit:abc",
                credentialType: "NATIONAL_EXAM_RESULT",
                claims: { grade: "A" },
              },
            ],
          },
        },
        {
          path: "/api/batches/batch-1/approve",
          body: { actor: spoofedRegistrar },
        },
        {
          path: "/api/batches/batch-1/anchor",
          body: { actor: spoofedRegistrar },
        },
        {
          path: "/api/certificates/cert-1/revoke-reissue",
          body: {
            actor: spoofedRegistrar,
            revocationReason: "Clerical fix",
            replacementClaims: { grade: "A+" },
          },
        },
        {
          path: "/api/disclosure-requests/req-lace-01/respond",
          body: { decision: "APPROVED" },
        },
      ];

      for (const ep of endpoints) {
        const res = await fetch(`${baseUrl}${ep.path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(ep.body),
        });
        assert.equal(
          res.status,
          401,
          `Expected 401 for unauthenticated POST ${ep.path}, got ${res.status}`,
        );
      }
    });

    it("returns 401 from handlePortalApiRequest directly when authService is omitted", async () => {
      const backend = new SannasaPortalBackend();
      const { req, res, getResult } = createMockReqRes(
        "POST",
        "/api/batches/draft-csv",
        {
          actor: {
            id: "spoof",
            role: "CLERK",
            institutionId: "inst-state-edu",
          },
          csvText: "subject_uuid,id_commitment,credential_type,claims_json",
        },
      );
      await handlePortalApiRequest(backend, req, res);
      assert.equal(getResult().status, 401);
    });

    it("gates role workspace controls in portal HTML until signed in and never writes PII to browser storage", async () => {
      const res = await fetch(`${baseUrl}/`);
      assert.equal(res.status, 200);
      const html = await res.text();

      assert.equal(html.includes("localStorage.setItem"), false);
      assert.equal(html.includes("sessionStorage.setItem"), false);
      assert.ok(
        html.includes("/api/auth/login"),
        "Portal HTML should include /api/auth/login authentication flow",
      );
      assert.ok(
        html.includes("/api/auth/me"),
        "Portal HTML should verify session via /api/auth/me",
      );
      assert.ok(
        html.includes("authGate") || html.includes("loginForm"),
        "Portal HTML should render an authentication gate/login form",
      );
      assert.match(
        html,
        /id="workspaceControls"[^>]*style="[^"]*display:\s*none/,
        "Role workspace controls must be hidden until signed in",
      );
    });
  });

  describe("Role enforcement and session actor binding", () => {
    const sqlClient = new InMemoryPortalAuthSqlClient();
    const authService = new AuthService({
      db: sqlClient,
      accessTokenSecret: "test-fail-closed-secret-key-at-least-32-chars",
    });

    const { server } = createPortalServer({ authService } as never);
    let baseUrl = "";
    let clerkToken = "";
    let registrarToken = "";
    let holderToken = "";

    before(async () => {
      const passwordHash = await hashPassword("SannasaPass!2026");
      sqlClient.users.push(
        {
          id: "user-clerk-1",
          email: "clerk@sannasa.lk",
          display_name: "Colombo Clerk",
          password_hash: passwordHash,
          role: "CLERK",
          institution_id: "inst-state-edu",
          subject_id: null,
          status: "ACTIVE",
          mfa_enabled: false,
          failed_login_attempts: 0,
          locked_until: null,
          last_login_at: null,
        },
        {
          id: "user-registrar-1",
          email: "registrar@sannasa.lk",
          display_name: "Colombo Registrar",
          password_hash: passwordHash,
          role: "REGISTRAR",
          institution_id: "inst-state-edu",
          subject_id: null,
          status: "ACTIVE",
          mfa_enabled: false,
          failed_login_attempts: 0,
          locked_until: null,
          last_login_at: null,
        },
        {
          id: "user-holder-1",
          email: "holder@sannasa.lk",
          display_name: "Holder Student",
          password_hash: passwordHash,
          role: "HOLDER",
          institution_id: null,
          subject_id: "subj-lk-001",
          status: "ACTIVE",
          mfa_enabled: false,
          failed_login_attempts: 0,
          locked_until: null,
          last_login_at: null,
        },
      );

      await new Promise<void>((resolve) => {
        server.listen(0, "127.0.0.1", () => {
          const addr = server.address() as AddressInfo;
          baseUrl = `http://127.0.0.1:${addr.port}`;
          resolve();
        });
      });

      const login = async (email: string): Promise<string> => {
        const res = await fetch(`${baseUrl}/api/auth/login`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email, password: "SannasaPass!2026" }),
        });
        assert.equal(res.status, 200);
        const body = (await res.json()) as { accessToken: string };
        return body.accessToken;
      };

      clerkToken = await login("clerk@sannasa.lk");
      registrarToken = await login("registrar@sannasa.lk");
      holderToken = await login("holder@sannasa.lk");
    });

    after(async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    it("returns 403 on wrong roles and uses authenticated session actor instead of body.actor", async () => {
      const csvText = [
        "subject_uuid,id_commitment,credential_type,claims_json",
        'subj-lk-001,commit:9f86d081884c7d659a2feaa0c55ad015,NATIONAL_EXAM_RESULT,"{""subject"":""GCE A/L ICT"",""grade"":""A""}"',
      ].join("\n");

      // HOLDER cannot draft batches even with spoofed CLERK body.actor
      const holderDraft = await fetch(`${baseUrl}/api/batches/draft-csv`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${holderToken}`,
        },
        body: JSON.stringify({
          actor: {
            id: "spoofed-clerk",
            role: "CLERK",
            institutionId: "inst-state-edu",
          },
          csvText,
        }),
      });
      assert.equal(holderDraft.status, 403);

      // CLERK drafts a batch; server must ignore spoofed body.actor and record session userId
      const clerkDraft = await fetch(`${baseUrl}/api/batches/draft-csv`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${clerkToken}`,
        },
        body: JSON.stringify({
          actor: {
            id: "spoofed-registrar",
            role: "REGISTRAR",
            institutionId: "inst-state-edu",
          },
          csvText,
        }),
      });
      assert.equal(clerkDraft.status, 201);
      const { batch } = (await clerkDraft.json()) as {
        batch: { id: string; createdBy: string };
      };
      assert.equal(batch.createdBy, "user-clerk-1");

      // CLERK cannot approve or anchor even with spoofed REGISTRAR body.actor
      const clerkApprove = await fetch(
        `${baseUrl}/api/batches/${batch.id}/approve`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${clerkToken}`,
          },
          body: JSON.stringify({
            actor: {
              id: "spoofed-registrar",
              role: "REGISTRAR",
              institutionId: "inst-state-edu",
            },
          }),
        },
      );
      assert.equal(clerkApprove.status, 403);

      const clerkAnchor = await fetch(
        `${baseUrl}/api/batches/${batch.id}/anchor`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${clerkToken}`,
          },
          body: JSON.stringify({
            actor: {
              id: "spoofed-registrar",
              role: "REGISTRAR",
              institutionId: "inst-state-edu",
            },
          }),
        },
      );
      assert.equal(clerkAnchor.status, 403);

      // REGISTRAR approves; server uses registrar session userId
      const regApprove = await fetch(
        `${baseUrl}/api/batches/${batch.id}/approve`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${registrarToken}`,
          },
          body: JSON.stringify({
            actor: {
              id: "spoofed-other-reg",
              role: "REGISTRAR",
              institutionId: "inst-state-edu",
            },
          }),
        },
      );
      assert.equal(regApprove.status, 200);
      const { batch: approved } = (await regApprove.json()) as {
        batch: { approvedBy: string };
      };
      assert.equal(approved.approvedBy, "user-registrar-1");

      // CLERK cannot respond to holder disclosure requests
      const clerkDisclosure = await fetch(
        `${baseUrl}/api/disclosure-requests/req-lace-01/respond`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${clerkToken}`,
          },
          body: JSON.stringify({ decision: "DECLINED" }),
        },
      );
      assert.equal(clerkDisclosure.status, 403);

      // HOLDER can respond to disclosure request
      const holderDisclosure = await fetch(
        `${baseUrl}/api/disclosure-requests/req-lace-01/respond`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${holderToken}`,
          },
          body: JSON.stringify({ decision: "DECLINED" }),
        },
      );
      assert.equal(holderDisclosure.status, 200);
    });
  });

  describe("Server secret validation in production/live DB mode", () => {
    it("fails loudly if NODE_ENV=production without a strong access token secret", () => {
      const prevEnv = process.env.NODE_ENV;
      const prevSecret = process.env.AUTH_ACCESS_TOKEN_SECRET;
      try {
        process.env.NODE_ENV = "production";
        delete process.env.AUTH_ACCESS_TOKEN_SECRET;
        assert.throws(() => createPortalServer(), /secret/i);
      } finally {
        process.env.NODE_ENV = prevEnv;
        if (prevSecret === undefined) {
          delete process.env.AUTH_ACCESS_TOKEN_SECRET;
        } else {
          process.env.AUTH_ACCESS_TOKEN_SECRET = prevSecret;
        }
      }
    });
  });
});

