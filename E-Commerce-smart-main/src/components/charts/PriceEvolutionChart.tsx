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
import type { Currency, PriceHistoryPoint } from '../../types';
import { formatCurrency } from '../../lib/utils';

const SERIES_COLORS = ['#6366F1', '#F59E0B', '#06B6D4', '#10B981', '#EC4899', '#8B5CF6'];

const SERIES_LABELS: Record<string, string> = {
  amazon: 'Amazon',
  jumia: 'Jumia',
  fnac: 'Fnac',
  cdiscount: 'Cdiscount',
};

interface PriceEvolutionChartProps {
  data: PriceHistoryPoint[];
  currency: Currency;
  sourceCurrency?: string | null;
  height?: number;
}

export function PriceEvolutionChart({
  data,
  currency,
  sourceCurrency,
  height = 290,
}: PriceEvolutionChartProps) {
  const effectiveSourceCurrency =
    sourceCurrency ?? (typeof data[0]?.currency === 'string' ? data[0].currency : undefined);

  const seriesKeys = Array.from(
    new Set(
      data.flatMap((row) =>
        Object.keys(row).filter(
          (k) => k !== 'date' && k !== 'currency' && typeof row[k] === 'number'
        )
      )
    )
  );

  if (data.length === 0 || seriesKeys.length === 0) {
    return (
      <div
        className="w-full flex flex-col items-center justify-center text-center px-4 text-xs text-[var(--text-muted)] space-y-1"
        style={{ height }}
      >
        <span className="font-medium text-[var(--text-secondary)]">
          Aucune observation de prix enregistrée pour ce produit.
        </span>
      </div>
    );
  }

  if (data.length === 1) {
    const point = data[0];
    return (
      <div
        className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] p-5 flex flex-col justify-between gap-4"
        style={{ minHeight: Math.min(height, 180) }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-[var(--text-primary)]">
            Observation actuelle enregistrée
          </span>
          <span className="font-mono text-[var(--text-muted)]">
            Date : {point.date}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {seriesKeys.map((key, idx) => {
            const value = point[key];
            if (typeof value !== 'number') return null;
            return (
              <div
                key={key}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: SERIES_COLORS[idx % SERIES_COLORS.length] }}
                  />
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    {SERIES_LABELS[key] ?? key}
                  </span>
                </div>
                <span className="font-mono text-sm font-bold text-[var(--text-primary)] tabular-nums">
                  {formatCurrency(value, currency, effectiveSourceCurrency)}
                </span>
              </div>
            );
          })}
        </div>

        <div className="text-[11px] text-[var(--text-muted)]">
          La courbe d’évolution s’affichera automatiquement dès qu’une 2ᵉ date de collecte sera enregistrée.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="w-full" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 10, right: 16, left: 4, bottom: 4 }}>
            <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
            <XAxis
              dataKey="date"
              stroke="var(--chart-axis)"
              tick={{ fill: 'var(--chart-axis)', fontSize: 12 }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              stroke="var(--chart-axis)"
              tick={{ fill: 'var(--chart-axis)', fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              width={78}
              tickFormatter={(val: number) =>
                formatCurrency(val, currency, effectiveSourceCurrency)
              }
            />
            <Tooltip
              contentStyle={{
                backgroundColor: 'var(--chart-tooltip-bg)',
                borderColor: 'var(--border-subtle)',
                borderRadius: '0.75rem',
                fontSize: '12px',
                color: 'var(--text-primary)',
              }}
              formatter={(value) => [
                formatCurrency(Number(value ?? 0), currency, effectiveSourceCurrency),
                '',
              ]}
            />
            <Legend wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
            {seriesKeys.map((key, idx) => (
              <Line
                key={key}
                type="monotone"
                dataKey={key}
                name={SERIES_LABELS[key] ?? key}
                stroke={SERIES_COLORS[idx % SERIES_COLORS.length]}
                strokeWidth={2.25}
                dot={{ r: 3.5 }}
                activeDot={{ r: 5 }}
                connectNulls
              />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="text-[11px] font-mono text-[var(--text-muted)] flex flex-wrap justify-between gap-2">
        <span>Métrique : Prix observé ({effectiveSourceCurrency ?? 'Devise source'})</span>
        <span>
          {data.length} observation(s) · {data[0]?.date} → {data[data.length - 1]?.date}
        </span>
      </div>
    </div>
  );
}
