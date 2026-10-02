import { useEffect, useState } from 'react';

const DEF = {
  theme: 'dark',
  accent: 'emerald',
  size: 'md',
  wallpaper: 'doodle',
  customWallpaper: '',
  enterSend: true,
  sound: true,
  desktop: false,
};

export function useSettings() {
  const [s, set] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('sandesh_settings'));
      return { ...DEF, ...saved };
    } catch {
      return DEF;
    }
  });

  useEffect(() => {
    localStorage.setItem('sandesh_settings', JSON.stringify(s));
    const d = document.documentElement;
    const mq = matchMedia('(prefers-color-scheme: dark)');

    const apply = () => {
      d.dataset.theme = s.theme === 'system' ? (mq.matches ? 'dark' : 'light') : s.theme;
    };
    apply();
    mq.addEventListener('change', apply);

    d.dataset.accent = s.accent || 'emerald';
    d.dataset.size = s.size || 'md';
    d.dataset.wallpaper = s.wallpaper || 'doodle';

    if (s.wallpaper === 'custom' && s.customWallpaper) {
      d.style.setProperty('--custom-wall', `url("${s.customWallpaper}")`);
    } else {
      d.style.removeProperty('--custom-wall');
    }

    return () => mq.removeEventListener('change', apply);
  }, [s]);

  return [s, (p) => set((v) => ({ ...v, ...p }))];
}
