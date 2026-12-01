import React from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Radio, LayoutDashboard, Settings, Shield, LogOut, Video } from 'lucide-react';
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
    <div className="min-h-screen bg-[#07090e] text-slate-100 flex flex-col">
      <header className="h-14 border-b border-slate-800/80 bg-[#0b0f17]/95 backdrop-blur sticky top-0 z-40 px-4 lg:px-6 flex items-center justify-between">
        <div className="flex items-center gap-6">
          <Link to="/" className="flex items-center gap-2.5 font-semibold tracking-tight">
            <span className="h-8 w-8 rounded-lg bg-gradient-to-br from-blue-500 to-violet-600 flex items-center justify-center shadow-lg shadow-blue-500/20">
              <Radio className="h-4 w-4 text-white" />
            </span>
            <span className="text-base font-bold text-white">StreamX</span>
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
                      ? 'bg-slate-800/90 text-white'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/40'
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
          <span
            className={`hidden sm:inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium border ${
              VIDEO_PROVIDER_MODE === 'mock'
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
            }`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-current" />
            {APP_MODE === 'development' ? 'Local Mock Mode' : 'AWS Production'}
          </span>

          {user ? (
            <div className="flex items-center gap-3">
              <Link
                to="/studio/demo-live-01"
                className="hidden sm:inline-flex items-center gap-1.5 rounded-md bg-blue-600 hover:bg-blue-500 px-3 py-1.5 text-xs font-medium text-white transition-colors"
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
                className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-800"
                title="Sign out"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <Link
              to="/login"
              className="rounded-md bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs font-medium text-white"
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
