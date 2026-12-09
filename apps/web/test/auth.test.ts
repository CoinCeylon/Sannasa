import test from "node:test";
import assert from "node:assert/strict";
import {
  AuthService,
  hashPassword,
  SqlClient,
  SqlQueryResult,
  UserRecord,
  SessionRecord,
} from "../src/auth-service.js";
import {
  createAuthRouter,
  requireAuth,
  requireRole,
} from "../src/auth-routes.js";

interface AuditEntry {
  actor_id: string;
  actor_role: string;
  action: string;
  target_type: string;
  target_id: string;
  metadata_json: string;
}

class InMemoryAuthSqlClient implements SqlClient {
  users: UserRecord[] = [];
  sessions: SessionRecord[] = [];
  auditLogs: AuditEntry[] = [];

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

    if (q.startsWith("update users set failed_login_attempts")) {
      const [attempts, lockedUntil, status, id] = params as [
        number,
        string | null,
        UserRecord["status"],
        string,
      ];
      const u = this.users.find((x) => x.id === id);
      if (u) {
        u.failed_login_attempts = attempts;
        u.locked_until = lockedUntil;
        u.status = status;
      }
      return { rows: [] as unknown as T[], rowCount: u ? 1 : 0 };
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
      const record: SessionRecord = {
        id,
        user_id: userId,
        refresh_token_hash: refreshTokenHash,
        ip_address: ipAddress,
        user_agent: userAgent,
        expires_at: expiresAt,
        revoked_at: null,
      };
      this.sessions.push(record);
      return { rows: [{ id }] as unknown as T[], rowCount: 1 };
    }

    if (
      q.startsWith("select id, user_id, refresh_token_hash") &&
      q.includes("where refresh_token_hash = $1")
    ) {
      const hash = String(params[0]);
      const row = this.sessions.find((s) => s.refresh_token_hash === hash);
      return { rows: (row ? [{ ...row }] : []) as unknown as T[] };
    }

    if (
      q.startsWith("select id, user_id, refresh_token_hash") &&
      q.includes("where id = $1 and user_id = $2")
    ) {
      const [sid, uid] = params as [string, string];
      const row = this.sessions.find((s) => s.id === sid && s.user_id === uid);
      return { rows: (row ? [{ ...row }] : []) as unknown as T[] };
    }

    if (
      q.startsWith(
        "update user_sessions set revoked_at = $1 where user_id = $2",
      )
    ) {
      const [revokedAt, userId] = params as [string, string];
      let count = 0;
      for (const s of this.sessions) {
        if (s.user_id === userId && !s.revoked_at) {
          s.revoked_at = revokedAt;
          count++;
        }
      }
      return { rows: [] as unknown as T[], rowCount: count };
    }

    if (
      q.startsWith("update user_sessions set revoked_at = $1 where id = $2") &&
      q.includes("returning id, user_id")
    ) {
      const [revokedAt, tokenHash] = params as [string, string];
      const s = this.sessions.find(
        (x) => x.refresh_token_hash === tokenHash && !x.revoked_at,
      );
      if (s) {
        s.revoked_at = revokedAt;
        return {
          rows: [{ id: s.id, user_id: s.user_id }] as unknown as T[],
          rowCount: 1,
        };
      }
      return { rows: [] as unknown as T[], rowCount: 0 };
    }

    if (
      q.startsWith("update user_sessions set revoked_at = $1 where id = $2")
    ) {
      const [revokedAt, sid] = params as [string, string];
      const s = this.sessions.find((x) => x.id === sid && !x.revoked_at);
      if (s) {
        s.revoked_at = revokedAt;
        return { rows: [] as unknown as T[], rowCount: 1 };
      }
      return { rows: [] as unknown as T[], rowCount: 0 };
    }

    if (q.startsWith("insert into audit_logs")) {
      const [actorId, actorRole, action, targetType, targetId, metadataJson] =
        params as [string, string, string, string, string, string];
      this.auditLogs.push({
        actor_id: actorId,
        actor_role: actorRole,
        action,
        target_type: targetType,
        target_id: targetId,
        metadata_json: metadataJson,
      });
      return { rows: [] as unknown as T[], rowCount: 1 };
    }

    throw new Error(`Unhandled test SQL: ${sql}`);
  }
}

async function createSeededDb() {
  const db = new InMemoryAuthSqlClient();
  db.users.push({
    id: "44444444-4444-4444-8444-444444444441",
    email: "clerk.dev@sannasa.local",
    display_name: "Dev Clerk",
    password_hash: await hashPassword("ClerkDevPass123!"),
    role: "CLERK",
    institution_id: "11111111-1111-4111-8111-111111111111",
    subject_id: null,
    status: "ACTIVE",
    mfa_enabled: false,
    failed_login_attempts: 0,
    locked_until: null,
    last_login_at: null,
  });
  return db;
}

