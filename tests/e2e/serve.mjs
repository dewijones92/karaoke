import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { pathToFileURL } from "node:url";

export const PREFIX = "/karaoke/";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".mp3": "audio/mpeg", ".mp4": "video/mp4", ".woff2": "font/woff2", ".txt": "text/plain" };

export const serve = (root, { instead = () => null } = {}) =>
  createServer(async (request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://x").pathname);
    const file = path.startsWith(PREFIX) ? normalize(path.slice(PREFIX.length) || "index.html") : null;
    const type = { "content-type": TYPES[extname(file ?? "")] ?? "application/octet-stream" };
    const other = file && instead(file);
    if (other === false) return response.writeHead(404).end("gone");
    if (other) return response.writeHead(200, type).end(other);
    const found = file && !file.startsWith("..") ? await stat(join(root, file)).catch(() => null) : null;
    if (!found?.isFile()) return response.writeHead(404).end("not found");
    const range = /bytes=(\d+)-(\d*)/.exec(request.headers.range ?? "");
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), found.size - 1) : found.size - 1;
    response.writeHead(range ? 206 : 200, {
      ...type,
      "content-length": end - start + 1,
      "accept-ranges": "bytes",
      ...(range ? { "content-range": `bytes ${start}-${end}/${found.size}` } : {}),
    });
    createReadStream(join(root, file), { start, end }).pipe(response);
  });

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [root = "dist", port = "4173"] = process.argv.slice(2);
  serve(root).listen(Number(port), () => console.info(`dewidebug serving ${root} at http://localhost:${port}${PREFIX}`));
}
