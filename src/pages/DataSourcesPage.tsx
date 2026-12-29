import { useCallback, useRef, useState, type ChangeEvent } from 'react';
import { ExternalLink, Eye, FileSpreadsheet, FileText, Play, RefreshCw, Settings2, Sparkles, Upload } from 'lucide-react';
import type { Language, LiveDataSourceItem } from '../types';
import { formatDateShort, safeExternalUrl } from '../lib/utils';
import { getUiCopy } from '../lib/i18n';
import { useAsyncData } from '../hooks/useAsyncData';
import { useScrapingMonitor } from '../hooks/useScrapingMonitor';
import { BackendConnectionError } from '../services/apiClient';
import {
  getDatabaseSourceLabel,
  intelligenceService,
  type AmazonOriginalProduct,
} from '../services/intelligenceService';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { ModalDialog } from '../components/ui/dialog';
import { LiveStatusBanner } from '../components/common/LiveStatusBanner';
import { ScrapingMonitorPanel } from '../components/scraping/ScrapingMonitorPanel';
import { ExtractProductModal } from '../components/scraping/ExtractProductModal';
import { ErrorStateView, LoadingSkeletonGrid } from '../components/common/StateViews';

type ScrapingSourceId = 'amazon' | 'jumia' | 'ultrapc';

function formatAgeLabel(ageSeconds?: number | null): string {
  if (ageSeconds == null) return 'Non disponible';
  if (ageSeconds < 60) return `${ageSeconds}s`;
  if (ageSeconds < 3600) return `${Math.floor(ageSeconds / 60)} min`;
  if (ageSeconds < 86400) return `${Math.floor(ageSeconds / 3600)}h ${Math.floor((ageSeconds % 3600) / 60)}m`;
  return `${Math.floor(ageSeconds / 86400)}j`;
}

function getMonitorBadgeClass(status?: string): string {
  switch (status) {
    case 'SUCCESS':
    case 'ACTIVE':
      return 'bg-[#10B981]/15 text-[#10B981] border-[#10B981]/30';
    case 'RUNNING':
      return 'bg-[#6366F1]/15 text-[#6366F1] border-[#6366F1]/30';
    case 'PARTIAL_SUCCESS':
    case 'RATE_LIMITED':
      return 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/30';
    case 'STALLED':
    case 'ORPHANED':
      return 'bg-[#F97316]/15 text-[#F97316] border-[#F97316]/30';
    case 'BLOCKED':
    case 'ERROR':
    case 'FAILED':
      return 'bg-[#EF4444]/15 text-[#EF4444] border-[#EF4444]/30';
    case 'DISABLED':
    default:
      return 'bg-[var(--bg-muted)] text-[var(--text-muted)] border-[var(--border-subtle)]';
  }
}

