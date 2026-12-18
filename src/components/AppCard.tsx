import { AlertTriangle, CheckCircle2, Download, XCircle } from 'lucide-react';
import { evaluateAppQuickCompatibility } from '../lib/deviceDetector.ts';
import { formatBytes, type ApplicationDoc, type DeviceProfile } from '../types/droidhub.ts';
import { AppIcon } from './AppIcon.tsx';

interface AppCardProps {
  app: ApplicationDoc;
  device: DeviceProfile;
  onSelect: (app: ApplicationDoc) => void;
  onInstall: (app: ApplicationDoc) => void;
}

export function AppCard({ app, device, onSelect, onInstall }: AppCardProps) {
  const compat = evaluateAppQuickCompatibility(app, device);

  return (
    <article className="group flex flex-col justify-between rounded-xl bg-white dark:bg-[#121826] border border-slate-200/90 dark:border-slate-800/90 p-5 transition-transform duration-200 hover:-translate-y-0.5 hover:border-slate-300 dark:hover:border-slate-700">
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
        className="cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 rounded-lg"
      >
        <div className="flex items-start gap-4 mb-3.5">
          <AppIcon src={app.iconUrl} name={app.name} size="md" />
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-display font-bold text-slate-900 dark:text-slate-100 truncate group-hover:text-emerald-700 dark:group-hover:text-emerald-400 transition-colors">
              {app.name}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">{app.developer}</p>
            <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400 mt-1.5 font-mono tabular-nums truncate">
              <span className="font-sans">{app.categoryName}</span>
              <span aria-hidden="true">·</span>
              <span>v{app.latestVersionName}</span>
              <span aria-hidden="true">·</span>
              <span>{formatBytes(app.latestFileSize)}</span>
            </div>
          </div>
        </div>

        <p className="text-sm text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed min-h-[2.625rem]">
          {app.shortDescription || app.description || 'Verified Android package distributed through DroidHub.'}
        </p>
      </div>

      <div className="mt-4 pt-3.5 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-3">
        <div className="flex items-center gap-1.5 text-xs min-w-0">
          {compat.status === 'compatible' ? (
            <>
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="text-emerald-700 dark:text-emerald-400 font-medium truncate">Compatible</span>
            </>
          ) : compat.status === 'incompatible' ? (
            <>
              <XCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
              <span className="text-red-700 dark:text-red-400 font-medium truncate">Incompatible</span>
            </>
          ) : (
            <>
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              <span className="text-amber-700 dark:text-amber-400 font-medium truncate">
                API {app.minSdkVersion}+ · Check specs
              </span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => onInstall(app)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          Install
        </button>
      </div>
    </article>
  );
}
