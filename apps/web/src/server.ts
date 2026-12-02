import { createServer, type Server } from "node:http";
import { Pool } from "pg";
import { handlePortalApiRequest, SannasaPortalBackend } from "./api-handler.js";
import { AuthService, type SqlClient } from "./auth-service.js";
import { renderSannasaPortalHtml } from "./portal.js";

export interface PortalServerOptions {
  backend?: SannasaPortalBackend;
  authService?: AuthService;
  sqlClient?: SqlClient;
  accessTokenSecret?: string;
  cookieSecure?: boolean;
}

export function createPortalServer(
  backendOrOptions: SannasaPortalBackend | PortalServerOptions = {},
): {
  server: Server;
  backend: SannasaPortalBackend;
  authService?: AuthService;
} {
  const options: PortalServerOptions =
    backendOrOptions instanceof SannasaPortalBackend
      ? { backend: backendOrOptions }
      : backendOrOptions;

  const backend = options.backend ?? new SannasaPortalBackend();
  const secret =
    options.accessTokenSecret ?? process.env.AUTH_ACCESS_TOKEN_SECRET;
  const isProductionOrLiveDb =
    process.env.NODE_ENV === "production" ||
    Boolean(options.sqlClient) ||
    Boolean(process.env.DATABASE_URL);

  let authService = options.authService;
  if (!authService && isProductionOrLiveDb) {
    if (!secret || secret.length < 16) {
      throw new Error(
        "AUTH_ACCESS_TOKEN_SECRET (at least 16 characters) is required in production or live DB mode.",
      );
    }
    const sqlClient: SqlClient =
      options.sqlClient ??
      (new Pool({ connectionString: process.env.DATABASE_URL }) as unknown as SqlClient);
    authService = new AuthService({
      db: sqlClient,
      accessTokenSecret: secret,
    });
  } else if (!authService && options.sqlClient && secret) {
    authService = new AuthService({
      db: options.sqlClient,
      accessTokenSecret: secret,
    });
  }

  const server = createServer(async (req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
      return;
    }

    const handledApi = await handlePortalApiRequest(backend, req, res, {
      authService,
      cookieSecure: options.cookieSecure,
    });
    if (handledApi) return;

    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(renderSannasaPortalHtml());
  });

  return { server, backend, authService };
}

const isMain =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith("server.js");

if (isMain) {
  const PORT = Number(process.env.PORT ?? 3000);
  const { server } = createPortalServer();
  server.listen(PORT, () => {
    console.log(`Sannasa Portal running at http://localhost:${PORT}`);
  });
}
