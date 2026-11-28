import { describe, expect, it } from 'vitest';
import { newSnapToken, snapSession } from '../../api/_lib';

describe('phone pairing links', () => {
  process.env.SNAP_SECRET = 'test-secret';
  it('accepts its own fresh token', () => {
    const { token, sid } = newSnapToken();
    expect(snapSession(token)).toBe(sid);
  });
  it('rejects tampered, expired and malformed tokens', () => {
    const { token } = newSnapToken();
    const [sid, exp, mac] = token.split('.');
    expect(() => snapSession(`${'0'.repeat(24)}.${exp}.${mac}`)).toThrow(/not valid/);
    expect(() => snapSession(`${sid}.${Number(exp) + 1}.${mac}`)).toThrow(/not valid/);
    expect(() => snapSession(newSnapToken(-1).token)).toThrow(/expired/);
    expect(() => snapSession('nonsense')).toThrow(/not valid/);
    expect(() => snapSession(undefined)).toThrow(/not valid/);
  });
});
