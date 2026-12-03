import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Radio, LayoutDashboard, Settings, Shield, LogOut, Video } from 'lucide-react';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { useAuth } from '@/features/auth/AuthContext';
import { APP_MODE, VIDEO_PROVIDER_MODE } from '@/services/providers';

export function AppLayout({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const navItems = [
    { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { to: '/settings', label: 'Settings', icon: Settings },
    ...(user?.role === 'admin' ? [{ to: '/admin', label: 'Admin', icon: Shield }] : []),
  ];

  return (
    <div className="app-shell min-h-screen flex flex-col" style={{ background: 'var(--page)', color: 'var(--ink)' }}>
      <header className="h-16 border-b sticky top-0 z-40 px-4 lg:px-8 flex items-center justify-between" style={{ background: 'var(--surface)', borderColor: 'var(--line)' }}>
        <div className="flex items-center gap-6">
          <Link to="/" className="flex items-center gap-2.5 font-semibold tracking-tight">
            <span className="h-9 w-9 rounded-xl bg-[#e8ebe3] flex items-center justify-center">
              <Radio className="h-4 w-4 text-[#59694f]" />
            </span>
            <span className="text-base font-bold tracking-tight" style={{ color: 'var(--ink)' }}>stream<span className="font-normal" style={{ color: 'var(--muted)' }}>x</span></span>
          </Link>

          <nav className="hidden md:flex items-center gap-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = location.pathname.startsWith(item.to);
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-sm transition-colors ${
                    active
                      ? 'bg-stone-100 text-stone-900'
                      : 'text-stone-500 hover:text-stone-900 hover:bg-stone-100'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          <ThemeToggle />
          <span
            className={`hidden sm:inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium border ${
              VIDEO_PROVIDER_MODE === 'mock'
                ? 'border-amber-300 bg-amber-50 text-amber-800'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-current" />
            {APP_MODE === 'development' ? 'Local Mock Mode' : 'AWS Production'}
          </span>

          {user ? (
            <div className="flex items-center gap-3">
              <Link
                to="/studio/demo-live-01"
                className="hidden sm:inline-flex items-center gap-1.5 rounded-lg bg-[#65745b] hover:bg-[#4f5f46] px-3.5 py-2 text-xs font-medium text-white transition-colors"
              >
                <Video className="h-3.5 w-3.5" />
                Open Studio
              </Link>
              <span className="text-xs text-slate-400 hidden sm:inline">
                {user.name} ({user.role})
              </span>
              <button
                onClick={() => {
                  logout();
                  navigate('/login');
                }}
                className="p-2 rounded-lg text-stone-500 hover:text-stone-900 hover:bg-stone-100"
                title="Sign out"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <Link
              to="/login"
              className="rounded-lg border px-3.5 py-2 text-xs font-medium hover:opacity-75"
              style={{ borderColor: 'var(--line)', color: 'var(--ink)' }}
            >
              Sign In
            </Link>
          )}
        </div>
      </header>

      <main className="flex-1">{children}</main>
    </div>
  );
}
