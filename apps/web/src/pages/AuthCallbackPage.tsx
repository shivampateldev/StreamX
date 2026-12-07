import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { clearCognitoSession, completeCognitoSignIn, takeReturnPath } from '@/services/authTokens';

export function AuthCallbackPage() {
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    const state = params.get('state');
    const providerError = params.get('error_description') ?? params.get('error');
    if (providerError) { clearCognitoSession(); setError(providerError); }
    else if (!code) { clearCognitoSession(); setError('The sign-in response did not include a code.'); }
    else completeCognitoSignIn(code, state).then(() => { if (active) window.location.replace(takeReturnPath()); }).catch((e: unknown) => { if (active) setError(e instanceof Error ? e.message : 'Sign-in could not be completed.'); });
    return () => { active = false; };
  }, []);
  return <main className="min-h-screen flex items-center justify-center px-5" style={{ background: 'var(--page)', color: 'var(--ink)' }}><div className="max-w-md w-full rounded-2xl border p-7 text-center" style={{ background: 'var(--surface)', borderColor: 'var(--line)' }}><h1 className="text-lg font-semibold">{error ? 'Sign-in needs attention' : 'Completing sign-in…'}</h1><p className="mt-2 text-sm" style={{ color: 'var(--muted)' }}>{error || 'Securely connecting your StreamX account.'}</p>{error && <Link to="/login" className="inline-flex mt-5 rounded-lg px-4 py-2 text-sm font-medium text-white" style={{ background: '#59694f' }}>Return to sign in</Link>}</div></main>;
}
