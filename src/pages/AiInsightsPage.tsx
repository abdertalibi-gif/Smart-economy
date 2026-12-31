import { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Play,
  RefreshCw,
  Search,
} from 'lucide-react';
import type {
  Currency,
  Language,
  MlForecastResponse,
  MlModelState,
} from '../types';
import { formatCurrency, formatDateShort, formatPercent } from '../lib/utils';
import { getUiCopy } from '../lib/i18n';
import { useAsyncData } from '../hooks/useAsyncData';
import { useLiveRevision } from '../services/liveSync';
import { intelligenceService } from '../services/intelligenceService';
import { getInMemoryScraperApiKey, setInMemoryScraperApiKey } from '../services/sessionAuth';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Input, Select } from '../components/ui/input';
import { LiveStatusBanner } from '../components/common/LiveStatusBanner';
import { ErrorStateView, LoadingSkeletonGrid } from '../components/common/StateViews';

const CLUSTER_COLORS = ['#6366F1', '#06B6D4', '#10B981', '#F59E0B', '#EC4899', '#8B5CF6'];

function formatPlainPrice(val: number | null | undefined, code?: string): string {
  if (val == null || !Number.isFinite(val)) return 'N/D';
  const num = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(val);
  return code ? `${num} ${code}` : num;
}

function renderStateMeta(state: MlModelState | 'training', lang: Language) {
  switch (state) {
    case 'ready':
      return {
        label: lang === 'fr' ? 'Résultat disponible' : 'Result available',
        color: 'text-[#10B981]',
        Icon: CheckCircle2,
      };
    case 'training':
      return {
        label: lang === 'fr' ? 'Entraînement…' : 'Training…',
        color: 'text-[#06B6D4]',
        Icon: RefreshCw,
      };
    case 'insufficient_data':
      return {
        label: lang === 'fr' ? 'Données insuffisantes' : 'Insufficient data',
        color: 'text-[#F59E0B]',
        Icon: AlertTriangle,
      };
    case 'error':
    case 'failed':
      return {
        label: lang === 'fr' ? 'Erreur' : 'Error',
        color: 'text-[#EF4444]',
        Icon: AlertOctagon,
      };
    default:
      return {
        label: lang === 'fr' ? 'Modèle non entraîné' : 'Model not trained',
        color: 'text-[#F59E0B]',
        Icon: Clock3,
      };
  }
}

