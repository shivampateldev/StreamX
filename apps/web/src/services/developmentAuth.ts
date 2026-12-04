import type { User, UserRole } from '@streamx/shared';

const USERS_KEY = 'streamx_development_users';
const SESSION_KEY = 'streamx_development_session';
const ITERATIONS = 120_000;

interface DevelopmentAccount {
  user: User;
  salt: string;
  passwordVerifier: string;
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function validateCredentials(email: string, password: string): void {
  if (!email.trim() || !password) throw new Error('Enter your email and password.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email))) throw new Error('Enter a valid email address.');
}

function readAccounts(): DevelopmentAccount[] {
  try {
    const raw = localStorage.getItem(USERS_KEY);
    if (!raw) return [];
    const accounts: unknown = JSON.parse(raw);
    if (!Array.isArray(accounts)) return [];
    return accounts.filter((account): account is DevelopmentAccount => Boolean(
      account && typeof account === 'object'
      && 'user' in account && 'salt' in account && 'passwordVerifier' in account
      && typeof account.salt === 'string' && typeof account.passwordVerifier === 'string'
      && typeof account.user === 'object' && account.user !== null
      && 'email' in account.user && typeof account.user.email === 'string'
      && 'userId' in account.user && typeof account.user.userId === 'string',
    ));
  } catch {
    return [];
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

async function derivePasswordVerifier(password: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const saltBuffer = new ArrayBuffer(salt.byteLength);
  new Uint8Array(saltBuffer).set(salt);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: saltBuffer, iterations: ITERATIONS, hash: 'SHA-256' }, key, 256);
  return toBase64(new Uint8Array(bits));
}

function constantTimeEqual(left: string, right: string): boolean {
  let difference = left.length ^ right.length;
  const maxLength = Math.max(left.length, right.length);
  for (let index = 0; index < maxLength; index += 1) {
    difference |= (left.charCodeAt(index) || 0) ^ (right.charCodeAt(index) || 0);
  }
  return difference === 0;
}

export async function registerDevelopmentAccount(name: string, email: string, password: string, role: UserRole): Promise<User> {
  validateCredentials(email, password);
  if (password.length < 8) throw new Error('Use a password with at least 8 characters.');
  const normalizedEmail = normalizeEmail(email);
  const accounts = readAccounts();
  if (accounts.some((account) => normalizeEmail(account.user.email) === normalizedEmail)) throw new Error('An account with this email already exists.');

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const user: User = {
    userId: `dev_${crypto.randomUUID()}`,
    name: name.trim() || normalizedEmail.split('@')[0],
    email: normalizedEmail,
    role,
    createdAt: new Date().toISOString(),
  };
  const account: DevelopmentAccount = { user, salt: toBase64(salt), passwordVerifier: await derivePasswordVerifier(password, salt) };
  localStorage.setItem(USERS_KEY, JSON.stringify([...accounts, account]));
  sessionStorage.setItem(SESSION_KEY, user.userId);
  return user;
}

export async function loginDevelopmentAccount(email: string, password: string): Promise<User> {
  validateCredentials(email, password);
  const normalizedEmail = normalizeEmail(email);
  const account = readAccounts().find((candidate) => normalizeEmail(candidate.user.email) === normalizedEmail);
  if (!account) throw new Error('Email or password is incorrect.');
  const verifier = await derivePasswordVerifier(password, fromBase64(account.salt));
  if (!constantTimeEqual(verifier, account.passwordVerifier)) throw new Error('Email or password is incorrect.');
  sessionStorage.setItem(SESSION_KEY, account.user.userId);
  return account.user;
}

export function restoreDevelopmentSession(): User | null {
  const userId = sessionStorage.getItem(SESSION_KEY);
  if (!userId) return null;
  const account = readAccounts().find((candidate) => candidate.user.userId === userId);
  if (!account) {
    sessionStorage.removeItem(SESSION_KEY);
    return null;
  }
  return account.user;
}

export function clearDevelopmentSession(): void {
  sessionStorage.removeItem(SESSION_KEY);
}
