import type { Language, PageId } from '../types';

export const PAGE_META: Record<
  PageId,
  {
    fr: { title: string; subtitle: string; navLabel: string };
    en: { title: string; subtitle: string; navLabel: string };
  }
> = {
  overview: {
    fr: {
      title: 'Vue d’ensemble',
      subtitle: 'Synthèse exécutive des prix, vendeurs et avis réels stockés dans Neon PostgreSQL',
      navLabel: 'Vue d’ensemble'
    },
    en: {
      title: 'Dashboard Overview',
      subtitle: 'Executive summary of verified prices, sellers, and reviews stored in Neon PostgreSQL',
      navLabel: 'Overview',
    },
  },
  products: {
    fr: {
      title: 'Product Intelligence',
      subtitle: 'Catalogue normalisé des références collectées sur Jumia, UltraPC Maroc et Amazon',
      navLabel: 'Produits'
    },
    en: {
      title: 'Product Intelligence',
      subtitle: 'Normalized catalog of tracked SKUs across Jumia, UltraPC Morocco, and Amazon',
      navLabel: 'Products',
    },
  },
  comparison: {
    fr: {
      title: 'Comparaison des Prix',
      subtitle: 'Comparaison stricte à référence et caractéristiques techniques équivalentes',
      navLabel: 'Comparaison des prix'
    },
    en: {
      title: 'Price Comparison',
      subtitle: 'Strict SKU-matched cross-platform price comparison on equivalent specs',
      navLabel: 'Price Comparison',
    },
  },
  competitors: {
    fr: {
      title: 'Analyse Concurrentielle',
      subtitle: 'Positionnement prix, notes moyennes et couverture catégorielle des vendeurs',
      navLabel: 'Concurrents'
    },
    en: {
      title: 'Competitor Analysis',
      subtitle: 'Seller price indexing, customer rating benchmarks, and category coverage',
      navLabel: 'Competitors',
    },
  },
  trends: {
    fr: {
      title: 'Tendances du Marché',
      subtitle: 'Dynamique temporelle des prix, intérêt produit et volatilité par catégorie',
      navLabel: 'Veille du marché'
    },
    en: {
      title: 'Market Trends',
      subtitle: 'Temporal price movements, product demand signals, and category volatility',
      navLabel: 'Market Intelligence',
    },
  },
  reviews: {
    fr: {
      title: 'Avis Clients',
      subtitle: 'Exploration multi-plateforme des retours vérifiés et filtrage par note',
      navLabel: 'Avis clients'
    },
    en: {
      title: 'Customer Reviews',
      subtitle: 'Cross-platform customer review explorer with rating and product filters',
      navLabel: 'Customer Reviews',
    },
  },
  sentiment: {
    fr: {
      title: 'Analyse des Sentiments',
      subtitle: 'Distribution de polarité NLP (TF-IDF + Logistic Regression) sur les avis réels',
      navLabel: 'Analyse des sentiments'
    },
    en: {
      title: 'Sentiment Analysis',
      subtitle: 'NLP polarity distribution (TF-IDF + Logistic Regression) on verified customer reviews',
      navLabel: 'Sentiment Analysis',
    },
  },
  'ai-insights': {
    fr: {
      title: 'Analyses IA & Modèles ML',
      subtitle: 'Prévisions, anomalies, clustering et recommandations exécutés sur données SQL vérifiées',
      navLabel: 'Analyses IA',
    },
    en: {
      title: 'AI Insights & ML Models',
      subtitle: 'Forecasting, anomaly detection, clustering, and recommendations on verified SQL data',
      navLabel: 'AI Insights',
    },
  },
  monitoring: {
    fr: {
      title: 'Suivi & Alertes Prix',
      subtitle: 'Règles de surveillance tarifaire, seuils de variation et historique des alertes',
      navLabel: 'Suivi des prix'
    },
    en: {
      title: 'Price Monitoring',
      subtitle: 'Price tracking rules, threshold alerts, and historical change log',
      navLabel: 'Price Monitoring',
    },
  },
  sources: {
    fr: {
      title: 'Sources de Données',
      subtitle: 'État des connecteurs Jumia Maroc, UltraPC Maroc et Amazon',
      navLabel: 'Sources de données'
    },
    en: {
      title: 'Data Sources',
      subtitle: 'Connector readiness for Jumia Morocco, UltraPC Morocco, and Amazon',
      navLabel: 'Data Sources',
    },
  },
  reports: {
    fr: {
      title: 'Rapports & Export',
      subtitle: 'Génération de synthèses analytiques et exportation structurée CSV / JSON',
      navLabel: 'Rapports'
    },
    en: {
      title: 'Reports & Export',
      subtitle: 'Analytical summary generation and structured CSV / JSON dataset export',
      navLabel: 'Reports',
    },
  },
  settings: {
    fr: {
      title: 'Paramètres Plateforme',
      subtitle: 'Configuration de l’interface, devise d’affichage et endpoint backend Python',
      navLabel: 'Paramètres'
    },
    en: {
      title: 'Platform Settings',
      subtitle: 'Interface preferences, display currency, and Python backend endpoint',
      navLabel: 'Settings',
    },
  },
};

