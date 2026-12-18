import { useState } from 'react';
import { Package } from 'lucide-react';

export const PRESET_APP_ICONS = [
  {
    label: 'Sentinel Emerald Shield',
    url: '/src/assets/images/icon_app_sentinel_1797608904145.jpg',
  },
  {
    label: 'Lumen Titanium Lens',
    url: '/src/assets/images/icon_app_lumen_1797608905187.jpg',
  },
  {
    label: 'Drift Folded Ivory',
    url: '/src/assets/images/icon_app_drift_1797608905867.jpg',
  },
  {
    label: 'Vanguard Obsidian Spire',
    url: '/src/assets/images/icon_game_vanguard_1797608909593.jpg',
  },
];

interface AppIconProps {
  src?: string;
  name: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}

const SIZE_CLASSES = {
  sm: 'w-10 h-10 rounded-lg text-sm',
  md: 'w-14 h-14 rounded-xl text-lg',
  lg: 'w-20 h-20 rounded-2xl text-2xl',
  xl: 'w-24 h-24 sm:w-28 sm:h-28 rounded-2xl text-3xl',
};

export function AppIcon({ src, name, size = 'md', className = '' }: AppIconProps) {
  const [failed, setFailed] = useState(false);
  const safeSrc = src && (src.startsWith('/') || src.startsWith('https://')) ? src : '';

  if (!safeSrc || failed) {
    const initial = (name.trim()[0] || 'A').toUpperCase();
    return (
      <div
        className={`${SIZE_CLASSES[size]} shrink-0 bg-gradient-to-br from-slate-800 to-slate-950 dark:from-slate-800 dark:to-slate-900 border border-slate-200 dark:border-slate-700/80 flex items-center justify-center text-emerald-400 font-display font-bold select-none ${className}`}
        aria-label={`${name} icon`}
      >
        {initial ? <span>{initial}</span> : <Package className="w-1/2 h-1/2" />}
      </div>
    );
  }

  return (
    <img
      src={safeSrc}
      alt={`${name} application icon`}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${SIZE_CLASSES[size]} shrink-0 object-cover border border-slate-200/80 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 ${className}`}
    />
  );
}
