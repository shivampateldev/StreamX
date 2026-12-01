import React, { createContext, useContext, useState } from 'react';
import type { User, UserRole } from '@streamx/shared';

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
  const [user, setUser] = useState<User | null>(() => loadStoredUser());
  const [token, setToken] = useState<string | null>(() =>
    loadStoredUser() ? 'mock-jwt-token' : null
  );

  const login = async (
    email: string,
    _password: string,
    role: UserRole = 'broadcaster'
  ) => {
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
