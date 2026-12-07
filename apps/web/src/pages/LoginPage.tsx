import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Radio } from 'lucide-react';
import { useAuth } from '@/features/auth/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { authMode, beginCognitoSignIn, takeReturnPath } from '@/services/authTokens';

export function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { login } = useAuth();
  const { pushToast } = useToast();
  const navigate = useNavigate();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      await login(email, password);
      pushToast('Signed in to StreamX Studio', 'success');
      navigate(takeReturnPath());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const startCognitoSignIn = () => {
    setError('');
    void beginCognitoSignIn().catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'Sign-in could not be started.'));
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
            <p className="text-xs text-slate-400">{authMode === 'cognito' ? 'Secure account sign-in' : authMode === 'development' ? 'Development account sign-in' : 'Account sign-in unavailable'}</p>
          </div>
        </div>

        {authMode === 'cognito' ? <div className="space-y-4"><p className="text-sm text-slate-400">Continue to StreamX’s secure account sign-in.</p><button type="button" onClick={startCognitoSignIn} className="w-full rounded-lg bg-blue-600 hover:bg-blue-500 py-2.5 text-sm font-semibold text-white transition-colors">Continue to sign in</button></div> : authMode === 'development' ? <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-xs font-medium text-slate-300 mb-1.5">Email</label>
            <input
              id="login-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#07090e] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="login-password" className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
            <input
              id="login-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#07090e] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-lg bg-blue-600 hover:bg-blue-500 py-2.5 text-sm font-semibold text-white transition-colors disabled:opacity-60"
          >
            {busy ? 'Signing in…' : 'Sign In'}
          </button>
        </form> : <div className="rounded-lg border border-amber-700/50 bg-amber-950/20 px-4 py-3 text-sm text-amber-100" role="alert">Cognito is not configured. This environment cannot create or restore an authenticated session.</div>}

        {error && <p className="mt-4 text-sm text-rose-300" role="alert">{error}</p>}

        {authMode !== 'unavailable' && <p className="mt-5 text-center text-xs text-slate-400">
          Need an account?{' '}
          <Link to="/register" className="text-blue-400 hover:underline">
            Register
          </Link>
        </p>}
      </div>
    </div>
  );
}
