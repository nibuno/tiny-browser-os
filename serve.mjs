// node serve.mjs [port] : serves web/ with a strict Content-Security-Policy and, on purpose, without COOP or COEP.
import http from "node:http"; import fs from "node:fs"; import path from "node:path";
const root = new URL("web/", import.meta.url).pathname, port = Number(process.argv[2] || 8000);
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".wasm": "application/wasm" };
http.createServer((request, response) => {
  const file = path.join(root, path.normalize(decodeURIComponent(new URL(request.url, "http://x").pathname)).replace(/\/$/, "/index.html"));
  if (!file.startsWith(root) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return response.writeHead(404).end();
  response.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'self'; img-src data:; script-src 'self' 'wasm-unsafe-eval'" }).end(fs.readFileSync(file));
}).listen(port, "127.0.0.1", () => console.log(`http://localhost:${port}/`));
