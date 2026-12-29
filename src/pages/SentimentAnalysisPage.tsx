import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  ExternalLink,
  MessageSquareText,
  Search,
  Send,
  Star,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import type { Language, MlSentimentPredictResponse, SentimentPolarity } from '../types';
import { formatDateShort, safeExternalUrl } from '../lib/utils';
import { getUiCopy } from '../lib/i18n';
import { useAsyncData } from '../hooks/useAsyncData';
import { intelligenceService } from '../services/intelligenceService';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { SentimentChart } from '../components/charts/SentimentChart';
import { LiveStatusBanner } from '../components/common/LiveStatusBanner';
import { EmptyStateView, ErrorStateView, LoadingSkeletonGrid } from '../components/common/StateViews';

const LANGUAGE_LABELS: Record<string, { fr: string; en: string; color: string }> = {
  fr: { fr: 'Français', en: 'French', color: '#6366F1' },
  ar: { fr: 'Arabe', en: 'Arabic', color: '#10B981' },
  darija: { fr: 'Darija', en: 'Darija', color: '#06B6D4' },
  en: { fr: 'Anglais', en: 'English', color: '#F59E0B' },
  unknown: { fr: 'Indéterminé', en: 'Unknown', color: '#94A3B8' },
};

const SENTIMENT_META: Record<
  SentimentPolarity,
  { fr: string; en: string; className: string }
> = {
  positive: {
    fr: 'Positif',
    en: 'Positive',
    className: 'bg-[#10B981]/10 border-[#10B981]/30 text-[#10B981]',
  },
  neutral: {
    fr: 'Neutre',
    en: 'Neutral',
    className: 'bg-[#F59E0B]/10 border-[#F59E0B]/30 text-[#F59E0B]',
  },
  negative: {
    fr: 'Négatif',
    en: 'Negative',
    className: 'bg-[#EF4444]/10 border-[#EF4444]/30 text-[#EF4444]',
  },
};

