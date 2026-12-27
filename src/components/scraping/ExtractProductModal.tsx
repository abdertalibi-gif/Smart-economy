import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  Globe,
  Layers,
  Loader2,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { Language, Product } from '../../types';
import { formatCurrency, safeExternalUrl } from '../../lib/utils';
import { intelligenceService } from '../../services/intelligenceService';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { ProductThumbnail } from '../common/ProductThumbnail';

interface ExtractProductModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: Language;
  apiBaseUrl: string;
  scraperKey?: string;
  onProductExtracted?: (product: Product) => void;
}

interface BatchResultItem {
  input: string;
  ok: boolean;
  job_id: number | null;
  status: string;
  products_collected: number;
  product: Product | null;
  message: string;
  error: string | null;
}

interface BatchSummary {
  total: number;
  succeeded: number;
  failed: number;
  products_collected: number;
  results: BatchResultItem[];
}

const SAMPLE_URLS = [
  {
    label: 'Samsung Galaxy A07 Smartphone (Jumia)',
    url: 'https://www.jumia.ma/samsung-galaxy-a07-67-64-gb-4-gb-ram-green-1-ans-de-garantie-67237287.html',
  },
  {
    label: 'Itel A100C Smartphone (Jumia)',
    url: 'https://www.jumia.ma/itel-a100c-s-ram-6gb-24-64gb-stockage-noir-68377823.html',
  },
  {
    label: 'Itel Smart TV 43 Pouces (Jumia)',
    url: 'https://www.jumia.ma/itel-smart-tv-43-pouces-l4360-67498123.html',
  },
  {
    label: 'Revolution Support TV (Jumia)',
    url: 'https://www.jumia.ma/revolution-support-mural-tv-led-galaxy-n470-32-a-55-pouces-47400508.html',
  },
];

