import zlib from 'node:zlib';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  dataStore,
  isValidPriceObservation,
  resolvePeriodStart,
  type PriceRecord,
  type ProductRecord,
} from './dataStore';
import { mlState } from './mlEngine';

export interface ReportFilterPayload {
  title?: string;
  period?: 'all' | '7d' | '30d' | '90d' | 'custom';
  start_date?: string | null;
  end_date?: string | null;
  source?: string;
  category?: string;
  sections?: string[];
}

function resolvePeriodLabel(payload: ReportFilterPayload): {
  startMs: number | null;
  endMs: number | null;
  label: string;
} {
  if (payload.start_date || payload.end_date) {
    const startMs = payload.start_date ? Date.parse(payload.start_date) : Date.now() - 365 * 86400000;
    const endMs = payload.end_date ? Date.parse(payload.end_date) : Date.now();
    const sLabel = new Date(startMs).toLocaleDateString('fr-FR');
    const eLabel = new Date(endMs).toLocaleDateString('fr-FR');
    return { startMs, endMs, label: `${sLabel} au ${eLabel}` };
  }
  const p = (payload.period || 'all').toLowerCase();
  const startDate = resolvePeriodStart(p);
  const labels: Record<string, string> = {
    '7d': '7 derniers jours',
    '30d': '30 derniers jours',
    '90d': '90 derniers jours',
    '12m': '12 derniers mois',
  };
  return {
    startMs: startDate ? startDate.getTime() : null,
    endMs: startDate ? Date.now() : null,
    label: labels[p] || 'Toute la période disponible (Historique complet)',
  };
}

export function fetchReportData(payload: ReportFilterPayload) {
  const { startMs, endMs, label: periodLabel } = resolvePeriodLabel(payload);
  const catFilter = payload.category && payload.category !== 'all' ? payload.category : null;
  const srcFilter = payload.source && payload.source !== 'all' ? payload.source.trim().toLowerCase() : null;

  const products = dataStore.products.filter((p) => {
    if (catFilter && p.category !== catFilter) return false;
    if (srcFilter) {
      const matchSrc =
        p.source.toLowerCase().includes(srcFilter) ||
        (p.source_url?.toLowerCase().includes(srcFilter) ?? false);
      if (!matchSrc) return false;
    }
    return true;
  });

  const prodIds = new Set(products.map((p) => p.id));
  const prices = dataStore.prices
    .filter((ph) => {
      if (!isValidPriceObservation(ph)) return false;
      if (!prodIds.has(ph.product_id)) return false;
      const ts = Date.parse(ph.collected_at);
      if (startMs !== null && ts < startMs) return false;
      if (endMs !== null && ts > endMs) return false;
      if (srcFilter) {
        const matchSrc =
          ph.source.toLowerCase().includes(srcFilter) ||
          ph.platform.toLowerCase().includes(srcFilter) ||
          (ph.source_url?.toLowerCase().includes(srcFilter) ?? false);
        if (!matchSrc) return false;
      }
      return true;
    })
    .sort((a, b) => b.collected_at.localeCompare(a.collected_at));

  const latestByProduct = new Map<number, PriceRecord>();
  for (const ph of prices) {
    if (!latestByProduct.has(ph.product_id)) latestByProduct.set(ph.product_id, ph);
  }

  const reviews = dataStore.reviews.filter((r) => {
    if (r.verification_status !== 'verified') return false;
    if (!prodIds.has(r.product_id)) return false;
    const ts = Date.parse(r.collected_at);
    if (startMs !== null && ts < startMs) return false;
    if (endMs !== null && ts > endMs) return false;
    return true;
  });

  const anomalies = mlState.anomalies.filter((a) => prodIds.has(a.product_id));
  const clusters = mlState.clusters.filter((c) => prodIds.has(c.product_id));
  const recommendations = mlState.recommendations.filter((r) => prodIds.has(r.product_id));

  const enrichedProducts = products.map((p: ProductRecord) => {
    const pr = latestByProduct.get(p.id);
    return {
      id: p.id,
      name: p.name,
      brand: p.brand || 'Non spécifiée',
      model_ref: p.model_ref,
      category: p.category,
      current_price: pr ? pr.price : null,
      currency: pr ? pr.currency : null,
      seller_name: pr ? pr.seller_name : p.source,
      platform: pr ? pr.platform : 'Non disponible',
      availability: pr ? pr.availability : 'unverified',
      source: p.source,
      collected_at: pr ? pr.collected_at : p.created_at,
    };
  });

  const activeSources = Array.from(new Set(products.map((p) => p.source).filter(Boolean))).sort();
  const categoriesCovered = Array.from(new Set(products.map((p) => p.category).filter(Boolean))).sort();

  return {
    title: payload.title?.trim() || 'SMART E-COMMERCE INTELLIGENCE',
    generated_at: new Date().toISOString(),
    period_label: periodLabel,
    source_filter: payload.source || 'all',
    category_filter: payload.category || 'all',
    sections: payload.sections || [],
    counts: {
      total_products: products.length,
      total_prices: prices.length,
      total_sellers: dataStore.sellers.length,
      total_reviews: reviews.length,
      active_sources: activeSources.length,
      detected_anomalies: anomalies.length,
      forecasts_available: 0,
      clusters_available: clusters.length,
      recommendations_available: recommendations.length,
    },
    products: enrichedProducts,
    prices,
    reviews,
    anomalies,
    clusters,
    recommendations,
    categories_covered: categoriesCovered,
    active_sources: activeSources,
  };
}

