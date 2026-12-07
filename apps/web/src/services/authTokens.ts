import type { User } from '@streamx/shared';
import { runtimeConfig } from './runtimeConfig';

export const cognitoConfig = {
  clientId: (import.meta.env.VITE_COGNITO_CLIENT_ID as string | undefined) ?? runtimeConfig.cognitoClientId,
  domain: ((import.meta.env.VITE_COGNITO_DOMAIN as string | undefined) ?? runtimeConfig.cognitoDomain)?.replace(/\/$/, ''),
  region: (import.meta.env.VITE_AWS_REGION as string | undefined) ?? runtimeConfig.awsRegion,
  userPoolId: runtimeConfig.userPoolId,
};

const cognitoConfigured = Boolean(cognitoConfig.clientId && cognitoConfig.domain && cognitoConfig.region && cognitoConfig.userPoolId);
const cognitoPartiallyConfigured = Boolean(cognitoConfig.clientId || cognitoConfig.domain || cognitoConfig.region || cognitoConfig.userPoolId) && !cognitoConfigured;
export const cognitoEnabled = cognitoConfigured;
export type AuthMode = 'cognito' | 'development' | 'unavailable';
export const authMode: AuthMode = cognitoConfigured
  ? 'cognito'
  : import.meta.env.DEV && runtimeConfig.appMode !== 'production' && !cognitoPartiallyConfigured
    ? 'development'
    : 'unavailable';

const REDIRECT_URI = (import.meta.env.VITE_AUTH_CALLBACK_URL as string | undefined) ?? `${window.location.origin}/auth/callback`;
const STORAGE = { access: 'streamx_cognito_access', id: 'streamx_cognito_id', refresh: 'streamx_cognito_refresh', expires: 'streamx_cognito_expires', verifier: 'streamx_pkce_verifier', state: 'streamx_cognito_state' };

function toBase64Url(value: Uint8Array) {
  let binary = '';
  value.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeClaims(token: string): Record<string, unknown> {
  const payload = token.split('.')[1];
  if (!payload) throw new Error('Invalid identity token.');
  const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
  return JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='))) as Record<string, unknown>;
}

function userFromVerifiedTokens(profile: Record<string, unknown>, idToken: string): User {
  const claims = decodeClaims(idToken);
  const expectedIssuer = `https://cognito-idp.${cognitoConfig.region}.amazonaws.com/${cognitoConfig.userPoolId}`;
  if (claims.token_use !== 'id' || claims.aud !== cognitoConfig.clientId || claims.iss !== expectedIssuer || typeof claims.exp !== 'number' || claims.exp <= Math.floor(Date.now() / 1000)) {
    throw new Error('Cognito returned an invalid or expired identity token.');
  }
  if (typeof claims.sub !== 'string' || claims.sub !== profile.sub || typeof profile.email !== 'string' || !profile.email) {
    throw new Error('Cognito could not verify this account identity.');
  }
  return {
    userId: claims.sub,
    email: profile.email,
    name: typeof profile.name === 'string' ? profile.name : profile.email.split('@')[0],
    // Display only: the API checks group membership itself on every admin request.
    role: Array.isArray(claims['cognito:groups']) && (claims['cognito:groups'] as unknown[]).includes('admins') ? 'admin' : 'broadcaster',
    createdAt: typeof claims.auth_time === 'number' ? new Date(claims.auth_time * 1000).toISOString() : new Date().toISOString(),
  };
}

async function readProviderResponse(response: Response) {
  return await response.json().catch(() => ({})) as Record<string, unknown>;
}

async function getVerifiedUser(accessToken: string, idToken: string): Promise<User> {
  const response = await fetch(`${cognitoConfig.domain}/oauth2/userInfo`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  const profile = await readProviderResponse(response);
  if (!response.ok) throw new Error(typeof profile.error_description === 'string' ? profile.error_description : 'Cognito could not verify the active session.');
  return userFromVerifiedTokens(profile, idToken);
}

function saveTokens(tokens: { access_token: string; id_token: string; refresh_token?: string; expires_in?: number }) {
  sessionStorage.setItem(STORAGE.access, tokens.access_token);
  sessionStorage.setItem(STORAGE.id, tokens.id_token);
  if (tokens.refresh_token) sessionStorage.setItem(STORAGE.refresh, tokens.refresh_token);
  sessionStorage.setItem(STORAGE.expires, String(Date.now() + (tokens.expires_in ?? 3600) * 1000));
}

async function refreshTokens(): Promise<string> {
  const refreshToken = sessionStorage.getItem(STORAGE.refresh);
  if (!refreshToken || !cognitoEnabled) throw new Error('Your sign-in expired. Please sign in again.');
  const response = await fetch(`${cognitoConfig.domain}/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', client_id: cognitoConfig.clientId!, refresh_token: refreshToken }),
  });
  const tokens = await readProviderResponse(response);
  if (!response.ok || typeof tokens.access_token !== 'string' || typeof tokens.id_token !== 'string') {
    throw new Error('Your sign-in expired. Please sign in again.');
  }
  await getVerifiedUser(tokens.access_token, tokens.id_token);
  saveTokens({ access_token: tokens.access_token, id_token: tokens.id_token, refresh_token: refreshToken, expires_in: typeof tokens.expires_in === 'number' ? tokens.expires_in : undefined });
  return tokens.access_token;
}

export async function beginCognitoSignIn(signUp = false) {
  if (authMode !== 'cognito') throw new Error('Cognito sign-in is not configured for this environment.');
  clearCognitoSession();
  const bytes = crypto.getRandomValues(new Uint8Array(48));
  const verifier = toBase64Url(bytes);
  const challenge = toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const state = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  sessionStorage.setItem(STORAGE.verifier, verifier);
  sessionStorage.setItem(STORAGE.state, state);
  const url = new URL(`${cognitoConfig.domain}${signUp ? '/signup' : '/oauth2/authorize'}`);
  url.search = new URLSearchParams({ response_type: 'code', client_id: cognitoConfig.clientId!, redirect_uri: REDIRECT_URI, scope: 'openid email profile', code_challenge_method: 'S256', code_challenge: challenge, state }).toString();
  window.location.assign(url.toString());
}

export async function completeCognitoSignIn(code: string, returnedState: string | null): Promise<User> {
  if (authMode !== 'cognito') throw new Error('Cognito sign-in is not configured.');
  const verifier = sessionStorage.getItem(STORAGE.verifier);
  const expectedState = sessionStorage.getItem(STORAGE.state);
  if (!code || !verifier || !expectedState || !returnedState || returnedState !== expectedState) {
    clearCognitoSession();
    throw new Error('Sign-in expired or could not be verified. Return to the login page and try again.');
  }
  try {
    const response = await fetch(`${cognitoConfig.domain}/oauth2/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', client_id: cognitoConfig.clientId!, redirect_uri: REDIRECT_URI, code, code_verifier: verifier }),
    });
    const tokens = await readProviderResponse(response);
    if (!response.ok || typeof tokens.access_token !== 'string' || typeof tokens.id_token !== 'string') {
      throw new Error(typeof tokens.error_description === 'string' ? tokens.error_description : 'Cognito could not complete sign-in.');
    }
    const user = await getVerifiedUser(tokens.access_token, tokens.id_token);
    saveTokens({ access_token: tokens.access_token, id_token: tokens.id_token, refresh_token: typeof tokens.refresh_token === 'string' ? tokens.refresh_token : undefined, expires_in: typeof tokens.expires_in === 'number' ? tokens.expires_in : undefined });
    sessionStorage.removeItem(STORAGE.verifier);
    sessionStorage.removeItem(STORAGE.state);
    return user;
  } catch (error) {
    clearCognitoSession();
    throw error;
  }
}

