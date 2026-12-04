import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Radio } from 'lucide-react';
import { useAuth } from '@/features/auth/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import type { UserRole } from '@streamx/shared';
import { authMode, beginCognitoSignIn } from '@/services/authTokens';

export function RegisterPage() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('broadcaster');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { register } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await register(name, email, password, role);
      pushToast('Account created successfully', 'success');
      navigate('/dashboard');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Account could not be created.');
    } finally {
      setBusy(false);
    }
  };

  const startCognitoSignUp = () => {
    setError('');
    void beginCognitoSignIn(true).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Sign-up could not be started.'));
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
            <h1 className="text-xl font-bold text-white">Create StreamX Account</h1>
            <p className="text-xs text-slate-400">Broadcaster & Viewer Access</p>
          </div>
        </div>

        {authMode === 'cognito' ? <div className="space-y-4"><p className="text-sm text-slate-400">Create your account through StreamX’s secure account sign-up.</p><button type="button" onClick={startCognitoSignUp} className="w-full rounded-lg bg-blue-600 hover:bg-blue-500 py-2.5 text-sm font-semibold text-white transition-colors">Create account</button></div> : authMode === 'development' ? <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="register-name" className="block text-xs font-medium text-slate-300 mb-1.5">Full Name</label>
            <input
              id="register-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Alex Rivera"
              className="w-full rounded-lg border border-slate-700 bg-[#07090e] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="register-email" className="block text-xs font-medium text-slate-300 mb-1.5">Email</label>
            <input
              id="register-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="alex@streamx.dev"
              className="w-full rounded-lg border border-slate-700 bg-[#07090e] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="register-password" className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
            <input
              id="register-password"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#07090e] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Role</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as UserRole)}
              className="w-full rounded-lg border border-slate-700 bg-[#07090e] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
            >
              <option value="broadcaster">Broadcaster</option>
              <option value="viewer">Viewer</option>
            </select>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-blue-600 hover:bg-blue-500 py-2.5 text-sm font-semibold text-white transition-colors disabled:opacity-60"
          >
            {busy ? 'Creating account…' : 'Create Account'}
          </button>
        </form> : <div className="rounded-lg border border-amber-700/50 bg-amber-950/20 px-4 py-3 text-sm text-amber-100" role="alert">Cognito is not configured. This environment cannot create or restore an authenticated session.</div>}

        {error && <p className="mt-4 text-sm text-rose-300" role="alert">{error}</p>}

        {authMode !== 'unavailable' && <p className="mt-5 text-center text-xs text-slate-400">
          Already have an account?{' '}
          <Link to="/login" className="text-blue-400 hover:underline">
            Sign In
          </Link>
        </p>}
      </div>
    </div>
  );
}