export function getReportPreview(payload: ReportFilterPayload) {
  const data = fetchReportData(payload);
  return {
    title: data.title,
    generated_at: data.generated_at,
    period_label: data.period_label,
    source_filter: data.source_filter,
    category_filter: data.category_filter,
    total_products: data.counts.total_products,
    total_prices: data.counts.total_prices,
    total_sellers: data.counts.total_sellers,
    total_reviews: data.counts.total_reviews,
    active_sources: data.counts.active_sources,
    detected_anomalies: data.counts.detected_anomalies,
    forecasts_available: data.counts.forecasts_available,
    clusters_available: data.counts.clusters_available,
    recommendations_available: data.counts.recommendations_available,
    categories_covered: data.categories_covered,
    sections_selected: data.sections,
    sample_products: data.products.slice(0, 6).map((p) => ({
      id: p.id,
      name: p.name.length > 55 ? `${p.name.slice(0, 55)}...` : p.name,
      brand: p.brand,
      category: p.category,
      price: p.current_price,
      currency: p.currency ?? 'MAD',
      seller: p.seller_name,
      source: p.source,
      collected_at: new Date(p.collected_at).toLocaleString('fr-FR'),
    })),
  };
}

export function buildPdfReportBuffer(payload: ReportFilterPayload): Buffer {
  const data = fetchReportData(payload);
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 34, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(16);
  doc.text(data.title, 14, 15);
  doc.setFontSize(9);
  doc.setTextColor(148, 163, 184);
  doc.text(`Période : ${data.period_label} | Source : ${data.source_filter} | Catégorie : ${data.category_filter}`, 14, 22);
  doc.text(`Généré le : ${new Date(data.generated_at).toLocaleString('fr-FR')}`, 14, 28);

  doc.setTextColor(15, 23, 42);
  doc.setFontSize(12);
  doc.text('1. Résumé Exécutif', 14, 44);

  autoTable(doc, {
    startY: 48,
    head: [['Indicateur', 'Valeur']],
    body: [
      ['Produits suivis', String(data.counts.total_products)],
      ['Relevés de prix vérifiés', String(data.counts.total_prices)],
      ['Vendeurs surveillés', String(data.counts.total_sellers)],
      ['Avis clients vérifiés', String(data.counts.total_reviews)],
      ['Anomalies de prix détectées', String(data.counts.detected_anomalies)],
      ['Produits segmentés (K-Means)', String(data.counts.clusters_available)],
      ['Recommandations tarifaires', String(data.counts.recommendations_available)],
    ],
    theme: 'grid',
    headStyles: { fillColor: [99, 102, 241] },
  });

  const lastY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 110;
  doc.setFontSize(12);
  doc.text('2. Catalogue Produits (Extrait)', 14, lastY + 12);

  autoTable(doc, {
    startY: lastY + 16,
    head: [['ID', 'Produit', 'Catégorie', 'Prix', 'Devise', 'Plateforme']],
    body: data.products.slice(0, 30).map((p) => [
      String(p.id),
      p.name.slice(0, 42),
      p.category,
      p.current_price !== null ? p.current_price.toFixed(2) : 'N/A',
      p.currency || '-',
      p.platform,
    ]),
    theme: 'striped',
    headStyles: { fillColor: [15, 23, 42] },
    styles: { fontSize: 8 },
  });

  if (data.anomalies.length > 0) {
    doc.addPage();
    doc.setFontSize(12);
    doc.text('3. Anomalies de Prix & Recommandations ML', 14, 18);
    autoTable(doc, {
      startY: 22,
      head: [['Produit', 'Prix observé', 'Référence', 'Écart %', 'Méthode']],
      body: data.anomalies.slice(0, 25).map((a) => [
        a.product_name.slice(0, 40),
        a.observed_price.toFixed(2),
        a.reference_price.toFixed(2),
        `${a.pct_gap.toFixed(1)}%`,
        a.method.slice(0, 32),
      ]),
      theme: 'striped',
      headStyles: { fillColor: [239, 68, 68] },
      styles: { fontSize: 8 },
    });
  }

  const arrayBuffer = doc.output('arraybuffer');
  return Buffer.from(arrayBuffer);
}

