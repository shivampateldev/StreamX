import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Plus,
  Radio,
  Copy,
  BarChart3,
  Video,
  Square,
  Play,
  Image as ImageIcon,
} from 'lucide-react';
import type { Broadcast, BroadcastStatus } from '@streamx/shared';
import { validateCreateBroadcast } from '@streamx/validation';
import { AppLayout } from '@/layouts/AppLayout';
import { useAuth } from '@/features/auth/AuthContext';
import { useToast } from '@/components/ui/Toast';
import {
  createBroadcast,
  listBroadcasts,
  updateBroadcastStatus,
} from '@/services/broadcastStore';

const STATUS_STYLES: Record<BroadcastStatus, string> = {
  DRAFT: 'bg-slate-800 text-slate-300 border-slate-700',
  READY: 'bg-blue-500/10 text-blue-300 border-blue-500/30',
  LIVE: 'bg-rose-500/15 text-rose-400 border-rose-500/40',
  ENDED: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
  FAILED: 'bg-red-500/15 text-red-400 border-red-500/40',
  INTERRUPTED: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
};

export function DashboardPage() {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const [broadcasts, setBroadcasts] = useState<Broadcast[]>(() => listBroadcasts());
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [thumbnailUrl, setThumbnailUrl] = useState<string | undefined>();
  const [creating, setCreating] = useState(false);

  const handleThumbnailUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => setThumbnailUrl(String(reader.result));
    reader.readAsDataURL(file);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validateCreateBroadcast({ title, description, thumbnailUrl });
    if (!validation.valid || !validation.data) {
      pushToast(validation.errors[0] || 'Invalid broadcast details', 'error');
      return;
    }
    setCreating(true);
    try {
      await createBroadcast({
        hostId: user?.userId ?? 'usr_local',
        hostName: user?.name ?? 'Local Broadcaster',
        ...validation.data,
      });
      setBroadcasts(listBroadcasts());
      setTitle('');
      setDescription('');
      setThumbnailUrl(undefined);
      setShowCreate(false);
      pushToast('Broadcast created and IVS channel provisioned', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to create broadcast', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleStatusChange = (id: string, nextStatus: BroadcastStatus) => {
    try {
      updateBroadcastStatus(id, nextStatus, user?.userId);
      setBroadcasts(listBroadcasts());
      pushToast(`Broadcast marked ${nextStatus}`, 'info');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Action forbidden', 'error');
    }
  };

  const copyViewerLink = (id: string) => {
    const url = `${window.location.origin}/watch/${id}`;
    navigator.clipboard.writeText(url);
    pushToast('Viewer link copied to clipboard', 'success');
  };

  return (
    <AppLayout>
      <div className="max-w-7xl mx-auto px-4 lg:px-6 py-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl font-bold text-white">Broadcaster Dashboard</h1>
            <p className="text-sm text-slate-400 mt-1">
              Manage your live broadcasts, studio sessions, and audience analytics.
            </p>
          </div>
          <button
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-500 px-4 py-2.5 text-sm font-semibold text-white transition-colors"
          >
            <Plus className="h-4 w-4" />
            Create Broadcast
          </button>
        </div>

        {showCreate && (
          <form
            onSubmit={handleCreate}
            className="mb-8 rounded-xl border border-slate-800 bg-[#0e131d] p-6 space-y-4"
          >
            <h2 className="text-base font-semibold text-white">New Broadcast</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Broadcast Title
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Product Launch Keynote"
                  className="w-full rounded-lg border border-slate-700 bg-[#07090e] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Thumbnail (Optional)
                </label>
                <label className="flex items-center gap-2 rounded-lg border border-dashed border-slate-700 bg-[#07090e] px-3 py-2 text-xs text-slate-400 cursor-pointer hover:border-slate-500">
                  <ImageIcon className="h-4 w-4 text-blue-400" />
                  <span>{thumbnailUrl ? 'Thumbnail selected' : 'Upload PNG/JPG thumbnail'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleThumbnailUpload}
                    className="hidden"
                  />
                </label>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Description
              </label>
              <textarea
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe what viewers will see..."
                className="w-full rounded-lg border border-slate-700 bg-[#07090e] px-3 py-2 text-sm text-white focus:border-blue-500 focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating}
                className="rounded-lg bg-blue-600 hover:bg-blue-500 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
              >
                {creating ? 'Provisioning...' : 'Create Broadcast'}
              </button>
            </div>
          </form>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {broadcasts.map((bc) => (
            <div
              key={bc.broadcastId}
              className="rounded-xl border border-slate-800/90 bg-[#0e131d] overflow-hidden flex flex-col"
            >
              <div className="h-36 bg-[#090d16] relative flex items-center justify-center border-b border-slate-800/80">
                {bc.thumbnailUrl ? (
                  <img
                    src={bc.thumbnailUrl}
                    alt={bc.title}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <Radio className="h-10 w-10 text-slate-700" />
                )}
                <span
                  className={`absolute top-3 right-3 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                    STATUS_STYLES[bc.status]
                  }`}
                >
                  {bc.status}
                </span>
              </div>

              <div className="p-5 flex-1 flex flex-col">
                <h3 className="text-base font-semibold text-white line-clamp-1">
                  {bc.title}
                </h3>
                <p className="text-xs text-slate-400 mt-1 line-clamp-2 flex-1">
                  {bc.description || 'No description provided.'}
                </p>

                <div className="mt-4 pt-4 border-t border-slate-800/80 flex flex-wrap items-center gap-2">
                  <Link
                    to={`/studio/${bc.broadcastId}`}
                    className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-500 px-3 py-1.5 text-xs font-medium text-white"
                  >
                    <Video className="h-3.5 w-3.5" />
                    Studio
                  </Link>

                  {bc.status !== 'LIVE' ? (
                    <button
                      onClick={() => handleStatusChange(bc.broadcastId, 'LIVE')}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-700 hover:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200"
                    >
                      <Play className="h-3 w-3 text-emerald-400" />
                      Start
                    </button>
                  ) : (
                    <button
                      onClick={() => handleStatusChange(bc.broadcastId, 'ENDED')}
                      className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-1.5 text-xs text-rose-300"
                    >
                      <Square className="h-3 w-3" />
                      End
                    </button>
                  )}

                  <button
                    onClick={() => copyViewerLink(bc.broadcastId)}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-700 hover:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300"
                    title="Copy Viewer Link"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>

                  <Link
                    to={`/analytics/${bc.broadcastId}`}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-700 hover:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 ml-auto"
                    title="View Analytics"
                  >
                    <BarChart3 className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </AppLayout>
  );
}
