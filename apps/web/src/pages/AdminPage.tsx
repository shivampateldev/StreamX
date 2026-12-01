import { AppLayout } from '@/layouts/AppLayout';
import { listBroadcasts } from '@/services/broadcastStore';

export function AdminPage() {
  const broadcasts = listBroadcasts();
  return (
    <AppLayout>
      <div className="max-w-6xl mx-auto px-4 lg:px-6 py-8 space-y-6">
        <h1 className="text-2xl font-bold text-white">System Administration</h1>
        <div className="rounded-xl border border-slate-800 bg-[#0e131d] overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#0b0f17] text-slate-400 border-b border-slate-800">
              <tr>
                <th className="px-4 py-3">Broadcast ID</th>
                <th className="px-4 py-3">Title</th>
                <th className="px-4 py-3">Host</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {broadcasts.map((b) => (
                <tr key={b.broadcastId}>
                  <td className="px-4 py-3 font-mono text-slate-300">{b.broadcastId}</td>
                  <td className="px-4 py-3 text-white">{b.title}</td>
                  <td className="px-4 py-3 text-slate-400">{b.hostName ?? b.hostId}</td>
                  <td className="px-4 py-3 text-blue-300">{b.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </AppLayout>
  );
}