// --- Pure Node.js OOXML (.xlsx) multi-sheet generator ---

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(files: { name: string; content: Buffer }[]): Buffer {
  const localChunks: Buffer[] = [];
  const centralChunks: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf-8');
    const compressed = zlib.deflateRawSync(file.content);
    const crc = crc32(file.content);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(file.content.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localChunks.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(file.content.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralChunks.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, centralDir, eocd]);
}

function xmlEscape(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colLetter(idx: number): string {
  let s = '';
  let n = idx + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function buildSheetXml(rows: (string | number | null | undefined)[][]): Buffer {
  const rowXml = rows
    .map((r, rIdx) => {
      const cells = r
        .map((val, cIdx) => {
          const ref = `${colLetter(cIdx)}${rIdx + 1}`;
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `<c r="${ref}"><v>${val}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr"><is><t>${xmlEscape(val)}</t></is></c>`;
        })
        .join('');
      return `<row r="${rIdx + 1}">${cells}</row>`;
    })
    .join('');

  return Buffer.from(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowXml}</sheetData></worksheet>`,
    'utf-8'
  );
}

export function buildExcelReportBuffer(payload: ReportFilterPayload): Buffer {
  const data = fetchReportData(payload);

  const sheets: { name: string; rows: (string | number | null | undefined)[][] }[] = [
    {
      name: 'Resume',
      rows: [
        ['Titre', data.title],
        ['Période', data.period_label],
        ['Source', data.source_filter],
        ['Catégorie', data.category_filter],
        ['Produits suivis', data.counts.total_products],
        ['Relevés de prix', data.counts.total_prices],
        ['Vendeurs', data.counts.total_sellers],
        ['Avis clients', data.counts.total_reviews],
        ['Anomalies ML', data.counts.detected_anomalies],
        ['Clusters ML', data.counts.clusters_available],
        ['Recommandations ML', data.counts.recommendations_available],
      ],
    },
    {
      name: 'Produits',
      rows: [
        ['ID', 'Nom', 'Marque', 'Référence', 'Catégorie', 'Prix', 'Devise', 'Vendeur', 'Plateforme', 'Disponibilité'],
        ...data.products.map((p) => [
          p.id,
          p.name,
          p.brand,
          p.model_ref,
          p.category,
          p.current_price,
          p.currency,
          p.seller_name,
          p.platform,
          p.availability,
        ]),
      ],
    },
    {
      name: 'Historique_Prix',
      rows: [
        ['ID', 'Produit ID', 'Vendeur', 'Plateforme', 'Prix', 'Devise', 'Disponibilité', 'Date'],
        ...data.prices.map((pr) => [
          pr.id,
          pr.product_id,
          pr.seller_name,
          pr.platform,
          pr.price,
          pr.currency,
          pr.availability,
          pr.collected_at,
        ]),
      ],
    },
    {
      name: 'Anomalies_ML',
      rows: [
        ['ID', 'Produit', 'Prix Observé', 'Prix Référence', 'Écart %', 'Méthode', 'Date'],
        ...data.anomalies.map((a) => [
          a.id,
          a.product_name,
          a.observed_price,
          a.reference_price,
          a.pct_gap,
          a.method,
          a.date,
        ]),
      ],
    },
    {
      name: 'Recommandations',
      rows: [
        ['Produit ID', 'Produit', 'Prix Actuel', 'Prix Recommandé', 'Positionnement', 'Confiance', 'Explication'],
        ...data.recommendations.map((r) => [
          r.product_id,
          r.product_name,
          r.current_price,
          r.recommended_price,
          r.positioning,
          r.confidence,
          r.explanation,
        ]),
      ],
    },
  ];

  const files: { name: string; content: Buffer }[] = [
    {
      name: '[Content_Types].xml',
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
          `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
          `<Default Extension="xml" ContentType="application/xml"/>` +
          `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
          sheets
            .map(
              (_, i) =>
                `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
            )
            .join('') +
          `</Types>`,
        'utf-8'
      ),
    },
    {
      name: '_rels/.rels',
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
          `</Relationships>`,
        'utf-8'
      ),
    },
    {
      name: 'xl/workbook.xml',
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
          `<sheets>` +
          sheets.map((s, i) => `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
          `</sheets></workbook>`,
        'utf-8'
      ),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          sheets
            .map(
              (_, i) =>
                `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
            )
            .join('') +
          `</Relationships>`,
        'utf-8'
      ),
    },
    ...sheets.map((s, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      content: buildSheetXml(s.rows),
    })),
  ];

  return buildXlsxFromSheets(sheets);
}

