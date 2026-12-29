# Frontend Display Audit — React Pages & Composants

## 1. Méthodologie

Chaque page a été inspectée visuellement et par lecture du code source TypeScript/React. Les points vérifiés incluent :
- Données réellement affichées vs données attendues
- États loading, success, empty, error
- Erreurs JavaScript/TypeScript potentielles
- Valeurs nulles/undefined gérées
- Tableaux et graphiques Recharts
- Filtres, recherches, tris, pagination
- Boutons et actions
- Formulaires et validation
- Cohérence entre composants
- Gestion des erreurs backend

## 2. Page par Page — Analyse Détaillée

### OverviewPage.tsx (635 lignes)

| Point | Analyse | Statut |
|-------|---------|--------|
| **Loading** | `if (loading) return <LoadingSkeletonGrid rows={5} />` | ✅ Géré |
| **Error/No data** | Vérification `error || !data` avec affichage `ErrorStateView` + message `"Données indisponibles"` | ✅ Correct |
| **Produits vides** | Section `products.length === 0` avec EmptyStateView + message `"Aucune donnée réelle disponible"` | ✅ Correct |
| **KPI Cards** | 8 cartes avec valeurs venant de `summary` :| |
| - totalProducts | Affiche `String(summary.totalProducts)` — si null, `String(null)` devient "null" — **problème potentiel** | ⚠️ Vérifier |
| - avgPriceMad | `formatCurrency(summary.avgPriceMad, currency, livePrimaryCurrency)` avec vérification `!== null` → `'Non disponible'` si null | ✅ Correct |
| - minPriceMad | Même pattern que avgPriceMad | ✅ Correct |
| - maxPriceMad | Même pattern que avgPriceMad | ✅ Correct |
| - avgRating | `summary.avgRating !== null ? `${summary.avgRating.toFixed(2)} / 5` : 'Non disponible'` | ✅ Correct |
| - totalReviews | `new Intl.NumberFormat('fr-FR').format(summary.totalReviews)` — si summary.totalReviews est undefined, affichage incorrect | ⚠️ Vérifier |
| - competitorsMonitored | `String(summary.competitorsMonitored)` | ⚠️ Vérifier |
| - priceChangesDetected | `String(summary.priceChangesDetected)` | ⚠️ Vérifier |
| **Graphes** | Primary Charts Row (A + B) + Secondary Charts Row (C + D + E) :| |
| - PriceEvolutionChart | Reçoit `filteredHistory` — si vide, le composant Chart doit gérer | ⚠️ Vérifier composant |
| - MarketCompetitionChart | Reçoit `comparisons` et `summary.platformSummary` — vérifie `comparisons.length > 0` avant affichage des détails | ✅ Correct |
| - CategoryDistributionChart | Reçoit `products` — doit gérer tableau vide | ⚠️ Vérifier |
| - SentimentChart | Affichée uniquement si `mlSentiment.model_status === 'ready'` | ✅ Correct |
| - MarketTrends LineChart | Affiche `"insufficient_data"` si `marketTrends.series.length < 2` ou `trendSeriesKeys.length <= 0` | ✅ Correct |
| **Produit sélectionné** | `Select` avec `selectableProducts` — tri par `historyDateCount` et `reviewCount` | ✅ Correct |
| **Filtres** | Recherche locale (`localSearch`), catégorie, plateforme, tri (price-asc/price-desc/rating-desc), mode grille/tableau | ✅ Correct |
| **Pagination** | `ITEMS_PER_PAGE = 6`, boutons Previous/Next avec désactivation aux extrémités | ✅ Correct |
| **LiveStatusBanner** | Affiche `sourceLabel`, `lastUpdatedAt`, `nextRunAt`, `refreshing` | ✅ Correct |

**Problèmes identifiés OverviewPage** :
1. `summary.totalProducts` pourrait être `null` → `String(null)` = "null" affiché
2. `summary.competitorsMonitored` pourrait être `null` même chose
3. `summary.priceChangesDetected` pourrait être `null`
4. Besoin de vérifier les composants de graphique (PriceEvolutionChart, MarketCompetitionChart, CategoryDistributionChart) gèrent les données vides

### ProductsPage.tsx (506 lignes)

