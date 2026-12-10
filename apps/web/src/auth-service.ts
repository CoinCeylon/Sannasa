import crypto from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(crypto.scrypt);

export type UserRole = "CLERK" | "REGISTRAR" | "HOLDER" | "ADMIN";
export type UserStatus = "ACTIVE" | "SUSPENDED" | "LOCKED" | "DEACTIVATED";

export interface UserRecord {
  id: string;
  email: string;
  display_name: string;
  password_hash: string;
  role: UserRole;
  institution_id: string | null;
  subject_id: string | null;
  status: UserStatus;
  mfa_enabled: boolean;
  failed_login_attempts: number;
  locked_until: string | Date | null;
  last_login_at: string | Date | null;
}

export interface SessionRecord {
  id: string;
  user_id: string;
  refresh_token_hash: string;
  ip_address: string | null;
  user_agent: string | null;
  expires_at: string | Date;
  revoked_at: string | Date | null;
}

export interface AuthenticatedActor {
  userId: string;
  sessionId: string;
  email: string;
  displayName: string;
  role: UserRole;
  institutionId: string | null;
  subjectId: string | null;
}

export interface AuthTokens {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string;
  refreshTokenExpiresAt: string;
}

export interface SqlQueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount?: number | null;
}

export interface SqlClient {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[],
  ): Promise<SqlQueryResult<T>>;
}

export interface AuthServiceOptions {
  db: SqlClient;
  accessTokenSecret: string;
  accessTokenTtlSeconds?: number;
  refreshTokenTtlSeconds?: number;
  maxFailedAttempts?: number;
  lockoutDurationSeconds?: number;
  now?: () => Date;
}

export class AuthError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = "AuthError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

interface AccessTokenPayload {
  sub: string;
  sid: string;
  role: UserRole;
  institutionId: string | null;
  subjectId: string | null;
  exp: number;
  jti: string;
}

const SCRYPT_KEYLEN = 64;
const SCRYPT_COST = 16384;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLELISM = 1;

export async function hashPassword(password: string): Promise<string> {
  if (typeof password !== "string" || password.length < 8) {
    throw new AuthError(
      400,
      "WEAK_PASSWORD",
      "Password must be at least 8 characters long.",
    );
  }
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = (await scryptAsync(password, salt, SCRYPT_KEYLEN)) as Buffer;

  return `scrypt$N=${SCRYPT_COST},r=${SCRYPT_BLOCK_SIZE},p=${SCRYPT_PARALLELISM}$${salt}$${derived.toString("hex")}`;
}

export async function verifyPassword(
  password: string,
  storedHash: string,
): Promise<boolean> {
  if (!password || !storedHash) {
    return false;
  }
  const parts = storedHash.split("$");
  if (parts.length !== 4 || parts[0] !== "scrypt") {
    return false;
  }

  const salt = parts[2];
  const expectedHex = parts[3];

  if (!salt || !expectedHex) {
    return false;
  }

  const expectedBuf = Buffer.from(expectedHex, "hex");
  const actualBuf = (await scryptAsync(
    password,
    salt,
    expectedBuf.length,
  )) as Buffer;

  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function hashRefreshToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + "=".repeat(padLen), "base64").toString("utf8");
}

export class AuthService {
  private readonly db: SqlClient;
  private readonly accessTokenSecret: string;
  private readonly accessTokenTtlSeconds: number;
  private readonly refreshTokenTtlSeconds: number;
  private readonly maxFailedAttempts: number;
  private readonly lockoutDurationSeconds: number;
  private readonly now: () => Date;

