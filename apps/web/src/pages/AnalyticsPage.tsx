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
import { analyticsProvider } from '@/services/providers';
import { getBroadcast } from '@/services/broadcastStore';

export function AnalyticsPage() {
  const { broadcastId = 'demo-live-01' } = useParams();
  const broadcast = getBroadcast(broadcastId);
  const [metrics, setMetrics] = useState<StreamMetric[]>([]);

  useEffect(() => {
    analyticsProvider.getMetrics(broadcastId).then(setMetrics).catch(() => {});
  }, [broadcastId]);

  const latest = metrics[metrics.length - 1];
  const peak = metrics.reduce((acc, m) => Math.max(acc, m.peakViewers), 0);
  const totalErrors = metrics.reduce((acc, m) => acc + m.playbackErrors, 0);

  return (
    <AppLayout>
      <div className="max-w-7xl mx-auto px-4 lg:px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-white">Broadcast Analytics</h1>
            <p className="text-sm text-slate-400 mt-1">
              {broadcast?.title ?? broadcastId} •{' '}
              <span className="text-amber-300">
                {latest?.origin === 'mock' ? 'Sample / Mock Metrics' : 'Live AWS Metrics'}
              </span>
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            { label: 'Concurrent Viewers', value: latest?.concurrentViewers ?? 0, icon: Users },
            { label: 'Peak Viewers', value: peak, icon: TrendingUp },
            { label: 'Avg Watch Duration', value: '14m 20s', icon: Clock },
            { label: 'Playback Errors', value: totalErrors, icon: AlertCircle },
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
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={metrics}>
                <defs>
                  <linearGradient id="viewerGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis
                  dataKey="timestamp"
                  tickFormatter={(v) => new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  stroke="#64748b"
                  fontSize={11}
                />
                <YAxis stroke="#64748b" fontSize={11} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0b0f17',
                    borderColor: '#1f293d',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="concurrentViewers"
                  stroke="#3b82f6"
                  strokeWidth={2}
                  fill="url(#viewerGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
