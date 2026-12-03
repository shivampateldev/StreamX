import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

export function ThemeToggle() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => localStorage.getItem('streamx_theme') === 'dark' ? 'dark' : 'light');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('streamx_theme', theme);
  }, [theme]);
  return <button onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')} className="h-9 w-9 rounded-lg border flex items-center justify-center hover:opacity-75" style={{ borderColor: 'var(--line)', color: 'var(--muted)' }} aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} theme`} title="Toggle appearance">{theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}</button>;
}