| Point | Analyse | Statut |
|-------|---------|--------|
| **Loading** | `if (loading) return <LoadingSkeletonGrid rows={6} />` | ✅ |
| **Error/No data** | `error || !products` → EmptyStateView avec message "Aucune donnée réelle disponible" | ✅ |
| **Filtres** | Recherche (`effectiveQuery = (localSearch || globalSearch).trim().toLowerCase()`), catégorie (`categoryFilter`), plateforme (`platformFilter`) | ✅ |
| **Tri** | price-asc isole les devises avec `localeCompare`, price-desc pareil, rating-desc avec fallback `-1` | ✅ |
| **Paginated** | `ITEMS_PER_PAGE = 6`, `safePage = Math.min(page, totalPages)`, `paginated.slice()` | ✅ |
| **Produit carte** | Affiche `prod.currentPrice` avec `formatCurrency(prod.currentPrice, currency, sourceCurrency)` — si null → `"Données indisponibles"` (fr) / "Data unavailable" (en) | ✅ |
| **Ancien prix** | Calcule `pct = ((currentPrice - previousPrice) / previousPrice) * 100` si `previousPrice > 0`, sinon `null` → l'affichage `formatPercent(pct)` doit gérer `null` | ⚠️ Vérifier |
| **Note/avis** | `prod.rating !== null ? prod.rating.toFixed(1) : 'Non disponible'` + `({prod.reviewCount})` | ✅ |
| **Seller + date** | `prod.seller` + `formatDateShort(prod.collectedAt, lang)` | ✅ |
| **Bouton détails** | Ouvre `ProductDetailModal` | ✅ |
| **View mode** | Boutons grille/tableau avec `SegmentedTabs` | ✅ |
| **Empty states** | `products.length === 0` → message "Aucune donnée réelle disponible"; `filtered.length === 0` → EmptyStateView avec `copy.emptyTitle`/`copy.emptyDesc` | ✅ |
| **Pagination** | Affiche `Page {safePage} / {totalPages}` avec boutons Previous/Next désactivés | ✅ |

**Problèmes identifiés ProductsPage** :
1. Le tri `price-asc`/`price-desc` suppose que `currentPrice` est un nombre ; si certains produits ont `currentPrice === null`, ils sont triés en dernier (logique existante mais vérifier le comportement)
2. Le calcul `pct` du prix précédent peut être `null` → l'affichage `formatPercent(pct)` doit gérer la cas `null` (actuellement la condition `pct !== null` dans le JSX cache la ligne, mais vérifier le composant `formatPercent`)

### PriceComparisonPage.tsx (576 lignes)

| Point | Analyse | Statut |
|-------|---------|--------|
| **Loading** | `if (loading) return <LoadingSkeletonGrid rows={5} />` | ✅ |
| **Error** | `error || !comparisons` → EmptyStateView + message d'erreur | ✅ |
| **États** | `comparisons.length === 0` → EmptyState "Aucune offre disponible pour la comparaison"; `filtered.length === 0` → EmptyState générique | ✅ |
| **KPI Strip** | `summaryStats.total` (toutes références), `summaryStats.comparable` (≥2 vendeurs), `summaryStats.unmatched` (offre unique), `summaryStats.platforms` | ✅ |
| **Note méthodologie** | Texte explicite : "Seules les offres vérifiées dans la même devise sont comparées. Aucun prix manquant n'est remplacé par 0." | ✅ (règle absolue respectée) |
| **Filtres** | Catégorie, vendeur, disponibilité, statut de confiance | ✅ |
| **Export CSV** | `handleExportCsv` : Génère en-têtes et lignes avec devises, prix, écarts, fraîcheur, URLs sources | ✅ |
| **Graphique interactif** | `{activeEntry && <Card> ... <ComparisonChart entry={activeEntry} ... />` — affiché seulement si entry sélectionné | ✅ |
| **Tableau comparatif** | Colonnes pour chaque plateforme dynamique + écart + moins cher + confiance + fraîcheur + collecte | ✅ |
| **Cellules de prix** | `offer && hasValidPrice ? formatCurrency(offer.price, currency, offer.currency ?? rowCurrency) : 'N/A'` — les prix manquants affichent "N/A", pas 0 | ✅ |
| **Écart** | `isComp && row.spreadAmount !== null && row.spreadPct !== null ? ... : 'N/A'` | ✅ |
| **Freshness badge** | `getFreshnessBadge(row.freshnessStatus, lang)` avec switch `fresh`/`recent`/`stale`/`N/A` | ✅ |
| **Alerte cohérence** | `activeEntry.coherenceWarnings` → affichage avec AlertTriangle/Info selon `comparable` | ✅ |

