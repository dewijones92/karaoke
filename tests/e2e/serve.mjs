import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";

const [root = "dist", port = "4173"] = process.argv.slice(2);
const PREFIX = "/karaoke/";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".mp3": "audio/mpeg", ".mp4": "video/mp4", ".woff2": "font/woff2", ".txt": "text/plain" };

createServer(async (request, response) => {
  const path = decodeURIComponent(new URL(request.url, "http://x").pathname);
  const file = path.startsWith(PREFIX) ? normalize(path.slice(PREFIX.length) || "index.html") : null;
  const found = file && !file.startsWith("..") ? await stat(join(root, file)).catch(() => null) : null;
  if (!found?.isFile()) return response.writeHead(404).end("not found");
  const range = /bytes=(\d+)-(\d*)/.exec(request.headers.range ?? "");
  const start = range ? Number(range[1]) : 0;
  const end = range?.[2] ? Math.min(Number(range[2]), found.size - 1) : found.size - 1;
  response.writeHead(range ? 206 : 200, {
    "content-type": TYPES[extname(file)] ?? "application/octet-stream",
    "content-length": end - start + 1,
    "accept-ranges": "bytes",
    ...(range ? { "content-range": `bytes ${start}-${end}/${found.size}` } : {}),
  });
  createReadStream(join(root, file), { start, end }).pipe(response);
}).listen(Number(port), () => console.info(`dewidebug serving ${root} at http://localhost:${port}${PREFIX}`));
