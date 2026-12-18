import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react';
import { evaluateAppQuickCompatibility } from '../lib/deviceDetector.ts';
import { formatBytes, type ApplicationDoc, type DeviceProfile } from '../types/droidhub.ts';
import { AppIcon } from './AppIcon.tsx';

interface AppCardProps {
  app: ApplicationDoc;
  device: DeviceProfile;
  onSelect: (app: ApplicationDoc) => void;
  onInstall: (app: ApplicationDoc) => void;
  compact?: boolean;
}

export function AppCard({ app, device, onSelect, onInstall, compact = false }: AppCardProps) {
  const compat = evaluateAppQuickCompatibility(app, device);

  return (
    <article className="group relative flex flex-col justify-between rounded-[22px] dh-glass-card p-4 transition-all duration-200 hover:-translate-y-1 hover:shadow-[0_18px_38px_-14px_rgba(91,74,216,0.24)] dark:hover:shadow-[0_18px_38px_-14px_rgba(0,0,0,0.65)]">
      <div
        role="button"
        tabIndex={0}
        onClick={() => onSelect(app)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onSelect(app);
          }
        }}
        className="cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6D5CE7] rounded-2xl flex flex-col"
      >
        <div className="flex items-start justify-between gap-2 mb-3.5">
          <AppIcon src={app.iconUrl} name={app.name} size={compact ? 'md' : 'lg'} />
          <span
            title={
              compat.status === 'compatible'
                ? 'Compatible with your active Android profile'
                : compat.status === 'incompatible'
                  ? 'Incompatible with current device profile'
                  : `Requires API ${app.minSdkVersion}+ — confirm device specs`
            }
            className="p-1 rounded-full bg-white/75 dark:bg-[#1A2140]/80 border border-[#E5E9F8] dark:border-indigo-900/50 shrink-0"
          >
            {compat.status === 'compatible' ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
            ) : compat.status === 'incompatible' ? (
              <XCircle className="w-3.5 h-3.5 text-rose-500" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
            )}
          </span>
        </div>

        <h3 className="text-[15px] font-display font-bold text-[#14192E] dark:text-white truncate group-hover:text-[#6D5CE7] dark:group-hover:text-[#A699FF] transition-colors">
          {app.name}
        </h3>

        <p className="text-xs text-[#636C87] dark:text-[#9AA4C4] truncate mt-0.5">
          {app.shortDescription || app.developer || 'Verified Android release'}
        </p>

        <div className="flex items-center gap-1.5 text-[11px] text-[#7A84A2] dark:text-[#8691B5] mt-2 font-mono tabular-nums truncate">
          <span>v{app.latestVersionName}</span>
          <span aria-hidden="true">·</span>
          <span>{formatBytes(app.latestFileSize)}</span>
          {!compact && app.downloadCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>{app.downloadCount.toLocaleString()}</span>
            </>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={() => onInstall(app)}
        className="mt-4 w-full py-2 px-3 text-xs font-semibold rounded-full bg-[#E8ECF8] text-[#181E38] group-hover:bg-[#161B33] group-hover:text-white dark:bg-[#1F274A] dark:text-[#E5E9FF] dark:group-hover:bg-[#6D5CE7] dark:group-hover:text-white transition-colors whitespace-nowrap cursor-pointer"
      >
        Install
      </button>
    </article>
  );
}
