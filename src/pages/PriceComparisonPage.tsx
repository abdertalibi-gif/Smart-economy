import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, ExternalLink, Info, ShieldCheck } from 'lucide-react';
import type { Currency, Language } from '../types';
import { exportRowsToCsv, formatCurrency, formatDateShort, safeExternalUrl } from '../lib/utils';
import { getUiCopy } from '../lib/i18n';
import { useAsyncData } from '../hooks/useAsyncData';
import { intelligenceService } from '../services/intelligenceService';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Select } from '../components/ui/input';
import { ComparisonChart } from '../components/comparison/ComparisonChart';
import { LiveStatusBanner } from '../components/common/LiveStatusBanner';
import { EmptyStateView, ErrorStateView, LoadingSkeletonGrid } from '../components/common/StateViews';

interface PriceComparisonPageProps {
  currency: Currency;
  lang: Language;
  globalSearch: string;
  apiBaseUrl: string;
}

function getFreshnessBadge(status: string | undefined, lang: Language): { label: string; className: string } {
  switch (status) {
    case 'fresh':
      return {
        label: lang === 'fr' ? 'Frais (≤24h)' : 'Fresh (≤24h)',
        className: 'bg-[#10B981]/15 text-[#10B981] border-[#10B981]/30',
      };
    case 'recent':
      return {
        label: lang === 'fr' ? 'Récent (≤7j)' : 'Recent (≤7d)',
        className: 'bg-[#6366F1]/15 text-[#6366F1] border-[#6366F1]/30',
      };
    case 'stale':
      return {
        label: lang === 'fr' ? 'Ancien (>7j)' : 'Stale (>7d)',
        className: 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/30',
      };
    default:
      return {
        label: 'N/A',
        className: 'bg-[var(--bg-muted)] text-[var(--text-muted)] border-[var(--border-subtle)]',
      };
  }
}

