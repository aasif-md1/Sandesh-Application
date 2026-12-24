import { useEffect, useLayoutEffect, useState } from 'react';

const DEF = {
  theme: 'light',
  accent: 'teal',
  size: 'md',
  wallpaper: 'chai',
  wallpaperVersion: 2,
  customWallpaper: '',
  enterSend: true,
  sound: true,
  previews: true,
  swipeReply: true,
  keepArchived: true,
  typing: true,
  autoLock: false,
  lockMinutes: 5,
  desktop: false,
};

// Local theme previews use the real app without changing this browser's preferences.
const requestedTheme = import.meta.env.DEV && new URLSearchParams(location.search).get('preview');
const preview = requestedTheme === 'light' || requestedTheme === 'dark';

export function useSettings() {
  const [s, set] = useState(() => {
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem('sandesh_settings'));
    } catch {
      // Use the defaults if local storage is unavailable.
    }
    // Adopt the new brand for the former default. Emerald remains selectable as green.
    const accent = saved?.accent === 'emerald' ? DEF.accent : saved?.accent || DEF.accent;
    const settings = { ...DEF, ...saved, accent };
    if (!saved?.wallpaperVersion && saved?.wallpaper === 'mist' && saved.wallStrength == null) {
      settings.wallpaper = DEF.wallpaper;
    }
    return preview ? { ...settings, theme: requestedTheme, accent: DEF.accent } : settings;
  });

  useEffect(() => {
    if (preview) return;
    try {
      localStorage.setItem('sandesh_settings', JSON.stringify(s));
    } catch {
      // Storage may be full or disabled. Keep this tab usable.
    }
  }, [s]);

  useEffect(() => {
    if (preview) return;
    function syncLock(event) {
      if (event.key !== 'sandesh_settings') return;
      try {
        const saved = JSON.parse(localStorage.getItem(event.key));
        if (typeof saved?.autoLock !== 'boolean') return;
        set(current => current.autoLock === saved.autoLock && current.lockMinutes === (saved.lockMinutes ?? 5) ? current : { ...current, autoLock:saved.autoLock, lockMinutes:saved.lockMinutes ?? 5 });
      } catch { /* Keep the current lock policy. */ }
    }
    window.addEventListener('storage', syncLock);
    return () => window.removeEventListener('storage', syncLock);
  }, []);

  useLayoutEffect(() => {
    const d = document.documentElement;
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const themeColor = document.querySelector('meta[name="theme-color"]');

    const apply = () => {
      d.dataset.theme = s.theme === 'system' ? (mq.matches ? 'dark' : 'light') : s.theme;
      if (themeColor) themeColor.content = d.dataset.theme === 'dark' ? '#0f2428' : '#007978';
    };
    apply();
    mq.addEventListener('change', apply);

    d.dataset.accent = s.accent;
    d.dataset.size = s.size || 'md';

    return () => mq.removeEventListener('change', apply);
  }, [s.theme, s.accent, s.size]);

  return [s, (p) => set((v) => ({ ...v, ...p }))];
}
