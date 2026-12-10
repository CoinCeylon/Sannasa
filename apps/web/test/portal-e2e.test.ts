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

    if (q.startsWith("select id, email, display_name, role, institution_id, subject_id, status from users")) {
      return {
        rows: this.users.map((u) => ({ ...u })) as unknown as T[],
      };
    }

    if (q.startsWith("select id, email, display_name, subject_id from users where role = 'holder'")) {
      return {
        rows: this.users
          .filter((u) => u.role === "HOLDER" && u.status === "ACTIVE" && u.subject_id)
          .map((u) => ({ ...u })) as unknown as T[],
      };
    }

    if (q.startsWith("select id from users where subject_id = $1")) {
      const sid = String(params[0]);
      const found = this.users.find((u) => u.subject_id === sid && u.status === "ACTIVE");
      return { rows: (found ? [{ id: found.id }] : []) as unknown as T[] };
    }

    if (q.startsWith("select id from users where email = $1")) {
      const email = String(params[0]).toLowerCase();
      const found = this.users.find((u) => u.email === email);
      return { rows: (found ? [{ id: found.id }] : []) as unknown as T[] };
    }

    if (q.startsWith("insert into users")) {
      const [id, email, display_name, password_hash, role, institution_id, subject_id] =
        params as [string, string, string, string, UserRecord["role"], string | null, string | null];
      this.users.push({
        id,
        email,
        display_name,
        password_hash,
        role,
        institution_id,
        subject_id,
        status: "ACTIVE",
        mfa_enabled: false,
        failed_login_attempts: 0,
        locked_until: null,
        last_login_at: null,
      });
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
  let adminToken = "";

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
      {
        id: "admin-1",
        email: "admin@sannasa.lk",
        display_name: "System Admin",
        password_hash: passwordHash,
        role: "ADMIN",
        institution_id: null,
        subject_id: null,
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
    adminToken = await login("admin@sannasa.lk");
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

  it("executes Admin add user -> Clerk cannot draft for non-existent user -> Clerk drafts for registered user -> Registrar approve-and-anchor", async () => {
    // Non-admin cannot create users
    const forbiddenCreate = await fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${clerkToken}`,
      },
      body: JSON.stringify({
        email: "unauth@sannasa.lk",
        displayName: "Unauth",
        password: "Password123!",
        role: "HOLDER",
      }),
    });
    assert.equal(forbiddenCreate.status, 403);

    // Admin creates a new Holder user subj-lk-999
    const createRes = await fetch(`${baseUrl}/api/admin/users`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        email: "nimal@sannasa.lk",
        displayName: "Nimal Perera",
        password: "NimalPass123!",
        role: "HOLDER",
        subjectId: "subj-lk-999",
      }),
    });
    assert.equal(createRes.status, 201);
    const createdBody = (await createRes.json()) as {
      user: { subjectId: string; role: string };
    };
    assert.equal(createdBody.user.subjectId, "subj-lk-999");
    assert.equal(createdBody.user.role, "HOLDER");

    // Clerk fetches registered subjects
    const subjectsRes = await fetch(`${baseUrl}/api/subjects`, {
      headers: { authorization: `Bearer ${clerkToken}` },
    });
    assert.equal(subjectsRes.status, 200);
    const subjectsBody = (await subjectsRes.json()) as {
      subjects: Array<{ subjectId: string }>;
    };
    assert.ok(subjectsBody.subjects.some((s) => s.subjectId === "subj-lk-999"));

    // Clerk cannot draft for a non-existent user
    const badDraftRes = await fetch(`${baseUrl}/api/batches/draft`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${clerkToken}`,
      },
      body: JSON.stringify({
        rows: [
          {
            subjectUuid: "subj-does-not-exist",
            credentialType: "PROFESSIONAL_LICENSE",
            claims: { license_title: "Ghost" },
          },
        ],
      }),
    });
    assert.equal(badDraftRes.status, 400);
    const badDraftBody = (await badDraftRes.json()) as { code: string };
    assert.equal(badDraftBody.code, "SUBJECT_NOT_FOUND");

    // Clerk drafts for the registered user subj-lk-999
    const draftRes = await fetch(`${baseUrl}/api/batches/draft`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${clerkToken}`,
      },
      body: JSON.stringify({
        rows: [
          {
            subjectUuid: "subj-lk-999",
            verifiedIdentifier: "199912345678",
            credentialType: "PROFESSIONAL_LICENSE",
            claims: {
              license_title: "Chartered Engineer",
              status: "ACTIVE",
              valid_until: "2028-12-31",
            },
          },
        ],
      }),
    });
    assert.equal(draftRes.status, 201);
    const { batch: draft } = (await draftRes.json()) as {
      batch: {
        id: string;
        status: string;
        items: Array<{ subjectUuid: string; idCommitment: string; credentialType: string }>;
      };
    };
    assert.equal(draft.status, "DRAFT");
    assert.equal(draft.items.length, 1);
    assert.equal(draft.items[0].subjectUuid, "subj-lk-999");
    assert.ok(draft.items[0].idCommitment.startsWith("commit:"));

    // Clerk cannot approve & anchor their own draft
    const forbiddenRes = await fetch(
      `${baseUrl}/api/batches/${draft.id}/approve-and-anchor`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${clerkToken}`,
        },
        body: JSON.stringify({}),
      },
    );
    assert.equal(forbiddenRes.status, 403);

    // Registrar approves and immediately anchors to Midnight + Cardano
    const approveAnchorRes = await fetch(
      `${baseUrl}/api/batches/${draft.id}/approve-and-anchor`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${registrarToken}`,
        },
        body: JSON.stringify({}),
      },
    );
    assert.equal(approveAnchorRes.status, 200);
    const anchored = (await approveAnchorRes.json()) as {
      batch: {
        id: string;
        status: string;
        approvedBy: string;
        merkleRoot: string;
        cardanoTxHash: string;
        midnightTxHash: string;
      };
      certificates: Array<{
        id: string;
        status: string;
        subjectUuid: string;
        credentialType: string;
        claims: Record<string, unknown>;
      }>;
    };

    assert.equal(anchored.batch.status, "ANCHORED");
    assert.equal(anchored.batch.approvedBy, "reg-1");
    assert.ok(anchored.batch.merkleRoot.length > 0);
    assert.ok(anchored.batch.cardanoTxHash.startsWith("cardano_tx_"));
    assert.ok(anchored.batch.midnightTxHash.startsWith("midnight_tx_"));
    assert.equal(anchored.certificates.length, 1);
    assert.equal(anchored.certificates[0].status, "ACTIVE");
    assert.equal(anchored.certificates[0].credentialType, "PROFESSIONAL_LICENSE");
    assert.deepEqual(anchored.certificates[0].claims, {
      license_title: "Chartered Engineer",
      status: "ACTIVE",
      valid_until: "2028-12-31",
    });

    // Verify UI & theme wiring
    const [htmlRes, cssRes] = await Promise.all([
      fetch(`${baseUrl}/`),
      fetch(`${baseUrl}/theme.css`),
    ]);
    assert.equal(htmlRes.status, 200);
    assert.equal(cssRes.status, 200);
    const html = await htmlRes.text();
    const css = await cssRes.text();

    assert.ok(html.includes("singleCertForm"));
    assert.ok(html.includes("approveAndAnchorBatch"));
    assert.ok(html.includes("loadCsvFile"));
    assert.ok(html.includes("publicVerifierCard"));
    assert.ok(html.includes("setUiMode"));
    assert.ok(html.includes("shareCertificate"));
    assert.equal(html.includes("handleCsvUploadWithPreview"), false);
    assert.equal(html.includes("localStorage.setItem"), false);
    assert.equal(html.includes("sessionStorage.setItem"), false);
    assert.ok(css.includes("--shadow-brutal"));
    assert.ok(css.includes("body:not(.tech-mode) .tech-only"));
    assert.ok(css.includes(".kpi-strip"));
    assert.ok(css.includes(".split-layout"));
    assert.ok(css.includes(".badge.status-anchored"));
  });

  it("allows Holder to share a certificate and anyone on the internet to verify it without signing in", async () => {
    // 1. Clerk creates a certificate draft for subj-lk-001
    const draftRes = await fetch(`${baseUrl}/api/batches/draft`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${clerkToken}`,
      },
      body: JSON.stringify({
        rows: [
          {
            subjectUuid: "subj-lk-001",
            credentialType: "DEGREE_ATTESTATION",
            claims: {
              degree: "BSc Computer Science",
              honours: "First Class",
              year: "2026",
            },
          },
        ],
      }),
    });
    assert.equal(draftRes.status, 201);
    const { batch: draft } = (await draftRes.json()) as {
      batch: { id: string };
    };

    // 2. Registrar approves and anchors to Midnight + Cardano
    const approveAnchorRes = await fetch(
      `${baseUrl}/api/batches/${draft.id}/approve-and-anchor`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${registrarToken}`,
        },
        body: JSON.stringify({}),
      },
    );
    assert.equal(approveAnchorRes.status, 200);
    const anchored = (await approveAnchorRes.json()) as {
      certificates: Array<{ id: string; payloadHash: string }>;
    };
    const certId = anchored.certificates[0].id;
    const payloadHash = anchored.certificates[0].payloadHash;

    // 3. Holder generates a shareable verification link
    const shareRes = await fetch(
      `${baseUrl}/api/certificates/${encodeURIComponent(certId)}/share`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${holderToken}`,
        },
        body: JSON.stringify({}),
      },
    );
    assert.equal(shareRes.status, 201);
    const shareBody = (await shareRes.json()) as {
      shareToken: string;
      certId: string;
      disclosedClaims: Record<string, unknown>;
    };
    assert.ok(shareBody.shareToken.startsWith("share_"));
    assert.equal(shareBody.certId, certId);

    // 4. Unauthenticated public user verifies by certId (no auth header!)
    const publicVerifyRes = await fetch(
      `${baseUrl}/api/verify/${encodeURIComponent(certId)}`,
    );
    assert.equal(publicVerifyRes.status, 200);
    const publicVerifyBody = (await publicVerifyRes.json()) as Record<
      string,
      unknown
    >;
    assert.equal(publicVerifyBody.status, "VALID");
    assert.equal("subjectUuid" in publicVerifyBody, false);
    assert.equal("idCommitment" in publicVerifyBody, false);
    assert.equal(publicVerifyBody.disclosedClaims, null);

    // 5. Unauthenticated public user verifies with Holder's share token
    const sharedVerifyRes = await fetch(
      `${baseUrl}/api/verify/${encodeURIComponent(certId)}?share=${encodeURIComponent(shareBody.shareToken)}`,
    );
    assert.equal(sharedVerifyRes.status, 200);
    const sharedVerifyBody = (await sharedVerifyRes.json()) as {
      status: string;
      disclosedClaims: Record<string, unknown>;
      anchor: {
        merkleRootValid: boolean;
        cardanoTxHash: string;
        midnightTxHash: string;
      };
    };
    assert.equal(sharedVerifyBody.status, "VALID");
    assert.equal(sharedVerifyBody.anchor.merkleRootValid, true);
    assert.ok(sharedVerifyBody.anchor.cardanoTxHash.startsWith("cardano_tx_"));
    assert.ok(sharedVerifyBody.anchor.midnightTxHash.startsWith("midnight_tx_"));
    assert.deepEqual(sharedVerifyBody.disclosedClaims, {
      degree: "BSc Computer Science",
      honours: "First Class",
      year: "2026",
    });

    // 6. Unauthenticated POST /api/verify by payloadHash works too
    const postVerifyRes = await fetch(`${baseUrl}/api/verify`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ payloadHash }),
    });
    assert.equal(postVerifyRes.status, 200);
    const postVerifyBody = (await postVerifyRes.json()) as { status: string };
    assert.equal(postVerifyBody.status, "VALID");

    // 7. Unknown certificate returns 404 NOT_FOUND
    const notFoundRes = await fetch(`${baseUrl}/api/verify/cert-does-not-exist`);
    assert.equal(notFoundRes.status, 404);
  });
});