export function PriceComparisonPage({
  currency,
  lang,
  globalSearch,
  apiBaseUrl,
}: PriceComparisonPageProps) {
  const copy = getUiCopy(lang);
  const { data: comparisons, loading, error, reload } = useAsyncData(
    () => intelligenceService.getComparisons(apiBaseUrl),
    [apiBaseUrl]
  );

  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [sellerFilter, setSellerFilter] = useState<string>('all');
  const [availabilityFilter, setAvailabilityFilter] = useState<string>('all');
  const [matchFilter, setMatchFilter] = useState<'all' | 'comparable' | 'unmatched'>('all');
  const [selectedId, setSelectedId] = useState<string>('');

  const availableCategories = useMemo(
    () => Array.from(new Set((comparisons ?? []).map((c) => c.category))).sort(),
    [comparisons]
  );

  const availablePlatforms = useMemo(() => {
    const set = new Set<string>();
    for (const row of comparisons ?? []) {
      for (const offer of row.offers) {
        set.add(offer.platform);
      }
    }
    return Array.from(set).sort();
  }, [comparisons]);

  const summaryStats = useMemo(() => {
    const all = comparisons ?? [];
    const comparable = all.filter((c) => c.comparable && c.offers.length >= 2).length;
    const unmatched = all.length - comparable;
    return {
      total: all.length,
      comparable,
      unmatched,
      platforms: availablePlatforms.length,
    };
  }, [comparisons, availablePlatforms]);

  const filtered = useMemo(() => {
    if (!comparisons) return [];
    const q = globalSearch.trim().toLowerCase();
    return comparisons.filter((c) => {
      const matchCat = categoryFilter === 'all' || c.category === categoryFilter;
      const matchSeller =
        sellerFilter === 'all' || c.offers.some((o) => o.platform === sellerFilter);
      const matchAvail =
        availabilityFilter === 'all' ||
        c.offers.some((o) => o.availability === availabilityFilter);
      const isComp = Boolean(c.comparable && c.offers.length >= 2);
      const matchConf =
        matchFilter === 'all' ||
        (matchFilter === 'comparable' && isComp) ||
        (matchFilter === 'unmatched' && !isComp);
      const matchQuery =
        !q ||
        c.productName.toLowerCase().includes(q) ||
        c.modelRef.toLowerCase().includes(q) ||
        c.brand.toLowerCase().includes(q);
      return matchCat && matchSeller && matchAvail && matchConf && matchQuery;
    });
  }, [comparisons, categoryFilter, sellerFilter, availabilityFilter, matchFilter, globalSearch]);

  const dynamicPlatforms = useMemo(() => {
    const set = new Set<string>();
    for (const row of filtered) {
      for (const offer of row.offers) {
        set.add(offer.platform);
      }
    }
    return Array.from(set).slice(0, 4);
  }, [filtered]);

  const activeEntry = useMemo(() => {
    if (filtered.length === 0) return null;
    return filtered.find((c) => c.id === selectedId) ?? filtered[0];
  }, [filtered, selectedId]);

  const resetFilters = () => {
    setCategoryFilter('all');
    setSellerFilter('all');
    setAvailabilityFilter('all');
    setMatchFilter('all');
  };

  const handleExportCsv = () => {
    if (filtered.length === 0) return;
    const headers = [
      'Référence Modèle',
      'Produit',
      'Marque',
      'Catégorie',
      'Devise',
      'Offres comparables',
      'Statut appariement',
      'Score confiance',
      ...dynamicPlatforms.map((p) => `Prix ${p}`),
      'Écart',
      'Écart (%)',
      'Vendeur le moins cher',
      'Fraîcheur',
      'URLs Sources',
      'Dernière collecte',
    ];
    const rows = filtered.map((c) => {
      const isComp = Boolean(c.comparable && c.offers.length >= 2);
      return [
        c.modelRef,
        c.productName,
        c.brand,
        c.category,
        c.currency ?? 'N/A',
        c.comparableOffersCount ?? c.offers.length,
        isComp ? 'Comparé' : 'Offre unique',
        c.matchConfidence != null ? `${Math.round(c.matchConfidence * 100)}%` : 'N/A',
        ...dynamicPlatforms.map((p) => {
          const price = c.offers.find((o) => o.platform === p)?.price;
          return price !== undefined && price > 0 ? price : '';
        }),
        c.spreadAmount !== null ? c.spreadAmount : '',
        c.spreadPct !== null ? `${c.spreadPct.toFixed(1)}%` : '',
        isComp && c.cheapestPlatform ? c.cheapestPlatform : 'N/A',
        c.freshnessStatus ?? 'N/A',
        c.offers.map((o) => o.sourceUrl).filter(Boolean).join(' | '),
        c.lastCollectedAt ?? '',
      ];
    });
    exportRowsToCsv('comparaison_prix_live.csv', headers, rows);
  };

  if (loading) return <LoadingSkeletonGrid rows={5} />;
  if (error || !comparisons) {
    return (
      <div className="space-y-4">
        <LiveStatusBanner lang={lang} />
        <ErrorStateView
          title={copy.errorTitle}
          message={error ?? 'Erreur'}
          retryLabel={copy.retry}
          onRetry={reload}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <LiveStatusBanner
        lang={lang}
        lastUpdatedAt={comparisons[0]?.lastCollectedAt ?? null}
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">
            {lang === 'fr' ? 'Références suivies' : 'Tracked references'}
          </div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-[var(--text-primary)]">
            {summaryStats.total}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">
            {lang === 'fr' ? 'Comparables (≥2 vendeurs)' : 'Comparable (≥2 sellers)'}
          </div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#10B981]">
            {summaryStats.comparable}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">
            {lang === 'fr' ? 'Offre unique (non appariées)' : 'Single-offer (unmatched)'}
          </div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#F59E0B]">
            {summaryStats.unmatched}
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">
            {lang === 'fr' ? 'Plateformes avec offres' : 'Active platforms'}
          </div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-[#6366F1]">
            {summaryStats.platforms}
          </div>
        </Card>
      </div>

      {/* Strict Matching Methodology Note + Filters */}
      <div className="rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-4 space-y-3">
        <div className="flex items-start gap-3">
          <ShieldCheck className="h-5 w-5 text-[#10B981] shrink-0 mt-0.5" />
          <div className="text-xs text-[var(--text-secondary)] leading-relaxed">
            <span className="font-semibold text-[var(--text-primary)]">
              {lang === 'fr'
                ? 'Appariement strict par référence, devise et validité'
                : 'Strict Reference, Currency & Validity Matching'}
            </span>
            <span className="mx-1.5" aria-hidden="true">·</span>
            {lang === 'fr'
              ? 'Seules les offres vérifiées dans la même devise sont comparées. Aucun prix manquant n’est remplacé par 0.'
              : 'Only verified offers in the same currency are compared. Missing prices are never replaced with 0.'}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label={lang === 'fr' ? 'Filtrer par vendeur' : 'Filter by seller'}
              value={sellerFilter}
              onChange={(e) => setSellerFilter(e.target.value)}
            >
              <option value="all">{lang === 'fr' ? 'Tous vendeurs' : 'All sellers'}</option>
              {availablePlatforms.map((plat) => (
                <option key={plat} value={plat}>
                  {plat}
                </option>
              ))}
            </Select>

            <Select
              aria-label={lang === 'fr' ? 'Filtrer par catégorie' : 'Filter by category'}
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
            >
              <option value="all">{lang === 'fr' ? 'Toutes catégories' : 'All categories'}</option>
              {availableCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </Select>

            <Select
              aria-label={lang === 'fr' ? 'Filtrer par disponibilité' : 'Filter by availability'}
              value={availabilityFilter}
              onChange={(e) => setAvailabilityFilter(e.target.value)}
            >
              <option value="all">{lang === 'fr' ? 'Toute disponibilité' : 'All availability'}</option>
              <option value="in_stock">{lang === 'fr' ? 'En stock' : 'In stock'}</option>
              <option value="out_of_stock">{lang === 'fr' ? 'Rupture' : 'Out of stock'}</option>
              <option value="unverified">{lang === 'fr' ? 'Non vérifiée' : 'Unverified'}</option>
            </Select>

            <Select
              aria-label={lang === 'fr' ? 'Filtrer par confiance' : 'Filter by match confidence'}
              value={matchFilter}
              onChange={(e) => setMatchFilter(e.target.value as 'all' | 'comparable' | 'unmatched')}
            >
              <option value="all">{lang === 'fr' ? 'Tous statuts' : 'All match statuses'}</option>
              <option value="comparable">{lang === 'fr' ? 'Comparables (100%)' : 'Comparable (100%)'}</option>
              <option value="unmatched">{lang === 'fr' ? 'Offre unique' : 'Single offer'}</option>
            </Select>
          </div>

          <Button variant="primary" size="md" onClick={handleExportCsv} disabled={filtered.length === 0}>
            <Download className="h-4 w-4" />
            {copy.exportCsv}
          </Button>
        </div>
      </div>

      {comparisons.length === 0 ? (
        <EmptyStateView
          title={
            lang === 'fr'
              ? 'Aucune offre disponible pour la comparaison'
              : 'No offers available for comparison'
          }
          description={
            lang === 'fr'
              ? 'Aucune référence avec offre vérifiée enregistrée pour le moment.'
              : 'No product references with verified offers recorded yet.'
          }
          actionLabel={copy.retry}
          onAction={reload}
        />
      ) : filtered.length === 0 ? (
        <EmptyStateView
          title={copy.emptyTitle}
          description={copy.emptyDesc}
          actionLabel={copy.resetFilters}
          onAction={resetFilters}
        />
      ) : (
        <>
          {/* Interactive Chart for Selected Product */}
          {activeEntry && (
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <CardTitle>{activeEntry.productName}</CardTitle>
                    <CardDescription>
                      {activeEntry.modelRef} · {activeEntry.specsSummary}
                      {activeEntry.currency ? ` · Devise : ${activeEntry.currency}` : ''}
                    </CardDescription>
                  </div>
                  <div className="text-right font-mono text-xs tabular-nums">
                    {activeEntry.comparable && activeEntry.offers.length >= 2 && activeEntry.cheapestPlatform ? (
                      <div className="text-[#10B981] font-semibold">
                        {lang === 'fr' ? 'Moins cher :' : 'Cheapest:'} {activeEntry.cheapestPlatform}
                        {activeEntry.minPrice !== null && activeEntry.minPrice > 0
                          ? ` (${formatCurrency(
                              activeEntry.minPrice,
                              currency,
                              activeEntry.currency
                            )})`
                          : ''}
                      </div>
                    ) : (
                      <div className="text-[var(--text-secondary)] font-semibold">
                        {lang === 'fr' ? 'Offre unique' : 'Single offer'}
                        {activeEntry.minPrice !== null && activeEntry.minPrice > 0
                          ? ` (${formatCurrency(
                              activeEntry.minPrice,
                              currency,
                              activeEntry.currency
                            )})`
                          : ' (N/A)'}
                      </div>
                    )}
                    <div className="text-[var(--text-muted)]">
                      {lang === 'fr' ? 'Écart max :' : 'Max spread:'}{' '}
                      {activeEntry.spreadAmount !== null && activeEntry.spreadPct !== null ? (
                        <>
                          {formatCurrency(
                            activeEntry.spreadAmount,
                            currency,
                            activeEntry.currency
                          )}{' '}
                          (+{activeEntry.spreadPct.toFixed(1)}%)
                        </>
                      ) : (
                        'N/A'
                      )}
                    </div>
                  </div>
                </div>
                {activeEntry.coherenceWarnings && activeEntry.coherenceWarnings.length > 0 && (
                  <div
                    className={`mt-2 rounded-lg px-3 py-2 text-xs flex items-center gap-2 border ${
                      activeEntry.comparable
                        ? 'bg-[#F59E0B]/10 border-[#F59E0B]/30 text-[#F59E0B]'
                        : 'bg-[var(--bg-muted)]/60 border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {activeEntry.comparable ? (
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <Info className="h-3.5 w-3.5 shrink-0 text-[#6366F1]" />
                    )}
                    <span>{activeEntry.coherenceWarnings.join(' · ')}</span>
                  </div>
                )}
              </CardHeader>
              <CardContent>
                <ComparisonChart entry={activeEntry} currency={currency} />
              </CardContent>
            </Card>
          )}

          {/* Comparison Table */}
          <Card>
            <CardHeader>
              <CardTitle>
                {lang === 'fr'
                  ? 'Tableau Comparatif Multi-Vendeurs (LIVE)'
                  : 'Cross-Platform Comparison Matrix (LIVE)'}
              </CardTitle>
              <CardDescription>
                {lang === 'fr'
                  ? `${filtered.length} référence(s) affichée(s) · Cliquez sur une ligne pour inspecter son graphique ci-dessus.`
                  : `${filtered.length} reference(s) displayed · Click any row to inspect its platform price chart above.`}
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-y border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                      <th className="py-3 px-4 font-medium">
                        {lang === 'fr' ? 'Produit & Référence' : 'Product & Reference'}
                      </th>
                      {dynamicPlatforms.map((plat) => (
                        <th key={plat} className="py-3 px-4 font-medium text-right">
                          {plat}
                        </th>
                      ))}
                      <th className="py-3 px-4 font-medium text-right">
                        {lang === 'fr' ? 'Écart' : 'Spread'}
                      </th>
                      <th className="py-3 px-4 font-medium">
                        {lang === 'fr' ? 'Statut / Moins cher' : 'Status / Cheapest'}
                      </th>
                      <th className="py-3 px-4 font-medium text-center">
                        {lang === 'fr' ? 'Confiance' : 'Confidence'}
                      </th>
                      <th className="py-3 px-4 font-medium">
                        {lang === 'fr' ? 'Fraîcheur' : 'Freshness'}
                      </th>
                      <th className="py-3 px-4 font-medium text-right">
                        {lang === 'fr' ? 'Collecte' : 'Collected'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {filtered.map((row) => {
                      const isSelected = activeEntry?.id === row.id;
                      const isComp = Boolean(row.comparable && row.offers.length >= 2);
                      const rowCurrency = row.currency;
                      const freshness = getFreshnessBadge(row.freshnessStatus, lang);

                      return (
                        <tr
                          key={row.id}
                          onClick={() => setSelectedId(row.id)}
                          className={`cursor-pointer transition-colors ${
                            isSelected ? 'bg-[#6366F1]/8' : 'hover:bg-[var(--bg-muted)]/50'
                          }`}
                        >
                          <td className="py-3.5 px-4 min-w-[230px]">
                            <div className="font-medium text-[var(--text-primary)]">
                              {row.productName}
                            </div>
                            <div className="text-xs text-[var(--text-muted)] font-mono mt-0.5">
                              {row.modelRef} · {rowCurrency ?? 'N/A'} · {row.offers.length}{' '}
                              {lang === 'fr' ? 'offre(s)' : 'offer(s)'}
                            </div>
                          </td>
                          {dynamicPlatforms.map((plat) => {
                            const offer = row.offers.find((o) => o.platform === plat);
                            const offerUrl = offer ? safeExternalUrl(offer.sourceUrl) : null;
                            const hasValidPrice = Boolean(offer && offer.price > 0);
                            return (
                              <td
                                key={plat}
                                className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap"
                              >
                                {offer && hasValidPrice ? (
                                  <span className="inline-flex items-center gap-1 justify-end">
                                    <span>
                                      {formatCurrency(
                                        offer.price,
                                        currency,
                                        offer.currency ?? rowCurrency
                                      )}
                                    </span>
                                    {offerUrl && (
                                      <a
                                        href={offerUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        onClick={(e) => e.stopPropagation()}
                                        className="text-[#6366F1] hover:underline"
                                      >
                                        <ExternalLink className="h-3 w-3" />
                                      </a>
                                    )}
                                  </span>
                                ) : (
                                  <span className="text-xs text-[var(--text-muted)]">N/A</span>
                                )}
                              </td>
                            );
                          })}
                          <td className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                            {isComp && row.spreadAmount !== null && row.spreadPct !== null ? (
                              <>
                                <div className="text-[var(--text-primary)] font-medium">
                                  {formatCurrency(row.spreadAmount, currency, rowCurrency)}
                                </div>
                                <div className="text-xs text-[#F59E0B]">
                                  +{row.spreadPct.toFixed(1)}%
                                </div>
                              </>
                            ) : (
                              <span className="text-xs text-[var(--text-muted)]">N/A</span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            {isComp && row.cheapestPlatform ? (
                              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#10B981]">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                {row.cheapestPlatform}
                              </span>
                            ) : (
                              <span className="text-xs text-[var(--text-muted)]">
                                {lang === 'fr' ? 'Offre unique' : 'Single offer'}
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-center font-mono text-xs whitespace-nowrap">
                            {row.matchConfidence != null ? (
                              <span className="px-2 py-0.5 rounded border bg-[#10B981]/15 text-[#10B981] border-[#10B981]/30">
                                {Math.round(row.matchConfidence * 100)}%
                              </span>
                            ) : (
                              <span className="text-[var(--text-muted)]">N/A</span>
                            )}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded border text-[11px] font-medium ${freshness.className}`}
                            >
                              {freshness.label}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono text-xs text-[var(--text-muted)] whitespace-nowrap">
                            {row.lastCollectedAt ? formatDateShort(row.lastCollectedAt, lang) : 'N/A'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