  constructor(options: AuthServiceOptions) {
    if (!options.accessTokenSecret || options.accessTokenSecret.length < 16) {
      throw new Error(
        "AuthService requires a strong accessTokenSecret (at least 16 characters).",
      );
    }
    this.db = options.db;
    this.accessTokenSecret = options.accessTokenSecret;
    this.accessTokenTtlSeconds = options.accessTokenTtlSeconds ?? 900;
    this.refreshTokenTtlSeconds =
      options.refreshTokenTtlSeconds ?? 60 * 60 * 24 * 7;
    this.maxFailedAttempts = options.maxFailedAttempts ?? 5;
    this.lockoutDurationSeconds = options.lockoutDurationSeconds ?? 900;
    this.now = options.now ?? (() => new Date());
  }

  private signAccessToken(
    payload: Omit<AccessTokenPayload, "exp" | "jti">,
    currentTime: Date,
  ): {
    token: string;
    expiresAt: Date;
  } {
    const expEpoch =
      Math.floor(currentTime.getTime() / 1000) + this.accessTokenTtlSeconds;
    const fullPayload: AccessTokenPayload = {
      ...payload,
      exp: expEpoch,
      jti: crypto.randomUUID(),
    };
    const header = base64UrlEncode(
      JSON.stringify({ alg: "HS256", typ: "JWT" }),
    );
    const body = base64UrlEncode(JSON.stringify(fullPayload));
    const signingInput = `${header}.${body}`;
    const sig = crypto
      .createHmac("sha256", this.accessTokenSecret)
      .update(signingInput)
      .digest();

    return {
      token: `${signingInput}.${base64UrlEncode(sig)}`,
      expiresAt: new Date(expEpoch * 1000),
    };
  }

  public verifyAccessToken(token: string): AccessTokenPayload {
    const parts = token.split(".");
    if (parts.length !== 3) {
      throw new AuthError(401, "INVALID_TOKEN", "Malformed access token.");
    }
    const [headerB64, bodyB64, sigB64] = parts;
    const signingInput = `${headerB64}.${bodyB64}`;
    const expectedSig = crypto
      .createHmac("sha256", this.accessTokenSecret)
      .update(signingInput)
      .digest();

    const actualSig = Buffer.from(
      sigB64.replace(/-/g, "+").replace(/_/g, "/") +
        "=".repeat((4 - (sigB64.length % 4)) % 4),
      "base64",
    );

    if (
      expectedSig.length !== actualSig.length ||
      !crypto.timingSafeEqual(expectedSig, actualSig)
    ) {
      throw new AuthError(
        401,
        "INVALID_SIGNATURE",
        "Access token signature verification failed.",
      );
    }

    let parsed: AccessTokenPayload;
    try {
      parsed = JSON.parse(base64UrlDecode(bodyB64)) as AccessTokenPayload;
    } catch {
      throw new AuthError(
        401,
        "INVALID_TOKEN",
        "Unable to decode access token payload.",
      );
    }

    const nowEpoch = Math.floor(this.now().getTime() / 1000);
    if (!parsed.exp || nowEpoch >= parsed.exp) {
      throw new AuthError(401, "TOKEN_EXPIRED", "Access token has expired.");
    }
    if (!parsed.sub || !parsed.sid || !parsed.role) {
      throw new AuthError(
        401,
        "INVALID_TOKEN",
        "Access token missing required claims.",
      );
    }

    return parsed;
  }

