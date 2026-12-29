import { AlertCircle, Clock, Database, Radio, RefreshCw } from 'lucide-react';
import type { Language, PageId } from '../../types';
import { formatDateShort } from '../../lib/utils';
import { useLiveSyncState } from '../../services/liveSync';

interface LiveStatusBannerProps {
  lang: Language;
  sourceLabel?: string;
  lastUpdatedAt?: string | null;
  nextRunAt?: string | null;
  refreshing?: boolean;
  onNavigate?: (page: PageId) => void;
}

export function LiveStatusBanner({
  lang,
  sourceLabel,
  lastUpdatedAt,
  nextRunAt,
  refreshing,
  onNavigate,
}: LiveStatusBannerProps) {
  const live = useLiveSyncState();

  if (!sourceLabel && !lastUpdatedAt && !nextRunAt && !refreshing && !live.syncing && live.online && !onNavigate) {
    return null;
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] px-3.5 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-2 text-[var(--text-secondary)]">
        {live.online ? (
          <Radio className="h-3.5 w-3.5 text-[#10B981] shrink-0" />
        ) : (
          <AlertCircle className="h-3.5 w-3.5 text-[#EF4444] shrink-0" />
        )}
        <strong className="font-semibold text-[var(--text-primary)]">
          {live.online ? 'LIVE' : lang === 'fr' ? 'HORS LIGNE' : 'OFFLINE'}
        </strong>
        {sourceLabel && (
          <>
            <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
            <span>{sourceLabel}</span>
          </>
        )}
        {lastUpdatedAt && (
          <>
            <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
            <span className="font-mono text-[var(--text-muted)]">
              {formatDateShort(lastUpdatedAt, lang)}
            </span>
          </>
        )}
        {nextRunAt && (
          <>
            <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1 font-mono text-[var(--text-muted)]">
              <Clock className="h-3 w-3 shrink-0" />
              {formatDateShort(nextRunAt, lang)}
            </span>
          </>
        )}
        {(refreshing || live.syncing) && (
          <span className="inline-flex items-center gap-1 text-[#6366F1] font-mono">
            <RefreshCw className="h-3 w-3 animate-spin" />
          </span>
        )}
        {!live.online && live.error && (
          <span className="font-mono text-[#EF4444]">{live.error}</span>
        )}
      </div>

      {onNavigate && (
        <button
          type="button"
          onClick={() => onNavigate('sources')}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors whitespace-nowrap cursor-pointer"
        >
          <Database className="h-3.5 w-3.5" />
          {lang === 'fr' ? 'Sources' : 'Sources'}
        </button>
      )}
    </div>
  );
}