export function AiInsightsPage({
  currency,
  lang,
  apiBaseUrl,
}: {
  currency: Currency;
  lang: Language;
  apiBaseUrl: string;
}) {
  const copy = getUiCopy(lang);
  const [apiKey, setApiKey] = useState(() => getInMemoryScraperApiKey());
  const [training, setTraining] = useState(false);
  const [trainFeedback, setTrainFeedback] = useState<string | null>(null);
  const [trainError, setTrainError] = useState<string | null>(null);

  const liveRevision = useLiveRevision();
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [forecastData, setForecastData] = useState<MlForecastResponse | null>(null);
  const [forecastLoading, setForecastLoading] = useState(false);
  const [forecastError, setForecastError] = useState<string | null>(null);

  // Interactive browsing controls for full content visibility
  const [clusterFilter, setClusterFilter] = useState<string>('all');
  const [clusterSearch, setClusterSearch] = useState('');
  const [showAllClusters, setShowAllClusters] = useState(false);

  const [anomalyTypeFilter, setAnomalyTypeFilter] = useState<string>('all');
  const [showAllAnomalies, setShowAllAnomalies] = useState(false);

  const [recSearch, setRecSearch] = useState('');
  const [recPositionFilter, setRecPositionFilter] = useState<string>('all');
  const [showAllRecs, setShowAllRecs] = useState(false);

  const liveQuery = useAsyncData(async () => {
    const [status, overview, quality, clustering, anomalies, recommendations, products, health] =
      await Promise.all([
        intelligenceService.getMlStatus(apiBaseUrl),
        intelligenceService.getMlOverview(apiBaseUrl),
        intelligenceService.getMlDataQuality(apiBaseUrl),
        intelligenceService.getMlClustering(apiBaseUrl),
        intelligenceService.getMlAnomalies(apiBaseUrl),
        intelligenceService.getMlRecommendations(apiBaseUrl),
        intelligenceService.getProducts(apiBaseUrl),
        intelligenceService.checkBackendHealth(apiBaseUrl).catch(() => null),
      ]);
    return {
      status,
      overview,
      quality,
      clustering,
      anomalies,
      recommendations,
      products,
      authRequired: health?.auth_required ?? false,
    };
  }, [apiBaseUrl]);

  useEffect(() => {
    if (!liveQuery.data?.products.length) {
      setSelectedProductId('');
      setForecastData(null);
      return;
    }
    const firstId = liveQuery.data.products[0].id;
    setSelectedProductId((prev) =>
      prev && liveQuery.data?.products.some((p) => p.id === prev) ? prev : firstId
    );
  }, [liveQuery.data]);

  useEffect(() => {
    if (!selectedProductId) return;
    let active = true;
    setForecastLoading(true);
    setForecastError(null);
    intelligenceService
      .getMlForecast(selectedProductId, apiBaseUrl)
      .then((res) => {
        if (active) setForecastData(res);
      })
      .catch((err: unknown) => {
        if (active) {
          setForecastError(err instanceof Error ? err.message : 'Erreur de prévision');
        }
      })
      .finally(() => {
        if (active) setForecastLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedProductId, apiBaseUrl, liveRevision]);

  const handleTrainAll = async () => {
    setTrainError(null);
    setTrainFeedback(null);
    const authRequired = liveQuery.data?.authRequired ?? false;
    if (authRequired && !apiKey.trim()) {
      setTrainError(
        lang === 'fr'
          ? 'Veuillez saisir la clé SCRAPER_API_KEY pour déclencher l’entraînement.'
          : 'Please enter SCRAPER_API_KEY to trigger model training.'
      );
      return;
    }
    setTraining(true);
    try {
      const res = await intelligenceService.trainMlModels(apiKey.trim(), apiBaseUrl);
      setTrainFeedback(
        lang === 'fr'
          ? `Pipeline ML exécuté (statut global : "${res.status}").`
          : `ML pipeline completed (overall status: "${res.status}").`
      );
      liveQuery.reload();
    } catch (err: unknown) {
      setTrainError(err instanceof Error ? err.message : 'Erreur lors de l’entraînement ML.');
    } finally {
      setTraining(false);
    }
  };

  const clusterDistribution = useMemo(() => {
    const clusters = liveQuery.data?.clustering.clusters ?? [];
    const counts = new Map<string, number>();
    for (const c of clusters) {
      counts.set(c.cluster_label, (counts.get(c.cluster_label) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [liveQuery.data?.clustering.clusters]);

  const filteredClusters = useMemo(() => {
    const clusters = liveQuery.data?.clustering.clusters ?? [];
    const q = clusterSearch.trim().toLowerCase();
    return clusters.filter((c) => {
      if (clusterFilter !== 'all' && c.cluster_label !== clusterFilter) return false;
      if (q && !`${c.product_name} ${c.category ?? ''} ${c.cluster_label}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [liveQuery.data?.clustering.clusters, clusterFilter, clusterSearch]);

  const filteredAnomalies = useMemo(() => {
    const list = liveQuery.data?.anomalies.anomalies ?? [];
    if (anomalyTypeFilter === 'all') return list;
    return list.filter((a) => a.anomaly_type === anomalyTypeFilter);
  }, [liveQuery.data?.anomalies.anomalies, anomalyTypeFilter]);

  const positioningOptions = useMemo(() => {
    const recs = liveQuery.data?.recommendations.recommendations ?? [];
    return Array.from(
      new Set(recs.map((r) => r.positioning).filter((p): p is string => Boolean(p)))
    ).sort();
  }, [liveQuery.data?.recommendations.recommendations]);

  const filteredRecommendations = useMemo(() => {
    const list = liveQuery.data?.recommendations.recommendations ?? [];
    const q = recSearch.trim().toLowerCase();
    return list.filter((r) => {
      if (recPositionFilter !== 'all' && r.positioning !== recPositionFilter) return false;
      if (
        q &&
        !`${r.product_name ?? ''} ${r.sub_category ?? ''} ${r.positioning ?? ''} ${r.explanation ?? ''}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [liveQuery.data?.recommendations.recommendations, recSearch, recPositionFilter]);

  if (liveQuery.loading) return <LoadingSkeletonGrid rows={4} />;
  if (liveQuery.error || !liveQuery.data) {
    return (
      <div className="space-y-4">
        <LiveStatusBanner lang={lang} />
        <ErrorStateView
          title={lang === 'fr' ? 'API ML inaccessible' : 'ML API Unreachable'}
          message={liveQuery.error ?? 'Erreur de connexion'}
          retryLabel={copy.retry}
          onRetry={liveQuery.reload}
        />
      </div>
    );
  }

  const { status, overview, quality, clustering, anomalies, recommendations, products, authRequired } =
    liveQuery.data;

  const modelCards = [
    { key: 'sentiment', title: 'NLP Sentiment (Multilingue)', entry: status.models.sentiment },
    { key: 'clustering', title: 'Product Clustering (K-Means)', entry: status.models.clustering },
    { key: 'anomaly', title: 'Price Anomalies (IQR + Z-Score)', entry: status.models.anomaly },
    { key: 'forecasting', title: 'Price Forecasting (Ridge)', entry: status.models.forecasting },
    { key: 'recommendations', title: 'Price Recommendations', entry: status.models.recommendations },
  ];

  const displayedClusters = showAllClusters ? filteredClusters : filteredClusters.slice(0, 12);
  const displayedAnomalies = showAllAnomalies ? filteredAnomalies : filteredAnomalies.slice(0, 10);
  const displayedRecs = showAllRecs ? filteredRecommendations : filteredRecommendations.slice(0, 10);

  return (
    <div className="space-y-6">
      <LiveStatusBanner lang={lang} lastUpdatedAt={status.last_updated_at} />

      {/* Training Trigger & Global Data Readiness */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <CardTitle>
                {lang === 'fr' ? 'Pipeline ML & NLP' : 'ML & NLP Pipeline'}
              </CardTitle>
            </div>
            <span className="text-xs font-mono text-[var(--text-muted)]">
              {lang === 'fr' ? 'Dernière mise à jour :' : 'Last updated:'}{' '}
              {status.last_updated_at
                ? formatDateShort(status.last_updated_at, lang)
                : lang === 'fr'
                  ? 'Jamais entraîné'
                  : 'Never trained'}
            </span>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            {authRequired && (
              <Input
                type="password"
                value={apiKey}
                onChange={(e) => {
                  const val = e.target.value;
                  setApiKey(val);
                  setInMemoryScraperApiKey(val);
                }}
                placeholder="SCRAPER_API_KEY (Bearer token)"
                className="max-w-sm"
              />
            )}
            <Button variant="primary" size="md" disabled={training} onClick={handleTrainAll}>
              <Play className="h-4 w-4" />
              {training
                ? lang === 'fr'
                  ? 'Entraînement en cours…'
                  : 'Training models…'
                : lang === 'fr'
                  ? 'Lancer l’entraînement ML'
                  : 'Train ML Models'}
            </Button>
            <Button variant="outline" size="md" onClick={liveQuery.reload}>
              <RefreshCw className="h-4 w-4" />
              {lang === 'fr' ? 'Actualiser' : 'Refresh'}
            </Button>
          </div>

          {trainError && <div className="text-xs text-[#EF4444] font-medium">{trainError}</div>}
          {trainFeedback && (
            <div className="text-xs text-[#10B981] font-medium">{trainFeedback}</div>
          )}

          {/* Data Readiness Summary */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-2">
            <div className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-3">
              <div className="text-[11px] text-[var(--text-muted)]">Produits vérifiés</div>
              <div className="font-mono text-lg font-semibold mt-0.5 tabular-nums">
                {quality.counts.products}
              </div>
            </div>
            <div className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-3">
              <div className="text-[11px] text-[var(--text-muted)]">Observations prix</div>
              <div className="font-mono text-lg font-semibold mt-0.5 tabular-nums">
                {quality.counts.price_records}
              </div>
            </div>
            <div className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-3">
              <div className="text-[11px] text-[var(--text-muted)]">Avis clients réels</div>
              <div className="font-mono text-lg font-semibold mt-0.5 tabular-nums">
                {quality.counts.reviews}
              </div>
            </div>
            <div className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-3">
              <div className="text-[11px] text-[var(--text-muted)]">Séries prévisibles (≥6 pts)</div>
              <div className="font-mono text-lg font-semibold mt-0.5 tabular-nums">
                {quality.counts.forecast_eligible_series}
              </div>
            </div>
            <div className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-3">
              <div className="text-[11px] text-[var(--text-muted)]">Score Qualité / Devises</div>
              <div className="font-mono text-xs font-semibold mt-1">
                {quality.quality_score != null ? `${quality.quality_score.toFixed(1)}/100 · ` : ''}
                {Object.keys(quality.currencies_present).length > 0
                  ? Object.entries(quality.currencies_present)
                      .map(([c, n]) => `${c}: ${n}`)
                      .join(' · ')
                  : '—'}
              </div>
            </div>
          </div>

          {quality.warnings && quality.warnings.length > 0 && (
            <div className="rounded-lg bg-[#F59E0B]/10 border border-[#F59E0B]/30 px-3 py-2 text-[11px] text-[#F59E0B] space-y-0.5">
              {quality.warnings.map((w, idx) => (
                <div key={idx}>• {w}</div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 5 Model Status Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
        {modelCards.map(({ key, title, entry }) => {
          const hasRun = Boolean(entry.last_trained_at);
          const isOnDemandReady = key === 'forecasting' && entry.state === 'ready' && !hasRun;
          const effectiveState = training
            ? 'training'
            : entry.state === 'ready' && !hasRun && !isOnDemandReady
              ? 'insufficient_data'
              : entry.state;
          const meta = renderStateMeta(effectiveState, lang);
          const StatusIcon = meta.Icon;
          const displayLabel = isOnDemandReady
            ? lang === 'fr'
              ? 'Prêt (à la demande)'
              : 'Ready (on demand)'
            : !training && entry.state === 'ready' && !hasRun
              ? lang === 'fr'
                ? 'Aucun run exécuté'
                : 'Not yet trained'
              : meta.label;
          const borderAccent =
            effectiveState === 'ready'
              ? 'border-[#10B981]/30'
              : effectiveState === 'failed'
                ? 'border-[#EF4444]/30'
                : effectiveState === 'insufficient_data'
                  ? 'border-[#F59E0B]/30'
                  : '';
          return (
            <Card key={key} className={`p-4 flex flex-col justify-between gap-3 ${borderAccent}`}>
              <div className="space-y-2">
                <div className="text-xs font-semibold text-[var(--text-primary)] leading-snug">
                  {title}
                </div>
                <div className={`inline-flex items-center gap-1.5 text-xs font-medium ${meta.color}`}>
                  <StatusIcon className={`h-3.5 w-3.5 shrink-0 ${training ? 'animate-spin' : ''}`} />
                  <span>{displayLabel}</span>
                </div>
                {entry.message && (
                  <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                    {entry.message}
                  </p>
                )}
              </div>
              <div className="pt-2 border-t border-[var(--border-subtle)]/70 flex items-center justify-between gap-2 text-[11px]">
                <span className="text-[var(--text-muted)]">
                  {isOnDemandReady
                    ? lang === 'fr'
                      ? 'Mode'
                      : 'Mode'
                    : lang === 'fr'
                      ? 'Dernier run'
                      : 'Last run'}
                </span>
                <span
                  className={`font-mono ${
                    hasRun || isOnDemandReady ? 'text-[var(--text-primary)]' : 'text-[#F59E0B]'
                  }`}
                >
                  {hasRun
                    ? formatDateShort(entry.last_trained_at!, lang)
                    : isOnDemandReady
                      ? lang === 'fr'
                        ? 'À la demande'
                        : 'On demand'
                      : lang === 'fr'
                        ? 'Non exécuté'
                        : 'Never'}
                </span>
              </div>
            </Card>
          );
        })}
      </div>

      {/* Clustering & Anomalies */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle>
              {lang === 'fr'
                ? `Segmentation Produits K-Means (${filteredClusters.length}/${clustering.total_clustered})`
                : `Product Clustering K-Means (${filteredClusters.length}/${clustering.total_clustered})`}
            </CardTitle>
            <CardDescription>
              {clustering.model_status === 'ready' && clustering.metrics
                ? `K=${clustering.metrics.n_clusters ?? '—'} · ${clustering.metrics.currency ?? '—'} · Silhouette=${clustering.metrics.silhouette_score ?? '—'}${clustering.metrics.davies_bouldin_index != null ? ` · DB=${clustering.metrics.davies_bouldin_index}` : ''}${clustering.metrics.calinski_harabasz_index != null ? ` · CH=${clustering.metrics.calinski_harabasz_index}` : ''}`
                : clustering.message ??
                  (lang === 'fr'
                    ? 'En attente de données suffisantes et d’entraînement.'
                    : 'Awaiting sufficient data and training.')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {clustering.model_status !== 'ready' || clustering.clusters.length === 0 ? (
              <div className="text-xs text-[var(--text-secondary)] py-6 text-center">
                {clustering.model_status === 'not_trained'
                  ? lang === 'fr'
                    ? 'Modèle de clustering non entraîné (minimum 4 produits avec prix valides requis).'
                    : 'Clustering model not trained yet (minimum 4 priced products required).'
                  : clustering.message ??
                    (lang === 'fr'
                      ? 'Données insuffisantes pour calculer des clusters fiables.'
                      : 'Insufficient data to compute reliable clusters.')}
              </div>
            ) : (
              <>
                {clusterDistribution.length > 0 && (
                  <div className="space-y-1.5">
                    {clusterDistribution.map(([label, cnt], idx) => {
                      const pct = Math.round((cnt / Math.max(1, clustering.total_clustered)) * 100);
                      return (
                        <div key={label} className="text-[11px] space-y-1">
                          <div className="flex justify-between">
                            <button
                              type="button"
                              onClick={() =>
                                setClusterFilter((prev) => (prev === label ? 'all' : label))
                              }
                              className={`font-medium cursor-pointer hover:underline ${
                                clusterFilter === label
                                  ? 'text-[#6366F1]'
                                  : 'text-[var(--text-primary)]'
                              }`}
                            >
                              {label}
                            </button>
                            <span className="font-mono text-[var(--text-muted)]">
                              {cnt} ({pct}%)
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[var(--bg-app)] overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${Math.max(2, pct)}%`,
                                backgroundColor: CLUSTER_COLORS[idx % CLUSTER_COLORS.length],
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[160px]">
                    <Search className="h-3.5 w-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <Input
                      value={clusterSearch}
                      onChange={(e) => setClusterSearch(e.target.value)}
                      placeholder={lang === 'fr' ? 'Filtrer produit…' : 'Filter product…'}
                      className="pl-8 h-8 text-xs"
                    />
                  </div>
                  <Select
                    value={clusterFilter}
                    onChange={(e) => setClusterFilter(e.target.value)}
                    className="h-8 text-xs"
                  >
                    <option value="all">{lang === 'fr' ? 'Tous les segments' : 'All segments'}</option>
                    {clusterDistribution.map(([label]) => (
                      <option key={label} value={label}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="overflow-x-auto max-h-[360px] overflow-y-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-[var(--bg-card)]">
                      <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                        <th className="py-2 pr-3 font-medium">Produit</th>
                        <th className="py-2 px-3 font-medium">Segment</th>
                        <th className="py-2 pl-3 font-medium text-right">Distance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {displayedClusters.map((c) => (
                        <tr key={c.product_id}>
                          <td className="py-2 pr-3 font-medium text-[var(--text-primary)] truncate max-w-[210px]">
                            {c.product_name}
                          </td>
                          <td className="py-2 px-3 text-[#06B6D4] whitespace-nowrap">{c.cluster_label}</td>
                          <td className="py-2 pl-3 text-right font-mono tabular-nums">
                            {c.distance_to_center.toFixed(3)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {filteredClusters.length > 12 && (
                  <div className="flex justify-center">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setShowAllClusters((p) => !p)}
                    >
                      {showAllClusters
                        ? lang === 'fr'
                          ? 'Réduire (12 produits)'
                          : 'Show less (12 products)'
                        : lang === 'fr'
                          ? `Voir tout (${filteredClusters.length} produits)`
                          : `Show all (${filteredClusters.length} products)`}
                    </Button>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle>
                  {lang === 'fr'
                    ? `Anomalies (${filteredAnomalies.length}/${anomalies.total_anomalies})`
                    : `Anomalies (${filteredAnomalies.length}/${anomalies.total_anomalies})`}
                </CardTitle>
              </div>
              {anomalies.anomalies.length > 0 && (
                <Select
                  value={anomalyTypeFilter}
                  onChange={(e) => setAnomalyTypeFilter(e.target.value)}
                  className="h-8 text-xs"
                >
                  <option value="all">{lang === 'fr' ? 'Tous types' : 'All types'}</option>
                  <option value="data_error">{lang === 'fr' ? 'Écart extrême / erreur' : 'Data error'}</option>
                  <option value="statistical_outlier">{lang === 'fr' ? 'Valeur atypique' : 'Statistical outlier'}</option>
                </Select>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {anomalies.model_status !== 'ready' ? (
              <div className="text-xs text-[var(--text-secondary)] py-6 text-center">
                {anomalies.message ??
                  (lang === 'fr'
                    ? 'Lancez l’entraînement ML lorsque ≥ 5 observations comparables sont présentes.'
                    : 'Run ML training when ≥ 5 comparable price observations are available.')}
              </div>
            ) : filteredAnomalies.length === 0 ? (
              <div className="text-xs text-[#10B981] py-6 text-center">
                {lang === 'fr'
                  ? 'Aucune anomalie tarifaire significative détectée dans cette sélection.'
                  : 'No significant price anomalies detected in this selection.'}
              </div>
            ) : (
              <>
                <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-[var(--bg-card)]">
                      <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                        <th className="py-2 pr-3 font-medium">Produit</th>
                        <th className="py-2 px-2 font-medium text-right">Observé</th>
                        <th className="py-2 px-2 font-medium text-right">Référence</th>
                        <th className="py-2 pl-2 font-medium text-right">Écart</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {displayedAnomalies.map((a) => {
                        const prodCurrency =
                          a.currency ?? products.find((p) => Number(p.id) === a.product_id)?.currency;
                        return (
                          <tr key={a.id}>
                            <td className="py-2 pr-3 max-w-[210px]">
                              <div className="font-medium text-[var(--text-primary)] truncate">
                                {a.product_name}
                              </div>
                              <div className="text-[10px] text-[var(--text-muted)] font-mono">
                                {a.sub_category ?? '—'}
                                {a.peer_group_size ? ` · n=${a.peer_group_size}` : ''}
                                {a.anomaly_type ? ` · ${a.anomaly_type}` : ''}
                              </div>
                            </td>
                            <td className="py-2 px-2 text-right font-mono tabular-nums whitespace-nowrap">
                              {formatCurrency(a.observed_price, currency, prodCurrency)}
                            </td>
                            <td className="py-2 px-2 text-right font-mono text-[var(--text-muted)] tabular-nums whitespace-nowrap">
                              {formatCurrency(a.reference_price, currency, prodCurrency)}
                            </td>
                            <td
                              className={`py-2 pl-2 text-right font-mono font-semibold tabular-nums whitespace-nowrap ${
                                a.pct_gap > 0 ? 'text-[#EF4444]' : 'text-[#10B981]'
                              }`}
                            >
                              {formatPercent(a.pct_gap)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {filteredAnomalies.length > 10 && (
                  <div className="flex justify-center">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setShowAllAnomalies((p) => !p)}
                    >
                      {showAllAnomalies
                        ? lang === 'fr'
                          ? 'Réduire (10 anomalies)'
                          : 'Show less (10 anomalies)'
                        : lang === 'fr'
                          ? `Voir toutes les anomalies (${filteredAnomalies.length})`
                          : `Show all anomalies (${filteredAnomalies.length})`}
                    </Button>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Forecasting & Recommendations */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle>
              {lang === 'fr' ? 'Prévision de Prix' : 'Price Forecast'}
            </CardTitle>
            <CardDescription>
              {lang === 'fr'
                ? `${quality.counts.forecast_eligible_series} série(s) éligible(s)`
                : `${quality.counts.forecast_eligible_series} eligible series`}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {products.length === 0 ? (
              <div className="text-xs text-[var(--text-secondary)]">
                {lang === 'fr'
                  ? 'Aucun produit disponible pour évaluer une prévision.'
                  : 'No products available for forecasting.'}
              </div>
            ) : (
              <>
                <Select
                  value={selectedProductId}
                  onChange={(e) => setSelectedProductId(e.target.value)}
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      #{p.id} — {p.name} ({p.platform})
                    </option>
                  ))}
                </Select>
                {forecastLoading && (
                  <div className="text-xs text-[var(--text-muted)]">
                    {lang === 'fr' ? 'Calcul de la prévision…' : 'Computing forecast…'}
                  </div>
                )}
                {forecastError && <div className="text-xs text-[#EF4444]">{forecastError}</div>}
                {!forecastLoading && forecastData && forecastData.status !== 'success' && (
                  <div className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-3 text-xs text-[var(--text-secondary)]">
                    <div className="font-mono font-semibold text-[#F59E0B]">
                      {lang === 'fr' ? 'Données insuffisantes' : 'Insufficient data'} ({forecastData.observations ?? 0}/{forecastData.min_required ?? 6})
                    </div>
                  </div>
                )}
                {!forecastLoading && forecastData && forecastData.status === 'success' && (
                  <div className="space-y-3 text-xs">
                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-2.5">
                        <div className="text-[var(--text-muted)]">MAE (Test)</div>
                        <div className="font-mono font-semibold mt-0.5">
                          {forecastData.metrics?.mae != null
                            ? formatCurrency(forecastData.metrics.mae, currency, forecastData.currency)
                            : 'N/D'}
                        </div>
                      </div>
                      <div className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-2.5">
                        <div className="text-[var(--text-muted)]">RMSE (Test)</div>
                        <div className="font-mono font-semibold mt-0.5">
                          {forecastData.metrics?.rmse != null
                            ? formatCurrency(forecastData.metrics.rmse, currency, forecastData.currency)
                            : 'N/D'}
                        </div>
                      </div>
                      <div className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-2.5">
                        <div className="text-[var(--text-muted)]">Baseline Naïve MAE</div>
                        <div className="font-mono font-semibold mt-0.5">
                          {forecastData.metrics?.baseline_naive_mae != null
                            ? formatCurrency(forecastData.metrics.baseline_naive_mae, currency, forecastData.currency)
                            : 'N/D'}
                        </div>
                      </div>
                    </div>
                    {forecastData.limitation_note && (
                      <div className="rounded-lg bg-[#F59E0B]/10 border border-[#F59E0B]/30 px-3 py-2 text-xs text-[#F59E0B]">
                        {forecastData.limitation_note}
                      </div>
                    )}
                    <div className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)]">
                      {(forecastData.forecasts ?? []).map((fc) => (
                        <div key={fc.date} className="px-3 py-2 flex items-center justify-between">
                          <span className="font-mono text-[var(--text-muted)]">
                            {fc.date} (Prédiction)
                          </span>
                          <span className="font-mono font-semibold text-[#6366F1]">
                            {formatCurrency(fc.predicted_price, currency, forecastData.currency)}
                          </span>
                          <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                            [{formatCurrency(fc.lower_bound, currency, forecastData.currency)} –{' '}
                            {formatCurrency(fc.upper_bound, currency, forecastData.currency)}]
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              {lang === 'fr'
                ? `Recommandations (${filteredRecommendations.length}/${recommendations.total})`
                : `Recommendations (${filteredRecommendations.length}/${recommendations.total})`}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {recommendations.model_status !== 'ready' || recommendations.recommendations.length === 0 ? (
              <div className="text-xs text-[var(--text-secondary)] py-6 text-center">
                {recommendations.message ??
                  (lang === 'fr'
                    ? 'Aucune recommandation générée pour le moment.'
                    : 'No recommendations generated yet.')}
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[160px]">
                    <Search className="h-3.5 w-3.5 text-[var(--text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <Input
                      value={recSearch}
                      onChange={(e) => setRecSearch(e.target.value)}
                      placeholder={lang === 'fr' ? 'Filtrer recommandation…' : 'Filter recommendation…'}
                      className="pl-8 h-8 text-xs"
                    />
                  </div>
                  <Select
                    value={recPositionFilter}
                    onChange={(e) => setRecPositionFilter(e.target.value)}
                    className="h-8 text-xs"
                  >
                    <option value="all">{lang === 'fr' ? 'Tous positionnements' : 'All positioning'}</option>
                    {positioningOptions.map((pos) => (
                      <option key={pos} value={pos}>
                        {pos}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="space-y-2.5 max-h-[420px] overflow-y-auto pr-1">
                  {displayedRecs.map((rec) => (
                    <div
                      key={rec.product_id}
                      className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-3 text-xs space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold text-[var(--text-primary)]">
                          {rec.product_name}
                        </span>
                        <span className="font-mono text-[11px] text-[#06B6D4] shrink-0">
                          {rec.positioning}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[var(--text-secondary)]">
                        <span>
                          Observé :{' '}
                          {rec.current_price != null
                            ? formatCurrency(rec.current_price, currency, rec.currency)
                            : 'N/D'}
                        </span>
                        <span>
                          → Recommandé :{' '}
                          <strong className="text-[#10B981]">
                            {rec.recommended_price != null
                              ? formatCurrency(rec.recommended_price, currency, rec.currency)
                              : 'Données insuffisantes'}
                          </strong>
                        </span>
                        {rec.confidence != null && (
                          <span className="text-[11px] text-[var(--text-muted)]">
                            conf. {Math.round(rec.confidence * 100)}%
                          </span>
                        )}
                      </div>
                      {rec.peer_median != null && (
                        <div className="text-[11px] font-mono text-[var(--text-muted)]">
                          Médiane pairs : {formatCurrency(rec.peer_median, currency, rec.currency)}
                          {rec.peer_count ? ` (n=${rec.peer_count})` : ''}
                          {rec.uncertainty_low != null && rec.uncertainty_high != null
                            ? ` · IQR [${formatCurrency(rec.uncertainty_low, currency, rec.currency)} – ${formatCurrency(rec.uncertainty_high, currency, rec.currency)}]`
                            : ''}
                        </div>
                      )}
                      <p className="text-[var(--text-muted)] leading-relaxed">{rec.explanation}</p>
                    </div>
                  ))}
                </div>

                {filteredRecommendations.length > 10 && (
                  <div className="flex justify-center">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setShowAllRecs((p) => !p)}
                    >
                      {showAllRecs
                        ? lang === 'fr'
                          ? 'Réduire (10 recommandations)'
                          : 'Show less (10 recommendations)'
                        : lang === 'fr'
                          ? `Voir tout (${filteredRecommendations.length} recommandations)`
                          : `Show all (${filteredRecommendations.length} recommendations)`}
                    </Button>
                  </div>
                )}
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* EDA Summary Footer */}
      <Card>
        <CardHeader>
          <CardTitle>
            {lang === 'fr' ? 'Synthèse EDA par Devise' : 'Currency-Isolated EDA Summary'}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {Object.keys(overview.eda_summary.price_by_currency).length === 0 ? (
            <div className="text-xs text-[var(--text-secondary)]">
              {lang === 'fr'
                ? 'Aucun enregistrement de prix valide en base de données.'
                : 'No valid price records in the database.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {Object.entries(overview.eda_summary.price_by_currency).map(([curr, stats]) => (
                <div
                  key={curr}
                  className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-3.5 text-xs space-y-1.5"
                >
                  <div className="font-semibold text-[var(--text-primary)]">
                    {curr} ({stats.count} obs.)
                  </div>
                  <div className="font-mono text-[var(--text-secondary)]">
                    Moy: {formatPlainPrice(stats.mean, curr)} · Méd: {formatPlainPrice(stats.median, curr)}
                  </div>
                  <div className="font-mono text-[var(--text-muted)]">
                    Min: {formatPlainPrice(stats.min)} · Max: {formatPlainPrice(stats.max)} · σ:{' '}
                    {formatPlainPrice(stats.std)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
