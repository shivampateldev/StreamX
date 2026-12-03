import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { Users, TrendingUp, Clock, AlertCircle } from 'lucide-react';
import type { StreamMetric } from '@streamx/shared';
import { AppLayout } from '@/layouts/AppLayout';
import { getBroadcastData, getMetricsData } from '@/services/productData';
import { useAuth } from '@/features/auth/AuthContext';

export function AnalyticsPage() {
  const { broadcastId = 'demo-live-01' } = useParams();
  const { token } = useAuth();
  const [broadcastTitle, setBroadcastTitle] = useState<string | undefined>();
  const [metrics, setMetrics] = useState<StreamMetric[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(false);
    getBroadcastData(broadcastId, token).then((item) => { if (active) setBroadcastTitle(item?.title); }).catch(() => {});
    getMetricsData(broadcastId, token)
      .then((result) => { if (active) setMetrics(result); })
      .catch(() => { if (active) setLoadError(true); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [broadcastId, token]);

  const latest = metrics[metrics.length - 1];
  const hasLiveData = Boolean(latest && latest.origin !== 'mock');
  const peak = metrics.reduce((acc, m) => Math.max(acc, m.peakViewers), 0);
  const errorsKnown = metrics.length > 0 && metrics.every((metric) => metric.playbackErrors !== null);
  const totalErrors = metrics.reduce((acc, m) => acc + (m.playbackErrors ?? 0), 0);

  return (
    <AppLayout>
      <div className="max-w-7xl mx-auto px-4 lg:px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-white">Broadcast Analytics</h1>
            <p className="text-sm text-slate-400 mt-1">
              {broadcastTitle ?? broadcastId} •{' '}
              <span className="text-stone-500">
                {loadError ? 'Metrics unavailable' : hasLiveData ? 'Live metrics' : 'No live metrics'}
              </span>
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { label: 'Concurrent Viewers', value: hasLiveData ? latest?.concurrentViewers : '—', icon: Users },
            { label: 'Peak Viewers', value: hasLiveData ? peak : '—', icon: TrendingUp },
            { label: 'Avg Watch Duration', value: '—', icon: Clock },
            { label: 'Playback Errors', value: hasLiveData && errorsKnown ? totalErrors : '—', icon: AlertCircle },
          ].map((stat) => {
            const Icon = stat.icon;
            return (
              <div
                key={stat.label}
                className="rounded-xl border border-slate-800 bg-[#0e131d] p-5"
              >
                <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
                  <span>{stat.label}</span>
                  <Icon className="h-4 w-4 text-blue-400" />
                </div>
                <div className="text-2xl font-bold text-white">{stat.value}</div>
              </div>
            );
          })}
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0e131d] p-6">
          <h2 className="text-sm font-semibold text-white mb-4">
            Concurrent Viewers Over Time
          </h2>
          {loading ? <div className="h-72 flex items-center justify-center text-sm text-slate-400">Loading metrics…</div> : loadError ? <div className="h-72 flex items-center justify-center text-sm text-slate-400">Metrics could not be loaded. Check the analytics API connection.</div> : !hasLiveData ? <div className="h-72 flex items-center justify-center text-sm text-slate-400">No live audience data is available for this broadcast yet.</div> : <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={metrics}>
                <defs>
                  <linearGradient id="viewerGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#78886d" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#78886d" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e4e3dc" />
                <XAxis
                  dataKey="timestamp"
                  tickFormatter={(v) => new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  stroke="#888b81"
                  fontSize={11}
                />
                <YAxis stroke="#888b81" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--surface)',
                    borderColor: 'var(--line)',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="concurrentViewers"
                  stroke="#78886d"
                  strokeWidth={2}
                  fill="url(#viewerGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>}
        </div>
      </div>
    </AppLayout>
  );
}
