const PAGES = "karaoke-page-";
const SONGS = "karaoke-song-";
const HERE = PAGES + PAGE.version;
const { scope } = self.registration;
const addressOf = (path) => new URL(path, scope).href;

const hexOf = async (bytes) => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");

async function store(cache, path, digest) {
  const answer = await fetch(addressOf(path), { cache: "no-cache" });
  if (!answer.ok) throw new Error(`${path}: ${answer.status}`);
  const found = await hexOf(await answer.clone().arrayBuffer());
  if (found !== digest) throw new Error(`${path} belongs to another version`);
  await cache.put(addressOf(path), answer);
}

self.addEventListener("install", (event) => {
  const install = async () => {
    const cache = await caches.open(HERE);
    try {
      await Promise.all(Object.entries(PAGE.files).map(([path, digest]) => store(cache, path, digest)));
      console.info("dewidebug stored version", PAGE.version);
    } catch (error) {
      await caches.delete(HERE);
      console.info("dewidebug version not stored", error.message);
      throw error;
    }
  };
  event.waitUntil(install());
});

self.addEventListener("activate", (event) => {
  const tidy = async () => {
    for (const name of await caches.keys()) if (name.startsWith(PAGES) && name !== HERE) await caches.delete(name);
    await self.clients.claim();
  };
  event.waitUntil(tidy());
});

self.addEventListener("message", (event) => {
  if (event.data === "take over") self.skipWaiting();
});

async function fromPage(request, path) {
  const cache = await caches.open(HERE);
  return (await cache.match(addressOf(path))) ?? fetch(request);
}

async function fromSaved(request) {
  for (const name of await caches.keys()) {
    if (!name.startsWith(SONGS)) continue;
    const answer = await caches.match(request.url, { cacheName: name });
    if (answer) return answer;
  }
  return fetch(request);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || !request.url.startsWith(scope)) return;
  const path = decodeURIComponent(request.url.slice(scope.length).replace(/[?#].*$/, ""));
  if (path === "" || path === "index.html") event.respondWith(fromPage(request, "index.html"));
  else if (path in PAGE.files) event.respondWith(fromPage(request, path));
  else if (/^songs\/[^/]+\/[0-9a-f]+\/(audio|pictures)\//.test(path)) event.respondWith(fromSaved(request));
});