  private async appendAuditLog(params: {
    actorId: string;
    actorRole: string;
    action: string;
    targetType: string;
    targetId: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    await this.db.query(
      `INSERT INTO audit_logs (actor_id, actor_role, action, target_type, target_id, metadata_json)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [
        params.actorId,
        params.actorRole,
        params.action,
        params.targetType,
        params.targetId,
        JSON.stringify(params.metadata ?? {}),
      ],
    );
  }

  public async login(params: {
    email: string;
    password: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<{ actor: AuthenticatedActor; tokens: AuthTokens }> {
    const normalizedEmail = params.email?.trim().toLowerCase();
    if (!normalizedEmail || !params.password) {
      throw new AuthError(
        400,
        "INVALID_CREDENTIALS_INPUT",
        "Email and password are required.",
      );
    }

    const currentTime = this.now();
    const userRes = await this.db.query<UserRecord>(
      `SELECT id, email, display_name, password_hash, role, institution_id, subject_id,
              status, mfa_enabled, failed_login_attempts, locked_until, last_login_at
       FROM users
       WHERE email = $1
       LIMIT 1`,
      [normalizedEmail],
    );

    const user = userRes.rows[0];
    if (!user) {
      await this.appendAuditLog({
        actorId: "anonymous",
        actorRole: "ANONYMOUS",
        action: "AUTH_LOGIN_FAILED",
        targetType: "user_email",
        targetId: normalizedEmail,
        metadata: { reason: "UNKNOWN_USER" },
      });
      throw new AuthError(
        401,
        "INVALID_CREDENTIALS",
        "Invalid email or password.",
      );
    }

    if (user.status === "SUSPENDED" || user.status === "DEACTIVATED") {
      await this.appendAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: "AUTH_LOGIN_BLOCKED",
        targetType: "user",
        targetId: user.id,
        metadata: { status: user.status },
      });
      throw new AuthError(403, "ACCOUNT_INACTIVE", "Account is not active.");
    }

    if (user.locked_until) {
      const lockExpiry = new Date(user.locked_until);
      if (lockExpiry > currentTime) {
        await this.appendAuditLog({
          actorId: user.id,
          actorRole: user.role,
          action: "AUTH_LOGIN_BLOCKED",
          targetType: "user",
          targetId: user.id,
          metadata: {
            reason: "ACCOUNT_LOCKED",
            lockedUntil: lockExpiry.toISOString(),
          },
        });
        throw new AuthError(
          423,
          "ACCOUNT_LOCKED",
          "Account is temporarily locked due to failed logins.",
        );
      }
    }

    const passwordValid = await verifyPassword(
      params.password,
      user.password_hash,
    );
    if (!passwordValid) {
      const nextAttempts = (user.failed_login_attempts ?? 0) + 1;
      const shouldLock = nextAttempts >= this.maxFailedAttempts;
      const nextLockedUntil = shouldLock
        ? new Date(currentTime.getTime() + this.lockoutDurationSeconds * 1000)
        : null;
      const nextStatus: UserStatus = shouldLock ? "LOCKED" : user.status;

      await this.db.query(
        `UPDATE users
         SET failed_login_attempts = $1,
             locked_until = $2,
             status = $3
         WHERE id = $4`,
        [
          nextAttempts,
          nextLockedUntil ? nextLockedUntil.toISOString() : null,
          nextStatus,
          user.id,
        ],
      );

      await this.appendAuditLog({
        actorId: user.id,
        actorRole: user.role,
        action: "AUTH_LOGIN_FAILED",
        targetType: "user",
        targetId: user.id,
        metadata: {
          failedLoginAttempts: nextAttempts,
          locked: shouldLock,
        },
      });

      throw new AuthError(
        401,
        "INVALID_CREDENTIALS",
        "Invalid email or password.",
      );
    }

    const rawRefreshToken = crypto.randomBytes(48).toString("base64url");
    const refreshTokenHash = hashRefreshToken(rawRefreshToken);
    const refreshExpiresAt = new Date(
      currentTime.getTime() + this.refreshTokenTtlSeconds * 1000,
    );

    const sessionRes = await this.db.query<{ id: string }>(
      `INSERT INTO user_sessions (user_id, refresh_token_hash, ip_address, user_agent, expires_at)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [
        user.id,
        refreshTokenHash,
        params.ipAddress ?? null,
        params.userAgent ?? null,
        refreshExpiresAt.toISOString(),
      ],
    );

    const sessionId = sessionRes.rows[0].id;

    await this.db.query(
      `UPDATE users
       SET failed_login_attempts = 0,
           locked_until = NULL,
           status = CASE WHEN status = 'LOCKED' THEN 'ACTIVE' ELSE status END,
           last_login_at = $1
       WHERE id = $2`,
      [currentTime.toISOString(), user.id],
    );

    const access = this.signAccessToken(
      {
        sub: user.id,
        sid: sessionId,
        role: user.role,
        institutionId: user.institution_id,
        subjectId: user.subject_id,
      },
      currentTime,
    );

    await this.appendAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "AUTH_LOGIN_SUCCEEDED",
      targetType: "session",
      targetId: sessionId,
      metadata: { institutionId: user.institution_id },
    });

