import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  Radio,
  Layers,
  BarChart3,
  MessageSquare,
  Subtitles,
  ShieldCheck,
  ArrowRight,
  Play,
} from 'lucide-react';

const FEATURES = [
  {
    icon: Layers,
    title: 'Multi-Source Canvas Compositor',
    desc: 'Switch seamlessly between webcam, screen share, picture-in-picture, and uploaded media without dropping your stream.',
  },
  {
    icon: Radio,
    title: 'Amazon IVS Low-Latency',
    desc: 'Built on a clean IVSService abstraction with local mock parity and production-ready low-latency distribution.',
  },
  {
    icon: MessageSquare,
    title: 'Real-Time Audience Polls',
    desc: 'Launch live polls from the studio and enforce one-vote-per-user atomically via DynamoDB conditional writes.',
  },
  {
    icon: Subtitles,
    title: 'Live Subtitles (Optional)',
    desc: 'Modular Amazon Transcribe Streaming adapter with local mock captions and strict $20 budget guardrails.',
  },
  {
    icon: BarChart3,
    title: 'Stream Health & Analytics',
    desc: 'Track concurrent viewers, peak audience, watch duration, and real SDK connection telemetry.',
  },
  {
    icon: ShieldCheck,
    title: 'Zero-Trust Security',
    desc: 'Cognito JWT authorization, server-side ownership checks, and stream keys never exposed to viewers.',
  },
];

export function LandingPage() {
  return (
    <div className="min-h-screen bg-[#07090e] text-slate-100">
      <header className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-gradient-to-br from-blue-500 to-violet-600 flex items-center justify-center">
            <Radio className="h-4 w-4 text-white" />
          </div>
          <span className="text-lg font-bold tracking-tight">StreamX</span>
        </div>
        <div className="flex items-center gap-4">
          <Link to="/login" className="text-sm text-slate-300 hover:text-white">
            Sign In
          </Link>
          <Link
            to="/register"
            className="rounded-lg bg-blue-600 hover:bg-blue-500 px-4 py-2 text-sm font-medium text-white transition-colors"
          >
            Get Started
          </Link>
        </div>
      </header>

      <section className="max-w-7xl mx-auto px-6 pt-16 pb-20 text-center">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45 }}
        >
          <span className="inline-flex items-center gap-2 rounded-full border border-blue-500/30 bg-blue-500/10 px-3.5 py-1 text-xs font-medium text-blue-300 mb-6">
            Browser-Based Production Studio • AWS IVS Ready
          </span>
          <h1 className="text-4xl sm:text-6xl font-bold tracking-tight text-white max-w-4xl mx-auto leading-tight">
            Professional Live Broadcasting,{' '}
            <span className="bg-gradient-to-r from-blue-400 to-violet-400 bg-clip-text text-transparent">
              Directly in Your Browser
            </span>
          </h1>
          <p className="mt-6 text-lg text-slate-400 max-w-2xl mx-auto">
            StreamX combines OBS-grade scene switching, real-time audience polls,
            live captions, and stream health telemetry in one unified studio.
          </p>

          <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-500 px-6 py-3 text-sm font-semibold text-white shadow-lg shadow-blue-600/25 transition-all"
            >
              Start Broadcasting
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              to="/watch/demo-live-01"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-[#0e131d] hover:bg-slate-800 px-6 py-3 text-sm font-semibold text-slate-200 transition-all"
            >
              <Play className="h-4 w-4 text-blue-400" />
              Watch Live
            </Link>
          </div>
        </motion.div>
      </section>

      <section className="max-w-7xl mx-auto px-6 py-16 border-t border-slate-800/80">
        <h2 className="text-2xl font-bold text-white text-center mb-12">
          Built for Modern Live Production
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {FEATURES.map((f) => {
            const Icon = f.icon;
            return (
              <div
                key={f.title}
                className="rounded-xl border border-slate-800/80 bg-[#0e131d] p-6 hover:border-slate-700 transition-colors"
              >
                <div className="h-10 w-10 rounded-lg bg-blue-500/10 border border-blue-500/20 flex items-center justify-center mb-4">
                  <Icon className="h-5 w-5 text-blue-400" />
                </div>
                <h3 className="text-base font-semibold text-white mb-2">{f.title}</h3>
                <p className="text-sm text-slate-400 leading-relaxed">{f.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      <section className="max-w-5xl mx-auto px-6 py-16 border-t border-slate-800/80">
        <h2 className="text-2xl font-bold text-white text-center mb-10">How It Works</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-center">
          {[
            ['1. Configure Studio', 'Connect webcam, microphone, screen share, or media files and arrange scenes.'],
            ['2. Go Live', 'Publish a single continuous Canvas stream to Amazon IVS Low-Latency or local mock mode.'],
            ['3. Engage Viewers', 'Launch real-time polls, toggle live captions, and monitor stream health.'],
          ].map(([title, desc]) => (
            <div key={title} className="rounded-xl border border-slate-800 bg-[#0b0f17] p-6">
              <h3 className="font-semibold text-white mb-2">{title}</h3>
              <p className="text-sm text-slate-400">{desc}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