export function ExtractProductModal({
  isOpen,
  onClose,
  lang,
  apiBaseUrl,
  scraperKey = '',
  onProductExtracted,
}: ExtractProductModalProps) {
  const [mode, setMode] = useState<'batch' | 'single'>('batch');
  const [url, setUrl] = useState('');
  const [batchText, setBatchText] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [extractedProduct, setExtractedProduct] = useState<Product | null>(null);
  const [resultMessage, setResultMessage] = useState<string | null>(null);
  const [batchSummary, setBatchSummary] = useState<BatchSummary | null>(null);

  if (!isOpen) return null;

  const parsedBatchItems = Array.from(
    new Set(
      batchText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    )
  );

  const handleExtractSingle = async (targetUrl: string) => {
    const trimmed = targetUrl.trim();
    if (!trimmed) {
      setError(
        lang === 'fr'
          ? 'Veuillez saisir l’URL ou le nom d’un produit.'
          : 'Please enter a product URL or name.'
      );
      return;
    }
    setError(null);
    setResultMessage(null);
    setBatchSummary(null);
    setLoading(true);

    try {
      const res = await intelligenceService.extractProductByUrl(
        trimmed,
        scraperKey,
        apiBaseUrl
      );
      if (res.product) {
        setExtractedProduct(res.product);
        setResultMessage(res.message);
        onProductExtracted?.(res.product);
      } else {
        setError(res.errors || res.message || 'Impossible d’extraire ce produit.');
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erreur lors de l’extraction.');
    } finally {
      setLoading(false);
    }
  };

  const handleExtractBatch = async () => {
    if (parsedBatchItems.length === 0) {
      setError(
        lang === 'fr'
          ? 'Veuillez saisir au moins une URL ou un nom de produit (un par ligne).'
          : 'Please enter at least one product URL or name (one per line).'
      );
      return;
    }
    if (parsedBatchItems.length > 20) {
      setError(
        lang === 'fr'
          ? 'Maximum 20 produits par lot pour respecter les limites robots.txt.'
          : 'Maximum 20 products per batch to respect robots.txt limits.'
      );
      return;
    }
    setError(null);
    setResultMessage(null);
    setExtractedProduct(null);
    setBatchSummary(null);
    setLoading(true);

    try {
      const res = await intelligenceService.extractProductsBatch(
        parsedBatchItems,
        scraperKey,
        apiBaseUrl
      );
      setBatchSummary(res);
      const firstSuccess = res.results.find((r) => r.ok && r.product)?.product;
      if (firstSuccess) {
        onProductExtracted?.(firstSuccess);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erreur lors du scraping multiple.');
    } finally {
      setLoading(false);
    }
  };

  const handleReset = () => {
    setExtractedProduct(null);
    setResultMessage(null);
    setBatchSummary(null);
    setError(null);
    setUrl('');
    setBatchText('');
  };

  const hasResult = Boolean(extractedProduct || batchSummary);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="extract-product-title"
    >
      <div className="relative w-full max-w-2xl rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#6366F1]/10 text-[#6366F1]">
              {mode === 'batch' ? <Layers className="h-5 w-5" /> : <Sparkles className="h-5 w-5" />}
            </div>
            <div>
              <h2 id="extract-product-title" className="text-sm font-semibold text-[var(--text-primary)]">
                {lang === 'fr'
                  ? 'Extraction de Produits en Direct'
                  : 'Live Product Extraction'}
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                {lang === 'fr'
                  ? 'Scrapez un produit ou un lot jusqu’à 20 produits (URLs ou noms)'
                  : 'Scrape a single product or a batch of up to 20 products (URLs or names)'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)] transition-colors"
            aria-label="Fermer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Mode Tabs */}
        {!hasResult && (
          <div className="flex gap-1.5 border-b border-[var(--border-subtle)] px-6 py-2.5 bg-[var(--bg-muted)]/30">
            <button
              type="button"
              disabled={loading}
              onClick={() => {
                setMode('batch');
                setError(null);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
                mode === 'batch'
                  ? 'bg-[#6366F1] text-white'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              {lang === 'fr' ? 'Plusieurs produits (Lot)' : 'Multiple products (Batch)'}
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => {
                setMode('single');
                setError(null);
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
                mode === 'single'
                  ? 'bg-[#6366F1] text-white'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              {lang === 'fr' ? 'Un seul produit' : 'Single product'}
            </button>
          </div>
        )}

        {/* Content */}
        <div className="p-6 space-y-4 overflow-y-auto">
          {!hasResult && mode === 'batch' && (
            <>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-[var(--text-primary)]">
                    {lang === 'fr'
                      ? 'URLs ou noms de produits (un par ligne, max 20)'
                      : 'Product URLs or names (one per line, max 20)'}
                  </label>
                  <span className="text-[11px] font-mono text-[var(--text-muted)]">
                    {parsedBatchItems.length} / 20
                  </span>
                </div>
                <textarea
                  value={batchText}
                  onChange={(e) => setBatchText(e.target.value)}
                  disabled={loading}
                  rows={6}
                  placeholder={
                    lang === 'fr'
                      ? 'Samsung Galaxy A15\niPhone 13\nhttps://www.jumia.ma/...'
                      : 'Samsung Galaxy A15\niPhone 13\nhttps://www.jumia.ma/...'
                  }
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] p-3 text-xs font-mono text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:ring-2 focus:ring-[#6366F1]/50 resize-y"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => setBatchText(SAMPLE_URLS.map((s) => s.url).join('\n'))}
                  className="text-[11px] font-medium text-[#6366F1] hover:underline"
                >
                  {lang === 'fr'
                    ? 'Remplir avec 4 exemples réels Jumia'
                    : 'Fill with 4 real Jumia samples'}
                </button>
                <Button
                  variant="primary"
                  size="md"
                  disabled={loading || parsedBatchItems.length === 0}
                  onClick={() => void handleExtractBatch()}
                >
                  {loading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin mr-1.5" />
                      {lang === 'fr'
                        ? `Scraping de ${parsedBatchItems.length} produit(s)…`
                        : `Scraping ${parsedBatchItems.length} product(s)…`}
                    </>
                  ) : (
                    <>
                      <Layers className="h-4 w-4 mr-1.5" />
                      {lang === 'fr'
                        ? `Scraper ${parsedBatchItems.length || ''} produit(s)`
                        : `Scrape ${parsedBatchItems.length || ''} product(s)`}
                    </>
                  )}
                </Button>
              </div>

              {error && (
                <div className="flex items-start gap-2 p-3 rounded-lg border border-[#EF4444]/30 bg-[#EF4444]/10 text-xs text-[#EF4444]">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}
            </>
          )}

          {!hasResult && mode === 'single' && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[var(--text-primary)]">
                  {lang === 'fr' ? 'URL ou nom de la fiche produit' : 'Product URL or name'}
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Globe className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--text-muted)]" />
                    <Input
                      type="text"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder={
                        lang === 'fr'
                          ? 'Nom du produit ou URL (ex: Samsung Galaxy, Jumia URL…)'
                          : 'Product name or URL (e.g., Samsung Galaxy, Jumia URL…)'
                      }
                      className="pl-9 text-xs font-mono"
                      disabled={loading}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !loading) {
                          e.preventDefault();
                          void handleExtractSingle(url);
                        }
                      }}
                    />
                  </div>
                  <Button
                    variant="primary"
                    size="md"
                    disabled={loading || !url.trim()}
                    onClick={() => void handleExtractSingle(url)}
                  >
                    {loading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin mr-1.5" />
                        {lang === 'fr' ? 'Scraping…' : 'Scraping…'}
                      </>
                    ) : (
                      <>
                        <Search className="h-4 w-4 mr-1.5" />
                        {lang === 'fr' ? 'OK' : 'OK'}
                      </>
                    )}
                  </Button>
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-[11px] font-medium text-[var(--text-muted)]">
                  {lang === 'fr' ? 'Ou tester un exemple réel Jumia :' : 'Or test a real Jumia sample:'}
                </span>
                <div className="flex flex-col gap-1.5">
                  {SAMPLE_URLS.map((sample, idx) => (
                    <button
                      key={idx}
                      type="button"
                      disabled={loading}
                      onClick={() => {
                        setUrl(sample.url);
                        void handleExtractSingle(sample.url);
                      }}
                      className="flex items-center justify-between text-left px-3 py-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-app)] hover:border-[#6366F1]/50 text-xs transition-colors group"
                    >
                      <span className="font-medium text-[var(--text-primary)] group-hover:text-[#6366F1]">
                        {sample.label}
                      </span>
                      <span className="text-[10px] text-[var(--text-muted)] font-mono truncate max-w-[220px]">
                        {sample.url.slice(0, 36)}…
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              {error && (
                <div className="flex items-start gap-2 p-3 rounded-lg border border-[#EF4444]/30 bg-[#EF4444]/10 text-xs text-[#EF4444]">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}
            </>
          )}

          {batchSummary && (
            <div className="space-y-3 animate-fade-in">
              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg bg-[#10B981]/10 border border-[#10B981]/30 text-xs text-[#10B981] font-medium">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    {lang === 'fr'
                      ? `Lot terminé : ${batchSummary.succeeded} réussi(s) / ${batchSummary.total} produit(s)`
                      : `Batch complete: ${batchSummary.succeeded} succeeded / ${batchSummary.total} product(s)`}
                  </span>
                </div>
                {batchSummary.failed > 0 && (
                  <span className="text-[#EF4444] font-mono">
                    {batchSummary.failed} {lang === 'fr' ? 'échec(s)' : 'failed'}
                  </span>
                )}
              </div>

              <div className="space-y-2 max-h-[340px] overflow-y-auto pr-1">
                {batchSummary.results.map((item, idx) => (
                  <div
                    key={idx}
                    className={`rounded-xl border p-3 text-xs flex items-start gap-3 ${
                      item.ok
                        ? 'border-[var(--border-subtle)] bg-[var(--bg-app)]'
                        : 'border-[#EF4444]/30 bg-[#EF4444]/5'
                    }`}
                  >
                    {item.ok && item.product ? (
                      <>
                        <ProductThumbnail
                          imageUrl={item.product.imageUrl ?? undefined}
                          alt={item.product.name}
                          fallbackIcon={item.product.fallbackIcon || 'monitor'}
                          className="w-12 h-12 shrink-0 rounded-lg border border-[var(--border-subtle)] object-contain bg-white"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--text-primary)] truncate">
                              {item.product.name}
                            </span>
                            <span className="font-mono font-bold text-[#10B981] shrink-0">
                              {item.product.currentPrice !== null
                                ? formatCurrency(item.product.currentPrice, 'MAD', item.product.currency)
                                : 'N/A'}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 mt-1 text-[10px] text-[var(--text-muted)]">
                            <span className="rounded bg-[#6366F1]/10 px-1.5 py-0.5 font-semibold text-[#6366F1]">
                              {item.product.platform}
                            </span>
                            <span className="font-mono">{item.product.sku}</span>
                            {item.job_id && <span>Job #{item.job_id}</span>}
                          </div>
                        </div>
                      </>
                    ) : (
                      <div className="flex items-start gap-2 text-[#EF4444]">
                        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="font-mono text-[11px] truncate">{item.input}</div>
                          <div className="text-[11px] opacity-90">{item.error || item.message}</div>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {extractedProduct && (
            <div className="space-y-4 animate-fade-in">
              <div className="flex items-center gap-2 p-3 rounded-lg bg-[#10B981]/10 border border-[#10B981]/30 text-xs text-[#10B981] font-medium">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  {resultMessage ||
                    (lang === 'fr'
                      ? 'Informations produit extraites et enregistrées en base !'
                      : 'Product details extracted and stored successfully!')}
                </span>
              </div>

              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-app)] p-4 space-y-3">
                <div className="flex items-start gap-3.5">
                  <ProductThumbnail
                    imageUrl={extractedProduct.imageUrl ?? undefined}
                    alt={extractedProduct.name}
                    fallbackIcon={extractedProduct.fallbackIcon || 'monitor'}
                    className="w-16 h-16 shrink-0 rounded-lg border border-[var(--border-subtle)] object-contain bg-white"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 mb-1">
                      <span className="rounded-full bg-[#6366F1]/10 px-2 py-0.5 text-[10px] font-semibold text-[#6366F1]">
                        {extractedProduct.platform}
                      </span>
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">
                        {extractedProduct.sku}
                      </span>
                    </div>
                    <h3 className="text-xs font-semibold text-[var(--text-primary)] line-clamp-2">
                      {extractedProduct.name}
                    </h3>
                    <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                      {extractedProduct.brand} · {extractedProduct.category}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-2 border-t border-[var(--border-subtle)] text-xs">
                  <div>
                    <span className="text-[10px] text-[var(--text-muted)]">
                      {lang === 'fr' ? 'Prix extrait' : 'Scraped Price'}
                    </span>
                    <p className="font-mono text-sm font-bold text-[#10B981]">
                      {extractedProduct.currentPrice !== null
                        ? formatCurrency(extractedProduct.currentPrice, 'MAD', extractedProduct.currency)
                        : 'Non disponible'}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10px] text-[var(--text-muted)]">
                      {lang === 'fr' ? 'Disponibilité' : 'Availability'}
                    </span>
                    <p className="font-medium text-[var(--text-primary)] capitalize">
                      {extractedProduct.availability.replace('_', ' ')}
                    </p>
                  </div>
                  <div>
                    <span className="text-[10px] text-[var(--text-muted)]">
                      {lang === 'fr' ? 'Vendeur' : 'Seller'}
                    </span>
                    <p className="font-medium text-[var(--text-primary)] truncate">
                      {extractedProduct.seller}
                    </p>
                  </div>
                </div>

                {extractedProduct.sourceUrl && (
                  <div className="pt-2 text-[11px]">
                    <a
                      href={safeExternalUrl(extractedProduct.sourceUrl) ?? undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[#6366F1] hover:underline font-medium"
                    >
                      <span>{lang === 'fr' ? 'Voir la page source sur Jumia' : 'View source page on Jumia'}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] px-6 py-3.5 bg-[var(--bg-muted)]/40">
          {hasResult ? (
            <>
              <Button variant="outline" size="sm" onClick={handleReset}>
                {lang === 'fr' ? 'Nouvelle extraction' : 'New extraction'}
              </Button>
              <Button variant="primary" size="sm" onClick={onClose}>
                {lang === 'fr' ? 'OK (Fermer)' : 'OK (Close)'}
              </Button>
            </>
          ) : (
            <>
              <span className="text-[11px] text-[var(--text-muted)]">
                {lang === 'fr'
                  ? 'Conforme robots.txt · Enregistre en base & calcule l’historique'
                  : 'Robots.txt compliant · Saves to DB & updates price history'}
              </span>
              <Button variant="outline" size="sm" onClick={onClose} disabled={loading}>
                {lang === 'fr' ? 'Annuler' : 'Cancel'}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
