import {
  AuthError,
  AuthService,
  AuthenticatedActor,
  UserRole,
} from "./auth-service.js";

export interface HttpAuthRequest {
  method: string;
  path: string;
  headers?: Record<string, string | string[] | undefined>;
  cookies?: Record<string, string | undefined>;
  body?: unknown;
  ip?: string | null;
}

export interface HttpAuthResponse {
  status: number;
  headers?: Record<string, string>;
  body: unknown;
}

export const ACCESS_COOKIE_NAME = "sannasa_access_token";
export const REFRESH_COOKIE_NAME = "sannasa_refresh_token";

function getHeader(
  headers: Record<string, string | string[] | undefined> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return undefined;
}

export function parseCookieHeader(
  cookieHeader: string | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      out[key] = decodeURIComponent(val);
    }
  }
  return out;
}

export function extractBearerToken(
  headers: Record<string, string | string[] | undefined> | undefined,
): string | undefined {
  const authHeader = getHeader(headers, "authorization");
  if (!authHeader) return undefined;
  const [scheme, token] = authHeader.trim().split(/\s+/);
  if (scheme?.toLowerCase() === "bearer" && token) {
    return token;
  }
  return undefined;
}

function buildSetCookie(
  name: string,
  value: string,
  maxAgeSeconds: number,
  secure: boolean,
): string {
  const flags = [
    `${name}=${encodeURIComponent(value)}`,
    "HttpOnly",
    "SameSite=Strict",
    "Path=/",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (secure) {
    flags.push("Secure");
  }
  return flags.join("; ");
}

function buildClearCookie(name: string, secure: boolean): string {
  return buildSetCookie(name, "", 0, secure);
}

export async function requireAuth(
  authService: AuthService,
  req: HttpAuthRequest,
): Promise<AuthenticatedActor> {
  const cookies = {
    ...parseCookieHeader(getHeader(req.headers, "cookie")),
    ...(req.cookies ?? {}),
  };
  const token = extractBearerToken(req.headers) ?? cookies[ACCESS_COOKIE_NAME];
  if (!token) {
    throw new AuthError(401, "UNAUTHENTICATED", "Authentication required.");
  }
  return authService.authenticateAccessToken(token);
}

export function requireRole(
  actor: AuthenticatedActor,
  allowedRoles: UserRole[],
): void {
  if (!allowedRoles.includes(actor.role)) {
    throw new AuthError(
      403,
      "FORBIDDEN_ROLE",
      `Role ${actor.role} is not permitted to perform this action.`,
    );
  }
}

export function createAuthRouter(options: {
  authService: AuthService;
  cookieSecure?: boolean;
}) {
  const { authService, cookieSecure = process.env.NODE_ENV === "production" } =
    options;

  return async function handleAuthRoute(
    req: HttpAuthRequest,
  ): Promise<HttpAuthResponse | null> {
    const normalizedPath = req.path.split("?")[0];
    const cookies = {
      ...parseCookieHeader(getHeader(req.headers, "cookie")),
      ...(req.cookies ?? {}),
    };
    const userAgent = getHeader(req.headers, "user-agent") ?? null;

    try {
      if (req.method === "POST" && normalizedPath === "/api/auth/login") {
        const body = (req.body ?? {}) as { email?: string; password?: string };
        const result = await authService.login({
          email: String(body.email ?? ""),
          password: String(body.password ?? ""),
          ipAddress: req.ip ?? null,
          userAgent,
        });

        const setCookies = [
          buildSetCookie(
            ACCESS_COOKIE_NAME,
            result.tokens.accessToken,
            900,
            cookieSecure,
          ),
          buildSetCookie(
            REFRESH_COOKIE_NAME,
            result.tokens.refreshToken,
            604800,
            cookieSecure,
          ),
        ];

        return {
          status: 200,
          headers: {
            "Set-Cookie": setCookies.join(", "),
          },
          body: {
            actor: result.actor,
            accessToken: result.tokens.accessToken,
            accessTokenExpiresAt: result.tokens.accessTokenExpiresAt,
            refreshTokenExpiresAt: result.tokens.refreshTokenExpiresAt,
          },
        };
      }

      if (req.method === "POST" && normalizedPath === "/api/auth/refresh") {
        const body = (req.body ?? {}) as { refreshToken?: string };
        const refreshToken = body.refreshToken ?? cookies[REFRESH_COOKIE_NAME];
        const result = await authService.refreshSession({
          refreshToken: String(refreshToken ?? ""),
          ipAddress: req.ip ?? null,
          userAgent,
        });

        const setCookies = [
          buildSetCookie(
            ACCESS_COOKIE_NAME,
            result.tokens.accessToken,
            900,
            cookieSecure,
          ),
          buildSetCookie(
            REFRESH_COOKIE_NAME,
            result.tokens.refreshToken,
            604800,
            cookieSecure,
          ),
        ];

        return {
          status: 200,
          headers: {
            "Set-Cookie": setCookies.join(", "),
          },
          body: {
            actor: result.actor,
            accessToken: result.tokens.accessToken,
            accessTokenExpiresAt: result.tokens.accessTokenExpiresAt,
            refreshTokenExpiresAt: result.tokens.refreshTokenExpiresAt,
          },
        };
      }

      if (req.method === "POST" && normalizedPath === "/api/auth/logout") {
        const body = (req.body ?? {}) as { refreshToken?: string };
        const refreshToken =
          body.refreshToken ?? cookies[REFRESH_COOKIE_NAME] ?? null;
        const accessToken =
          extractBearerToken(req.headers) ??
          cookies[ACCESS_COOKIE_NAME] ??
          null;

        await authService.logout({ refreshToken, accessToken });

        const clearCookies = [
          buildClearCookie(ACCESS_COOKIE_NAME, cookieSecure),
          buildClearCookie(REFRESH_COOKIE_NAME, cookieSecure),
        ];

        return {
          status: 200,
          headers: {
            "Set-Cookie": clearCookies.join(", "),
          },
          body: { loggedOut: true },
        };
      }

      if (req.method === "GET" && normalizedPath === "/api/auth/me") {
        const actor = await requireAuth(authService, req);
        return {
          status: 200,
          body: { actor },
        };
      }

      return null;
    } catch (err) {
      if (err instanceof AuthError) {
        return {
          status: err.statusCode,
          body: {
            error: err.code,
            message: err.message,
          },
        };
      }
      throw err;
    }
  };
}
