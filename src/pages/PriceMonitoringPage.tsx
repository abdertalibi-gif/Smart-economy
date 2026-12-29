import { useState } from 'react';
import { AlertTriangle, CheckCircle2, ExternalLink } from 'lucide-react';
import type { Currency, Language } from '../types';
import { formatCurrency, formatDateShort, formatPercent, safeExternalUrl } from '../lib/utils';
import { getUiCopy } from '../lib/i18n';
import { useAsyncData } from '../hooks/useAsyncData';
import { intelligenceService } from '../services/intelligenceService';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { Input, Select } from '../components/ui/input';
import { LiveStatusBanner } from '../components/common/LiveStatusBanner';
import { EmptyStateView, ErrorStateView, LoadingSkeletonGrid } from '../components/common/StateViews';

export function PriceMonitoringPage({
  currency,
  lang,
  apiBaseUrl,
}: {
  currency: Currency;
  lang: Language;
  apiBaseUrl: string;
}) {
  const copy = getUiCopy(lang);

  const liveAnomaliesQuery = useAsyncData(async () => {
    const [anomalies, products] = await Promise.all([
      intelligenceService.getMlAnomalies(apiBaseUrl),
      intelligenceService.getProducts(apiBaseUrl),
    ]);
    return { anomalies, products };
  }, [apiBaseUrl]);

  const alertsQuery = useAsyncData(
    () => intelligenceService.getPriceAlerts(apiBaseUrl),
    [apiBaseUrl]
  );
  const [alertProductId, setAlertProductId] = useState('');
  const [alertThreshold, setAlertThreshold] = useState('5');
  const [alertDirection, setAlertDirection] = useState<'up' | 'down' | 'both'>('both');
  const [alertError, setAlertError] = useState<string | null>(null);
  const [alertSuccess, setAlertSuccess] = useState<string | null>(null);

  if (liveAnomaliesQuery.loading) return <LoadingSkeletonGrid rows={4} />;
  if (liveAnomaliesQuery.error || !liveAnomaliesQuery.data) {
    return (
      <div className="space-y-4">
        <LiveStatusBanner lang={lang} />
        <ErrorStateView
          title={copy.errorTitle}
          message={liveAnomaliesQuery.error ?? 'Erreur'}
          retryLabel={copy.retry}
          onRetry={liveAnomaliesQuery.reload}
        />
      </div>
    );
  }

  const { anomalies, products } = liveAnomaliesQuery.data;

  const handleCreateAlert = async (event: React.FormEvent) => {
    event.preventDefault();
    setAlertError(null);
    setAlertSuccess(null);
    const productId = Number(alertProductId);
    const threshold = Number(alertThreshold);
    if (!Number.isInteger(productId) || productId <= 0 || !Number.isFinite(threshold) || threshold <= 0) {
      setAlertError(lang === 'fr' ? 'Sélectionnez un produit et un seuil valide.' : 'Select a product and a valid threshold.');
      return;
    }
    try {
      await intelligenceService.createPriceAlert(
        { product_id: productId, threshold_pct: threshold, direction: alertDirection },
        apiBaseUrl
      );
      setAlertSuccess(lang === 'fr' ? 'Alerte enregistrée dans Neon PostgreSQL.' : 'Alert persisted in Neon PostgreSQL.');
      alertsQuery.reload();
    } catch (err) {
      setAlertError(err instanceof Error ? err.message : 'Erreur lors de la création de l’alerte.');
    }
  };

  const handleDeleteAlert = async (alertId: number) => {
    setAlertError(null);
    setAlertSuccess(null);
    try {
      await intelligenceService.deletePriceAlert(alertId, apiBaseUrl);
      setAlertSuccess(lang === 'fr' ? 'Alerte supprimée.' : 'Alert deleted.');
      alertsQuery.reload();
    } catch (err) {
      setAlertError(err instanceof Error ? err.message : 'Erreur lors de la suppression.');
    }
  };

  return (
    <div className="space-y-6">
      <LiveStatusBanner
        lang={lang}
        lastUpdatedAt={anomalies.last_trained_at ?? null}
      />

      <div className="rounded-xl bg-[var(--bg-card)] border border-[var(--border-subtle)] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          {anomalies.model_status === 'ready' ? (
            <CheckCircle2 className="h-5 w-5 text-[#10B981] shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="h-5 w-5 text-[#F59E0B] shrink-0 mt-0.5" />
          )}
          <div className="text-xs font-semibold text-[var(--text-primary)]">
            {anomalies.model_status === 'ready'
              ? lang === 'fr'
                ? `${anomalies.total_anomalies} anomalie(s) détectée(s)`
                : `${anomalies.total_anomalies} anomaly(ies) detected`
              : anomalies.model_status === 'insufficient_data'
                ? lang === 'fr'
                  ? 'Données insuffisantes'
                  : 'Insufficient data'
                : lang === 'fr'
                  ? 'Non entraîné'
                  : 'Not trained'}
          </div>
        </div>
        <span className="font-mono text-xs text-[var(--text-muted)]">
          {products.length} {lang === 'fr' ? 'produits' : 'products'}
        </span>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{lang === 'fr' ? 'Créer une alerte prix' : 'Create price alert'}</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateAlert} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
            <div className="space-y-1.5 md:col-span-2">
              <label className="text-xs text-[var(--text-secondary)]">Produit</label>
              <Select value={alertProductId} onChange={(e) => setAlertProductId(e.target.value)}>
                <option value="">{lang === 'fr' ? 'Sélectionner un produit' : 'Select a product'}</option>
                {products.map((product) => (
                  <option key={product.id} value={product.id}>{product.name}</option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-[var(--text-secondary)]">Seuil (%)</label>
              <Input type="number" min="0.1" max="1000" step="0.1" value={alertThreshold} onChange={(e) => setAlertThreshold(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-[var(--text-secondary)]">Variation</label>
              <Select value={alertDirection} onChange={(e) => setAlertDirection(e.target.value as 'up' | 'down' | 'both')}>
                <option value="both">Hausse/Baisse</option>
                <option value="up">Hausse</option>
                <option value="down">Baisse</option>
              </Select>
            </div>
            <Button type="submit" variant="primary" size="md" className="md:col-span-4 justify-self-start">Créer l’alerte</Button>
          </form>
          {(alertError || alertSuccess) && (
            <div className={`mt-3 rounded-lg border px-3 py-2 text-xs ${alertError ? 'border-[#EF4444]/30 text-[#EF4444]' : 'border-[#10B981]/30 text-[#10B981]'}`}>
              {alertError ?? alertSuccess}
            </div>
          )}
          {alertsQuery.data && alertsQuery.data.length > 0 && (
            <div className="mt-4 space-y-2">
              {alertsQuery.data.map((alert) => {
                const isTriggered = Boolean(alert.triggered);
                const latestPrice = alert.latest_price != null ? Number(alert.latest_price) : null;
                const variationPct = alert.variation_pct != null ? Number(alert.variation_pct) : null;
                const alertCurrency = typeof alert.currency === 'string' ? alert.currency : 'MAD';
                return (
                  <div key={String(alert.id)} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] px-3 py-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold border ${
                          !alert.enabled
                            ? 'bg-[var(--bg-muted)] border-[var(--border-subtle)] text-[var(--text-muted)]'
                            : isTriggered
                              ? 'bg-[#EF4444]/10 border-[#EF4444]/30 text-[#EF4444]'
                              : 'bg-[#10B981]/10 border-[#10B981]/30 text-[#10B981]'
                        }`}
                      >
                        {!alert.enabled ? (lang === 'fr' ? 'Inactive' : 'Disabled') : isTriggered ? (lang === 'fr' ? 'Déclenchée' : 'Triggered') : (lang === 'fr' ? 'Surveillance' : 'Active')}
                      </span>
                      <span className="font-medium text-[var(--text-primary)]">
                        #{String(alert.id)} · {String(alert.product_name ?? alert.product_id)}
                      </span>
                      <span className="font-mono text-[var(--text-secondary)]">
                        {String(alert.threshold_pct)}% · {String(alert.direction)}
                      </span>
                      {latestPrice !== null && (
                        <span className="font-mono tabular-nums text-[var(--text-muted)]">
                          · {formatCurrency(latestPrice, currency, alertCurrency)}
                        </span>
                      )}
                      {variationPct !== null && (
                        <span className={`font-mono tabular-nums font-semibold ${variationPct < 0 ? 'text-[#10B981]' : 'text-[#EF4444]'}`}>
                          ({variationPct >= 0 ? '+' : ''}{variationPct.toFixed(1)}%)
                        </span>
                      )}
                    </div>
                    <Button type="button" variant="outline" size="sm" onClick={() => handleDeleteAlert(Number(alert.id))}>
                      {lang === 'fr' ? 'Supprimer' : 'Delete'}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {anomalies.model_status !== 'ready' || anomalies.anomalies.length === 0 ? (
        <EmptyStateView
          title={
            anomalies.model_status === 'ready'
              ? lang === 'fr'
                ? 'Aucune anomalie tarifaire détectée'
                : 'No price anomalies detected'
              : lang === 'fr'
                ? 'En attente d’entraînement ou de données comparables'
                : 'Awaiting training or comparable data'
          }
          description={
            anomalies.message ??
            (lang === 'fr'
              ? 'Les alertes ML apparaîtront ici dès que des variations anormales confirmées par Isolation Forest + IQR seront détectées.'
              : 'ML alerts appear here once Isolation Forest + IQR confirms abnormal price shifts.')
          }
          actionLabel={copy.retry}
          onAction={liveAnomaliesQuery.reload}
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>
              {lang === 'fr' ? 'Anomalies détectées' : 'Detected anomalies'}
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-y border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">
                    <th className="py-3 px-4 font-medium">Produit</th>
                    <th className="py-3 px-4 font-medium text-right">Observé</th>
                    <th className="py-3 px-4 font-medium text-right">Référence</th>
                    <th className="py-3 px-4 font-medium text-right">Écart</th>
                    <th className="py-3 px-4 font-medium">Méthode</th>
                    <th className="py-3 px-4 font-medium">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)] text-xs">
                  {anomalies.anomalies.map((a) => {
                    const matchedProd = products.find((p) => Number(p.id) === a.product_id);
                    const prodCurrency = a.currency ?? matchedProd?.currency;
                    const extUrl = safeExternalUrl(matchedProd?.sourceUrl);
                    return (
                      <tr key={a.id}>
                        <td className="py-3 px-4 font-medium text-[var(--text-primary)]">
                          <span className="inline-flex items-center gap-1.5">
                            <span>{a.product_name}</span>
                            {extUrl && (
                              <a
                                href={extUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-[#6366F1] hover:underline"
                                title={extUrl}
                              >
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            )}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          {formatCurrency(a.observed_price, currency, prodCurrency)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-[var(--text-muted)] tabular-nums">
                          {formatCurrency(a.reference_price, currency, prodCurrency)}
                        </td>
                        <td
                          className={`py-3 px-4 text-right font-mono font-semibold tabular-nums ${
                            a.pct_gap > 0 ? 'text-[#EF4444]' : 'text-[#10B981]'
                          }`}
                        >
                          {formatPercent(a.pct_gap)}
                        </td>
                        <td className="py-3 px-4 font-mono text-[var(--text-secondary)]">
                          {a.method}
                        </td>
                        <td className="py-3 px-4 font-mono text-[var(--text-muted)]">
                          {formatDateShort(a.date, lang)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