export function SentimentAnalysisPage({
  lang,
  apiBaseUrl,
}: {
  lang: Language;
  apiBaseUrl: string;
}) {
  const copy = getUiCopy(lang);
  const [testText, setTestText] = useState('');
  const [predicting, setPredicting] = useState(false);
  const [prediction, setPrediction] = useState<MlSentimentPredictResponse | null>(null);
  const [predictError, setPredictError] = useState<string | null>(null);

  const [sentimentFilter, setSentimentFilter] = useState<'all' | SentimentPolarity>('all');
  const [reviewSearch, setReviewSearch] = useState('');
  const [showAllReviews, setShowAllReviews] = useState(false);

  const liveQuery = useAsyncData(async () => {
    const [overview, reviews] = await Promise.all([
      intelligenceService.getMlSentimentOverview(apiBaseUrl),
      intelligenceService.getReviews(apiBaseUrl).catch(() => []),
    ]);
    return { overview, reviews };
  }, [apiBaseUrl]);

  const handlePredict = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testText.trim()) return;
    setPredicting(true);
    setPredictError(null);
    try {
      const res = await intelligenceService.predictSentiment(testText.trim(), apiBaseUrl);
      setPrediction(res);
    } catch (err: unknown) {
      setPredictError(err instanceof Error ? err.message : 'Erreur d’inférence');
    } finally {
      setPredicting(false);
    }
  };

  const filteredReviews = useMemo(() => {
    const list = liveQuery.data?.reviews ?? [];
    const q = reviewSearch.trim().toLowerCase();
    return list.filter((r) => {
      if (sentimentFilter !== 'all' && r.sentimentLabel !== sentimentFilter) return false;
      if (q) {
        const hay = `${r.productName} ${r.author} ${r.text} ${r.platform}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [liveQuery.data?.reviews, sentimentFilter, reviewSearch]);

  if (liveQuery.loading) return <LoadingSkeletonGrid rows={4} />;
  if (liveQuery.error || !liveQuery.data) {
    return (
      <div className="space-y-4">
        <LiveStatusBanner lang={lang} />
        <ErrorStateView
          title={copy.errorTitle}
          message={liveQuery.error ?? 'Erreur'}
          retryLabel={copy.retry}
          onRetry={liveQuery.reload}
        />
      </div>
    );
  }

  const { overview, reviews } = liveQuery.data;
  const metrics = overview.evaluation_metrics;
  const isReady = overview.model_status === 'ready';
  const languageEntries = Object.entries(overview.language_distribution || {}).sort(
    (a, b) => b[1] - a[1]
  );
  const totalLangCount = Math.max(
    1,
    languageEntries.reduce((sum, [, cnt]) => sum + cnt, 0)
  );
  const displayedReviews = showAllReviews ? filteredReviews : filteredReviews.slice(0, 12);

  return (
    <div className="space-y-6">
      <LiveStatusBanner lang={lang} lastUpdatedAt={overview.last_trained_at} />

      {/* Model Status Banner */}
      <div
        className={`rounded-xl bg-[var(--bg-card)] border p-4 flex flex-wrap items-center justify-between gap-3 ${
          isReady ? 'border-[#10B981]/35' : 'border-[#F59E0B]/35'
        }`}
      >
        <div className="flex items-start gap-3">
          {isReady ? (
            <CheckCircle2 className="h-5 w-5 text-[#10B981] shrink-0 mt-0.5" />
          ) : overview.model_status === 'insufficient_data' ? (
            <AlertTriangle className="h-5 w-5 text-[#F59E0B] shrink-0 mt-0.5" />
          ) : (
            <Clock3 className="h-5 w-5 text-[#F59E0B] shrink-0 mt-0.5" />
          )}
          <div className="text-xs leading-relaxed text-[var(--text-secondary)]">
            <div className="font-semibold text-[var(--text-primary)]">
              {isReady
                ? lang === 'fr'
                  ? `Modèle prêt · ${overview.total_analyzed}/${overview.total_reviews} avis`
                  : `Model ready · ${overview.total_analyzed}/${overview.total_reviews} reviews`
                : overview.model_status === 'insufficient_data'
                  ? lang === 'fr'
                    ? 'Données insuffisantes'
                    : 'Insufficient data'
                  : lang === 'fr'
                    ? 'Non entraîné'
                    : 'Not trained'}
            </div>
          </div>
        </div>
        {overview.last_trained_at && (
          <span className="font-mono text-xs text-[var(--text-muted)]">
            {formatDateShort(overview.last_trained_at, lang)}
          </span>
        )}
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-5">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>{lang === 'fr' ? 'Avis positifs (NLP)' : 'Positive (NLP)'}</span>
            <ThumbsUp className="h-4 w-4 text-[#10B981]" />
          </div>
          <div className="font-mono text-2xl font-semibold text-[#10B981] tabular-nums mt-2">
            {overview.positive}{' '}
            <span className="text-xs text-[var(--text-muted)]">({overview.positive_pct}%)</span>
          </div>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>{lang === 'fr' ? 'Avis neutres (NLP)' : 'Neutral (NLP)'}</span>
            <MessageSquareText className="h-4 w-4 text-[#F59E0B]" />
          </div>
          <div className="font-mono text-2xl font-semibold text-[#F59E0B] tabular-nums mt-2">
            {overview.neutral}{' '}
            <span className="text-xs text-[var(--text-muted)]">({overview.neutral_pct}%)</span>
          </div>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
            <span>{lang === 'fr' ? 'Avis négatifs (NLP)' : 'Negative (NLP)'}</span>
            <ThumbsDown className="h-4 w-4 text-[#EF4444]" />
          </div>
          <div className="font-mono text-2xl font-semibold text-[#EF4444] tabular-nums mt-2">
            {overview.negative}{' '}
            <span className="text-xs text-[var(--text-muted)]">({overview.negative_pct}%)</span>
          </div>
        </Card>
      </div>

      {overview.total_reviews === 0 ? (
        <EmptyStateView
          title={lang === 'fr' ? 'Aucune donnée réelle disponible' : 'No real data available'}
          description={
            lang === 'fr'
              ? 'Aucun avis disponible en base LIVE. Collectez des avis avant d’entraîner le pipeline NLP.'
              : 'No reviews stored in LIVE database. Collect reviews before training the NLP pipeline.'
          }
          actionLabel={copy.retry}
          onAction={liveQuery.reload}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card>
            <CardHeader>
              <CardTitle>
                {lang === 'fr' ? 'Sentiments & Langues' : 'Sentiment & Languages'}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {isReady ? (
                <SentimentChart
                  counts={{
                    positive: overview.positive,
                    neutral: overview.neutral,
                    negative: overview.negative,
                  }}
                  lang={lang}
                  height={230}
                />
              ) : (
                <div className="h-[230px] flex flex-col items-center justify-center text-center px-4 text-xs text-[var(--text-secondary)] space-y-2">
                  <div className="font-mono font-semibold text-[#F59E0B]">
                    {overview.model_status}
                  </div>
                  <p>
                    {overview.message ??
                      (lang === 'fr'
                        ? 'Distribution NLP indisponible tant que le modèle n’est pas entraîné sur un corpus suffisant.'
                        : 'NLP sentiment distribution unavailable until trained on sufficient reviews.')}
                  </p>
                </div>
              )}

              {languageEntries.length > 0 && (
                <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
                  <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                    {lang === 'fr' ? 'Répartition par langue détectée' : 'Breakdown by detected language'}
                  </div>
                  <div className="space-y-1.5">
                    {languageEntries.map(([code, count]) => {
                      const meta = LANGUAGE_LABELS[code] ?? {
                        fr: code.toUpperCase(),
                        en: code.toUpperCase(),
                        color: '#94A3B8',
                      };
                      const pct = Math.round((count / totalLangCount) * 100);
                      return (
                        <div key={code} className="space-y-1 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="text-[var(--text-primary)] font-medium">
                              {lang === 'fr' ? meta.fr : meta.en}
                            </span>
                            <span className="font-mono text-[var(--text-secondary)] tabular-nums">
                              {count} ({pct}%)
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-[var(--bg-app)] overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all"
                              style={{ width: `${pct}%`, backgroundColor: meta.color }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>
                {lang === 'fr' ? 'Évaluation & Plateformes' : 'Evaluation & Platforms'}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {!metrics ? (
                <div className="text-xs text-[var(--text-secondary)]">
                  {lang === 'fr'
                    ? 'Aucune évaluation enregistrée pour le moment.'
                    : 'No evaluation metrics recorded yet.'}
                </div>
              ) : metrics.accuracy == null ? (
                <div className="space-y-3 text-xs">
                  <div className="rounded-lg bg-[#F59E0B]/10 border border-[#F59E0B]/30 px-3 py-2.5 text-[#F59E0B]">
                    <div className="font-semibold">
                      {lang === 'fr'
                        ? 'Validation supervisée indisponible (pas de jeu de test annoté humainement)'
                        : 'Supervised validation unavailable (no human-annotated test set)'}
                    </div>
                    {(metrics.limitation ?? metrics.limitation_note) && (
                      <p className="mt-1 opacity-90">{metrics.limitation ?? metrics.limitation_note}</p>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-2.5">
                      <div className="text-[var(--text-muted)]">
                        {lang === 'fr' ? 'Méthode' : 'Method'}
                      </div>
                      <div className="font-mono font-medium mt-0.5 break-all">
                        {metrics.labeling_method ?? 'weak_supervision_star_rating'}
                      </div>
                    </div>
                    <div className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-2.5">
                      <div className="text-[var(--text-muted)]">
                        {lang === 'fr' ? 'Échantillons analysés' : 'Analyzed samples'}
                      </div>
                      <div className="font-mono font-semibold mt-0.5">
                        {metrics.total_annotated_samples ?? overview.total_analyzed}
                      </div>
                    </div>
                  </div>
                  {metrics.class_distribution && (
                    <div className="flex flex-wrap gap-2">
                      {Object.entries(metrics.class_distribution).map(([label, count]) => (
                        <span
                          key={label}
                          className="rounded-md bg-[var(--bg-app)] border border-[var(--border-subtle)] px-2.5 py-1 font-mono"
                        >
                          {label}: <strong>{count}</strong>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    <div className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-2.5">
                      <div className="text-[var(--text-muted)]">Accuracy</div>
                      <div className="font-mono font-semibold mt-0.5">
                        {(metrics.accuracy * 100).toFixed(1)}%
                      </div>
                    </div>
                    <div className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-2.5">
                      <div className="text-[var(--text-muted)]">Precision (W)</div>
                      <div className="font-mono font-semibold mt-0.5">
                        {((metrics.precision_weighted ?? 0) * 100).toFixed(1)}%
                      </div>
                    </div>
                    <div className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-2.5">
                      <div className="text-[var(--text-muted)]">Recall (W)</div>
                      <div className="font-mono font-semibold mt-0.5">
                        {((metrics.recall_weighted ?? 0) * 100).toFixed(1)}%
                      </div>
                    </div>
                    <div className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-2.5">
                      <div className="text-[var(--text-muted)]">F1-Score (W)</div>
                      <div className="font-mono font-semibold mt-0.5">
                        {((metrics.f1_weighted ?? 0) * 100).toFixed(1)}%
                      </div>
                    </div>
                  </div>

                  {metrics.confusion_matrix && metrics.labels && (
                    <div className="overflow-x-auto">
                      <div className="text-[11px] font-medium text-[var(--text-secondary)] mb-1.5">
                        {lang === 'fr' ? 'Matrice de confusion (Test Set)' : 'Confusion Matrix (Test Set)'}
                      </div>
                      <table className="w-full text-xs border-collapse border border-[var(--border-subtle)]">
                        <thead>
                          <tr className="bg-[var(--bg-app)] text-[var(--text-secondary)]">
                            <th className="p-2 text-left border border-[var(--border-subtle)]">Réel \ Préd</th>
                            {metrics.labels.map((lbl) => (
                              <th key={lbl} className="p-2 text-right border border-[var(--border-subtle)]">
                                {lbl}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {metrics.confusion_matrix.map((row, idx) => (
                            <tr key={idx}>
                              <td className="p-2 font-medium border border-[var(--border-subtle)]">
                                {metrics.labels?.[idx]}
                              </td>
                              {row.map((val, cIdx) => (
                                <td
                                  key={cIdx}
                                  className="p-2 text-right font-mono tabular-nums border border-[var(--border-subtle)]"
                                >
                                  {val}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}

              {overview.by_platform.length > 0 && (
                <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
                  <div className="text-[11px] font-medium text-[var(--text-secondary)]">
                    {lang === 'fr' ? 'Sentiments par plateforme' : 'Sentiment by platform'}
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                          <th className="py-1.5 pr-2 text-left font-medium">Plateforme</th>
                          <th className="py-1.5 px-2 text-right font-medium text-[#10B981]">Pos.</th>
                          <th className="py-1.5 px-2 text-right font-medium text-[#F59E0B]">Neu.</th>
                          <th className="py-1.5 px-2 text-right font-medium text-[#EF4444]">Nég.</th>
                          <th className="py-1.5 pl-2 text-right font-medium">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)] font-mono tabular-nums">
                        {overview.by_platform.map((row) => (
                          <tr key={row.platform}>
                            <td className="py-1.5 pr-2 font-sans font-medium text-[var(--text-primary)]">
                              {row.platform}
                            </td>
                            <td className="py-1.5 px-2 text-right text-[#10B981]">{row.positive}</td>
                            <td className="py-1.5 px-2 text-right text-[#F59E0B]">{row.neutral}</td>
                            <td className="py-1.5 px-2 text-right text-[#EF4444]">{row.negative}</td>
                            <td className="py-1.5 pl-2 text-right text-[var(--text-primary)]">{row.total}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Interactive Sentiment Predictor */}
      <Card>
        <CardHeader>
          <CardTitle>
            {lang === 'fr' ? 'Testeur NLP' : 'NLP Tester'}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <form onSubmit={handlePredict} className="flex flex-wrap gap-3">
            <Input
              value={testText}
              onChange={(e) => setTestText(e.target.value)}
              placeholder={
                lang === 'fr'
                  ? 'Ex: Très bon ordinateur, livraison rapide sur Casablanca…'
                  : 'Enter a customer review to classify…'
              }
              className="flex-1 min-w-[260px]"
            />
            <Button type="submit" variant="primary" disabled={predicting || !testText.trim()}>
              <Send className="h-4 w-4" />
              {predicting
                ? lang === 'fr'
                  ? 'Analyse…'
                  : 'Predicting…'
                : lang === 'fr'
                  ? 'Analyser'
                  : 'Predict'}
            </Button>
          </form>
          {predictError && <div className="text-xs text-[#EF4444]">{predictError}</div>}
          {prediction && (
            <div className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-3 text-xs space-y-2">
              {prediction.status === 'success' ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <strong>Sentiment :</strong>
                    {prediction.sentiment && (
                      <span
                        className={`rounded-md border px-2 py-0.5 font-mono font-semibold ${
                          SENTIMENT_META[prediction.sentiment]?.className ?? ''
                        }`}
                      >
                        {lang === 'fr'
                          ? SENTIMENT_META[prediction.sentiment]?.fr
                          : SENTIMENT_META[prediction.sentiment]?.en}
                      </span>
                    )}
                    <span>
                      · <strong>Confiance :</strong>{' '}
                      <span className="font-mono">{Math.round((prediction.confidence ?? 0) * 100)}%</span>
                    </span>
                    <span>
                      · <strong>Langue :</strong>{' '}
                      <span className="font-mono">{prediction.detected_language ?? '—'}</span>
                    </span>
                  </div>
                  {prediction.probabilities && (
                    <div className="grid grid-cols-3 gap-2 pt-1">
                      {(['positive', 'neutral', 'negative'] as const).map((k) => {
                        const pct = Math.round((prediction.probabilities?.[k] ?? 0) * 100);
                        return (
                          <div key={k} className="space-y-1">
                            <div className="flex justify-between font-mono text-[11px]">
                              <span>{k}</span>
                              <span>{pct}%</span>
                            </div>
                            <div className="h-1.5 rounded-full bg-[var(--bg-card)] overflow-hidden">
                              <div
                                className="h-full rounded-full"
                                style={{
                                  width: `${pct}%`,
                                  backgroundColor:
                                    k === 'positive'
                                      ? '#10B981'
                                      : k === 'neutral'
                                        ? '#F59E0B'
                                        : '#EF4444',
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div className="text-[var(--text-muted)] font-mono">
                    Source : {prediction.model_source}
                  </div>
                </>
              ) : prediction.status === 'unsupported_language' ? (
                <div className="space-y-1">
                  <div className="text-[#F59E0B] font-semibold">
                    Langue non couverte ({prediction.detected_language ?? 'ar/darija'}) — prédiction abstenue
                  </div>
                  <div className="text-[var(--text-secondary)]">{prediction.message}</div>
                </div>
              ) : (
                <div className="text-[#F59E0B] font-medium">{prediction.message}</div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Complete Classified Reviews Explorer */}
      {reviews.length > 0 && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle>
                  {lang === 'fr'
                    ? `Avis Classifiés (${filteredReviews.length}/${reviews.length})`
                    : `Classified Reviews (${filteredReviews.length}/${reviews.length})`}
                </CardTitle>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(['all', 'positive', 'neutral', 'negative'] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setSentimentFilter(f)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium border transition-colors cursor-pointer ${
                      sentimentFilter === f
                        ? 'bg-[#6366F1] text-white border-[#6366F1]'
                        : 'bg-[var(--bg-app)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {f === 'all'
                      ? lang === 'fr'
                        ? 'Tous'
                        : 'All'
                      : lang === 'fr'
                        ? SENTIMENT_META[f].fr
                        : SENTIMENT_META[f].en}
                  </button>
                ))}
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="relative max-w-md">
              <Search className="h-3.5 w-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={reviewSearch}
                onChange={(e) => setReviewSearch(e.target.value)}
                placeholder={
                  lang === 'fr'
                    ? 'Rechercher un produit, auteur ou texte…'
                    : 'Search product, author, or review text…'
                }
                className="pl-8"
              />
            </div>

            {displayedReviews.length === 0 ? (
              <div className="py-8 text-center text-xs text-[var(--text-secondary)]">
                {lang === 'fr'
                  ? 'Aucun avis ne correspond à ce filtre.'
                  : 'No reviews match this filter.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {displayedReviews.map((rev) => {
                  const extUrl = safeExternalUrl(rev.sourceUrl);
                  const sentMeta = rev.sentimentLabel ? SENTIMENT_META[rev.sentimentLabel] : null;
                  return (
                    <div
                      key={rev.id}
                      className="rounded-lg bg-[var(--bg-app)] border border-[var(--border-subtle)] p-3 text-xs space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-[var(--text-primary)] truncate">
                            {rev.productName}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            {rev.author} · {rev.platform} · {formatDateShort(rev.date, lang)}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="inline-flex items-center gap-0.5 font-mono font-semibold text-[#F59E0B]">
                            <Star className="h-3 w-3 fill-[#F59E0B]" />
                            {rev.rating}
                          </span>
                          {sentMeta && (
                            <span className={`rounded-md border px-2 py-0.5 font-medium ${sentMeta.className}`}>
                              {lang === 'fr' ? sentMeta.fr : sentMeta.en}
                            </span>
                          )}
                        </div>
                      </div>
                      <p className="text-[var(--text-secondary)] leading-relaxed">{rev.text}</p>
                      {extUrl && (
                        <a
                          href={extUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-[#6366F1] hover:underline"
                        >
                          {lang === 'fr' ? 'Voir la source' : 'View source'}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {filteredReviews.length > 12 && (
              <div className="flex justify-center pt-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowAllReviews((prev) => !prev)}
                >
                  {showAllReviews
                    ? lang === 'fr'
                      ? 'Afficher moins (12 avis)'
                      : 'Show less (12 reviews)'
                    : lang === 'fr'
                      ? `Afficher tous les avis (${filteredReviews.length})`
                      : `Show all reviews (${filteredReviews.length})`}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
