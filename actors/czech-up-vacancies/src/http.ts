import { Readable } from "node:stream";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { createGunzip } from "node:zlib";
import { CODEBOOK_BASE } from "./codebooks.js";
import { FEED_URL, USER_AGENT } from "./mpsv.js";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string,
  ) {
    super(`HTTP ${status} from ${url}`);
  }
}

const RETRIES = 3;

async function get(url: string, signal?: AbortSignal): Promise<Response> {
  let last: unknown;
  for (let attempt = 1; attempt <= RETRIES; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "user-agent": USER_AGENT },
        signal,
      });
      if (res.ok) return res;
      last = new HttpError(res.status, url);
      if (res.status < 500 && res.status !== 429) throw last;
    } catch (e) {
      if (signal?.aborted || e instanceof HttpError) throw e;
      last = e;
    }
    await new Promise((r) => setTimeout(r, 2000 * attempt));
  }
  throw last;
}

/** robots.txt allows `path` for `*` (simple Disallow prefix rules). */
export function robotsAllows(robots: string, path: string): boolean {
  let applies = false;
  let inAgents = false;
  const disallow: string[] = [];
  for (const raw of robots.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const val = m[2]!.trim();
    if (key === "user-agent") {
      if (!inAgents) applies = false;
      inAgents = true;
      if (val === "*" || /czech-up-vacancies/i.test(val)) applies = true;
    } else {
      inAgents = false;
      if (applies && key === "disallow" && val) disallow.push(val);
    }
  }
  return !disallow.some((d) => path.startsWith(d));
}

export async function checkRobots(): Promise<boolean> {
  const res = await fetch("https://data.mpsv.cz/robots.txt", {
    headers: { "user-agent": USER_AGENT },
  });
  if (res.status >= 400 && res.status < 500) return true;
  if (!res.ok)
    throw new HttpError(res.status, "https://data.mpsv.cz/robots.txt");
  const text = await res.text();
  return (
    robotsAllows(text, new URL(FEED_URL).pathname) &&
    robotsAllows(text, new URL(CODEBOOK_BASE).pathname + "/")
  );
}

export async function fetchCodebook(name: string): Promise<unknown> {
  return (await get(`${CODEBOOK_BASE}/${name}.json`)).json();
}

/** Streams the gunzipped feed as text chunks; stops downloading on break. */
export async function* streamFeed(stats?: {
  bytes: number;
}): AsyncGenerator<string> {
  const ac = new AbortController();
  const res = await get(FEED_URL, ac.signal);
  if (!res.body) throw new Error(`Empty body from ${FEED_URL}`);
  const raw = Readable.fromWeb(res.body as WebReadableStream<Uint8Array>);
  if (stats)
    raw.on("data", (b: Buffer) => {
      stats.bytes += b.length;
    });
  let text: Readable = raw;
  try {
    text = await gunzipIfNeeded(raw);
    const decoder = new TextDecoder("utf-8");
    for await (const b of text as AsyncIterable<Buffer>)
      yield decoder.decode(b, { stream: true });
    const tail = decoder.decode();
    if (tail) yield tail;
  } finally {
    ac.abort();
    raw.destroy();
    text.destroy();
  }
}

/**
 * Gunzips the stream if it starts with the gzip magic bytes (fetch may
 * already have decoded a `Content-Encoding: gzip` response).
 */
export async function gunzipIfNeeded(src: Readable): Promise<Readable> {
  const it = (src as AsyncIterable<Buffer>)[Symbol.asyncIterator]();
  const first = await it.next();
  async function* bytes(): AsyncGenerator<Buffer> {
    if (first.done) return;
    yield first.value;
    for (;;) {
      const n = await it.next();
      if (n.done) return;
      yield n.value;
    }
  }
  const all = Readable.from(bytes(), { objectMode: false });
  const head = first.done ? undefined : first.value;
  if (!(head && head[0] === 0x1f && head[1] === 0x8b)) return all;
  const gunzip = createGunzip();
  all.on("error", (e) => gunzip.destroy(e));
  gunzip.on("close", () => all.destroy());
  return all.pipe(gunzip);
}
