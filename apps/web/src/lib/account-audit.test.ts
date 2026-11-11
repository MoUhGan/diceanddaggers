import { describe, expect, it, vi } from 'vitest';
import { actionFor, recordAccountEvent, signInMethod } from './account-audit';

describe('account audit mapping (T1.17)', () => {
  it('maps Better Auth hooks and paths to audit actions', () => {
    expect(actionFor('user.create', '/sign-up/email')).toBe('account.create');
    expect(actionFor('session.create', '/sign-in/email')).toBe('account.sign_in');
    expect(actionFor('session.delete', '/sign-out')).toBe('account.sign_out');
    expect(actionFor('session.delete', '/revoke-sessions')).toBe('account.session_end');
    expect(actionFor('user.update', '/verify-email', { emailVerified: true })).toBe(
      'account.email_verified',
    );
    expect(actionFor('user.update', '/update-user', { emailVerified: true })).toBeNull();
    expect(actionFor('user.update', '/verify-email', { emailVerified: false })).toBeNull();
  });

  it('describes the sign-in method without any personal data', () => {
    expect(signInMethod('/sign-in/email')).toBe('password');
    expect(signInMethod('/sign-up/email')).toBe('sign_up');
    expect(signInMethod('/verify-email')).toBe('email_verification');
    expect(signInMethod(undefined)).toBe('other');
  });

  it('never throws into the auth flow when the database fails', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const db = { query: async () => Promise.reject(new TypeError('boom')) };
    await expect(recordAccountEvent(db, 'u1', 'account.sign_in')).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalledWith('[audit] account event not recorded:', 'TypeError');
    spy.mockRestore();
  });
});
