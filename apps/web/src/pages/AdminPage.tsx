import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { Broadcast } from '@streamx/shared';
import { AppLayout } from '@/layouts/AppLayout';
import { useAuth } from '@/features/auth/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { listBroadcasts } from '@/services/broadcastStore';
import { adminEndBroadcastRemote, adminListBroadcastsRemote } from '@/services/apiClient';
import { isAwsMode } from '@/services/productData';

/** Every broadcast in the deployment. The API allows this only for the Cognito "admins" group. */
export function AdminPage() {
  const { token } = useAuth();
  const { pushToast } = useToast();
  const [broadcasts, setBroadcasts] = useState<Broadcast[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [endingId, setEndingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setBroadcasts(isAwsMode ? await adminListBroadcastsRemote(token) : listBroadcasts());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Broadcasts could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { void load(); }, [load]);

  const endBroadcast = async (broadcast: Broadcast) => {
    if (!window.confirm(`End "${broadcast.title}" for everyone watching?`)) return;
    setEndingId(broadcast.broadcastId);
    try {
      await adminEndBroadcastRemote(broadcast.broadcastId, token);
      setBroadcasts((current) => current.map((item) => (item.broadcastId === broadcast.broadcastId ? { ...item, status: 'ENDED' } : item)));
      pushToast('Broadcast ended', 'success');
    } catch (cause) {
      pushToast(cause instanceof Error ? cause.message : 'The broadcast could not be ended.', 'error');
    } finally {
      setEndingId(null);
    }
  };

  const live = broadcasts.filter((b) => b.status === 'LIVE' || b.status === 'INTERRUPTED').length;

  return (
    <AppLayout>
      <div className="max-w-6xl mx-auto px-4 lg:px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-white">System Administration</h1>
            <p className="text-sm text-slate-400 mt-1">
              {loading ? 'Loading…' : `${broadcasts.length} broadcasts · ${live} live or interrupted`}
              {!isAwsMode && ' · local preview data'}
            </p>
          </div>
          <button onClick={() => void load()} className="rounded-lg border border-slate-700 hover:bg-slate-800 px-3 py-1.5 text-xs text-slate-200">Refresh</button>
        </div>
        {error && <p className="rounded-lg border border-rose-700/50 bg-rose-950/30 px-4 py-3 text-sm text-rose-200" role="alert">{error}</p>}
        <div className="rounded-xl border border-slate-800 bg-[#0e131d] overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#0b0f17] text-slate-400 border-b border-slate-800">
              <tr>
                <th className="px-4 py-3">Broadcast</th>
                <th className="px-4 py-3">Host</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {!loading && broadcasts.length === 0 && (
                <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">No broadcasts yet.</td></tr>
              )}
              {broadcasts.map((b) => (
                <tr key={b.broadcastId}>
                  <td className="px-4 py-3">
                    <Link to={`/watch/${b.broadcastId}`} className="text-white hover:underline">{b.title}</Link>
                    <div className="font-mono text-[11px] text-slate-500">{b.broadcastId}</div>
                  </td>
                  <td className="px-4 py-3 text-slate-400">{b.hostName ?? b.hostId ?? '—'}</td>
                  <td className="px-4 py-3 text-blue-300">{b.status}</td>
                  <td className="px-4 py-3 text-slate-400">{new Date(b.createdAt).toLocaleString()}</td>
                  <td className="px-4 py-3 text-right">
                    {isAwsMode && (b.status === 'LIVE' || b.status === 'INTERRUPTED') && (
                      <button onClick={() => void endBroadcast(b)} disabled={endingId === b.broadcastId} className="rounded-md border border-rose-500/50 px-2.5 py-1 text-rose-300 hover:bg-rose-950/50 disabled:opacity-50">
                        End
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AppLayout>
  );
}
