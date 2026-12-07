import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Plus,
  Radio,
  Copy,
  BarChart3,
  Video,
  Image as ImageIcon,
  Trash2,
} from 'lucide-react';
import type { Broadcast, BroadcastStatus } from '@streamx/shared';
import { validateCreateBroadcast } from '@streamx/validation';
import { AppLayout } from '@/layouts/AppLayout';
import { useAuth } from '@/features/auth/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { createBroadcastData, deleteBroadcastData, listBroadcastsData, isAwsMode } from '@/services/productData';
import { uploadMediaRemote } from '@/services/apiClient';

const STATUS_STYLES: Record<BroadcastStatus, string> = {
  DRAFT: 'bg-slate-800 text-slate-300 border-slate-700',
  READY: 'bg-blue-500/10 text-blue-300 border-blue-500/30',
  LIVE: 'bg-rose-500/15 text-rose-400 border-rose-500/40',
  ENDED: 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30',
  FAILED: 'bg-red-500/15 text-red-400 border-red-500/40',
  INTERRUPTED: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
};

export function DashboardPage() {
  const { user, token } = useAuth();
  const { pushToast } = useToast();
  const [broadcasts, setBroadcasts] = useState<Broadcast[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [thumbnailUrl, setThumbnailUrl] = useState<string | undefined>();
  const [creating, setCreating] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    listBroadcastsData(token).then((items) => { if (active) setBroadcasts(items); }).catch((error: unknown) => { if (active) setLoadError(error instanceof Error ? error.message : 'Could not load broadcasts.'); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [token]);

  const handleThumbnailUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (isAwsMode) {
      try { setThumbnailUrl(await uploadMediaRemote(file, token)); }
      catch (error) { pushToast(error instanceof Error ? error.message : 'Thumbnail upload failed.', 'error'); }
      return;
    }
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
      const created = await createBroadcastData({
        hostId: user?.userId ?? 'usr_local',
        hostName: user?.name ?? 'Local Broadcaster',
        ...validation.data,
      }, token);
      setBroadcasts((current) => [created, ...current.filter((item) => item.broadcastId !== created.broadcastId)]);
      setTitle('');
      setDescription('');
      setThumbnailUrl(undefined);
      setShowCreate(false);
      pushToast(isAwsMode ? 'Broadcast and Amazon IVS channel created.' : 'Local preview broadcast created; no IVS channel was provisioned.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to create broadcast', 'error');
    } finally {
      setCreating(false);
    }
  };

  const copyViewerLink = async (id: string) => {
    const url = `${window.location.origin}/watch/${id}`;
    try {
      await navigator.clipboard.writeText(url);
      pushToast('Viewer link copied to clipboard', 'success');
    } catch {
      pushToast(`Could not copy automatically. Viewer link: ${url}`, 'error');
    }
  };

  const [deletingId, setDeletingId] = useState<string | null>(null);
  const handleDelete = async (bc: Broadcast) => {
    if (!window.confirm(`Delete "${bc.title}"? Its IVS channel, polls and votes are removed permanently.`)) return;
    setDeletingId(bc.broadcastId);
    try {
      await deleteBroadcastData(bc.broadcastId, token);
      setBroadcasts((current) => current.filter((item) => item.broadcastId !== bc.broadcastId));
      pushToast('Broadcast deleted', 'success');
    } catch (error) {
      pushToast(error instanceof Error ? error.message : 'The broadcast could not be deleted.', 'error');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <AppLayout>
      <div className="max-w-7xl mx-auto px-4 lg:px-6 py-8">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
          <div>
            <div className="text-xs uppercase tracking-[.16em] font-semibold text-stone-500 mb-2">Your workspace</div>
            <h1 className="text-3xl font-semibold tracking-tight text-white">Good to see you{user?.name ? `, ${user.name}` : ''}.</h1>
            <p className="text-sm text-slate-400 mt-2">
              Pick up a broadcast or set up your next session.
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

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-8">
          {[
            { label: 'All broadcasts', value: loading ? '…' : broadcasts.length, note: 'In this workspace' },
            { label: 'Live now', value: broadcasts.filter((b) => b.status === 'LIVE').length, note: 'Current sessions' },
            { label: 'Ready to start', value: broadcasts.filter((b) => b.status === 'READY').length, note: 'Prepared sessions' },
          ].map((stat) => <div key={stat.label} className="rounded-xl border border-slate-800 bg-[#0e131d] p-4 flex items-center justify-between"><div><div className="text-xs text-slate-400">{stat.label}</div><div className="text-2xl font-semibold text-white mt-1 tabular-nums">{stat.value}</div><div className="text-[11px] text-slate-500 mt-1">{stat.note}</div></div><span className="w-9 h-9 rounded-xl bg-[#e9ede5] text-[#59694f] flex items-center justify-center"><Radio className="w-4 h-4" /></span></div>)}
        </div>

        {loadError && <div role="alert" className="mb-5 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{loadError}</div>}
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

        {loading ? <div className="rounded-xl border bg-white px-6 py-12 text-center text-sm text-stone-500" style={{ borderColor: 'var(--line)' }}>Loading broadcasts…</div> : broadcasts.length === 0 ? <div className="rounded-2xl border border-dashed border-slate-700 bg-[#0e131d] px-6 py-16 text-center"><Radio className="w-8 h-8 mx-auto text-slate-500" /><h2 className="mt-4 font-semibold text-white">Your first broadcast starts here</h2><p className="mt-2 text-sm text-slate-400">Create a session to open the studio and prepare your sources.</p><button onClick={() => setShowCreate(true)} className="mt-5 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white">Create a broadcast</button></div> : <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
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

                  {bc.status !== 'LIVE' && bc.status !== 'INTERRUPTED' && (
                    <button
                      onClick={() => handleDelete(bc)}
                      disabled={deletingId === bc.broadcastId}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-700 hover:border-rose-500/60 hover:bg-rose-950/40 px-2.5 py-1.5 text-xs text-slate-300 disabled:opacity-50"
                      title="Delete broadcast"
                      aria-label={`Delete ${bc.title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>}
      </div>
    </AppLayout>
  );
}
