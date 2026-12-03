import { runtimeConfig } from './runtimeConfig';

export const cognitoConfig = {
  clientId: (import.meta.env.VITE_COGNITO_CLIENT_ID as string | undefined) ?? runtimeConfig.cognitoClientId,
  domain: ((import.meta.env.VITE_COGNITO_DOMAIN as string | undefined) ?? runtimeConfig.cognitoDomain)?.replace(/\/$/, ''),
  region: (import.meta.env.VITE_AWS_REGION as string | undefined) ?? runtimeConfig.awsRegion,
};

export const cognitoEnabled = Boolean(cognitoConfig.clientId && cognitoConfig.domain);
const REDIRECT_URI = (import.meta.env.VITE_AUTH_CALLBACK_URL as string | undefined) ?? `${window.location.origin}/auth/callback`;
const STORAGE = { access: 'streamx_cognito_access', id: 'streamx_cognito_id', refresh: 'streamx_cognito_refresh', expires: 'streamx_cognito_expires' };

function toBase64Url(value: Uint8Array) {
  let binary = '';
  value.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeClaims(token: string): Record<string, unknown> {
  const payload = token.split('.')[1];
  if (!payload) throw new Error('Invalid identity token.');
  return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
}

export function userFromIdToken(token: string) {
  const claims = decodeClaims(token);
  const userId = claims.sub;
  const email = claims.email;
  if (typeof userId !== 'string' || typeof email !== 'string') throw new Error('The sign-in response did not include an account ID and email.');
  return { userId, email, name: typeof claims.name === 'string' ? claims.name : email.split('@')[0], role: 'broadcaster' as const, createdAt: typeof claims.auth_time === 'number' ? new Date(claims.auth_time * 1000).toISOString() : new Date().toISOString() };
}

export async function beginCognitoSignIn(signUp = false) {
  if (!cognitoEnabled) throw new Error('Cognito sign-in is not configured.');
  const bytes = crypto.getRandomValues(new Uint8Array(48));
  const verifier = toBase64Url(bytes);
  const challenge = toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  sessionStorage.setItem('streamx_pkce_verifier', verifier);
  const url = new URL(`${cognitoConfig.domain}${signUp ? '/signup' : '/oauth2/authorize'}`);
  url.search = new URLSearchParams({ response_type: 'code', client_id: cognitoConfig.clientId!, redirect_uri: REDIRECT_URI, scope: 'openid email profile', code_challenge_method: 'S256', code_challenge: challenge }).toString();
  window.location.assign(url.toString());
}

export async function completeCognitoSignIn(code: string) {
  if (!cognitoEnabled) throw new Error('Cognito sign-in is not configured.');
  const verifier = sessionStorage.getItem('streamx_pkce_verifier');
  if (!verifier) throw new Error('Sign-in expired. Return to the login page and try again.');
  const response = await fetch(`${cognitoConfig.domain}/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'authorization_code', client_id: cognitoConfig.clientId!, redirect_uri: REDIRECT_URI, code, code_verifier: verifier }),
  });
  const tokens = await response.json() as { access_token?: string; id_token?: string; refresh_token?: string; expires_in?: number; error_description?: string };
  if (!response.ok || !tokens.access_token || !tokens.id_token) throw new Error(tokens.error_description ?? 'Cognito could not complete sign-in.');
  sessionStorage.removeItem('streamx_pkce_verifier');
  sessionStorage.setItem(STORAGE.access, tokens.access_token);
  sessionStorage.setItem(STORAGE.id, tokens.id_token);
  if (tokens.refresh_token) sessionStorage.setItem(STORAGE.refresh, tokens.refresh_token);
  sessionStorage.setItem(STORAGE.expires, String(Date.now() + (tokens.expires_in ?? 3600) * 1000));
  return userFromIdToken(tokens.id_token);
}

export async function freshAccessToken(): Promise<string | null> {
  const access = sessionStorage.getItem(STORAGE.access);
  const expires = Number(sessionStorage.getItem(STORAGE.expires) ?? 0);
  if (access && expires > Date.now() + 60_000) return access;
  const refresh = sessionStorage.getItem(STORAGE.refresh);
  if (!refresh || !cognitoEnabled) return access;
  const response = await fetch(`${cognitoConfig.domain}/oauth2/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', client_id: cognitoConfig.clientId!, refresh_token: refresh }),
  });
  if (!response.ok) {
    clearCognitoSession();
    throw new Error('Your sign-in expired. Please sign in again.');
  }
  const tokens = await response.json() as { access_token: string; id_token?: string; expires_in?: number };
  sessionStorage.setItem(STORAGE.access, tokens.access_token);
  if (tokens.id_token) sessionStorage.setItem(STORAGE.id, tokens.id_token);
  sessionStorage.setItem(STORAGE.expires, String(Date.now() + (tokens.expires_in ?? 3600) * 1000));
  return tokens.access_token;
}

export function clearCognitoSession() {
  Object.values(STORAGE).forEach((key) => sessionStorage.removeItem(key));
}

export function cognitoLogoutUrl() {
  const url = new URL(`${cognitoConfig.domain}/logout`);
  url.search = new URLSearchParams({ client_id: cognitoConfig.clientId!, logout_uri: window.location.origin + '/login' }).toString();
  return url.toString();
}