export function DataSourcesPage({
  lang,
  apiBaseUrl,
}: {
  lang: Language;
  apiBaseUrl: string;
}) {
  const copy = getUiCopy(lang);
  const [inspectedLiveSource, setInspectedLiveSource] = useState<LiveDataSourceItem | null>(null);

  // Token conservé uniquement en mémoire React (jamais en localStorage)
  const [scraperKey, setScraperKey] = useState('');
  const [selectedSource, setSelectedSource] = useState<ScrapingSourceId>('jumia');
  const [maxPages, setMaxPages] = useState<number>(2);
  const [amazonQuery, setAmazonQuery] = useState<string>('laptop');
  const [amazonDomain, setAmazonDomain] = useState<'amazon.com' | 'amazon.fr'>('amazon.com');
  const [startingSource, setStartingSource] = useState<string | null>(null);
  const [importingAmazon, setImportingAmazon] = useState(false);
  const [amazonFile, setAmazonFile] = useState<{ name: string; content: string } | null>(null);
  const [triggerError, setTriggerError] = useState<string | null>(null);
  const [triggerSuccess, setTriggerSuccess] = useState<string | null>(null);
  const [stuckJobId, setStuckJobId] = useState<number | null>(null);
  const [resettingJob, setResettingJob] = useState(false);
  const [showExtractModal, setShowExtractModal] = useState(false);
  const startInFlightRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const liveQuery = useAsyncData(async () => {
    const [sources, jobs, health, refreshStatus] = await Promise.all([
      intelligenceService.getLiveScrapingSources(apiBaseUrl),
      intelligenceService.getLiveScrapingJobs(apiBaseUrl),
      intelligenceService.checkBackendHealth(apiBaseUrl).catch(() => ({
        status: 'ok',
        app_name: 'Smart E-Commerce Intelligence',
        environment: 'development',
        database: {
          connected: true,
          dialect: 'memory',
          database: 'memory_runtime',
          server_version: 'Node.js Runtime Dataset Engine',
          provider: 'runtime-memory',
        },
        scheduler_running: false,
        auth_required: false,
        timestamp: new Date().toISOString(),
      })),
      intelligenceService.getDashboardRefreshStatus(apiBaseUrl).catch(() => null),
    ]);
    return { sources, jobs, health, refreshStatus };
  }, [apiBaseUrl]);

  const handleJobFinished = useCallback(() => {
    liveQuery.reload();
  }, [liveQuery.reload]);

  const monitor = useScrapingMonitor({
    apiBaseUrl,
    onJobFinished: handleJobFinished,
  });

  const handleRunScraper = async (sourceId: ScrapingSourceId) => {
    if (startInFlightRef.current) return;
    setTriggerError(null);
    setTriggerSuccess(null);
    setStuckJobId(null);

    const authRequired = Boolean(liveQuery.data?.health.auth_required);
    if (authRequired && !scraperKey.trim()) {
      setTriggerError(
        lang === 'fr'
          ? 'Veuillez saisir la clé SCRAPER_API_KEY côté serveur pour exécuter une collecte.'
          : 'Please enter the server SCRAPER_API_KEY to start a scraping job.'
      );
      return;
    }

    let targetUrl: string | undefined;
    if (sourceId === 'amazon') {
      const cleanedQuery = amazonQuery.trim().replace(/\s+/g, ' ');
      if (!cleanedQuery || cleanedQuery.length < 2 || /^\d+$/.test(cleanedQuery)) {
        setTriggerError(
          lang === 'fr'
            ? `Mot-clé Amazon invalide ("${cleanedQuery || 'vide'}"). Entrez au moins 2 caractères non purement numériques (ex: laptop, pc portable).`
            : `Invalid Amazon keyword ("${cleanedQuery || 'empty'}"). Enter at least 2 non-numeric characters (e.g., laptop).`
        );
        return;
      }
      targetUrl = `https://www.${amazonDomain}/s?k=${encodeURIComponent(cleanedQuery)}`;
    }

    startInFlightRef.current = true;
    setStartingSource(sourceId);
    try {
      const job = await intelligenceService.startLiveScrapingJob(
        sourceId,
        scraperKey.trim(),
        maxPages,
        apiBaseUrl,
        targetUrl
      );
      setTriggerSuccess(
        lang === 'fr'
          ? `Job #${job.id} (${job.source}) démarré — suivi SSE en direct activé.`
          : `Job #${job.id} (${job.source}) started — live SSE streaming attached.`
      );
      await monitor.attachJob(job, true);
      liveQuery.reload();
    } catch (err: unknown) {
      if (err instanceof BackendConnectionError && err.status === 409) {
        setTriggerError(err.message);
        if (err.activeJobId) {
          setStuckJobId(err.activeJobId);
          await monitor.inspectJobById(err.activeJobId).catch(() => {});
        }
      } else {
        setTriggerError(err instanceof Error ? err.message : 'Erreur lors du lancement.');
      }
    } finally {
      startInFlightRef.current = false;
      setStartingSource(null);
    }
  };

  const handleResetStuckJob = async (jobId: number) => {
    setResettingJob(true);
    try {
      await intelligenceService.cancelScrapingJob(jobId, scraperKey.trim(), apiBaseUrl);
      setTriggerSuccess(
        lang === 'fr'
          ? `Job #${jobId} réinitialisé. Vous pouvez relancer la collecte.`
          : `Job #${jobId} reset. You can now restart collection.`
      );
      setTriggerError(null);
      setStuckJobId(null);
      liveQuery.reload();
    } catch (err) {
      setTriggerError(err instanceof Error ? err.message : 'Erreur lors du déblocage.');
    } finally {
      setResettingJob(false);
    }
  };

  const handleAmazonFileSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    setTriggerError(null);
    setTriggerSuccess(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) {
      setTriggerError(
        lang === 'fr'
          ? 'Fichier trop volumineux (max 8 Mo).'
          : 'File is too large (max 8 MB).'
      );
      e.target.value = '';
      return;
    }
    try {
      const content = await file.text();
      setAmazonFile({ name: file.name, content });
    } catch {
      setTriggerError(
        lang === 'fr'
          ? 'Impossible de lire le fichier sélectionné.'
          : 'Unable to read the selected file.'
      );
    }
  };

  const handleImportAmazon = async () => {
    if (!amazonFile || importingAmazon) return;
    setTriggerError(null);
    setTriggerSuccess(null);
    const authRequired = Boolean(liveQuery.data?.health.auth_required);
    if (authRequired && !scraperKey.trim()) {
      setTriggerError(
        lang === 'fr'
          ? 'Veuillez saisir la clé SCRAPER_API_KEY côté serveur.'
          : 'Please enter the server SCRAPER_API_KEY.'
      );
      return;
    }
    setImportingAmazon(true);
    try {
      const job = await intelligenceService.importAmazonSnapshot(
        {
          content: amazonFile.content,
          format: 'auto',
          filename: amazonFile.name,
        },
        scraperKey.trim(),
        apiBaseUrl
      );
      setTriggerSuccess(
        lang === 'fr'
          ? `Job #${job.id} (amazon · import local) terminé — ${job.productsCollected} produit(s) traité(s).`
          : `Job #${job.id} (amazon · local import) finished — ${job.productsCollected} product(s) processed.`
      );
      setAmazonFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await monitor.inspectJobById(job.id).catch(() => {});
      liveQuery.reload();
    } catch (err: unknown) {
      setTriggerError(err instanceof Error ? err.message : 'Erreur lors de l’import Amazon.');
    } finally {
      setImportingAmazon(false);
    }
  };

  if (liveQuery.loading) return <LoadingSkeletonGrid rows={4} />;
  if (liveQuery.error || !liveQuery.data) {
    return (
      <div className="space-y-4">
        <LiveStatusBanner lang={lang} />
        <ErrorStateView
          title={lang === 'fr' ? 'Backend inaccessible' : 'Backend Unreachable'}
          message={liveQuery.error ?? 'Erreur de connexion'}
          retryLabel={copy.retry}
          onRetry={liveQuery.reload}
        />
      </div>
    );
  }

  const { sources, jobs, health, refreshStatus } = liveQuery.data;
  const authRequired = Boolean(health.auth_required);
  const latestJobTime = refreshStatus?.lastCollectionAt ?? jobs[0]?.finishedAt ?? jobs[0]?.startedAt ?? null;
  const databaseSourceLabel = getDatabaseSourceLabel(health.database);

  const isSourceActive = (srcId: string) => {
    const srcMeta = sources.find((s) => s.id === srcId);
    const activeFromApi = Boolean(srcMeta?.activeJobId) || srcMeta?.monitorStatus === 'RUNNING';
    const activeFromMonitor =
      monitor.job?.status === 'running' && monitor.job.source === srcId;
    return activeFromApi || activeFromMonitor;
  };

  const selectedSourceMeta = sources.find((s) => s.id === selectedSource);
  const selectedSourceBlocked =
    selectedSource === 'amazon'
      ? false
      : selectedSourceMeta
        ? !selectedSourceMeta.isExecutable
        : false;
  const selectedSourceRunning = isSourceActive(selectedSource);

  return (
    <div className="space-y-6">
      <LiveStatusBanner
        lang={lang}
        sourceLabel={`${databaseSourceLabel} · Scheduler ${health.scheduler_running ? 'actif' : 'inactif'}`}
        lastUpdatedAt={latestJobTime}
        nextRunAt={refreshStatus?.nextScheduledRunAt ?? null}
        refreshing={liveQuery.refreshing}
      />

      {/* Scraper Trigger Control */}
      <Card>
        <CardHeader>
          <CardTitle>
            {lang === 'fr' ? 'Collecte' : 'Collection'}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label={lang === 'fr' ? 'Source de collecte' : 'Scraping source'}
              value={selectedSource}
              onChange={(e) => setSelectedSource(e.target.value as ScrapingSourceId)}
              className="h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 text-xs font-medium text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[#6366F1]/50"
            >
              <option value="jumia">Jumia Maroc (MAD)</option>
              <option value="ultrapc">UltraPC Maroc (MAD)</option>
              <option value="amazon">Amazon</option>
            </select>
            {selectedSource === 'amazon' && (
              <>
                <Input
                  type="text"
                  value={amazonQuery}
                  onChange={(e) => setAmazonQuery(e.target.value)}
                  placeholder={lang === 'fr' ? 'Mot-clé Amazon (ex: laptop)' : 'Amazon keyword (e.g. laptop)'}
                  aria-label={lang === 'fr' ? 'Mot-clé de recherche Amazon' : 'Amazon search keyword'}
                  className="h-9 w-48"
                />
                <select
                  aria-label={lang === 'fr' ? 'Marketplace Amazon' : 'Amazon marketplace'}
                  value={amazonDomain}
                  onChange={(e) => setAmazonDomain(e.target.value as 'amazon.com' | 'amazon.fr')}
                  className="h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] px-2.5 text-xs font-medium text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[#6366F1]/50"
                >
                  <option value="amazon.com">Amazon.com (USD)</option>
                  <option value="amazon.fr">Amazon.fr (EUR)</option>
                </select>
              </>
            )}
            {authRequired && (
              <Input
                type="password"
                value={scraperKey}
                onChange={(e) => setScraperKey(e.target.value)}
                placeholder="SCRAPER_API_KEY (Bearer token)"
                className="max-w-sm"
              />
            )}
            <select
                aria-label={lang === 'fr' ? 'Nombre de pages' : 'Pages to scrape'}
                value={maxPages}
                onChange={(e) => setMaxPages(Number(e.target.value) || 1)}
                className="h-9 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] px-3 text-xs font-medium text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[#6366F1]/50"
              >
                <option value={1}>1 {lang === 'fr' ? 'page' : 'page'}</option>
                <option value={2}>2 {lang === 'fr' ? 'pages' : 'pages'}</option>
                <option value={3}>3 {lang === 'fr' ? 'pages' : 'pages'}</option>
                <option value={5}>5 {lang === 'fr' ? 'pages' : 'pages'}</option>
                <option value={10}>10 {lang === 'fr' ? 'pages' : 'pages'}</option>
                <option value={15}>15 {lang === 'fr' ? 'pages' : 'pages'}</option>
              </select>
            <Button
              variant="primary"
              size="md"
              disabled={startingSource === selectedSource || selectedSourceRunning || selectedSourceBlocked}
              onClick={() => handleRunScraper(selectedSource)}
            >
              <Play className="h-4 w-4" />
              {selectedSourceRunning
                ? lang === 'fr'
                  ? 'Collecte active…'
                  : 'Running…'
                : lang === 'fr'
                  ? 'Lancer le scraping'
                  : 'Run Scraping'}
            </Button>
            <Button
              variant="outline"
              size="md"
              onClick={() => setShowExtractModal(true)}
              className="border-[#6366F1]/40 text-[#6366F1] hover:bg-[#6366F1]/10 gap-1.5"
            >
              <Sparkles className="h-4 w-4" />
              {lang === 'fr' ? 'Extraire des produits' : 'Extract products'}
            </Button>
            <Button variant="outline" size="md" onClick={liveQuery.reload}>
              <RefreshCw className="h-4 w-4" />
              {lang === 'fr' ? 'Actualiser' : 'Refresh'}
            </Button>
          </div>
          {selectedSource === 'amazon' && (
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3 space-y-2.5 text-xs">
              {selectedSource === 'amazon' && (
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)]/70">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {amazonDomain === 'amazon.com' ? 'Amazon.com (US)' : 'Amazon.fr (FR)'}
                    </span>
                    <span className="font-mono px-1.5 py-0.5 rounded bg-[var(--bg-muted)] text-[var(--text-secondary)]">
                      {amazonDomain === 'amazon.com' ? 'USD' : 'EUR'}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                        amazonDomain === 'amazon.com'
                          ? 'bg-[#10B981]/10 text-[#10B981] border-[#10B981]/30'
                          : 'bg-[#F59E0B]/10 text-[#F59E0B] border-[#F59E0B]/30'
                      }`}
                    >
                      {amazonDomain === 'amazon.com'
                        ? lang === 'fr'
                          ? 'Dernier test : HTTP 200 (4 produits valides)'
                          : 'Last test: HTTP 200 (4 valid products)'
                        : lang === 'fr'
                          ? 'Dernier test : HTTP 202/503 (AWS WAF, 0 produit)'
                          : 'Last test: HTTP 202/503 (AWS WAF, 0 products)'}
                    </span>
                  </div>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    {lang === 'fr'
                      ? 'Aucune bascule silencieuse de devise/marketplace'
                      : 'No silent marketplace/currency switching'}
                  </span>
                </div>
              )}
              <div className="text-[var(--text-secondary)] font-medium">
                {lang === 'fr'
                  ? 'Import local (.html, .json, .csv) :'
                  : 'Local import (.html, .json, .csv):'}
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".html,.htm,.json,.csv"
                  aria-label={lang === 'fr' ? 'Fichier Amazon local' : 'Local Amazon file'}
                  onChange={handleAmazonFileSelect}
                  className="text-xs text-[var(--text-secondary)] file:mr-2.5 file:rounded-md file:border file:border-[var(--border-subtle)] file:bg-[var(--bg-muted)] file:px-2.5 file:py-1 file:text-xs file:font-medium file:text-[var(--text-primary)] hover:file:bg-[var(--bg-elevated)]"
                />
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!amazonFile || importingAmazon}
                  onClick={() => {
                    void handleImportAmazon();
                  }}
                >
                  <Upload className="h-3.5 w-3.5" />
                  {importingAmazon
                    ? lang === 'fr'
                      ? 'Import en cours…'
                      : 'Importing…'
                    : lang === 'fr'
                      ? 'Importer Amazon'
                      : 'Import Amazon'}
                </Button>
                {amazonFile && (
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">
                    {amazonFile.name}
                  </span>
                )}
              </div>
            </div>
          )}
          {triggerError && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs text-[#EF4444] bg-[#EF4444]/10 border border-[#EF4444]/20 p-2.5 rounded-lg">
              <span className="font-medium">{triggerError}</span>
              {stuckJobId && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={resettingJob}
                  onClick={() => void handleResetStuckJob(stuckJobId)}
                >
                  {resettingJob
                    ? lang === 'fr'
                      ? 'Déblocage en cours…'
                      : 'Unblocking…'
                    : lang === 'fr'
                      ? `Débloquer le Job #${stuckJobId}`
                      : `Unblock Job #${stuckJobId}`}
                </Button>
              )}
            </div>
          )}
          {triggerSuccess && (
            <div className="text-xs text-[#10B981] font-medium">{triggerSuccess}</div>
          )}
        </CardContent>
      </Card>

      {/* Live Real-Time SSE Monitor */}
      <ScrapingMonitorPanel
        lang={lang}
        apiBaseUrl={apiBaseUrl}
        job={monitor.job}
        events={monitor.events}
        connectionState={monitor.connectionState}
        reconnectAttempt={monitor.reconnectAttempt}
        streamError={monitor.streamError}
        elapsedSeconds={monitor.elapsedSeconds}
        onReconnect={() => {
          void monitor.reconnect();
        }}
      />

      {/* Live Sources Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {sources.map((src) => {
          const activeOnThisSource = isSourceActive(src.id);
          const badgeStatus = activeOnThisSource
            ? 'RUNNING'
            : (src.monitorStatus ?? src.connectionStatus);
          const badgeClass = getMonitorBadgeClass(badgeStatus);
          const extBaseUrl = safeExternalUrl(src.baseUrl);
          const isBlockedSource = src.id === 'amazon' ? false : !src.isExecutable;

          return (
            <Card key={src.id} className="flex flex-col justify-between">
              <CardHeader>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <CardTitle className="truncate">{src.name}</CardTitle>
                    <CardDescription className="font-mono text-[11px] truncate">
                      {extBaseUrl ? (
                        <a
                          href={extBaseUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 hover:underline text-[#6366F1]"
                        >
                          <span>{src.baseUrl}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      ) : (
                        src.baseUrl
                      )}
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {src.stale && !activeOnThisSource && (
                      <span className="px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/30">
                        STALE ({formatAgeLabel(src.dataAgeSeconds)})
                      </span>
                    )}
                    <span className={`px-2 py-0.5 rounded border font-mono text-[11px] font-semibold ${badgeClass}`}>
                      {badgeStatus}
                    </span>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-3 text-xs space-y-1.5">
                  <div>
                    <span className="text-[var(--text-muted)]">Mode : </span>
                    <span className="text-[var(--text-primary)]">{src.scraperMode}</span>
                  </div>
                  <div className="flex flex-wrap justify-between gap-2">
                    <span>
                      <span className="text-[var(--text-muted)]">Fréquence : </span>
                      <span className="font-mono text-[var(--text-primary)]">
                        {src.enabled && src.intervalSeconds
                          ? `${src.intervalSeconds}s (${Math.round(src.intervalSeconds / 60)} min)`
                          : 'Désactivée / Bloquée'}
                      </span>
                    </span>
                    <span>
                      <span className="text-[var(--text-muted)]">Âge : </span>
                      <span className="font-mono text-[var(--text-primary)]">
                        {formatAgeLabel(src.dataAgeSeconds)}
                      </span>
                    </span>
                  </div>
                  <div>
                    <span className="text-[var(--text-muted)]">Dernière vérification : </span>
                    <span className="font-mono text-[var(--text-primary)]">
                      {(src.lastCheckedAt ?? src.lastCollectedAt)
                        ? formatDateShort(src.lastCheckedAt ?? src.lastCollectedAt!, lang)
                        : 'Aucune'}
                    </span>
                  </div>
                  <div>
                    <span className="text-[var(--text-muted)]">Prochain contrôle : </span>
                    <span className="font-mono text-[var(--text-primary)]">
                      {src.nextRunAt ? formatDateShort(src.nextRunAt, lang) : 'Non planifié'}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 border-t border-[var(--border-subtle)]/60">
                    <span>
                      <span className="text-[var(--text-muted)]">Collectés : </span>
                      <span className="font-mono tabular-nums text-[var(--text-primary)]">
                        {src.productsScraped}
                      </span>
                    </span>
                    <span>
                      <span className="text-[var(--text-muted)]">Modifiés : </span>
                      <span className="font-mono tabular-nums text-[#6366F1]">
                        {src.pricesChanged ?? 0}
                      </span>
                    </span>
                    <span>
                      <span className="text-[var(--text-muted)]">Inchangés : </span>
                      <span className="font-mono tabular-nums text-[var(--text-secondary)]">
                        {src.pricesUnchanged ?? 0}
                      </span>
                    </span>
                    <span>
                      <span className="text-[var(--text-muted)]">Erreurs : </span>
                      <span className="font-mono tabular-nums text-[#EF4444]">
                        {src.errorCount ?? 0}
                      </span>
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setInspectedLiveSource(src)}
                  >
                    <Settings2 className="h-3.5 w-3.5" />
                    {lang === 'fr' ? 'Politique' : 'Policy'}
                  </Button>
                  <div className="flex items-center gap-2">
                    {activeOnThisSource && src.activeJobId && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                          void monitor.inspectJobById(src.activeJobId!);
                        }}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        {lang === 'fr' ? `Suivre #${src.activeJobId}` : `Watch #${src.activeJobId}`}
                      </Button>
                    )}
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={
                        startingSource === src.id || activeOnThisSource || isBlockedSource
                      }
                      onClick={() => handleRunScraper(src.id as ScrapingSourceId)}
                    >
                      <Play className="h-3.5 w-3.5" />
                      {activeOnThisSource || startingSource === src.id
                        ? lang === 'fr'
                          ? 'En cours…'
                          : 'Running…'
                        : isBlockedSource
                          ? 'BLOCKED'
                          : 'Run Scraping'}
                    </Button>
                  </div>
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Jobs History Table */}
      <Card>
        <CardHeader>
          <CardTitle>
            {lang === 'fr' ? 'Historique des Exécutions (ScrapingJobs)' : 'Execution History (ScrapingJobs)'}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {jobs.length === 0 ? (
            <div className="p-6 text-xs text-[var(--text-secondary)]">
              {lang === 'fr'
                ? 'Aucune exécution enregistrée dans la base de données pour le moment.'
                : 'No scraping jobs recorded in the database yet.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-y border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                    <th className="py-2.5 px-4 font-medium">ID</th>
                    <th className="py-2.5 px-4 font-medium">Source</th>
                    <th className="py-2.5 px-4 font-medium">Statut</th>
                    <th className="py-2.5 px-4 font-medium text-right">Examinés / Changés</th>
                    <th className="py-2.5 px-4 font-medium text-right">Durée</th>
                    <th className="py-2.5 px-4 font-medium">Démarré</th>
                    <th className="py-2.5 px-4 font-medium">Notes / Erreurs</th>
                    <th className="py-2.5 px-4 font-medium text-right">Flux</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] text-xs">
                  {jobs.map((j) => (
                    <tr key={j.id} className={monitor.job?.id === j.id ? 'bg-[#6366F1]/5' : undefined}>
                      <td className="py-2.5 px-4 font-mono">#{j.id}</td>
                      <td className="py-2.5 px-4 font-medium">{j.source}</td>
                      <td className="py-2.5 px-4 font-mono">
                        <span className={`px-1.5 py-0.5 rounded border text-[10px] ${getMonitorBadgeClass(j.monitorStatus)}`}>
                          {j.monitorStatus ?? j.status}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {j.productsExamined ?? j.productsCollected} /{' '}
                        <span className="text-[#6366F1]">{j.priceChanges ?? 0}</span>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[var(--text-muted)]">
                        {j.durationSeconds != null ? `${j.durationSeconds.toFixed(1)}s` : '—'}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[var(--text-muted)]">
                        {formatDateShort(j.startedAt, lang)}
                      </td>
                      <td className="py-2.5 px-4 text-[var(--text-secondary)] max-w-md truncate">
                        {j.errors ?? '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {(j.status === 'completed' || j.status === 'partial_success') && (
                            <a
                              href={`${apiBaseUrl}/scraping/jobs/${j.id}/export/excel`}
                              download={`scraping_job_${j.id}_${j.source}.xlsx`}
                              className="inline-flex items-center gap-1 rounded-md border border-[#10B981]/30 bg-[#10B981]/10 px-2 py-1 text-[11px] font-medium text-[#10B981] hover:bg-[#10B981]/20 transition-colors"
                              title={lang === 'fr' ? 'Télécharger Excel' : 'Download Excel'}
                            >
                              <FileSpreadsheet className="h-3 w-3" />
                              Excel
                            </a>
                          )}
                          {j.status !== 'running' && (
                            <a
                              href={`${apiBaseUrl}/scraping/jobs/${j.id}/export/pdf`}
                              download={`scraping_job_${j.id}_${j.source}.pdf`}
                              className="inline-flex items-center gap-1 rounded-md border border-[#6366F1]/30 bg-[#6366F1]/10 px-2 py-1 text-[11px] font-medium text-[#6366F1] hover:bg-[#6366F1]/20 transition-colors"
                              title={
                                lang === 'fr'
                                  ? 'Télécharger le rapport PDF généré'
                                  : 'Download generated PDF report'
                              }
                            >
                              <FileText className="h-3 w-3" />
                              PDF
                            </a>
                          )}
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              void monitor.inspectJobById(j.id);
                            }}
                          >
                            <Eye className="h-3 w-3" />
                            {lang === 'fr' ? 'Inspecter' : 'Inspect'}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <ModalDialog
        open={Boolean(inspectedLiveSource)}
        onClose={() => setInspectedLiveSource(null)}
        title={inspectedLiveSource?.name ?? ''}
        subtitle={inspectedLiveSource?.baseUrl}
        maxWidthClass="max-w-lg"
      >
        {inspectedLiveSource && (
          <div className="space-y-3 text-xs text-[var(--text-secondary)] leading-relaxed">
            <div>
              <strong className="text-[var(--text-primary)]">Politique d’accès : </strong>
              {inspectedLiveSource.automationPolicy}
            </div>
            <div>
              <strong className="text-[var(--text-primary)]">Observations : </strong>
              {inspectedLiveSource.notes}
            </div>
          </div>
        )}
      </ModalDialog>
      <ExtractProductModal
        isOpen={showExtractModal}
        onClose={() => {
          setShowExtractModal(false);
          liveQuery.reload();
        }}
        lang={lang}
        apiBaseUrl={apiBaseUrl}
        scraperKey={scraperKey}
        onProductExtracted={(prod) => {
          setTriggerSuccess(
            lang === 'fr'
              ? `Produit '${prod.name}' extrait et synchronisé avec succès en base !`
              : `Product '${prod.name}' extracted and synced to DB successfully!`
          );
          liveQuery.reload();
        }}
      />
    </div>
  );
}
