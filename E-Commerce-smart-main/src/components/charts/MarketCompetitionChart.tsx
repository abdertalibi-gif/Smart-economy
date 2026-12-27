import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { Currency, PriceComparisonEntry } from '../../types';
import { formatCurrency } from '../../lib/utils';

const BAR_COLORS = ['#6366F1', '#F59E0B', '#06B6D4', '#10B981', '#EC4899'];

interface PlatformSummaryRow {
  platform: string;
  currency: string;
  offers: number;
  avg_price: number;
}

interface MarketCompetitionChartProps {
  comparisons: PriceComparisonEntry[];
  currency: Currency;
  sourceCurrency?: string | null;
  platformSummary?: PlatformSummaryRow[];
  height?: number;
  lang?: 'fr' | 'en';
  onOpenSources?: () => void;
}

export function MarketCompetitionChart({
  comparisons,
  currency,
  sourceCurrency,
  platformSummary = [],
  height = 290,
  lang = 'fr',
  onOpenSources,
}: MarketCompetitionChartProps) {
  const multiSeller = comparisons.filter((c) => c.comparable !== false && c.offers.length >= 2);

  const effectiveCurrency =
    sourceCurrency ??
    (multiSeller.length > 0 && multiSeller.every((c) => c.currency === multiSeller[0].currency)
      ? multiSeller[0].currency
      : undefined);

  const filtered = effectiveCurrency
    ? multiSeller.filter((c) => !c.currency || c.currency === effectiveCurrency)
    : multiSeller;

  const platforms = Array.from(
    new Set(filtered.flatMap((entry) => entry.offers.map((o) => o.platform)))
  ).slice(0, 5);

  const chartData = filtered.slice(0, 8).map((entry) => {
    const row: Record<string, string | number | null> = {
      shortName: entry.productName.split(' ').slice(0, 2).join(' '),
      fullName: entry.productName,
      cheapest: entry.cheapestPlatform,
    };
    for (const plat of platforms) {
      row[plat] = entry.offers.find((o) => o.platform === plat)?.price ?? null;
    }
    return row;
  });

  if (chartData.length === 0 || platforms.length === 0) {
    if (platformSummary.length > 0) {
      const summaryData = platformSummary.map((row) => ({
        name: `${row.platform} (${row.currency})`,
        platform: row.platform,
        currency: row.currency,
        offers: row.offers,
        avgPrice: row.avg_price,
      }));
      return (
        <div className="w-full space-y-2">
          <div style={{ height: Math.max(200, height - 48) }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={summaryData} margin={{ top: 10, right: 16, left: 4, bottom: 4 }}>
                <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="name"
                  stroke="var(--chart-axis)"
                  tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  stroke="var(--chart-axis)"
                  tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  allowDecimals={false}
                  width={54}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'var(--chart-tooltip-bg)',
                    borderColor: 'var(--border-subtle)',
                    borderRadius: '0.75rem',
                    fontSize: '12px',
                    color: 'var(--text-primary)',
                  }}
                  formatter={(value, _name, item) => {
                    const row = item?.payload as { avgPrice?: number; currency?: string } | undefined;
                    const offersLabel = `${Number(value ?? 0)} ${lang === 'fr' ? 'offres' : 'offers'}`;
                    if (row?.avgPrice !== undefined && row?.currency) {
                      return `${offersLabel} · ${lang === 'fr' ? 'prix moy.' : 'avg.'} ${formatCurrency(row.avgPrice, currency, row.currency)}`;
                    }
                    return offersLabel;
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '6px' }} />
                <Bar
                  dataKey="offers"
                  name={lang === 'fr' ? 'Offres actives' : 'Active offers'}
                  fill="#6366F1"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] pt-1 border-t border-[var(--border-subtle)]">
            <span>
              {lang === 'fr'
                ? 'Volume réel par plateforme et devise (aucune référence identique entre vendeurs).'
                : 'Live volume by platform and currency (no identical SKU matched across sellers yet).'}
            </span>
            {onOpenSources && (
              <button
                type="button"
                onClick={onOpenSources}
                className="font-medium text-[#6366F1] hover:underline cursor-pointer"
              >
                {lang === 'fr' ? 'Sources de Données →' : 'Data Sources →'}
              </button>
            )}
          </div>
        </div>
      );
    }

    return (
      <div
        className="w-full flex flex-col items-center justify-center text-center px-6 text-xs text-[var(--text-muted)] space-y-2"
        style={{ height }}
      >
        <span className="font-medium text-[var(--text-secondary)]">
          {lang === 'fr'
            ? 'Aucune donnée comparative disponible pour le moment.'
            : 'No comparative data available yet.'}
        </span>
        {onOpenSources && (
          <button
            type="button"
            onClick={onOpenSources}
            className="text-xs font-medium text-[#6366F1] hover:underline cursor-pointer pt-1"
          >
            {lang === 'fr' ? 'Ouvrir Sources de Données →' : 'Open Data Sources →'}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="w-full" style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={chartData} margin={{ top: 10, right: 16, left: 4, bottom: 4 }}>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="shortName"
            stroke="var(--chart-axis)"
            tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            stroke="var(--chart-axis)"
            tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
            axisLine={false}
            tickLine={false}
            width={78}
            tickFormatter={(val: number) => formatCurrency(val, currency, effectiveCurrency)}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: 'var(--chart-tooltip-bg)',
              borderColor: 'var(--border-subtle)',
              borderRadius: '0.75rem',
              fontSize: '12px',
              color: 'var(--text-primary)',
            }}
            formatter={(value) => formatCurrency(Number(value ?? 0), currency, effectiveCurrency)}
          />
          <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
          {platforms.map((plat, idx) => (
            <Bar
              key={plat}
              dataKey={plat}
              fill={BAR_COLORS[idx % BAR_COLORS.length]}
              radius={[4, 4, 0, 0]}
            />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
