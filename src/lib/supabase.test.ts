import { describe, expect, it } from 'vitest';
import { cleanSupabaseUrl } from './supabase';

describe('tidying the Supabase address from Vercel', () => {
  const want = 'https://mqiqjfnsgkgqmjurklzk.supabase.co';
  it('fixes the common pasting mistakes', () => {
    for (const raw of [want, `${want}/`, ` ${want} `, `"${want}"`, 'mqiqjfnsgkgqmjurklzk.supabase.co', `${want}/rest/v1`, `${want}/rest/v1/`,
      'https://supabase.com/dashboard/project/mqiqjfnsgkgqmjurklzk/integrations/data_api/settings']) {
      expect(cleanSupabaseUrl(raw)).toBe(want);
    }
    expect(cleanSupabaseUrl('')).toBe('');
  });
});
