import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { User, UserRole } from '@streamx/shared';
import { authMode, clearCognitoSession, cognitoLogoutUrl, restoreCognitoSession, revokeCognitoRefreshToken } from '@/services/authTokens';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

interface AuthContextValue {
  user: User | null;
  token: string | null;
  status: AuthStatus;
  login: (email: string, password: string) => Promise<void>;
  register: (name: string, email: string, password: string, role: UserRole) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');

  useEffect(() => {
    let active = true;
    let restored = false;
    const invalidate = () => {
      setUser(null);
      setToken(null);
      setStatus('unauthenticated');
    };
    window.addEventListener('streamx:auth-invalid', invalidate);
    const restore = async () => {
      try {
        localStorage.removeItem('streamx_auth_user');
        if (authMode === 'cognito') {
          const session = await restoreCognitoSession();
          if (active) {
            setUser(session?.user ?? null);
            setToken(session?.token ?? null);
          }
          restored = Boolean(session);
        } else if (import.meta.env.DEV && authMode === 'development') {
          const { restoreDevelopmentSession } = await import('@/services/developmentAuth');
          const sessionUser = restoreDevelopmentSession();
          if (active) setUser(sessionUser);
          restored = Boolean(sessionUser);
        } else {
          clearCognitoSession();
          sessionStorage.removeItem('streamx_development_session');
          if (active) setUser(null);
        }
      } catch {
        clearCognitoSession();
        if (active) { setUser(null); setToken(null); }
      } finally {
        if (active) setStatus(restored ? 'authenticated' : 'unauthenticated');
      }
    };
    void restore();
    return () => { active = false; window.removeEventListener('streamx:auth-invalid', invalidate); };
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    if (authMode === 'cognito') throw new Error('Use the secure Cognito sign-in button.');
    if (!import.meta.env.DEV || authMode !== 'development') throw new Error('Sign-in is unavailable because Cognito is not configured.');
    const { loginDevelopmentAccount } = await import('@/services/developmentAuth');
    const nextUser = await loginDevelopmentAccount(email, password);
    setUser(nextUser);
    setToken(null);
    setStatus('authenticated');
  }, []);

  const register = useCallback(async (name: string, email: string, password: string, role: UserRole) => {
    if (authMode === 'cognito') throw new Error('Use the secure Cognito sign-up button.');
    if (!import.meta.env.DEV || authMode !== 'development') throw new Error('Sign-up is unavailable because Cognito is not configured.');
    const { registerDevelopmentAccount } = await import('@/services/developmentAuth');
    const nextUser = await registerDevelopmentAccount(name, email, password, role);
    setUser(nextUser);
    setToken(null);
    setStatus('authenticated');
  }, []);

  const logout = useCallback(() => {
    const shouldRedirectToCognito = authMode === 'cognito';
    const logoutUrl = shouldRedirectToCognito ? cognitoLogoutUrl() : `${window.location.origin}/login`;
    if (shouldRedirectToCognito) void revokeCognitoRefreshToken().catch(() => undefined);
    clearCognitoSession();
    sessionStorage.removeItem('streamx_development_session');
    setUser(null);
    setToken(null);
    setStatus('unauthenticated');
    if (shouldRedirectToCognito) window.location.assign(logoutUrl);
  }, []);

  const value = useMemo(() => ({ user, token, status, login, register, logout }), [user, token, status, login, register, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
