// POST /api/snap: pairs a phone with "Add a chapter" on the computer.
//   start  (computer, signed in) -> a token for the QR code (valid 2 hours)
//   upload (phone, token)        -> stores one photo (see _photos.ts), kept at most a day
//   list   (computer, token)     -> the photos the phone has sent so far
//   get    (computer, token)     -> one photo's bytes, to show it and cut diagrams out of it (Blob only)
//   delete (computer, token)     -> removes this pairing's photos (after saving, or one photo)
//   recover / purge (computer)   -> finds / removes photos from earlier pairings, e.g. after a page reload
import { handle, newSnapToken, requireGenerator, snapSession, type Req, type Res } from './_lib.js';
import { blobReady, listPhotos, readPhoto, removePhotos, savePhoto } from './_photos.js';

const MAX_PHOTOS = 40;
const TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

interface Body { action?: unknown; token?: unknown; kind?: unknown; media_type?: unknown; data?: unknown; ids?: unknown; id?: unknown }

export default async function handler(req: Req, res: Res) {
  await handle(res, async () => {
    if (req.method !== 'POST') throw Object.assign(new Error('Method not allowed'), { status: 405 });
    if (!process.env.ANTHROPIC_API_KEY) throw Object.assign(new Error('Add ANTHROPIC_API_KEY in Vercel to switch this on.'), { status: 500 });
    const body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) as Body | undefined;
    const ids = Array.isArray(body?.ids) ? body.ids.map(String) : null;

    if (body?.action === 'start') {
      await requireGenerator(req);
      return { token: newSnapToken().token, diagrams: blobReady() };
    }
    if (body?.action === 'recover') {
      await requireGenerator(req);
      return { files: await listPhotos() };
    }
    if (body?.action === 'purge') {
      await requireGenerator(req);
      const known = new Set((await listPhotos()).map((f) => f.id));
      await removePhotos((ids ?? []).filter((id) => known.has(id)));
      return { ok: true };
    }

    const sid = snapSession(body?.token);
    if (body?.action === 'upload') {
      const media = typeof body.media_type === 'string' ? body.media_type : '';
      if (!TYPES.includes(media) || typeof body.data !== 'string' || !body.data) throw Object.assign(new Error('Bad photo'), { status: 400 });
      if ((await listPhotos(sid)).length >= MAX_PHOTOS) throw Object.assign(new Error(`That's ${MAX_PHOTOS} photos already. Make the questions on the computer, then start again.`), { status: 400 });
      return { id: await savePhoto(sid, body.kind === 'paper' ? 'paper' : 'chapter', media, Buffer.from(body.data, 'base64')) };
    }
    if (body?.action === 'list') return { files: await listPhotos(sid), diagrams: blobReady() };
    if (body?.action === 'get') {
      const id = String(body.id ?? '');
      if (!(await listPhotos(sid)).some((f) => f.id === id)) {
        // photos adopted from an earlier pairing are read with the computer's own permission
        await requireGenerator(req);
      }
      return await readPhoto(id);
    }
    if (body?.action === 'delete') {
      const mine = await listPhotos(sid);
      await removePhotos(mine.filter((f) => !ids || ids.includes(f.id)).map((f) => f.id));
      return { ok: true };
    }
    throw Object.assign(new Error('Unknown action'), { status: 400 });
  });
}
