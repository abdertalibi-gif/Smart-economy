import { Flame, TrendingDown } from 'lucide-react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { Language } from '../types';
import { formatPercent } from '../lib/utils';
import { getUiCopy } from '../lib/i18n';
import { useAsyncData } from '../hooks/useAsyncData';
import { intelligenceService } from '../services/intelligenceService';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { LiveStatusBanner } from '../components/common/LiveStatusBanner';
import { EmptyStateView, ErrorStateView, LoadingSkeletonGrid } from '../components/common/StateViews';

const LINE_COLORS = [
  '#2563EB', // Bleu royal
  '#DC2626', // Rouge vif
  '#059669', // Vert émeraude
  '#D97706', // Ambre
  '#7C3AED', // Violet
  '#0891B2', // Cyan profond
  '#DB2777', // Rose magenta
  '#65A30D', // Vert lime
  '#EA580C', // Orange
  '#4F46E5', // Indigo
  '#0D9488', // Turquoise
  '#9333EA', // Pourpre
];

const LINE_DASHES: Array<string | undefined> = [
  undefined,
  '6 3',
  '2 3',
  '10 3 2 3',
];

function formatPriceWithCode(value: number, code?: string | null): string {
  const formatted = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(value);
  return code ? `${formatted} ${code}` : formatted;
}

export function MarketTrendsPage({
  lang,
  apiBaseUrl,
}: {
  lang: Language;
  apiBaseUrl: string;
}) {
  const copy = getUiCopy(lang);

  const liveQuery = useAsyncData(async () => {
    const [trends, mlOverview, products] = await Promise.all([
      intelligenceService.getMarketTrends(apiBaseUrl),
      intelligenceService.getMlOverview(apiBaseUrl),
      intelligenceService.getProducts(apiBaseUrl),
    ]);
    return { trends, mlOverview, products };
  }, [apiBaseUrl]);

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

  const { trends, mlOverview, products } = liveQuery.data;
  const seriesKeys = trends.series.length
    ? Array.from(
        new Set(trends.series.flatMap((row) => Object.keys(row).filter((k) => k !== 'date')))
      )
    : [];

  if (products.length === 0 && trends.series.length === 0) {
    return (
      <div className="space-y-5">
        <LiveStatusBanner lang={lang} lastUpdatedAt={trends.last_updated_at} />
        <EmptyStateView
          title={lang === 'fr' ? 'Aucune donnée réelle disponible' : 'No real data available'}
          description={
            lang === 'fr'
              ? 'Aucune tendance LIVE disponible tant qu’aucune collecte n’a été exécutée dans la base SQL.'
              : 'No LIVE market trends available until a collection has completed in the SQL database.'
          }
          actionLabel={copy.retry}
          onAction={liveQuery.reload}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <LiveStatusBanner
        lang={lang}
        lastUpdatedAt={trends.last_updated_at}
      />

      <Card>
        <CardHeader>
          <CardTitle>
            {lang === 'fr'
              ? 'Prix Moyens par Catégorie'
              : 'Average Price Dynamics'}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {trends.series.length < 2 || seriesKeys.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-secondary)] space-y-1.5">
              <div className="font-mono font-semibold text-[#F59E0B]">insufficient_data</div>
              <p>
                {lang === 'fr'
                  ? `Historique temporel insuffisant (${trends.series.length} date(s) collectée(s)) pour tracer une courbe d’évolution multi-jours.`
                  : `Insufficient historical snapshots (${trends.series.length} date(s) collected) to plot a multi-day trend line.`}
              </p>
            </div>
          ) : (
            <div className="w-full h-[380px]">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={trends.series} margin={{ top: 14, right: 20, left: 6, bottom: 8 }}>
                  <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="date"
                    stroke="var(--chart-axis)"
                    tick={{ fill: 'var(--chart-axis)', fontSize: 12 }}
                  />
                  <YAxis
                    stroke="var(--chart-axis)"
                    tick={{ fill: 'var(--chart-axis)', fontSize: 12 }}
                    tickFormatter={(v) => formatPriceWithCode(Number(v), trends.primary_currency)}
                    width={92}
                  />
                  <Tooltip
                    formatter={(val) => formatPriceWithCode(Number(val), trends.primary_currency)}
                    contentStyle={{
                      backgroundColor: 'var(--chart-tooltip-bg)',
                      borderColor: 'var(--border-subtle)',
                      borderRadius: '0.75rem',
                      fontSize: '12px',
                      color: 'var(--text-primary)',
                    }}
                  />
                  <Legend
                    iconType="plainline"
                    wrapperStyle={{ fontSize: '12px', paddingTop: '12px' }}
                  />
                  {seriesKeys.map((catKey, idx) => (
                    <Line
                      key={catKey}
                      type="monotone"
                      dataKey={catKey}
                      stroke={LINE_COLORS[idx % LINE_COLORS.length]}
                      strokeDasharray={LINE_DASHES[Math.floor(idx / LINE_COLORS.length) % LINE_DASHES.length]}
                      strokeWidth={2.5}
                      connectNulls
                      dot={{ r: 4, strokeWidth: 1.5, fill: 'var(--bg-card)' }}
                      activeDot={{ r: 6, strokeWidth: 0 }}
                    />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>
                  {lang === 'fr'
                    ? 'Variations par Catégorie'
                    : 'Category Variations'}
                </CardTitle>
              </div>
              <TrendingDown className="h-4 w-4 text-[#10B981]" />
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {trends.category_variations.length === 0 ? (
              <div className="text-xs text-[var(--text-secondary)]">
                {lang === 'fr'
                  ? 'Aucune variation multi-relevés enregistrée pour le moment.'
                  : 'No multi-snapshot variations recorded yet.'}
              </div>
            ) : (
              trends.category_variations.map((item) => {
                const widthPct = Math.min(100, Math.round(Math.abs(item.avg_delta_pct) * 8));
                return (
                  <div key={item.category} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-[var(--text-primary)]">
                        {item.category}{' '}
                        <span className="text-[var(--text-muted)]">({item.samples} obs.)</span>
                      </span>
                      <span className="font-mono font-semibold text-[#10B981] tabular-nums">
                        {formatPercent(item.avg_delta_pct)}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-[var(--bg-app)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#06B6D4]"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle>
                  {lang === 'fr'
                    ? 'Prix par Catégorie & Devise'
                    : 'Price by Category & Currency'}
                </CardTitle>
              </div>
              <Flame className="h-4 w-4 text-[#F59E0B]" />
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {mlOverview.eda_summary.price_by_category.length === 0 ? (
              <div className="text-xs text-[var(--text-secondary)]">
                {lang === 'fr' ? 'Aucune catégorie tarifée.' : 'No priced categories.'}
              </div>
            ) : (
              mlOverview.eda_summary.price_by_category.map((row) => (
                <div
                  key={`${row.category}-${row.currency}`}
                  className="flex items-center justify-between gap-4 py-2 border-b last:border-b-0 border-[var(--border-subtle)] text-xs"
                >
                  <div>
                    <div className="font-medium text-[var(--text-primary)]">{row.category}</div>
                    <div className="text-[var(--text-muted)]">
                      {row.count} obs. · {row.currency}
                    </div>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <div className="font-semibold text-[#6366F1]">
                      {formatPriceWithCode(row.mean_price, row.currency)}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      [{formatPriceWithCode(row.min_price)} – {formatPriceWithCode(row.max_price)}]
                    </div>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
