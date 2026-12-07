import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from '@/features/auth/AuthContext';
import { ToastProvider } from '@/components/ui/Toast';
import { useAuth } from '@/features/auth/AuthContext';

const LandingPage = lazy(() => import('@/pages/LandingPage').then((module) => ({ default: module.LandingPage })));
const LoginPage = lazy(() => import('@/pages/LoginPage').then((module) => ({ default: module.LoginPage })));
const RegisterPage = lazy(() => import('@/pages/RegisterPage').then((module) => ({ default: module.RegisterPage })));
const DashboardPage = lazy(() => import('@/pages/DashboardPage').then((module) => ({ default: module.DashboardPage })));
const StudioPage = lazy(() => import('@/pages/StudioPage').then((module) => ({ default: module.StudioPage })));
const WatchPage = lazy(() => import('@/pages/WatchPage').then((module) => ({ default: module.WatchPage })));
const AnalyticsPage = lazy(() => import('@/pages/AnalyticsPage').then((module) => ({ default: module.AnalyticsPage })));
const SettingsPage = lazy(() => import('@/pages/SettingsPage').then((module) => ({ default: module.SettingsPage })));
const AdminPage = lazy(() => import('@/pages/AdminPage').then((module) => ({ default: module.AdminPage })));
const AuthCallbackPage = lazy(() => import('@/pages/AuthCallbackPage').then((module) => ({ default: module.AuthCallbackPage })));

export function App() {
  return (
    <AuthProvider>
      <ToastProvider>
        <BrowserRouter>
          <Suspense fallback={<div className="min-h-screen flex items-center justify-center text-sm" style={{ color: 'var(--muted)' }}>Loading StreamX…</div>}>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/auth/callback" element={<AuthCallbackPage />} />
            <Route path="/dashboard" element={<PrivatePage><DashboardPage /></PrivatePage>} />
            <Route path="/studio/:broadcastId" element={<PrivatePage><StudioPage /></PrivatePage>} />
            <Route path="/watch/:broadcastId" element={<WatchPage />} />
            <Route path="/analytics/:broadcastId" element={<PrivatePage><AnalyticsPage /></PrivatePage>} />
            <Route path="/settings" element={<PrivatePage><SettingsPage /></PrivatePage>} />
            <Route path="/admin" element={<PrivatePage adminOnly><AdminPage /></PrivatePage>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </Suspense>
        </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}

function PrivatePage({ children, adminOnly = false }: { children: React.ReactElement; adminOnly?: boolean }) {
  const { user, status } = useAuth();
  if (status === 'loading') return <div className="min-h-screen flex items-center justify-center text-sm" style={{ color: 'var(--muted)' }}>Verifying your session…</div>;
  if (status !== 'authenticated' || !user) return <Navigate to="/login" replace />;
  if (adminOnly && user.role !== 'admin') return <Navigate to="/dashboard" replace />;
  return children;
}

export default App;
