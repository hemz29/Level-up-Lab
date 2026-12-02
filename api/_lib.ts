// Shared helpers for the Vercel functions. Files starting with "_" are not deployed as routes.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';

export interface Req { method?: string; headers: Record<string, string | string[] | undefined>; body?: unknown; query?: Record<string, string | string[]> }
export interface Res { status(code: number): Res; json(body: unknown): void; setHeader(k: string, v: string): void }

let service: SupabaseClient | null = null;

/** The Supabase address as pasted into Vercel, tidied (quotes, spaces, missing https://, extra path). */
function cleanUrl(raw?: string): string {
  let u = (raw ?? '').trim().replace(/^['"]+|['"]+$/g, '').trim();
  if (!u) return '';
  const dash = /supabase\.com\/dashboard\/project\/([a-z0-9]+)/i.exec(u);
  if (dash) return `https://${dash[1]}.supabase.co`;
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  try { const x = new URL(u); return `${x.protocol}//${x.host}`; } catch { return u; }
}

/** Server-only client with the service-role key (bypasses row-level security). Never sent to browsers. */
export function serviceClient(): SupabaseClient {
  const url = cleanUrl(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL);
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim().replace(/^['"]+|['"]+$/g, '');
  if (!url || !key) throw Object.assign(new Error('Accounts are not configured yet'), { status: 500 });
  service ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return service;
}

/** The signed-in parent, verified from their Supabase access token. */
export async function requireUser(req: Req): Promise<User> {
  const h = req.headers.authorization;
  const token = typeof h === 'string' && h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token) throw Object.assign(new Error('Please sign in again'), { status: 401 });
  const { data, error } = await serviceClient().auth.getUser(token);
  if (error || !data.user) throw Object.assign(new Error('Please sign in again'), { status: 401 });
  return data.user;
}

export function isAdminEmail(email?: string): boolean {
  const admins = (process.env.ADMIN_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  return !!email && admins.includes(email.toLowerCase());
}

export async function handle(res: Res, fn: () => Promise<unknown>) {
  res.setHeader('cache-control', 'no-store');
  try {
    res.status(200).json(await fn());
  } catch (e) {
    const err = e as Error & { status?: number };
    res.status(err.status ?? 500).json({ error: err.status ? err.message : 'Something went wrong' });
  }
}

/** Who may make chapters with Claude. With accounts: parents listed in GENERATOR_EMAILS or ADMIN_EMAILS
 *  (checked from their sign-in, nothing to type). Without accounts it is open; the owner's Anthropic
 *  monthly spend limit caps the cost. An optional GENERATOR_PIN in Vercel locks it down further. */
export async function requireGenerator(req: Req): Promise<void> {
  const list = (process.env.GENERATOR_EMAILS ?? '').split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
    const user = await requireUser(req);
    const email = user.email?.toLowerCase() ?? '';
    if (!(list.includes(email) || isAdminEmail(email))) throw Object.assign(new Error('Making chapters is switched off for this account. Add your email to ADMIN_EMAILS or GENERATOR_EMAILS in Vercel.'), { status: 403 });
    return;
  }
  const pin = process.env.GENERATOR_PIN;
  if (pin && req.headers['x-generator-pin'] !== pin) throw Object.assign(new Error('GENERATOR_PIN is set in Vercel. Remove it there (Settings → Environment Variables) to make chapters without a PIN.'), { status: 403 });
}

/* ---------- phone pairing: a short-lived signed token lets a phone add photos without signing in ---------- */

const secret = () => process.env.SNAP_SECRET || createHmac('sha256', 'level-up-lab-snap').update(process.env.ANTHROPIC_API_KEY ?? '').digest('hex');
const sign = (body: string) => createHmac('sha256', secret()).update(body).digest('base64url');

export function newSnapToken(hours = 2): { token: string; sid: string } {
  const sid = randomBytes(12).toString('hex');
  const body = `${sid}.${Date.now() + hours * 3600_000}`;
  return { token: `${body}.${sign(body)}`, sid };
}

/** The pairing id inside a valid, unexpired token (throws otherwise). */
export function snapSession(token: unknown): string {
  const parts = typeof token === 'string' ? token.split('.') : [];
  if (parts.length !== 3) throw Object.assign(new Error('This link is not valid. Scan the QR code again.'), { status: 401 });
  const [sid, exp, mac] = parts;
  const want = Buffer.from(sign(`${sid}.${exp}`));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got) || !/^[0-9a-f]{24}$/.test(sid)) throw Object.assign(new Error('This link is not valid. Scan the QR code again.'), { status: 401 });
  if (Number(exp) < Date.now()) throw Object.assign(new Error('This link has expired. Scan the new QR code on the computer.'), { status: 401 });
  return sid;
}