export function getUiCopy(lang: Language) {
  return lang === 'fr'
    ? {
        liveBadge: 'LIVE',
        searchPlaceholder: 'Rechercher…',
        notifications: 'Notifications',
        markAllRead: 'Tout lire',
        noNotifications: 'Aucune alerte',
        periodLabel: 'Période',
        periodMap: { '7d': '7j', '30d': '30j', '90d': '90j', '12m': '12m' },
        themeDark: 'Sombre',
        themeLight: 'Clair',
        academicTag: '',
        exportCsv: 'CSV',
        resetFilters: 'Réinitialiser',
        loading: 'Chargement…',
        emptyTitle: 'Aucune donnée',
        emptyDesc: 'Modifiez les filtres ou lancez une collecte.',
        errorTitle: 'Erreur de chargement',
        retry: 'Réessayer',
        generateProReport: 'Générer un rapport',
        generateProReportSubtitle: 'PDF & Excel',
        generatePdf: 'PDF',
        generateExcel: 'Excel',
        generateBoth: 'PDF + Excel',
        reportTitleLabel: 'Titre',
        sectionsToInclude: 'Sections',
        previewBeforeGen: 'Aperçu',
        generatingReport: 'Génération…',
        reportSuccess: 'Rapport téléchargé.',
        reportError: 'Erreur de génération.',
        secExecSummary: 'Résumé',
        secProducts: 'Produits',
        secPrices: 'Prix',
        secCompetitors: 'Concurrents',
        secReviews: 'Avis',
        secAiMl: 'IA & ML',
        secSources: 'Sources',
        filterAllSources: 'Toutes sources',
        filterAllCategories: 'Toutes catégories',
      }
    : {
        liveBadge: 'LIVE',
        searchPlaceholder: 'Search…',
        notifications: 'Notifications',
        markAllRead: 'Mark read',
        noNotifications: 'No alerts',
        periodLabel: 'Period',
        periodMap: { '7d': '7d', '30d': '30d', '90d': '90d', '12m': '12m' },
        themeDark: 'Dark',
        themeLight: 'Light',
        academicTag: '',
        exportCsv: 'CSV',
        resetFilters: 'Reset',
        loading: 'Loading…',
        emptyTitle: 'No data',
        emptyDesc: 'Adjust filters or run a collection.',
        errorTitle: 'Loading error',
        retry: 'Retry',
        generateProReport: 'Generate Report',
        generateProReportSubtitle: 'PDF & Excel',
        generatePdf: 'PDF',
        generateExcel: 'Excel',
        generateBoth: 'PDF + Excel',
        reportTitleLabel: 'Title',
        sectionsToInclude: 'Sections',
        previewBeforeGen: 'Preview',
        generatingReport: 'Generating…',
        reportSuccess: 'Report downloaded.',
        reportError: 'Generation failed.',
        secExecSummary: 'Summary',
        secProducts: 'Products',
        secPrices: 'Prices',
        secCompetitors: 'Competitors',
        secReviews: 'Reviews',
        secAiMl: 'AI & ML',
        secSources: 'Sources',
        filterAllSources: 'All sources',
        filterAllCategories: 'All categories',
      };
}
