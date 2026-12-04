import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearDevelopmentSession, loginDevelopmentAccount, registerDevelopmentAccount, restoreDevelopmentSession } from '../apps/web/src/services/developmentAuth';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, String(value)); },
    removeItem: (key: string) => { values.delete(key); },
    clear: () => values.clear(),
  };
}

describe('development-only account authentication', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', memoryStorage());
    vi.stubGlobal('sessionStorage', memoryStorage());
  });

  it('registers an account and authenticates only the matching email and password', async () => {
    const password = `test-${crypto.randomUUID()}-Password!`;
    const user = await registerDevelopmentAccount('Local User', 'Local.User@example.test', password, 'broadcaster');

    expect(user.email).toBe('local.user@example.test');
    expect(await loginDevelopmentAccount('LOCAL.USER@example.test', password)).toEqual(user);
    expect(restoreDevelopmentSession()).toEqual(user);
    expect(localStorage.getItem('streamx_development_users')).not.toContain(password);
  });

  it('rejects unknown email, wrong password, empty credentials, malformed email and duplicate accounts', async () => {
    const password = `test-${crypto.randomUUID()}-Password!`;
    await registerDevelopmentAccount('Local User', 'valid@example.test', password, 'broadcaster');
    clearDevelopmentSession();

    await expect(loginDevelopmentAccount('unknown@example.test', password)).rejects.toThrow('Email or password is incorrect.');
    await expect(loginDevelopmentAccount('valid@example.test', 'incorrect-password')).rejects.toThrow('Email or password is incorrect.');
    await expect(loginDevelopmentAccount('', '')).rejects.toThrow('Enter your email and password.');
    await expect(loginDevelopmentAccount('not-an-email', password)).rejects.toThrow('Enter a valid email address.');
    await expect(registerDevelopmentAccount('Other User', 'valid@example.test', password, 'viewer')).rejects.toThrow('already exists');
    expect(restoreDevelopmentSession()).toBeNull();
  });

  it('clears the local development session on logout', async () => {
    const password = `test-${crypto.randomUUID()}-Password!`;
    await registerDevelopmentAccount('Local User', 'valid@example.test', password, 'broadcaster');
    clearDevelopmentSession();
    expect(restoreDevelopmentSession()).toBeNull();
  });
});
