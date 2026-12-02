import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import {
  AuthService,
  hashPassword,
  type SessionRecord,
  type SqlClient,
  type SqlQueryResult,
  type UserRecord,
} from "../src/auth-service.js";
import { createPortalServer } from "../src/server.js";

class InMemoryE2EAuthSqlClient implements SqlClient {
  users: UserRecord[] = [];
  sessions: SessionRecord[] = [];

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
      return { rows: [] as unknown as T[], rowCount: 1 };
    }

    throw new Error(`Unhandled SQL in InMemoryE2EAuthSqlClient: ${q}`);
  }
}

describe("Issue #21 E2E: Bulk CSV Issuance, Maker-Checker, Revoke/Re-issue & Holder Lace Disclosure", () => {
  const sqlClient = new InMemoryE2EAuthSqlClient();
  const authService = new AuthService({
    db: sqlClient,
    accessTokenSecret: "e2e-test-access-token-secret-at-least-32-chars",
  });
  const { server } = createPortalServer({ authService });
  let baseUrl = "";
  let clerkToken = "";
  let registrarToken = "";
  let holderToken = "";

  before(async () => {
    const passwordHash = await hashPassword("SannasaE2E!2026");
    sqlClient.users.push(
      {
        id: "clerk-1",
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
        id: "reg-1",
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
        id: "holder-1",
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
        body: JSON.stringify({ email, password: "SannasaE2E!2026" }),
      });
      assert.equal(res.status, 200);
      const data = (await res.json()) as { accessToken: string };
      return data.accessToken;
    };

    clerkToken = await login("clerk@sannasa.lk");
    registrarToken = await login("registrar@sannasa.lk");
    holderToken = await login("holder@sannasa.lk");
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("executes full Clerk CSV draft -> Registrar approve -> Sign & Anchor -> Revoke/Re-issue -> Holder Lace disclosure", async () => {
    const csvText = [
      "subject_uuid,id_commitment,credential_type,claims_json",
      'subj-lk-001,commit:9f86d081884c7d659a2feaa0c55ad015,NATIONAL_EXAM_RESULT,"{""subject"":""GCE A/L ICT"",""grade"":""A""}"',
    ].join("\n");

    const draftRes = await fetch(`${baseUrl}/api/batches/draft-csv`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${clerkToken}`,
      },
      body: JSON.stringify({ csvText }),
    });
    assert.equal(draftRes.status, 201);
    const { batch: draft } = (await draftRes.json()) as {
      batch: { id: string; status: string };
    };
    assert.equal(draft.status, "DRAFT");

    const forbiddenApprove = await fetch(
      `${baseUrl}/api/batches/${draft.id}/approve`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${clerkToken}`,
        },
        body: JSON.stringify({}),
      },
    );
    assert.equal(forbiddenApprove.status, 403);

    const approveRes = await fetch(
      `${baseUrl}/api/batches/${draft.id}/approve`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${registrarToken}`,
        },
        body: JSON.stringify({}),
      },
    );
    assert.equal(approveRes.status, 200);
    const { batch: approved } = (await approveRes.json()) as {
      batch: { status: string };
    };
    assert.equal(approved.status, "APPROVED");

    const anchorRes = await fetch(`${baseUrl}/api/batches/${draft.id}/anchor`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${registrarToken}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(anchorRes.status, 200);
    const anchoredBody = (await anchorRes.json()) as {
      batch: { status: string; cardanoTxHash: string; merkleRoot: string };
      certificates: Array<{ id: string; status: string }>;
    };
    assert.equal(anchoredBody.batch.status, "ANCHORED");
    assert.ok(anchoredBody.batch.cardanoTxHash.startsWith("cardano_tx_"));
    assert.equal(anchoredBody.certificates.length, 1);

    const issuedCertId = anchoredBody.certificates[0].id;

    const reissueRes = await fetch(
      `${baseUrl}/api/certificates/${issuedCertId}/revoke-reissue`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${registrarToken}`,
        },
        body: JSON.stringify({
          revocationReason: "Clerical grade update",
          replacementClaims: { grade: "A+" },
        }),
      },
    );
    assert.equal(reissueRes.status, 200);
    const reissueBody = (await reissueRes.json()) as {
      revokedCert: { status: string; supersededByCertId: string };
      replacementCert: { id: string; status: string };
    };
    assert.equal(reissueBody.revokedCert.status, "REVOKED");
    assert.equal(
      reissueBody.revokedCert.supersededByCertId,
      reissueBody.replacementCert.id,
    );
    assert.equal(reissueBody.replacementCert.status, "ACTIVE");

    const discloseRes = await fetch(
      `${baseUrl}/api/disclosure-requests/req-lace-01/respond`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${holderToken}`,
        },
        body: JSON.stringify({
          decision: "APPROVED",
          proofPayload: {
            commitment: "commit:9f86d081884c7d659a2feaa0c55ad015",
            disclosedClaims: { subject: "GCE A/L ICT", grade: "A+" },
            proofHex: "zk_proof_test",
            provider: "mnLace",
            timestamp: new Date().toISOString(),
          },
        }),
      },
    );
    assert.equal(discloseRes.status, 200);

    const htmlRes = await fetch(`${baseUrl}/`);
    const html = await htmlRes.text();
    assert.equal(html.includes("localStorage.setItem"), false);
    assert.equal(html.includes("sessionStorage.setItem"), false);
  });
});
