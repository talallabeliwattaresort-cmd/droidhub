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
  sm: 'w-10 h-10 rounded-xl text-sm',
  md: 'w-14 h-14 rounded-2xl text-lg',
  lg: 'w-16 h-16 sm:w-[4.5rem] sm:h-[4.5rem] rounded-[20px] text-2xl',
  xl: 'w-24 h-24 sm:w-28 sm:h-28 rounded-[26px] text-3xl',
};

const ICON_GRADIENTS = [
  'from-[#6D5CE7] to-[#4A3EC4]',
  'from-[#4F7CF7] to-[#3A56D4]',
  'from-[#7C5CE6] to-[#A168F0]',
  'from-[#2D8BF0] to-[#5E60CE]',
  'from-[#1E2952] to-[#3B4A8B]',
];

function pickGradient(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) % ICON_GRADIENTS.length;
  }
  return ICON_GRADIENTS[Math.abs(hash) % ICON_GRADIENTS.length];
}

export function AppIcon({ src, name, size = 'md', className = '' }: AppIconProps) {
  const [failed, setFailed] = useState(false);
  const safeSrc = src && (src.startsWith('/') || src.startsWith('https://')) ? src : '';

  if (!safeSrc || failed) {
    const initial = (name.trim()[0] || 'A').toUpperCase();
    const gradient = pickGradient(name || 'DroidHub');
    return (
      <div
        className={`${SIZE_CLASSES[size]} shrink-0 bg-gradient-to-br ${gradient} shadow-[0_8px_20px_-6px_rgba(91,74,216,0.38)] ring-1 ring-white/50 dark:ring-white/10 flex items-center justify-center text-white font-display font-bold select-none ${className}`}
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
      className={`${SIZE_CLASSES[size]} shrink-0 object-cover shadow-[0_8px_20px_-8px_rgba(30,36,72,0.22)] ring-1 ring-black/5 dark:ring-white/10 bg-[#ECEFF9] dark:bg-[#19203B] ${className}`}
    />
  );
}