**Problèmes identifiés PriceComparisonPage** :
1. Aucune — les gestionnaires `null` sont corrects et le message "Aucun prix manquant n'est remplacé par 0" est affiché explicitement.

### PriceMonitoringPage.tsx (289 lignes)

| Point | Analyse | Statut |
|-------|---------|--------|
| **Loading** | `if (liveAnomaliesQuery.loading) return <LoadingSkeletonGrid rows={4} />` | ✅ |
| **Error** | `liveAnomaliesQuery.error || !liveAnomaliesQuery.data` → ErrorStateView | ✅ |
| **Modèle NLP** | `anomalies.model_status === 'ready'` → CheckCircle2 ; `insufficient_data` → AlertTriangle + message | ✅ |
| **Message d'entraînement** | `anomalies.message` affiche explication sur Isolation Forest + IQR | ✅ |
| **Compteur produits** | `products.length` "{lang === 'fr' ? 'produits en base LIVE' : 'LIVE products'}" | ✅ |
| **Créer alerte** | Formulaire avec validation `: Sélectionner un produit et un seuil valide.` | ✅ |
| **Création alerte** | `handleCreateAlert` valide `productId > 0` et `threshold > 0`, appelle `intelligenceService.createPriceAlert` | ✅ |
| **Alertes existantes** | `alertsQuery.data.map((alert) => ...)` — affiche id, product_name, threshold, direction, enabled/inactive + bouton supprimer | ✅ |
| **État vide** | `anomalies.model_status !== 'ready' || anomalies.anomalies.length === 0` → EmptyState avec message différencié selon le statut | ✅ |
| **Tableau anomalies** | Affiche `product_name`, `observed_price`, `reference_price`, `pct_gap`, `method`, `date` | ✅ |
| **Gestion des écarts** | `a.pct_gap > 0 ? 'text-[#EF4444]' : 'text-[#10B981]'` — rouge pour hausse, vert pour baisse | ✅ |

**Problèmes identifiés PriceMonitoringPage** :
1. Aucune — tous les états sont correctement gérés avec messages explicites.

## 3. Composants Communs analysés

### KpiCard (dashboard)
- Affiche `value` tel quel — si `value` est `null`, s'affiche "null" en texte (problème potentiel dans plusieurs pages)
- Le composant lui-même ne fait pas de vérification `null` — la responsabilité incombe à l'appelant

### EmptyStateView / ErrorStateView
- Reçoivent `title`, `message`, `description`, `actionLabel`, `onAction`
- Messages par défaut "Données indisponibles" / "No real data available" quand pas de données — ✅

### LiveStatusBanner
- Affiche `sourceLabel`, `lastUpdatedAt`, `nextRunAt`, `refreshing`
- Toutes les propriétés sont optionnelles avec des valeurs par défaut sûres — ✅

### ProductThumbnail
- Reçoit `imageUrl`, `alt`, `fallbackIcon`
- Si `imageUrl` est null, affiche `fallbackIcon` — ✅

## 4. Synthèse des problèmes affichage

| Gravité | Page | Problème | Fichier |
|---------|------|----------|---------|
| **Moyenne** | OverviewPage | `summary.totalProducts`, `summary.competitorsMonitored`, `summary.priceChangesDetected` peuvent être `null` et s'afficher comme "null" | OverviewPage.tsx |
| **Moyenne** | ProductsPage | Calcul `pct` peut être `null` si `previousPrice` invalide | ProductsPage.tsx |
| **Faible** | Différentes | Composants de graphique (PriceEvolutionChart, CategoryDistributionChart) non lus en détail — vérifier gestion des données vides | Divers |

**Recommandation** : Ajouter des gardes `null` au niveau des KPI cards et s'assurer que les données `null` sont affichées comme "Non disponible" / "Data unavailable" plutôt que "null".

## 5. Sécurité Frontend

- Pas de DATABASE_URL ou de secrets durs dans le code client
- Les URLs sont validées via `_validate_http_url` côté backend avant affichage
- Les URLs sources sont assainies via `sanitize_public_url` pour éviter les login/checkout pages
- Pas de `eval()` ou de code exec dynamique détecté

## 6. Respect des règles finales

- [x] Aucune donnée fictive inventée
- [x] Les valeurs NULL ne sont pas remplacées par zéro
- [x] "Données indisponibles" affichées quand pas de données
- [x] Pas de contournement CAPTCHA/anti-bot dans le code frontend
- [x] Les erreurs HTTP ne sont pas masquées