export interface JobExportInput {
  id: number;
  source: string;
  status: string;
  monitor_status?: string;
  started_at: string;
  finished_at: string | null;
  duration_seconds?: number | null;
  products_collected: number;
  products_examined?: number;
  prices_detected?: number;
  price_changes?: number;
  prices_unchanged?: number;
  rejected_count?: number;
  verification_writes?: number;
  pages_visited?: number;
  errors: string | null;
}

export interface JobExportData {
  job: JobExportInput;
  products: Array<{
    id: number;
    name: string;
    brand: string;
    model_ref: string;
    category: string;
    source: string;
    source_url: string | null;
    created_at: string;
  }>;
  prices: Array<{
    id: number;
    product_id: number;
    seller_name: string;
    platform: string;
    price: number;
    currency: string;
    availability: string;
    source: string;
    source_url: string | null;
    verification_status: string;
    collected_at: string;
  }>;
  observations: Array<{
    id: number;
    source: string;
    observed_url: string | null;
    observed_price: number | null;
    currency: string | null;
    availability: string | null;
    status: string;
    observed_at: string;
  }>;
}

function buildXlsxFromSheets(
  sheets: { name: string; rows: (string | number | null | undefined)[][] }[]
): Buffer {
  const files: { name: string; content: Buffer }[] = [
    {
      name: '[Content_Types].xml',
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
          `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
          `<Default Extension="xml" ContentType="application/xml"/>` +
          `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
          sheets
            .map(
              (_, i) =>
                `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
            )
            .join('') +
          `</Types>`,
        'utf-8'
      ),
    },
    {
      name: '_rels/.rels',
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
          `</Relationships>`,
        'utf-8'
      ),
    },
    {
      name: 'xl/workbook.xml',
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
          `<sheets>` +
          sheets.map((s, i) => `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
          `</sheets></workbook>`,
        'utf-8'
      ),
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      content: Buffer.from(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          sheets
            .map(
              (_, i) =>
                `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
            )
            .join('') +
          `</Relationships>`,
        'utf-8'
      ),
    },
    ...sheets.map((s, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      content: buildSheetXml(s.rows),
    })),
  ];

  return buildZip(files);
}

function calcStats(vals: number[]) {
  if (vals.length === 0) return { count: 0, mean: null, median: null, min: null, max: null, std: null };
  const s = [...vals].sort((a, b) => a - b);
  const n = s.length;
  const mean = s.reduce((a, b) => a + b, 0) / n;
  const mid = Math.floor(n / 2);
  const median = n % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  const variance = n > 1 ? s.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1) : 0;
  return {
    count: n,
    mean: Number(mean.toFixed(2)),
    median: Number(median.toFixed(2)),
    min: Number(s[0].toFixed(2)),
    max: Number(s[n - 1].toFixed(2)),
    std: Number(Math.sqrt(variance).toFixed(2)),
  };
}

export function buildJobExcelReportBuffer(data: JobExportData): Buffer {
  const { job, products, prices, observations } = data;
  const prodById = new Map(products.map((p) => [p.id, p]));

  const latestByProd = new Map<number, (typeof prices)[number]>();
  for (const pr of [...prices].sort((a, b) => b.collected_at.localeCompare(a.collected_at))) {
    if (!latestByProd.has(pr.product_id)) latestByProd.set(pr.product_id, pr);
  }

  const availCounts = new Map<string, number>();
  const sourceCounts = new Map<string, number>();
  const currGroups = new Map<string, number[]>();
  for (const pr of prices) {
    availCounts.set(pr.availability || 'unverified', (availCounts.get(pr.availability || 'unverified') || 0) + 1);
    sourceCounts.set(pr.source || job.source, (sourceCounts.get(pr.source || job.source) || 0) + 1);
    if (Number.isFinite(pr.price) && pr.price > 0 && pr.currency) {
      currGroups.set(pr.currency, [...(currGroups.get(pr.currency) ?? []), pr.price]);
    }
  }

  const seenNames = new Map<string, number[]>();
  for (const p of products) {
    const key = p.name.trim().toLowerCase();
    seenNames.set(key, [...(seenNames.get(key) ?? []), p.id]);
  }
  const duplicateRows: (string | number | null)[][] = [];
  for (const [name, ids] of seenNames.entries()) {
    if (ids.length > 1) {
      duplicateRows.push([name, ids.length, ids.join(', ')]);
    }
  }

  const statsRows: (string | number | null)[][] = [];
  for (const [curr, vals] of currGroups.entries()) {
    const st = calcStats(vals);
    statsRows.push([curr, st.count, st.mean, st.median, st.min, st.max, st.std]);
  }

  const sheets: { name: string; rows: (string | number | null | undefined)[][] }[] = [
    {
      name: 'Produits',
      rows: [
        ['ID', 'Nom', 'Marque', 'Référence', 'Catégorie', 'Dernier Prix', 'Devise', 'Disponibilité', 'Source', 'URL Source', 'Date collecte'],
        ...products.map((p) => {
          const pr = latestByProd.get(p.id);
          return [
            p.id,
            p.name,
            p.brand,
            p.model_ref,
            p.category,
            pr && pr.price > 0 ? pr.price : null,
            pr?.currency ?? null,
            pr?.availability ?? 'unverified',
            p.source,
            p.source_url,
            pr?.collected_at ?? p.created_at,
          ];
        }),
      ],
    },
    {
      name: 'Observations_Prix',
      rows: [
        ['ID', 'Source', 'URL Observée', 'Prix Observé', 'Devise', 'Disponibilité', 'Statut', 'Date Observation'],
        ...observations.map((o) => [
          o.id,
          o.source,
          o.observed_url,
          o.observed_price,
          o.currency,
          o.availability,
          o.status,
          o.observed_at,
        ]),
      ],
    },
    {
      name: 'Sources',
      rows: [
        ['Source', 'Job ID', 'Statut Job', 'Relevés de prix', 'Début', 'Fin'],
        ...Array.from(sourceCounts.entries()).map(([src, cnt]) => [
          src,
          job.id,
          job.status,
          cnt,
          job.started_at,
          job.finished_at,
        ]),
      ],
    },
    {
      name: 'Disponibilite',
      rows: [
        ['Disponibilité', 'Nombre de relevés'],
        ...Array.from(availCounts.entries()).map(([k, v]) => [k, v]),
      ],
    },
    {
      name: 'Historique_Prix',
      rows: [
        ['ID', 'Produit ID', 'Produit', 'Vendeur', 'Plateforme', 'Prix', 'Devise', 'Disponibilité', 'Vérification', 'URL Source', 'Date'],
        ...prices.map((pr) => [
          pr.id,
          pr.product_id,
          prodById.get(pr.product_id)?.name ?? null,
          pr.seller_name,
          pr.platform,
          pr.price > 0 ? pr.price : null,
          pr.currency,
          pr.availability,
          pr.verification_status,
          pr.source_url,
          pr.collected_at,
        ]),
      ],
    },
    {
      name: 'Doublons',
      rows: [
        ['Nom normalisé', 'Occurrences', 'IDs Produits'],
        ...(duplicateRows.length > 0 ? duplicateRows : [['Aucun doublon détecté', 0, '']]),
      ],
    },
    {
      name: 'Erreurs_Scraping',
      rows: [
        ['Job ID', 'Source', 'Statut', 'Rejetés', 'Erreur / Message'],
        [job.id, job.source, job.status, job.rejected_count ?? 0, job.errors ?? 'Aucune erreur'],
      ],
    },
    {
      name: 'Statistiques',
      rows: [
        ['Devise', 'Observations', 'Moyenne', 'Médiane', 'Min', 'Max', 'Écart-type'],
        ...(statsRows.length > 0 ? statsRows : [['N/A', 0, null, null, null, null, null]]),
      ],
    },
  ];

  return buildXlsxFromSheets(sheets);
}

export function buildJobPdfReportBuffer(data: JobExportData): Buffer {
  const { job, products, prices, observations } = data;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 32, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(16);
  doc.text(`Rapport de Collecte — Job #${job.id} (${job.source.toUpperCase()})`, 14, 15);
  doc.setFontSize(9.5);
  doc.setTextColor(203, 213, 225);
  doc.text(
    `Statut : ${job.monitor_status ?? job.status} | Début : ${job.started_at} | Durée : ${job.duration_seconds != null ? `${job.duration_seconds}s` : 'N/A'}`,
    14,
    24
  );

  doc.setTextColor(15, 23, 42);
  autoTable(doc, {
    startY: 38,
    head: [['Indicateur', 'Valeur réelle']],
    body: [
      ['Source / Plateforme', job.source],
      ['Statut du job', `${job.status} (${job.monitor_status ?? job.status})`],
      ['Produits collectés (rapport)', String(products.length)],
      ['Relevés de prix valides', String(prices.length)],
      ['Observations de collecte', String(observations.length)],
      ['Pages visitées', String(job.pages_visited ?? 0)],
      ['Fiches rejetées', String(job.rejected_count ?? 0)],
      ['Erreurs enregistrées', job.errors ?? 'Aucune'],
    ],
    theme: 'striped',
    headStyles: { fillColor: [99, 102, 241] },
    styles: { fontSize: 9 },
  });

  let y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 90) + 8;

  const currGroups = new Map<string, number[]>();
  const catCounts = new Map<string, number>();
  for (const p of products) {
    catCounts.set(p.category || 'Non classé', (catCounts.get(p.category || 'Non classé') || 0) + 1);
  }
  for (const pr of prices) {
    if (Number.isFinite(pr.price) && pr.price > 0 && pr.currency) {
      currGroups.set(pr.currency, [...(currGroups.get(pr.currency) ?? []), pr.price]);
    }
  }

  const statBody = Array.from(currGroups.entries()).map(([curr, vals]) => {
    const st = calcStats(vals);
    return [
      curr,
      String(st.count),
      st.mean !== null ? st.mean.toFixed(2) : 'N/A',
      st.median !== null ? st.median.toFixed(2) : 'N/A',
      st.min !== null ? st.min.toFixed(2) : 'N/A',
      st.max !== null ? st.max.toFixed(2) : 'N/A',
    ];
  });

  autoTable(doc, {
    startY: y,
    head: [['Devise', 'Obs.', 'Moyenne', 'Médiane', 'Min', 'Max']],
    body: statBody.length > 0 ? statBody : [['N/A', '0', 'N/A', 'N/A', 'N/A', 'N/A']],
    headStyles: { fillColor: [16, 185, 129] },
    styles: { fontSize: 8.5 },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 30) + 8;

  autoTable(doc, {
    startY: y,
    head: [['Catégorie', 'Produits']],
    body: Array.from(catCounts.entries()).slice(0, 12).map(([c, n]) => [c, String(n)]),
    headStyles: { fillColor: [71, 85, 105] },
    styles: { fontSize: 8.5 },
  });

  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 30) + 8;

  const sortedPrices = [...prices].filter((p) => p.price > 0).sort((a, b) => a.price - b.price);
  const prodById = new Map(products.map((p) => [p.id, p]));
  const extremeRows = [
    ...sortedPrices.slice(0, 3).map((p) => ['Moins cher', prodById.get(p.product_id)?.name ?? `#${p.product_id}`, `${p.price.toFixed(2)} ${p.currency}`, p.platform]),
    ...sortedPrices.slice(-3).reverse().map((p) => ['Plus cher', prodById.get(p.product_id)?.name ?? `#${p.product_id}`, `${p.price.toFixed(2)} ${p.currency}`, p.platform]),
  ];
  if (extremeRows.length > 0 && y < 250) {
    autoTable(doc, {
      startY: y,
      head: [['Position', 'Produit', 'Prix', 'Plateforme']],
      body: extremeRows,
      headStyles: { fillColor: [245, 158, 11] },
      styles: { fontSize: 8 },
    });
  }

  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    'Smart E-Commerce Intelligence — Données réelles issues de PostgreSQL/Neon. Aucune donnée synthétique.',
    14,
    290
  );

  return Buffer.from(doc.output('arraybuffer'));
}