test("login succeeds, returns actor + tokens, and logs AUTH_LOGIN_SUCCEEDED", async () => {
  const db = await createSeededDb();
  const authService = new AuthService({
    db,
    accessTokenSecret: "test-access-secret-key-for-sannasa",
    now: () => new Date("2026-11-30T14:00:00.000Z"),
  });
  const router = createAuthRouter({ authService, cookieSecure: false });

  const res = await router({
    method: "POST",
    path: "/api/auth/login",
    body: {
      email: "CLERK.DEV@SANNASA.LOCAL",
      password: "ClerkDevPass123!",
    },
  });

  assert.equal(res?.status, 200);
  const body = res?.body as {
    actor: { role: string; email: string };
    accessToken: string;
  };
  assert.equal(body.actor.role, "CLERK");
  assert.equal(body.actor.email, "clerk.dev@sannasa.local");
  assert.ok(
    typeof body.accessToken === "string" && body.accessToken.length > 20,
  );
  assert.ok(db.auditLogs.some((e) => e.action === "AUTH_LOGIN_SUCCEEDED"));
});

test("failed logins lock account after max attempts", async () => {
  const db = await createSeededDb();
  let clock = new Date("2026-11-30T14:00:00.000Z");
  const authService = new AuthService({
    db,
    accessTokenSecret: "test-access-secret-key-for-sannasa",
    maxFailedAttempts: 3,
    lockoutDurationSeconds: 600,
    now: () => clock,
  });

  for (let i = 0; i < 3; i++) {
    await assert.rejects(
      () =>
        authService.login({
          email: "clerk.dev@sannasa.local",
          password: "WrongPassword!",
        }),
      (err: unknown) =>
        (err as { code?: string }).code === "INVALID_CREDENTIALS",
    );
  }

  // 4th attempt should report account locked
  await assert.rejects(
    () =>
      authService.login({
        email: "clerk.dev@sannasa.local",
        password: "ClerkDevPass123!",
      }),
    (err: unknown) =>
      (err as { statusCode?: number; code?: string }).statusCode === 423,
  );

  // Advance past lockout window -> login succeeds again
  clock = new Date("2026-11-30T14:15:00.000Z");
  const ok = await authService.login({
    email: "clerk.dev@sannasa.local",
    password: "ClerkDevPass123!",
  });
  assert.equal(ok.actor.email, "clerk.dev@sannasa.local");
});

test("refresh rotates token and revokes prior session; logout invalidates access token", async () => {
  const db = await createSeededDb();
  const authService = new AuthService({
    db,
    accessTokenSecret: "test-access-secret-key-for-sannasa",
    now: () => new Date("2026-11-30T14:00:00.000Z"),
  });
  const router = createAuthRouter({ authService, cookieSecure: false });

  const loginRes = await router({
    method: "POST",
    path: "/api/auth/login",
    body: {
      email: "clerk.dev@sannasa.local",
      password: "ClerkDevPass123!",
    },
  });
  const initialTokens = (loginRes?.body as { accessToken: string }).accessToken;
  const initialRefresh = db.sessions[0].refresh_token_hash;
  assert.ok(initialTokens);
  assert.ok(initialRefresh);

  // Use raw refresh token from session rotation test via service directly
  const seeded = await authService.login({
    email: "clerk.dev@sannasa.local",
    password: "ClerkDevPass123!",
  });

  const rotated = await authService.refreshSession({
    refreshToken: seeded.tokens.refreshToken,
  });
  assert.notEqual(rotated.tokens.refreshToken, seeded.tokens.refreshToken);

  // Reusing old refresh token revokes active sessions
  await assert.rejects(
    () =>
      authService.refreshSession({
        refreshToken: seeded.tokens.refreshToken,
      }),
    (err: unknown) =>
      (err as { code?: string }).code === "REFRESH_TOKEN_REVOKED",
  );

  // Role check enforcement
  assert.throws(() => requireRole(rotated.actor, ["REGISTRAR"]), {
    code: "FORBIDDEN_ROLE",
  });

  // Logout revokes current access token
  await router({
    method: "POST",
    path: "/api/auth/logout",
    headers: { authorization: `Bearer ${rotated.tokens.accessToken}` },
  });

  await assert.rejects(
    () =>
      requireAuth(authService, {
        method: "GET",
        path: "/api/auth/me",
        headers: { authorization: `Bearer ${rotated.tokens.accessToken}` },
      }),
    (err: unknown) => (err as { code?: string }).code === "SESSION_INACTIVE",
  );
});
