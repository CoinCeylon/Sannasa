import { createServer } from "node:http";
import { renderSannasaPortalHtml } from "./portal.js";

const PORT = Number(process.env.PORT ?? 3000);

const server = createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: "ok" }));
    return;
  }

  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(renderSannasaPortalHtml());
});

server.listen(PORT, () => {
  console.log(`Sannasa Portal running at http://localhost:${PORT}`);
});
