// POST /api/snap: pairs a phone with "Add a chapter" on the computer.
//   start  (computer, signed in) -> a token for the QR code (valid 2 hours)
//   upload (phone, token)        -> stores one photo in the owner's Anthropic file storage (expires in 24 h)
//   list   (computer, token)     -> the photos the phone has sent so far
//   delete (computer, token)     -> removes this pairing's photos (after the chapter is saved, or one photo)
//   recover / purge (computer)   -> finds / removes photos from earlier pairings, e.g. after a page reload
// Nothing is kept by Level-Up Lab itself; the files are deleted once used and expire on their own anyway.
import Anthropic, { toFile } from '@anthropic-ai/sdk';
import { handle, newSnapToken, requireGenerator, snapSession, type Req, type Res } from './_lib.js';

const MAX_PHOTOS = 40;
const TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

interface Body { action?: unknown; token?: unknown; kind?: unknown; media_type?: unknown; data?: unknown; ids?: unknown }
interface SnapFile { id: string; kind: 'chapter' | 'paper'; media_type: string; created_at: string }

/** Phone photos in file storage, for one pairing (sid) or, with no sid, every pairing. */
async function phoneFiles(client: Anthropic, sid?: string): Promise<(SnapFile & { sid: string })[]> {
  const out: (SnapFile & { sid: string })[] = [];
  let seen = 0;
  for await (const f of client.files.list({ limit: 100 })) {
    if (++seen > 1000) break;
    const m = /^lul-([0-9a-f]{24})-(chapter|paper)-/.exec(f.filename);
    if (!m || (sid && m[1] !== sid)) continue;
    out.push({ id: f.id, sid: m[1], kind: m[2] as SnapFile['kind'], media_type: f.mime_type, created_at: f.created_at });
  }
  return out.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
}
const sessionFiles = (client: Anthropic, sid: string) => phoneFiles(client, sid);

export default async function handler(req: Req, res: Res) {
  await handle(res, async () => {
    if (req.method !== 'POST') throw Object.assign(new Error('Method not allowed'), { status: 405 });
    if (!process.env.ANTHROPIC_API_KEY) throw Object.assign(new Error('Add ANTHROPIC_API_KEY in Vercel to switch this on.'), { status: 500 });
    const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) as Body | undefined;
    const client = new Anthropic();

    if (body?.action === 'start') {
      await requireGenerator(req);
      return { token: newSnapToken().token };
    }
    // photos a phone sent under an earlier pairing (e.g. the computer's page was reloaded)
    if (body?.action === 'recover') {
      await requireGenerator(req);
      return { files: await phoneFiles(client) };
    }
    if (body?.action === 'purge') {
      await requireGenerator(req);
      const ids = new Set(Array.isArray(body.ids) ? body.ids.map(String) : []);
      const doomed = (await phoneFiles(client)).filter((f) => ids.has(f.id));
      await Promise.all(doomed.map((f) => client.files.delete(f.id).catch(() => undefined)));
      return { deleted: doomed.length };
    }
    const sid = snapSession(body?.token);

    if (body?.action === 'upload') {
      const media = typeof body.media_type === 'string' ? body.media_type : '';
      const ext = TYPES[media];
      if (!ext || typeof body.data !== 'string' || !body.data) throw Object.assign(new Error('Bad photo'), { status: 400 });
      if ((await sessionFiles(client, sid)).length >= MAX_PHOTOS) throw Object.assign(new Error(`That's ${MAX_PHOTOS} photos already. Make the questions on the computer, then start again.`), { status: 400 });
      const kind = body.kind === 'paper' ? 'paper' : 'chapter';
      const file = await client.files.upload({
        file: await toFile(Buffer.from(body.data, 'base64'), `lul-${sid}-${kind}-${Date.now()}.${ext}`, { type: media }),
        expires_in_seconds: 86400,
      });
      return { id: file.id };
    }
    if (body?.action === 'list') return { files: await sessionFiles(client, sid) };
    if (body?.action === 'delete') {
      const mine = await sessionFiles(client, sid);
      const ids = Array.isArray(body.ids) ? new Set(body.ids.map(String)) : null;
      const doomed = mine.filter((f) => !ids || ids.has(f.id));
      await Promise.all(doomed.map((f) => client.files.delete(f.id).catch(() => undefined)));
      return { deleted: doomed.length };
    }
    throw Object.assign(new Error('Unknown action'), { status: 400 });
  });
}
