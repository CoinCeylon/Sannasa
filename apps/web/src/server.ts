import { createServer, type Server } from "node:http";
import { handlePortalApiRequest, SannasaPortalBackend } from "./api-handler.js";
import { renderSannasaPortalHtml } from "./portal.js";

export function createPortalServer(backend = new SannasaPortalBackend()): {
  server: Server;
  backend: SannasaPortalBackend;
} {
  const server = createServer(async (req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
      return;
    }

    const handledApi = await handlePortalApiRequest(backend, req, res);
    if (handledApi) return;

    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(renderSannasaPortalHtml());
  });

  return { server, backend };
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
