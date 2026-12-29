import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ExternalLink, Star } from 'lucide-react';
import type { Currency, Language } from '../types';
import { formatCurrency, formatPercent, safeExternalUrl } from '../lib/utils';
import { getUiCopy } from '../lib/i18n';
import { useAsyncData } from '../hooks/useAsyncData';
import { intelligenceService } from '../services/intelligenceService';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Select } from '../components/ui/input';
import { LiveStatusBanner } from '../components/common/LiveStatusBanner';
import { EmptyStateView, ErrorStateView, LoadingSkeletonGrid } from '../components/common/StateViews';

export function CompetitorsPage({
  currency,
  lang,
  apiBaseUrl,
}: {
  currency: Currency;
  lang: Language;
  apiBaseUrl: string;
}) {
  const copy = getUiCopy(lang);
  const { data: competitors, loading, error, reload } = useAsyncData(
    () => intelligenceService.getCompetitors(apiBaseUrl),
    [apiBaseUrl]
  );
  const [platformFilter, setPlatformFilter] = useState<string>('all');

  const platforms = useMemo(() => {
    if (!competitors) return [];
    return Array.from(new Set(competitors.map((c) => c.platform)));
  }, [competitors]);

  const filtered = useMemo(() => {
    if (!competitors) return [];
    return competitors.filter((c) => platformFilter === 'all' || c.platform === platformFilter);
  }, [competitors, platformFilter]);

  const pricePositionData = filtered.filter(
    (c) => c.priceIndexVsMarket !== null && Number.isFinite(c.priceIndexVsMarket)
  );
  const priceIndexValues = pricePositionData.map((c) => c.priceIndexVsMarket ?? 100);
  const priceIndexMin = Math.min(100, ...priceIndexValues);
  const priceIndexMax = Math.max(100, ...priceIndexValues);
  const priceIndexPadding = Math.max(2, (priceIndexMax - priceIndexMin) * 0.12);
  const priceIndexDomain: [number, number] = [
    Math.floor(priceIndexMin - priceIndexPadding),
    Math.ceil(priceIndexMax + priceIndexPadding),
  ];

  if (loading) return <LoadingSkeletonGrid rows={5} />;
  if (error || !competitors) {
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

  if (competitors.length === 0) {
    return (
      <div className="space-y-5">
        <LiveStatusBanner lang={lang} />
        <EmptyStateView
          title={lang === 'fr' ? 'Aucune donnée réelle disponible' : 'No real data available'}
          description={
            lang === 'fr'
              ? 'Aucun vendeur concurrent enregistré en base LIVE.'
              : 'No competitor sellers stored in LIVE database yet.'
          }
          actionLabel={copy.retry}
          onAction={reload}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <LiveStatusBanner lang={lang} />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-[var(--text-secondary)]">
          {lang === 'fr' ? 'Indice 100 = moyenne marché' : 'Index 100 = market average'}
        </div>
        <Select
          aria-label="Filtrer par plateforme"
          value={platformFilter}
          onChange={(e) => setPlatformFilter(e.target.value)}
        >
          <option value="all">{lang === 'fr' ? 'Toutes plateformes' : 'All platforms'}</option>
          {platforms.map((plat) => (
            <option key={plat} value={plat}>
              {plat}
            </option>
          ))}
        </Select>
      </div>

      {/* Charts Row: Price Positioning Index + Rating Comparison */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle>
              {lang === 'fr'
                ? 'Positionnement Prix'
                : 'Seller Price Positioning'}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {pricePositionData.length === 0 ? (
              <div className="h-72 flex items-center justify-center text-center px-6 text-xs text-[var(--text-secondary)]">
                {lang === 'fr'
                  ? 'Aucun SKU commun dans la même devise entre plusieurs vendeurs pour calculer un indice prix comparatif.'
                  : 'No shared SKU in the same currency across multiple sellers to compute a comparative price index.'}
              </div>
            ) : (
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={pricePositionData} margin={{ top: 10, right: 16, left: 0, bottom: 20 }}>
                    <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="sellerName"
                      stroke="var(--chart-axis)"
                      tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v: string) => v.split(' ')[0]}
                    />
                    <YAxis
                      domain={priceIndexDomain}
                      stroke="var(--chart-axis)"
                      tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <ReferenceLine
                      y={100}
                      stroke="var(--text-secondary)"
                      strokeDasharray="4 4"
                      label={{
                        value: lang === 'fr' ? 'Marché · 100' : 'Market · 100',
                        position: 'insideTopRight',
                        fill: 'var(--text-secondary)',
                        fontSize: 11,
                      }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'var(--chart-tooltip-bg)',
                        borderColor: 'var(--border-subtle)',
                        borderRadius: '0.75rem',
                        fontSize: '12px',
                        color: 'var(--text-primary)',
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                    <Bar
                      dataKey="priceIndexVsMarket"
                      name={lang === 'fr' ? 'Indice Prix (Base 100)' : 'Price Index (Base 100)'}
                      radius={[4, 4, 0, 0]}
                    >
                      {pricePositionData.map((competitor) => (
                        <Cell
                          key={competitor.id}
                          fill={
                            (competitor.priceIndexVsMarket ?? 100) < 100
                              ? '#10B981'
                              : (competitor.priceIndexVsMarket ?? 100) > 100
                                ? '#F59E0B'
                                : '#6366F1'
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              {lang === 'fr'
                ? 'Fiabilité Stock'
                : 'Stock Reliability'}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {filtered.filter((c) => c.stockReliabilityPct !== null).length === 0 ? (
              <div className="h-72 flex items-center justify-center text-center px-6 text-xs text-[var(--text-secondary)]">
                {lang === 'fr'
                  ? 'Aucune observation de disponibilité vérifiée pour ces vendeurs.'
                  : 'No verified stock availability observations for these sellers.'}
              </div>
            ) : (
            <div className="h-72 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={filtered.filter((c) => c.stockReliabilityPct !== null)} margin={{ top: 10, right: 16, left: 0, bottom: 20 }}>
                  <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="sellerName"
                    stroke="var(--chart-axis)"
                    tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v: string) => v.split(' ')[0]}
                  />
                  <YAxis
                    domain={[0, 100]}
                    stroke="var(--chart-axis)"
                    tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--chart-tooltip-bg)',
                      borderColor: 'var(--border-subtle)',
                      borderRadius: '0.75rem',
                      fontSize: '12px',
                      color: 'var(--text-primary)',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '12px' }} />
                  <Bar
                    dataKey="stockReliabilityPct"
                    name={lang === 'fr' ? 'Disponibilité (%)' : 'Stock Availability (%)'}
                    fill="#06B6D4"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Comparative Table */}
      <Card>
        <CardHeader>
          <CardTitle>
            {lang === 'fr'
              ? 'Tableau Concurrentiel'
              : 'Competitor Benchmark'}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-y border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                  <th className="py-3 px-4 font-medium">{lang === 'fr' ? 'Vendeur' : 'Seller'}</th>
                  <th className="py-3 px-4 font-medium">
                    {lang === 'fr' ? 'Plateforme' : 'Platform'}
                  </th>
                  <th className="py-3 px-4 font-medium text-right">
                    {lang === 'fr' ? 'Produits' : 'SKUs'}
                  </th>
                  <th className="py-3 px-4 font-medium text-right">
                    {lang === 'fr' ? 'Prix moyen' : 'Avg price'}
                  </th>
                  <th className="py-3 px-4 font-medium text-right">
                    {lang === 'fr' ? 'Écart marché' : 'Market gap'}
                  </th>
                  <th className="py-3 px-4 font-medium text-right">
                    {lang === 'fr' ? 'Note' : 'Rating'}
                  </th>
                  <th className="py-3 px-4 font-medium">
                    {lang === 'fr' ? 'Catégories clés' : 'Top categories'}
                  </th>
                  <th className="py-3 px-4 font-medium">
                    {lang === 'fr' ? 'Positionnement' : 'Positioning'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filtered.map((c) => {
                  const sellerUrl = safeExternalUrl(c.websiteUrl);
                  return (
                    <tr key={c.id} className="hover:bg-[var(--bg-muted)]/50 transition-colors">
                      <td className="py-3.5 px-4 font-medium text-[var(--text-primary)] whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5">
                          <span>{c.sellerName}</span>
                          {sellerUrl && (
                            <a
                              href={sellerUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[#6366F1] hover:underline"
                              title={sellerUrl}
                            >
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-[var(--text-secondary)] whitespace-nowrap">
                        {c.platform}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums">
                        {c.productsTracked}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        {c.avgPriceMad !== null
                          ? formatCurrency(c.avgPriceMad, currency, c.currency)
                          : 'Non disponible'}
                      </td>
                      <td
                        className={`py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                          c.avgPriceGapPct !== null && c.avgPriceGapPct < 0
                            ? 'text-[#10B981]'
                            : 'text-[#F59E0B]'
                        }`}
                      >
                        {c.avgPriceGapPct !== null ? formatPercent(c.avgPriceGapPct) : 'Non disponible'}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        <span className="inline-flex items-center gap-1">
                          <Star className="h-3.5 w-3.5 text-[#F59E0B] fill-[#F59E0B]" />
                          {c.avgRating !== null ? c.avgRating.toFixed(1) : 'Non disponible'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-[var(--text-secondary)]">
                        {c.topCategories.join(' · ') || 'Non disponible'}
                      </td>
                      <td className="py-3.5 px-4 text-xs font-medium text-[var(--text-primary)] whitespace-nowrap">
                        {c.positioning}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
