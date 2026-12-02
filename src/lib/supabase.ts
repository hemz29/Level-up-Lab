import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * Tidy the settings as pasted into Vercel: spaces, quotes, a missing https://, or extra parts such as
 * /rest/v1 or a trailing slash. The dashboard link (supabase.com/dashboard/project/<id>) is turned
 * into the project address too.
 */
export function cleanSupabaseUrl(raw?: string): string {
  let u = (raw ?? '').trim().replace(/^['"]+|['"]+$/g, '').trim();
  if (!u) return '';
  const dash = /supabase\.com\/dashboard\/project\/([a-z0-9]+)/i.exec(u);
  if (dash) return `https://${dash[1]}.supabase.co`;
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
  try { const x = new URL(u); return `${x.protocol}//${x.host}`; } catch { return u; }
}
const url = cleanSupabaseUrl(import.meta.env.VITE_SUPABASE_URL);
const key = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim().replace(/^['"]+|['"]+$/g, '').trim();
/** The Supabase address in use (public: it is part of every web page anyway), for troubleshooting. */
export const supabaseAddress = url;

/**
 * Sign-in works with Supabase's default emails: the parent clicks the link in the email (picked up
 * from the address bar here), or types a 6-digit code if the email template includes one.
 * Null when Supabase isn't configured: the app then runs in single-device "local mode" (handy for development). */
export const supabase: SupabaseClient | null = url && key
  ? createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' } })
  : null;

export const cloudEnabled = !!supabase;

export async function authHeader(): Promise<Record<string, string>> {
  if (!supabase) return {};
  const { data } = await supabase.auth.getSession();
  return data.session ? { authorization: `Bearer ${data.session.access_token}` } : {};
}
