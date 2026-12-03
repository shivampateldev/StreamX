import React, { createContext, useContext, useState } from 'react';
import type { User, UserRole } from '@streamx/shared';
import { beginCognitoSignIn, clearCognitoSession, cognitoEnabled, cognitoLogoutUrl } from '@/services/authTokens';

interface AuthContextValue {
  user: User | null;
  token: string | null;
  login: (email: string, password: string, role?: UserRole) => Promise<void>;
  register: (name: string, email: string, password: string, role: UserRole) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const STORAGE_KEY = 'streamx_auth_user';

function loadStoredUser(): User | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(() => {
    if (cognitoEnabled) {
      const raw = sessionStorage.getItem('streamx_cognito_id');
      if (raw) { try { const p = JSON.parse(atob(raw.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown>; if (typeof p.sub === 'string' && typeof p.email === 'string') return { userId: p.sub, email: p.email, name: typeof p.name === 'string' ? p.name : p.email.split('@')[0], role: 'broadcaster', createdAt: new Date().toISOString() }; } catch { /* expired or invalid client session */ } }
      return null;
    }
    return loadStoredUser();
  });
  const [token, setToken] = useState<string | null>(() => cognitoEnabled ? sessionStorage.getItem('streamx_cognito_access') : loadStoredUser() ? 'mock-jwt-token' : null);

  const login = async (
    email: string,
    _password: string,
    role: UserRole = 'broadcaster'
  ) => {
    if (cognitoEnabled) return beginCognitoSignIn(false);
    const nextUser: User = {
      userId: `usr_${btoa(email).slice(0, 8)}`,
      name: email.split('@')[0] || 'Broadcaster',
      email,
      role,
      createdAt: new Date().toISOString(),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(nextUser));
    setUser(nextUser);
    setToken(`mock-jwt-${nextUser.userId}`);
  };

  const register = async (
    name: string,
    email: string,
    _password: string,
    role: UserRole
  ) => {
    if (cognitoEnabled) return beginCognitoSignIn(true);
    const nextUser: User = {
      userId: `usr_${Date.now().toString(36)}`,
      name,
      email,
      role,
      createdAt: new Date().toISOString(),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(nextUser));
    setUser(nextUser);
    setToken(`mock-jwt-${nextUser.userId}`);
  };

  const logout = () => {
    if (cognitoEnabled) {
      clearCognitoSession();
      setUser(null);
      setToken(null);
      window.location.assign(cognitoLogoutUrl());
      return;
    }
    localStorage.removeItem(STORAGE_KEY);
    setUser(null);
    setToken(null);
  };

  return (
    <AuthContext.Provider value={{ user, token, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