export async function restoreCognitoSession(): Promise<{ user: User; token: string } | null> {
  if (authMode !== 'cognito') return null;
  const accessToken = sessionStorage.getItem(STORAGE.access);
  if (!accessToken) return null;
  try {
    const expires = Number(sessionStorage.getItem(STORAGE.expires) ?? 0);
    const freshToken = expires > Date.now() + 60_000 ? accessToken : await refreshTokens();
    const idToken = sessionStorage.getItem(STORAGE.id);
    if (!idToken) throw new Error('The saved sign-in is incomplete.');
    const user = await getVerifiedUser(freshToken, idToken);
    return { user, token: freshToken };
  } catch {
    clearCognitoSession();
    return null;
  }
}

export async function freshAccessToken(): Promise<string | null> {
  if (!cognitoEnabled) return null;
  const accessToken = sessionStorage.getItem(STORAGE.access);
  if (!accessToken) return null;
  const expires = Number(sessionStorage.getItem(STORAGE.expires) ?? 0);
  if (expires > Date.now() + 60_000) return accessToken;
  try {
    return await refreshTokens();
  } catch (error) {
    invalidateCognitoSession();
    throw error;
  }
}

export function clearCognitoSession() {
  Object.values(STORAGE).forEach((key) => sessionStorage.removeItem(key));
}

export function invalidateCognitoSession() {
  clearCognitoSession();
  window.dispatchEvent(new Event('streamx:auth-invalid'));
}

export function cognitoLogoutUrl() {
  if (!cognitoEnabled) return `${window.location.origin}/login`;
  const url = new URL(`${cognitoConfig.domain}/logout`);
  url.search = new URLSearchParams({ client_id: cognitoConfig.clientId!, logout_uri: window.location.origin + '/login' }).toString();
  return url.toString();
}

export async function revokeCognitoRefreshToken(): Promise<void> {
  const refreshToken = sessionStorage.getItem(STORAGE.refresh);
  if (!refreshToken || !cognitoEnabled) return;
  await fetch(`${cognitoConfig.domain}/oauth2/revoke`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: refreshToken, client_id: cognitoConfig.clientId! }),
    keepalive: true,
  });
}

const RETURN_PATH_KEY = 'streamx_return_to';

/** Remembers an in-app page (such as a watch page) to return to after signing in. */
export function rememberReturnPath(path: string) {
  if (path.startsWith('/') && !path.startsWith('//')) sessionStorage.setItem(RETURN_PATH_KEY, path);
}

/** The remembered page, once, or the dashboard. Only same-site paths are honoured. */
export function takeReturnPath(): string {
  const path = sessionStorage.getItem(RETURN_PATH_KEY);
  sessionStorage.removeItem(RETURN_PATH_KEY);
  return path && path.startsWith('/') && !path.startsWith('//') ? path : '/dashboard';
}
