import { fetchOk, log } from "./page.js";

const PREFIX = "karaoke-song-";
const DONE = "saved-completely";
const AT_ONCE = 4;
const ROOM = 1.1;

export const canKeep = () => "caches" in window && "serviceWorker" in navigator;
const nameOf = (song) => `${PREFIX}${song.id}-${song.mark}`;

export const olderCopies = async (song) => (await caches.keys()).filter((name) => name.startsWith(`${PREFIX}${song.id}-`) && name !== nameOf(song));

export async function isKept(song) {
  return canKeep() && Boolean(await caches.match(DONE, { cacheName: nameOf(song) }));
}

export const filesOf = (song) => [
  ...Object.values(song.pictures).map((picture) => picture.address),
  ...Object.values(song.tracks).flatMap((stems) => Object.values(stems).flat()),
];

export async function forget(song) {
  for (const name of [nameOf(song), ...(await olderCopies(song))]) await caches.delete(name);
  log("removed the saved copy of", song.id);
}

const isFull = (error) => error.name === "QuotaExceededError";

export async function keep(song, { signal, onProgress }) {
  const { quota = Infinity, usage = 0 } = (await navigator.storage?.estimate?.()) ?? {};
  const cache = await caches.open(nameOf(song));
  const files = filesOf(song);
  const have = new Set((await cache.keys()).map((request) => new URL(request.url).pathname));
  const missing = files.filter((file) => !have.has(new URL(file, document.baseURI).pathname));
  const left = song.bytes * (missing.length / files.length);
  log("saving", song.id, `${missing.length} of ${files.length} files`, `room for ${Math.round((quota - usage) / 1e6)} MB`);
  if (left * ROOM > quota - usage && !have.size) await caches.delete(nameOf(song));
  if (left * ROOM > quota - usage) throw Object.assign(new Error("not enough room"), { full: true });
  navigator.storage?.persist?.().then((yes) => log("storage kept for good:", yes), () => {});
  let done = files.length - missing.length;
  const queue = [...missing];
  const worker = async () => {
    while (queue.length) {
      signal.throwIfAborted();
      const file = queue.shift();
      await cache.put(file, await fetchOk(file, { signal }));
      done += 1;
      onProgress(done / files.length);
    }
  };
  onProgress(done / files.length);
  try {
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    await cache.put(DONE, new Response(new Date().toISOString()));
  } catch (error) {
    queue.length = 0;
    if (isFull(error)) {
      await caches.delete(nameOf(song));
      throw Object.assign(error, { full: true });
    }
    throw error;
  }
  for (const name of await olderCopies(song)) await caches.delete(name);
  log("saved", song.id);
}
