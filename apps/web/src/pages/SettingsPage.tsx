import { AppLayout } from '@/layouts/AppLayout';
import {
  APP_MODE,
  TRANSCRIBE_ENABLED,
  VIDEO_PROVIDER_MODE,
} from '@/services/providers';

export function SettingsPage() {
  return (
    <AppLayout>
      <div className="max-w-3xl mx-auto px-4 lg:px-6 py-8 space-y-6">
        <h1 className="text-2xl font-bold text-white">Studio Settings</h1>
        <div className="rounded-xl border border-slate-800 bg-[#0e131d] p-6 space-y-4 text-sm">
          <div className="flex justify-between py-2 border-b border-slate-800">
            <span className="text-slate-400">Application Mode</span>
            <span className="font-mono text-white">{APP_MODE}</span>
          </div>
          <div className="flex justify-between py-2 border-b border-slate-800">
            <span className="text-slate-400">Video Provider</span>
            <span className="font-mono text-white">{VIDEO_PROVIDER_MODE}</span>
          </div>
          <div className="flex justify-between py-2">
            <span className="text-slate-400">Amazon Transcribe Streaming</span>
            <span className="font-mono text-amber-300">
              {TRANSCRIBE_ENABLED ? 'Enabled' : 'Disabled (Budget Guardrail)'}
            </span>
          </div>
        </div>
      </div>
    </AppLayout>
  );
}