    return {
      actor: {
        userId: user.id,
        sessionId,
        email: user.email,
        displayName: user.display_name,
        role: user.role,
        institutionId: user.institution_id,
        subjectId: user.subject_id,
      },
      tokens: {
        accessToken: access.token,
        accessTokenExpiresAt: access.expiresAt.toISOString(),
        refreshToken: rawRefreshToken,
        refreshTokenExpiresAt: refreshExpiresAt.toISOString(),
      },
    };
  }

  public async refreshSession(params: {
    refreshToken: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<{ actor: AuthenticatedActor; tokens: AuthTokens }> {
    if (!params.refreshToken) {
      throw new AuthError(
        401,
        "MISSING_REFRESH_TOKEN",
        "Refresh token is required.",
      );
    }

    const currentTime = this.now();
    const tokenHash = hashRefreshToken(params.refreshToken);

    const sessionRes = await this.db.query<SessionRecord>(
      `SELECT id, user_id, refresh_token_hash, ip_address, user_agent, expires_at, revoked_at
       FROM user_sessions
       WHERE refresh_token_hash = $1
       LIMIT 1`,
      [tokenHash],
    );

    const session = sessionRes.rows[0];
    if (!session) {
      throw new AuthError(
        401,
        "INVALID_REFRESH_TOKEN",
        "Refresh token is invalid.",
      );
    }

    if (session.revoked_at) {
      await this.db.query(
        `UPDATE user_sessions
         SET revoked_at = $1
         WHERE user_id = $2 AND revoked_at IS NULL`,
        [currentTime.toISOString(), session.user_id],
      );
      await this.appendAuditLog({
        actorId: session.user_id,
        actorRole: "UNKNOWN",
        action: "AUTH_REFRESH_REUSE_DETECTED",
        targetType: "session",
        targetId: session.id,
        metadata: { revokedAllUserSessions: true },
      });
      throw new AuthError(
        401,
        "REFRESH_TOKEN_REVOKED",
        "Refresh token has been revoked.",
      );
    }

    if (new Date(session.expires_at) <= currentTime) {
      throw new AuthError(
        401,
        "REFRESH_TOKEN_EXPIRED",
        "Refresh token has expired.",
      );
    }

    const userRes = await this.db.query<UserRecord>(
      `SELECT id, email, display_name, password_hash, role, institution_id, subject_id,
              status, mfa_enabled, failed_login_attempts, locked_until, last_login_at
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [session.user_id],
    );

    const user = userRes.rows[0];
    if (!user || user.status !== "ACTIVE") {
      throw new AuthError(
        401,
        "ACCOUNT_UNAVAILABLE",
        "User account is unavailable.",
      );
    }

    await this.db.query(
      `UPDATE user_sessions
       SET revoked_at = $1
       WHERE id = $2`,
      [currentTime.toISOString(), session.id],
    );

    const nextRawRefreshToken = crypto.randomBytes(48).toString("base64url");
    const nextRefreshHash = hashRefreshToken(nextRawRefreshToken);
    const nextRefreshExpiresAt = new Date(
      currentTime.getTime() + this.refreshTokenTtlSeconds * 1000,
    );

    const nextSessionRes = await this.db.query<{ id: string }>(
      `INSERT INTO user_sessions (user_id, refresh_token_hash, ip_address, user_agent, expires_at)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [
        user.id,
        nextRefreshHash,
        params.ipAddress ?? session.ip_address,
        params.userAgent ?? session.user_agent,
        nextRefreshExpiresAt.toISOString(),
      ],
    );

    const nextSessionId = nextSessionRes.rows[0].id;
    const access = this.signAccessToken(
      {
        sub: user.id,
        sid: nextSessionId,
        role: user.role,
        institutionId: user.institution_id,
        subjectId: user.subject_id,
      },
      currentTime,
    );

    await this.appendAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "AUTH_TOKEN_REFRESHED",
      targetType: "session",
      targetId: nextSessionId,
      metadata: { rotatedFromSessionId: session.id },
    });

    return {
      actor: {
        userId: user.id,
        sessionId: nextSessionId,
        email: user.email,
        displayName: user.display_name,
        role: user.role,
        institutionId: user.institution_id,
        subjectId: user.subject_id,
      },
      tokens: {
        accessToken: access.token,
        accessTokenExpiresAt: access.expiresAt.toISOString(),
        refreshToken: nextRawRefreshToken,
        refreshTokenExpiresAt: nextRefreshExpiresAt.toISOString(),
      },
    };
  }

  public async logout(params: {
    refreshToken?: string | null;
    accessToken?: string | null;
  }): Promise<void> {
    const currentTime = this.now();
    let sessionId: string | null = null;
    let userId = "anonymous";
    let role = "ANONYMOUS";

    if (params.accessToken) {
      try {
        const payload = this.verifyAccessToken(params.accessToken);
        sessionId = payload.sid;
        userId = payload.sub;
        role = payload.role;
      } catch {
        // Ignore expired/invalid access token during logout if refresh token is provided
      }
    }

    if (params.refreshToken) {
      const tokenHash = hashRefreshToken(params.refreshToken);
      const res = await this.db.query<{ id: string; user_id: string }>(
        `UPDATE user_sessions
         SET revoked_at = $1
         WHERE refresh_token_hash = $2 AND revoked_at IS NULL
         RETURNING id, user_id`,
        [currentTime.toISOString(), tokenHash],
      );
      if (res.rows[0]) {
        sessionId = res.rows[0].id;
        userId = res.rows[0].user_id;
      }
    } else if (sessionId) {
      await this.db.query(
        `UPDATE user_sessions
         SET revoked_at = $1
         WHERE id = $2 AND revoked_at IS NULL`,
        [currentTime.toISOString(), sessionId],
      );
    }

    if (sessionId) {
      await this.appendAuditLog({
        actorId: userId,
        actorRole: role,
        action: "AUTH_LOGOUT",
        targetType: "session",
        targetId: sessionId,
      });
    }
  }

  public async authenticateAccessToken(
    accessToken: string,
  ): Promise<AuthenticatedActor> {
    const payload = this.verifyAccessToken(accessToken);
    const currentTime = this.now();

    const sessionRes = await this.db.query<SessionRecord>(
      `SELECT id, user_id, refresh_token_hash, ip_address, user_agent, expires_at, revoked_at
       FROM user_sessions
       WHERE id = $1 AND user_id = $2
       LIMIT 1`,
      [payload.sid, payload.sub],
    );

    const session = sessionRes.rows[0];
    if (
      !session ||
      session.revoked_at ||
      new Date(session.expires_at) <= currentTime
    ) {
      throw new AuthError(
        401,
        "SESSION_INACTIVE",
        "Session is revoked or expired.",
      );
    }

    const userRes = await this.db.query<UserRecord>(
      `SELECT id, email, display_name, password_hash, role, institution_id, subject_id,
              status, mfa_enabled, failed_login_attempts, locked_until, last_login_at
       FROM users
       WHERE id = $1
       LIMIT 1`,
      [payload.sub],
    );

    const user = userRes.rows[0];
    if (!user || user.status !== "ACTIVE") {
      throw new AuthError(
        401,
        "ACCOUNT_UNAVAILABLE",
        "User account is not active.",
      );
    }

    return {
      userId: user.id,
      sessionId: session.id,
      email: user.email,
      displayName: user.display_name,
      role: user.role,
      institutionId: user.institution_id,
      subjectId: user.subject_id,
    };
  }

  public async listUsers(): Promise<
    Array<{
      id: string;
      email: string;
      displayName: string;
      role: UserRole;
      institutionId: string | null;
      subjectId: string | null;
      status: UserStatus;
    }>
  > {
    const res = await this.db.query<UserRecord>(
      `SELECT id, email, display_name, role, institution_id, subject_id, status
       FROM users
       ORDER BY email ASC`,
    );
    return res.rows.map((u) => ({
      id: u.id,
      email: u.email,
      displayName: u.display_name,
      role: u.role,
      institutionId: u.institution_id,
      subjectId: u.subject_id,
      status: u.status,
    }));
  }

  public async listSubjects(): Promise<
    Array<{
      subjectId: string;
      displayName: string;
      email: string;
    }>
  > {
    const res = await this.db.query<UserRecord>(
      `SELECT id, email, display_name, subject_id
       FROM users
       WHERE role = 'HOLDER' AND status = 'ACTIVE' AND subject_id IS NOT NULL
       ORDER BY display_name ASC`,
    );
    return res.rows.map((u) => ({
      subjectId: u.subject_id as string,
      displayName: u.display_name,
      email: u.email,
    }));
  }

  public async subjectExists(subjectId: string): Promise<boolean> {
    const res = await this.db.query<{ id: string }>(
      `SELECT id FROM users WHERE subject_id = $1 AND status = 'ACTIVE' LIMIT 1`,
      [subjectId.trim()],
    );
    return res.rows.length > 0;
  }

  public async createUser(params: {
    email: string;
    displayName: string;
    password: string;
    role: UserRole;
    institutionId?: string | null;
    subjectId?: string | null;
  }): Promise<{
    id: string;
    email: string;
    displayName: string;
    role: UserRole;
    institutionId: string | null;
    subjectId: string | null;
    status: UserStatus;
  }> {
    const email = String(params.email ?? "").trim().toLowerCase();
    const displayName = String(params.displayName ?? "").trim();
    const password = String(params.password ?? "");
    const role = params.role;

    if (!email || !email.includes("@")) {
      throw new AuthError(400, "INVALID_EMAIL", "A valid email is required.");
    }
    if (!displayName) {
      throw new AuthError(
        400,
        "INVALID_NAME",
        "Display name is required.",
      );
    }
    if (password.length < 8) {
      throw new AuthError(
        400,
        "WEAK_PASSWORD",
        "Password must be at least 8 characters.",
      );
    }
    if (!["CLERK", "REGISTRAR", "HOLDER", "ADMIN"].includes(role)) {
      throw new AuthError(400, "INVALID_ROLE", "Invalid user role.");
    }

    const existing = await this.db.query<{ id: string }>(
      `SELECT id FROM users WHERE email = $1 LIMIT 1`,
      [email],
    );
    if (existing.rows.length > 0) {
      throw new AuthError(
        409,
        "USER_EXISTS",
        "A user with this email already exists.",
      );
    }

    const id = crypto.randomUUID();
    const passwordHash = await hashPassword(password);
    const institutionId =
      role === "CLERK" || role === "REGISTRAR"
        ? (params.institutionId ?? "11111111-1111-4111-8111-111111111111")
        : null;
    const subjectId =
      role === "HOLDER"
        ? (params.subjectId?.trim() || `subj-${id.slice(0, 8)}`)
        : null;

    await this.db.query(
      `INSERT INTO users (
         id, email, display_name, password_hash, role, institution_id, subject_id, status
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'ACTIVE')`,
      [id, email, displayName, passwordHash, role, institutionId, subjectId],
    );

    return {
      id,
      email,
      displayName,
      role,
      institutionId,
      subjectId,
      status: "ACTIVE",
    };
  }
}
