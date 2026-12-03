import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Radio } from 'lucide-react';
import { useAuth } from '@/features/auth/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import type { UserRole } from '@streamx/shared';
import { cognitoEnabled } from '@/services/authTokens';

export function LoginPage() {
  const [email, setEmail] = useState('broadcaster@streamx.dev');
  const [password, setPassword] = useState('demo-password');
  const [role, setRole] = useState<UserRole>('broadcaster');
  const { login } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await login(email, password, role);
    pushToast('Signed in to StreamX Studio', 'success');
    navigate('/dashboard');
  };

  return (
    <div className="min-h-screen bg-[#07090e] flex items-center justify-center px-4 relative">
      <div className="absolute top-5 right-5"><ThemeToggle /></div>
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0e131d] p-8 shadow-xl">
        <div className="flex items-center gap-2.5 mb-6">
          <div className="h-9 w-9 rounded-xl bg-[#e8ebe3] flex items-center justify-center">
            <Radio className="h-5 w-5 text-[#59694f]" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-white">Sign in to StreamX</h1>
            <p className="text-xs text-slate-400">Local Mock Auth (Cognito-ready)</p>
          </div>
        </div>

        {cognitoEnabled ? <div className="space-y-4"><p className="text-sm text-slate-400">Continue to StreamX’s secure account sign-in.</p><button type="button" onClick={() => { void login('', ''); }} className="w-full rounded-lg bg-blue-600 hover:bg-blue-500 py-2.5 text-sm font-semibold text-white transition-colors">Continue to sign in</button></div> : <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Email</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#07090e] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#07090e] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Role (Local Dev)</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="w-full rounded-lg border border-slate-700 bg-[#07090e] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
            >
              <option value="broadcaster">Broadcaster</option>
              <option value="viewer">Viewer</option>
              <option value="admin">Administrator</option>
            </select>
          </div>
          <button
            type="submit"
            className="w-full rounded-lg bg-blue-600 hover:bg-blue-500 py-2.5 text-sm font-semibold text-white transition-colors"
          >
            Sign In
          </button>
        </form>}

        <p className="mt-5 text-center text-xs text-slate-400">
          Need an account?{' '}
          <Link to="/register" className="text-blue-400 hover:underline">
            Register
          </Link>
        </p>
      </div>
    </div>
  );
}
