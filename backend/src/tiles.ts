import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * Local map tile cache: the panel asks the backend for /tiles/{z}/{x}/{y}.png; a tile is fetched from
 * OpenStreetMap once, kept on disk and then served from the LAN (fast, and offline on stage). Follows the OSM
 * tile policy: an identifying User-Agent, few parallel requests, no bulk prefetch (only tiles someone viewed).
 */

const UPSTREAM = 'https://tile.openstreetmap.org';
const USER_AGENT = 'AltynMinut-demo/1.0 (+https://github.com/rhymezip/altyn-minut; local hackathon demo, TDLU)';
const FRESH_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_PARALLEL = 4;
/** OpenStreetMap answers some refused requests with HTTP 200 and this "Access blocked" picture. */
const BLOCKED_SHA256_PREFIX = '109722facb045999';

export type TileFetch = (url: string, init: RequestInit) => Promise<Response>;

export function parseTilePath(pathname: string): { z: number; x: number; y: number } | undefined {
  const match = /^\/tiles\/(\d{1,2})\/(\d{1,7})\/(\d{1,7})\.png$/.exec(pathname);
  if (!match) return;
  const [z, x, y] = match.slice(1).map(Number);
  const size = 2 ** z;
  if (z > 19 || x >= size || y >= size) return;
  return { z, x, y };
}

export class TileCache {
  private readonly inflight = new Map<string, Promise<Buffer | undefined>>();
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly dir: string, private readonly fetchTile: TileFetch = fetch) {}

  /** Cached tile, fetched on a miss; a stale copy when the network is down; undefined when there is nothing. */
  async get(z: number, x: number, y: number): Promise<Buffer | undefined> {
    const file = join(this.dir, String(z), String(x), `${y}.png`);
    const info = await stat(file).catch(() => undefined);
    if (info && Date.now() - info.mtimeMs < FRESH_MS) return readFile(file);
    const key = `${z}/${x}/${y}`;
    let pending = this.inflight.get(key);
    if (!pending) {
      pending = this.download(key, file).finally(() => this.inflight.delete(key));
      this.inflight.set(key, pending);
    }
    const fresh = await pending;
    if (fresh) return fresh;
    return info ? readFile(file) : undefined;
  }

  private async slot<T>(run: () => Promise<T>): Promise<T> {
    if (this.active >= MAX_PARALLEL) await new Promise<void>(resolve => this.waiting.push(resolve));
    this.active += 1;
    try {
      return await run();
    } finally {
      this.active -= 1;
      this.waiting.shift()?.();
    }
  }

  private download(key: string, file: string): Promise<Buffer | undefined> {
    return this.slot(async () => {
      try {
        const response = await this.fetchTile(`${UPSTREAM}/${key}.png`, {
          headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(8000),
        });
        if (!response.ok || !response.headers.get('content-type')?.startsWith('image/png')) return undefined;
        const body = Buffer.from(await response.arrayBuffer());
        if (createHash('sha256').update(body).digest('hex').startsWith(BLOCKED_SHA256_PREFIX)) return undefined;
        await mkdir(dirname(file), { recursive: true });
        const temporary = `${file}.${process.pid}.tmp`;
        await writeFile(temporary, body);
        await rename(temporary, file);
        return body;
      } catch {
        return undefined;
      }
    });
  }
}
