import { Link } from 'react-router-dom';
import { Activity, ArrowDownRight, ArrowRight, CircleDot, Layers3, Radio, Users, Video } from 'lucide-react';
import { ThemeToggle } from '@/components/ui/ThemeToggle';

const features = [
  { icon: Layers3, title: 'A calmer control room', text: 'Bring camera, screen share and media into one composed program, then move between scenes without losing your place.' },
  { icon: Users, title: 'Participation in the moment', text: 'Put a question to the room, collect responses and close a poll from the broadcaster workspace.' },
  { icon: Activity, title: 'Know how the stream is doing', text: 'Keep broadcast status and available stream health close at hand while you host.' },
];

export function LandingPage() {
  return (
    <div className="min-h-screen" style={{ background: 'var(--page)', color: 'var(--ink)' }}>
      <header className="max-w-7xl mx-auto h-[76px] px-6 lg:px-10 flex items-center justify-between border-b" style={{ borderColor: 'var(--line)' }}>
        <Link to="/" className="flex items-center gap-2.5" aria-label="StreamX home">
          <span className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ background: '#e8ebe3', color: '#59694f' }}><Radio className="w-4 h-4" /></span>
          <span className="font-semibold tracking-tight text-[17px]">stream<span className="font-normal" style={{ color: 'var(--muted)' }}>x</span></span>
        </Link>
        <nav className="hidden sm:flex items-center gap-8 text-sm" style={{ color: 'var(--muted)' }}>
          <a href="#features" className="hover:text-stone-950">Platform</a>
          <a href="#workflow" className="hover:text-stone-950">How it works</a>
        </nav>
        <div className="flex items-center gap-3">
          <ThemeToggle />
          <Link to="/login" className="hidden sm:block text-sm" style={{ color: 'var(--muted)' }}>Sign in</Link>
          <Link to="/dashboard" className="inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium" style={{ background: '#59694f', color: '#fff' }}>Enter studio <ArrowRight className="w-4 h-4" /></Link>
        </div>
      </header>

      <main>
        <section className="max-w-7xl mx-auto px-6 lg:px-10 pt-16 lg:pt-24 pb-20 grid lg:grid-cols-[0.92fr_1.08fr] gap-14 items-center">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium mb-7" style={{ color: '#59694f', borderColor: '#d7dccf', background: '#eef0ea' }}><CircleDot className="w-3 h-3" /> Live production, made more considered</div>
            <h1 className="text-[clamp(2.7rem,5vw,4.6rem)] leading-[1.04] tracking-[-0.055em] font-semibold max-w-[620px]">A better room for going live.</h1>
            <p className="mt-6 text-lg leading-8 max-w-xl" style={{ color: 'var(--muted)' }}>Bring your sources together, stay close to your audience, and run the show from one focused browser studio.</p>
            <div className="mt-9 flex flex-wrap gap-3">
              <Link to="/dashboard" className="inline-flex items-center gap-2 rounded-lg px-5 py-3 text-sm font-medium" style={{ background: '#59694f', color: '#fff' }}>Enter Studio <ArrowRight className="w-4 h-4" /></Link>
              <Link to="/watch/demo-live-01" className="inline-flex items-center gap-2 rounded-lg border px-5 py-3 text-sm font-medium" style={{ borderColor: 'var(--line)', color: 'var(--ink)' }}><Video className="w-4 h-4" /> Watch room</Link>
            </div>
            <p className="mt-5 text-xs" style={{ color: 'var(--muted)' }}>One workspace for the host, the show and the people watching.</p>
          </div>

          <div className="relative">
            <div className="absolute -inset-5 rounded-[28px] -z-10" style={{ background: '#eae9e1' }} />
            <div className="rounded-2xl overflow-hidden border shadow-[0_24px_70px_-38px_rgba(40,45,34,.35)]" style={{ background: '#191c18', borderColor: '#343831' }}>
              <div className="h-12 px-4 flex items-center justify-between border-b" style={{ borderColor: '#343831' }}>
                <div className="flex items-center gap-2 text-xs text-stone-200"><span className="w-2 h-2 rounded-full bg-red-500" /> Studio preview</div>
                <div className="flex items-center gap-1.5 text-[11px] text-stone-400"><CircleDot className="w-3 h-3 text-emerald-500" /> Preview layout</div>
              </div>
              <div className="p-4 lg:p-5">
                <div className="aspect-video rounded-xl overflow-hidden relative flex items-center justify-center" style={{ background: 'radial-gradient(ellipse at 62% 30%, #394235, #1d221d 64%)' }}>
                  <div className="absolute inset-0 opacity-25" style={{ backgroundImage: 'linear-gradient(135deg, transparent 49.7%, rgba(255,255,255,.1) 50%, transparent 50.3%)', backgroundSize: '36px 36px' }} />
                  <div className="text-center relative"><span className="text-[10px] tracking-[.24em] uppercase text-stone-400">On air, together</span><div className="mt-2 text-2xl lg:text-3xl text-stone-100 font-medium tracking-tight">The program preview</div><p className="mt-2 text-xs text-stone-400">Arrange sources. Set the scene. Make it yours.</p></div>
                  <div className="absolute bottom-3 left-3 flex gap-2"><span className="rounded-md px-2.5 py-1.5 bg-black/40 border border-white/10 text-[10px] text-stone-200">Camera</span><span className="rounded-md px-2.5 py-1.5 bg-black/40 border border-white/10 text-[10px] text-stone-400">Presentation</span><span className="rounded-md px-2.5 py-1.5 bg-black/40 border border-white/10 text-[10px] text-stone-400">Media</span></div>
                </div>
                <div className="grid grid-cols-3 gap-2.5 mt-3">
                  {[['Sources', 'Camera · screen · media'], ['Audience', 'Polls in the room'], ['Connection', 'Health at a glance']].map(([name, value]) => <div key={name} className="rounded-lg p-3" style={{ background: '#22261f' }}><div className="text-[10px] uppercase tracking-wider text-stone-500">{name}</div><div className="mt-1 text-[11px] text-stone-200">{value}</div></div>)}
                </div>
              </div>
            </div>
          </div>
        </section>

        <section id="features" className="border-y py-16 lg:py-20" style={{ borderColor: 'var(--line)', background: 'var(--surface)' }}>
          <div className="max-w-7xl mx-auto px-6 lg:px-10">
            <div className="max-w-2xl"><div className="text-xs uppercase tracking-[.18em] font-semibold" style={{ color: '#6a785f' }}>The workspace</div><h2 className="mt-3 text-3xl lg:text-4xl tracking-tight font-semibold">Everything in its right place.</h2><p className="mt-4 leading-7" style={{ color: 'var(--muted)' }}>A focused toolkit for the parts of live production that matter: your sources, your audience and the health of your broadcast.</p></div>
            <div className="grid md:grid-cols-3 gap-5 mt-10">{features.map(({ icon: Icon, title, text }, i) => <article key={title} className="rounded-xl border p-6" style={{ borderColor: 'var(--line)', background: 'var(--page)' }}><div className="flex items-center justify-between"><span className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: '#e9ede5', color: '#59694f' }}><Icon className="w-[18px] h-[18px]" /></span><span className="text-xs tabular-nums" style={{ color: '#9a9c92' }}>0{i + 1}</span></div><h3 className="mt-6 font-semibold text-lg">{title}</h3><p className="mt-2 text-sm leading-6" style={{ color: 'var(--muted)' }}>{text}</p></article>)}</div>
          </div>
        </section>

        <section id="workflow" className="max-w-7xl mx-auto px-6 lg:px-10 py-16 lg:py-20 grid lg:grid-cols-[.7fr_1.3fr] gap-12 items-start">
          <div><div className="text-xs uppercase tracking-[.18em] font-semibold" style={{ color: '#6a785f' }}>A clear workflow</div><h2 className="mt-3 text-3xl tracking-tight font-semibold">From setup to sign-off.</h2><Link to="/dashboard" className="inline-flex items-center gap-2 mt-7 text-sm font-medium" style={{ color: '#59694f' }}>Open your dashboard <ArrowDownRight className="w-4 h-4" /></Link></div>
          <div className="divide-y" style={{ borderColor: 'var(--line)' }}>{[['01', 'Prepare the studio', 'Connect a camera or share a screen. Choose the scene your audience should see.'], ['02', 'Bring the audience in', 'Share the viewer link and follow the broadcast from the same workspace.'], ['03', 'Keep the room involved', 'Publish a poll, review responses and wrap up when the session is done.']].map(([n, title, body]) => <div key={n} className="grid grid-cols-[48px_1fr] gap-4 py-5"><span className="text-xs font-mono pt-1" style={{ color: '#81867a' }}>{n}</span><div><h3 className="font-medium">{title}</h3><p className="text-sm mt-1.5 leading-6" style={{ color: 'var(--muted)' }}>{body}</p></div></div>)}</div>
        </section>
      </main>

      <footer className="border-t" style={{ borderColor: 'var(--line)', background: 'var(--surface)' }}><div className="max-w-7xl mx-auto px-6 lg:px-10 py-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs" style={{ color: 'var(--muted)' }}><span>© StreamX · A thoughtful space for live production</span><div className="flex gap-5"><Link to="/dashboard">Dashboard</Link><Link to="/watch/demo-live-01">Watch room</Link></div></div></footer>
    </div>
  );
}
