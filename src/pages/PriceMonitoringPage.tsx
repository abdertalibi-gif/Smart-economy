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
          <div className="text-xs text-[var(--text-secondary)]">
            <div className="font-semibold text-[var(--text-primary)]">
              {anomalies.model_status === 'ready'
                ? lang === 'fr'
                  ? `Détection d’anomalies active · ${anomalies.total_anomalies} alerte(s)`
                  : `Anomaly monitoring active · ${anomalies.total_anomalies} alert(s)`
                : anomalies.model_status === 'insufficient_data'
                  ? lang === 'fr'
                    ? 'Données insuffisantes (insufficient_data) pour la détection d’anomalies'
                    : 'Insufficient data (insufficient_data) for anomaly detection'
                  : lang === 'fr'
                    ? 'Détection d’anomalies non entraînée'
                    : 'Anomaly detection not trained'}
            </div>
            <p className="mt-0.5">
              {anomalies.message ??
                (lang === 'fr'
                  ? 'Comparaison stricte au sein de chaque groupe (produit, devise) et (catégorie, devise) par Isolation Forest + IQR.'
                  : 'Strict within-group comparison by Isolation Forest + IQR.')}
            </p>
          </div>
        </div>
        <span className="font-mono text-xs text-[var(--text-muted)]">
          {products.length} {lang === 'fr' ? 'produits en base LIVE' : 'LIVE products'}
        </span>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{lang === 'fr' ? 'Créer une alerte tarifaire' : 'Create a price alert'}</CardTitle>
          <CardDescription>
            {lang === 'fr'
              ? 'Règle persistée dans Neon ; déclenchement évalué lors des relevés suivants.'
              : 'Rule persisted in Neon; evaluated against subsequent observations.'}
          </CardDescription>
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
              {alertsQuery.data.map((alert) => (
                <div key={String(alert.id)} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] px-3 py-2 text-xs">
                  <span>
                    #{String(alert.id)} · {String(alert.product_name ?? alert.product_id)} · {String(alert.threshold_pct)}% · {String(alert.direction)} · {alert.enabled ? 'active' : 'inactive'}
                  </span>
                  <Button type="button" variant="outline" size="sm" onClick={() => handleDeleteAlert(Number(alert.id))}>Supprimer</Button>
                </div>
              ))}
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
              {lang === 'fr'
                ? 'Alertes d’Anomalies Tarifaires Détectées (LIVE)'
                : 'Detected Price Anomaly Alerts (LIVE)'}
            </CardTitle>
            <CardDescription>
              {lang === 'fr'
                ? 'Résultats réels stockés en base SQL (ml_price_anomalies)'
                : 'Real results stored in SQL database (ml_price_anomalies)'}
            </CardDescription>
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
                    const prodCurrency = matchedProd?.currency;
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
