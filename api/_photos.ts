// Where photos from the phone wait until the computer uses them.
// With Vercel Blob set up (BLOB_READ_WRITE_TOKEN), they are private blobs the server can read back,
// so the computer can show them and cut diagrams out of them. Without it, they go to the owner's
// Anthropic file storage, which Claude can read but which can't be downloaded again (no diagrams).
import Anthropic, { toFile } from '@anthropic-ai/sdk';
import { del, get, list, put } from '@vercel/blob';

export interface StoredPhoto { id: string; sid: string; kind: 'chapter' | 'paper'; media_type: string; created_at: string }

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };
const MIME: Record<string, string> = Object.fromEntries(Object.entries(EXT).map(([m, e]) => [e, m]));
// a token, or (newer Vercel connections) a store id used with Vercel's built-in sign-in (OIDC)
export const blobReady = () => !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
export const isBlobId = (id: string) => id.startsWith('blob:');

export async function savePhoto(sid: string, kind: 'chapter' | 'paper', media: string, bytes: Buffer): Promise<string> {
  const ext = EXT[media];
  const name = `snap/${sid}/${kind}-${Date.now()}.${ext}`;
  if (blobReady()) {
    // a store is created as private or public; private is preferred, public works too (random, unlisted URL)
    for (const access of ['private', 'public'] as const) {
      try {
        const b = await put(name, bytes, { access, contentType: media, addRandomSuffix: true });
        return `blob:${b.pathname}`;
      } catch (e) { console.error(`Blob upload (${access}) failed:`, (e as Error).message); }
    }
    // if Blob isn't working, keep the photo in Anthropic file storage so uploading never breaks
  }
  const f = await new Anthropic().files.upload({ file: await toFile(bytes, `lul-${sid}-${kind}-${Date.now()}.${ext}`, { type: media }), expires_in_seconds: 86400 });
  return f.id;
}

/** Photos for one pairing (sid), or for every pairing in the last day. */
export async function listPhotos(sid?: string): Promise<StoredPhoto[]> {
  const out: StoredPhoto[] = [];
  if (blobReady()) {
    try {
    let cursor: string | undefined;
    do {
      const page = await list({ prefix: sid ? `snap/${sid}/` : 'snap/', cursor, limit: 1000 });
      for (const b of page.blobs) {
        const m = /^snap\/([0-9a-f]{24})\/(chapter|paper)-\d+(?:-[^.]+)?\.(\w+)$/.exec(b.pathname);
        if (!m || Date.now() - new Date(b.uploadedAt).getTime() > 86400_000) continue;
        out.push({ id: `blob:${b.pathname}`, sid: m[1], kind: m[2] as StoredPhoto['kind'], media_type: MIME[m[3]] ?? 'image/jpeg', created_at: new Date(b.uploadedAt).toISOString() });
      }
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    } catch (e) { console.error('Blob list failed:', (e as Error).message); }
  }
  {
    let seen = 0;
    for await (const f of new Anthropic().files.list({ limit: 100 })) {
      if (++seen > 1000) break;
      const m = /^lul-([0-9a-f]{24})-(chapter|paper)-/.exec(f.filename);
      if (!m || (sid && m[1] !== sid)) continue;
      out.push({ id: f.id, sid: m[1], kind: m[2] as StoredPhoto['kind'], media_type: f.mime_type, created_at: f.created_at });
    }
  }
  return out.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
}

export async function removePhotos(ids: string[]): Promise<void> {
  const blobs = ids.filter(isBlobId).map((id) => id.slice(5));
  if (blobs.length && blobReady()) await del(blobs).catch(() => undefined);
  const files = ids.filter((id) => !isBlobId(id));
  if (files.length) { const c = new Anthropic(); await Promise.all(files.map((id) => c.files.delete(id).catch(() => undefined))); }
}

/** The bytes of a stored photo (Blob only), base64-encoded. */
export async function readPhoto(id: string): Promise<{ media_type: string; data: string }> {
  if (!isBlobId(id) || !blobReady()) throw Object.assign(new Error('This photo cannot be read back'), { status: 400 });
  const path = id.slice(5);
  const res = (await get(path, { access: 'private' }).catch(() => null)) ?? (await get(path, { access: 'public' }));
  if (!res?.stream) throw Object.assign(new Error('Photo not found'), { status: 404 });
  const buf = Buffer.from(await new Response(res.stream).arrayBuffer());
  return { media_type: res.blob.contentType || MIME[path.split('.').pop() ?? ''] || 'image/jpeg', data: buf.toString('base64') };
}
