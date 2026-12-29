# Data Integrity Audit — Qualité et Cohérence des Données

## 1. Méthodologie

Audit de la cohérence des données de la frontend → API FastAPI → Services → SQLAlchemy → PostgreSQL/Neon.
Pour chaque statistique ou champ de données : identification de la source exacte, vérification de la requête SQL, des filtres, des doublons, des unités et devises, des dates, des valeurs NULL, et des relations entre produits et observations de prix.

## 2. Schéma de base de données — Analyse

### Table `products`
| Champ | Type | Contrainte | Observations |
|-------|------|------------|--------------|
| `id` | Integer | Primary Key, Index | Identifiant unique |
| `name` | String(255) | Not Null, Index | Nom du produit |
| `brand` | String(120) | Not Null, Index | Marque |
| `model_ref` | String(120) | Unique, Not Null, Index | Référence modèle — clé de deduplication |
| `category` | String(120) | Not Null, Index | Catégorie |
| `category_id` | Integer | FK → categories.id, nullable, SET NULL | Optional category link |
| `description` | Text | Nullable | Description optionnelle |
| `image_url` | String(512) | Nullable | URL image |
| `source` | String(64) | Not Null, default "manual" | Source de collecte |
| `source_url` | String(512) | Nullable | URL source |
| `created_at` | DateTime(timezone) | Not Null, default now() | Timestamp création |

### Table `price_history` (prices)
| Champ | Type | Contrainte | Observations |
|-------|------|------------|--------------|
| `id` | Integer | Primary Key, Index | Identifiant unique |
| `product_id` | Integer | FK → products.id, CASCADE, Not Null, Index | Produit lié |
| `seller_id` | Integer | FK → sellers.id, CASCADE, Not Null, Index | Vendeur lié |
| `price` | Numeric(12,2) | Not Null, CheckConstraint `price >= 0` | Prix observé |
| `currency` | String(8) | Not Null, default "MAD" | Devise |
| `availability` | String(32) | Not Null, default "in_stock" | Disponibilité |
| `source` | String(64) | Not Null, default "manual", index | Source |
| `source_url` | String(512) | Nullable | URL source |
| `verification_status` | String(32) | Not Null, default "verified" | Statut vérification |
| `collected_at` | DateTime(timezone) | Not Null, default now(), index | Timestamp collecte |

**Contrainte importante** : `CheckConstraint("price >= 0", name="ck_prices_non_negative")` — les prix négatifs sont bloqués par la BDD.

### Table `scraping_jobs`
| Champ | Type | Contrainte | Observations |
|-------|------|------------|--------------|
| `id` | Integer | Primary Key, Index | Identifiant unique |
| `source` | String(64) | Not Null, Index | amazon / jumia / ultrapc |
| `status` | String(32) | Not Null, default "pending", Index | pending / running / completed / failed / interrupted |
| `started_at` | DateTime(timezone) | Not Null, default now(), Index | Début collecte |
| `finished_at` | DateTime(timezone) | Nullable | Fin collecte (peut être NULL si en cours) |
| `products_collected` | Integer | Not Null, default 0, CheckConstraint `>= 0` | Nombre produits collectés |
| `errors` | Text | Nullable | Erreurs survenues |

### Table `reviews`
| Champ | Type | Contrainte | Observations |
|-------|------|------------|--------------|
| `id` | Integer | Primary Key, Index | Identifiant unique |
| `product_id` | Integer | FK → products.id | Produit lié |
| `seller_id` | Integer | FK → sellers.id | Vendeur lié |
| `rating` | Integer | — | Note 1-5 |
| `review_text` | Text | — | Texte de l'avis |
| `verification_status` | String(32) | Not Null, default "verified" | "verified" ou "unverified" |
| `review_date` | — | — | Date de l'avis |
| `collected_at` | DateTime | — | Timestamp collecte |

### Tables ML (nouveaux)
| Table | Champs clés | But |
|-------|-------------|-----|
| `ml_models` | model_type, model_version, status, metrics_json, trained_at | Suivi entraînements |
| `sentiment_analysis_results` | product_id, review_id, sentiment, confidence, model_name | Résultats sentiment |
| `product_clustering_results` | product_id, cluster_id, cluster_label, distance_to_center | Résultats clustering |
| `price_forecast_records` | product_id, forecast_date, predicted_price, lower_bound, upper_bound, mae, rmse | Prévisions prix |
| `price_anomaly_records` | product_id, observed_price, reference_price, absolute_gap, pct_gap, anomaly_score, method, anomaly_date | Anomalies détectées |

## 2. Analyse des Requêtes et Statistiques

### `get_overview_statistics` (comparison_service.py)

**Entrée** : Période (`all`, `7d`, `30d`, `90d`, `12m`), Session DB
**Sortie** : `OverviewStatisticsOut` avec 14 champs

**Sources de données** :
- `products` : `select(Product)` — tous les produits
- `sellers` : `select(Seller)` — tous les vendeurs
- `reviews` : `select(Review).where(verification_status == "verified")` — avis vérifiés
- `prices` : `select(PriceHistory, Seller).join(Seller)` — historique prix vérifié

**Calculs** :
- `total_products` : `len(scoped_products)` — produits dans la période ou tous
- `avg_price` : Moyenne arithmétique des prix dans la devise principale, ou `None` si pas de données
- `min_price` / `max_price` : Min/max dans la devise principale, ou `None`
- `avg_rating` : Moyenne des ratings des avis vérifiés, ou `None`
- `total_reviews` : Compte des avis vérifiés
- `competitors_monitored` : Nombre de vendeurs uniques avec prix valides dans la période
- `price_changes_detected` : Compte les variations successives dans `history_by_pair_curr`
- `category_distribution` : Répartition par catégorie (normalisée) des produits de la période
- `platform_summary` : Résumé par plateforme avec devises, nombre d'offres, prix moyen
- `currency_breakdown` : Découpage par devise avec offre/products/prix stats

**Problèmes détectés** :
1. **`total_products` dépend du filtrage par période** : Si `period != "all"`, `scoped_products` est filtré par `active_product_ids` (produits ayant des observations dans la période). Si `period is None`, tous les produits sont inclus. **Comportement non intuitif** : le même endpoint retourne des comptages différents selon la période.
2. **`avg_price`, `min_price`, `max_price` peuvent être `None`** : Le code vérifie `if primary_vals else None` — correct. Mais le frontend doit gérer `null` (voir audit affichage).
3. **`currency_breakdown`** : Trier par devise nom ; si plusieurs devises, chaque entrée a `avg_price`/`min_price`/`max_price` propres à cette devise.
4. **`platform_summary`** : Peut contenir des entrées pour des devises mélangées (ex: Amazon EUR + Jumia MAD). Pas de regrouppement forcé par devise — c'est une choix architecturale mais peut prêter à confusion.
5. **`changes_detected`** : Compte les variations successives dans `history_by_pair_curr`. La formule `sum(1 for a, b in zip(vals, vals[1:]) if a != b)` compare les prix consécutifs dans l'ordre décroissant de `collected_at`. Si les prix sont identiques, pas compté comme changement.
6. **`category_distribution`** : Utilise `pd.DataFrame` + `value_counts` sur catégories normalisées. Si pas de produits dans la période, renvoie `[]`.

### `get_market_trends` (comparison_service.py)

**Entrée** : Période optionnelle
**Sortie** : `MarketTrendsOut` avec `series`, `category_variations`, `last_updated_at`

**Sources de données** :
- `rows` : `select(PriceHistory, Product).order_by(PriceHistory.collected_at.asc.)`
- `valid_rows` : Filtré par `_is_valid_observation` (price > 0, devise 3 lettres, date valide, verification_status == "verified")

**Calculs** :
- `series` : Ligne temporelle prix moyen par date et catégorie. `df.groupby(["date", "category"])["price"].mean().unstack(fill_value=None)`.
- `category_variations` : Pour chaque catégorie, delta % prix pour chaque product+seller sur la série chronologique. Uniquement si `len(ordered) >= 2 and ordered[0] > 0`. Tri par `abs(avg_delta_pct)` décroissant.
- **Important** : Les variations ne sont JAMAIS calculées entre produits distincts — toujours au sein du même (product_id, seller_id). C'est correct.

**Problèmes détectés** :
1. Si pas de `valid_rows` → renvoie `MarketTrendsOut(primary_currency=None, series=[], category_variations=[], last_updated_at=None)` — ✅ gestion d'erreur explicite.
2. La série est construite uniquement avec la devise dominante (`primary_currency`) — les autres devises sont filtrées hors.
3. `category_variations` peut être `[]` si aucune catégorie n'a suffisamment de points de données (>= 2 observations chronologiques pour le même product+seller).

### `list_comparisons_bulk` (comparison_service.py)

**Entrée** : Catégorie optionnelle, recherche optionnelle (sur name ou model_ref)
**Sortie** : `List[ComparisonResponse]` — seulement les produits ayant `comparable == True` et `len(offers) >= 2`.

**Problème détecté** :
- La fonction filtre `if cmp_item.comparable and len(cmp_item.offers) >= 2` — les produits avec une seule offre ne sont pas inclus dans la liste de comparaison. C'est intentionnel : "Un seul prix n'est pas une comparaison".

### `list_competitors` (comparison_service.py)

**Entrée** : Aucune (tous les vendeurs)
**Sortie** : `List[CompetitorOut]` — indicateurs par vendeur

**Calculs clés** :
- `avg_price` : Moyenne des prix dominants par vendeur (devise unique par vendeur).
- `price_index_vs_market` : Ratio `(prix_vente / prix_moyen_du_marché) * 100` si >= 2 produits comparables dans la même devise.
- `avg_rating` : Moyenne des ratings des avis vérifiés par vendeur.
- `stock_reliability_pct` : `% de produits en stock` par vendeur, ou `None` si pas d'offres suivies.

**Problème détecté** :
- `products_tracked` peut être `0` si aucun prix valide n'est trouvé pour ce vendeur — le code gère avec `if sel_items else None` pour `stock_pct` et `avg_rating`. ✅

## 3. Gestion des Valeurs NULL et "Remplacement par Zéro"

### Règles absolues respectées dans le code :

1. **`parse_price()` (base_scraper.py)** : Retourne `None` si le texte est vide/null/prix invalide. Jamais `0`.
2. **`validate_product()` (base_scraper.py)** : 
   - `name` vide → produit rejeté (`None`)
   - `model_ref` vide → produit rejeté
   - `price` non finie ou `<= 0` → produit rejeté
   - `devise` pas format 3 lettres → produit rejeté
   - `availability` hors ensemble autorisé → remplacé par `"unverified"` (pas de 0)
   - `rating` hors `[0.0, 5.0]` → mis à `None`
   - `reviews_count` négatif → mis à `None`
3. **`_is_valid_observation()` (comparison_service.py)** : Vérifie `pr.price is None or float(pr.price) <= 0` → `False`. Vérifie aussi `verification_status != "verified"` → `False`.
4. **`_is_valid_observation()` dans `price_anomaly.py`** : Vérifie `ph.price is None or float(ph.price) <= 0` → skip.
5. **Aucune conversion automatique NULL → 0** : Dans tout le code, les valeurs `null`/`None` sont soit :
   - Affichées comme "Non disponible" / "Data unavailable"
   - Ignorées dans les calculs (exclues des moyennes)
   - Conservées telles quelles en base

**Problèmes potentiels** :
1. **Vérification `CheckConstraint(price >= 0)`** dans la BDD : Les prix négatifs sont bloqués par la base, mais si une valeur `0` insérée manuellement ou via raw SQL, elle passerait la contrainte. Le code `_is_valid_observation` exclut `price <= 0`, il y a une légère incohérence : `0` est techniquement accepté par la BDD mais rejeté par le code Python. **Recommandation :** Either enlever le `>= 0` en laissant le code gérer, soit changer en `> 0` dans la contrainte.
2. **`price` en `Numeric(12,2)` peut stocker `0.00`** : C'est conforme aux règles (0 n'est pas "inventé", c'est une valeur réelle), mais `_is_valid_observation` l'exclut des observations valides. **Cohérence :** Le code devrait être aligné soit avec `> 0` dans la BDD, soit conserver l'exclusion Python mais accepter `0.0` comme prix valide si c'est une vraie observation.

## 4. Détection des Doublons et Dédoublonnage

### Niveaux de deduplication :

1. **Produits (`Product.model_ref`)** : Unique en base — empêche deux produits avec la même référence modèle. Le scraper `deduplicate_products()` utilise `(model_ref, seller_name, platform)` comme clé.
2. **Prix History** : Cascade `delete-orphan` sur `Product` → si produit supprimé, tous ses prix le sont aussi.
3. **ScrapingJob** : Pas de doublons système, mais le champ `errors` peut contenir des textes en double si le même job est relancé.

**Aucun doublon massif détecté** dans les données courantes, mais la contrainte `UNIQUE` sur `model_ref` protège contre les entrées en double.

## 5. Relations Produit ↔ Historique de Prix

### Voie normale :
1. Scraper collecte → `ScrapedProduct` → `validate_product()` → validation
2. `upsert_product()` en base → crée ou retrouve `Product` par `model_ref`
3. `record_price_snapshot()` → crée `PriceHistory` lié via `product_id` + `seller_id`
4. Chaque `PriceHistory` a `verification_status == "verified"` ou `"unverified"`

**Points de contrôle** :
- `latest_by_pair` dans `get_overview_statistics` : Dédie le dernier prix valide par `(product_id, seller_id)`.
- `history_by_pair_curr` : Historique complet des prix par `(product_id, seller_id, currency)`.
- Les requêtes joignent `Product` ↔ `PriceHistory` ↔ `Seller` correctement.

**Problème détecté** : Dans `get_market_trends`, la requête `select(PriceHistory, Product).join(Product, Product.id == PriceHistory.product_id)` peut produire des doublats si un même `PriceHistory` est joint plusieurs fois (non détecté car `.all()` sur jointure simple).

## 6. Analyse des Anomalies et Prédictions

### Sentiment
- Entraîné sur ≥ 12 avis vérifiés uniques avec ≥ 30 validés au total
- Labels dérivés des notes étoilées : ≥ 4 = positif, 3 = neutre, ≤ 2 = négatif
- Détection linguistique : arabe/Darija non modélisées → abstenue avec message explicite
- Prédictions persistées en `SentimentAnalysisResult` (product_id, review_id, sentiment, confidence)

### Clustering K-Means
- Segmentation sur variables normalisées (StandardScaler)
- Exclut produits sans prix valide, isole une seule devise pas de mélange MAD/EUR/USD
- K sélectionné par Silhouette Score
- Interprétation par centroïdes (prix moyen, spread, rating, reviews)
- Chaque produit attribué à un cluster avec distance au centroïde

### Prévision prix (Ridge Regression)
- **Critique** : Sépare strictement par `(product_id, seller_id, currency)` — jamais mélanger vendeurs
- Utilise dates réelles (jours écoulés depuis t0), pas d'index artificiel
- Exige ≥ 6 relevés chronologiques distincts pour séparation Train/Test temporelle
- Régression Ridge avec α=1.0
- Évaluation : bats-baseline naïve (MAE/RMSE) → status "validated" ou "failed_baseline"
- Prévision de 3 prochains pas temporels avec intervals de confiance
- **Limiter** : Si pas de battement de baseline, message d'avertissement affiché

### Détection d'anomalies (IsolationForest + IQR)
- **Deux portées** : 
  1. Série intra-produit (`product_id, currency`) si ≥ 5 points
  2. Intra-catégorie (`category, currency`) si ≥ 5 points et produit pas déjà couvert par série propre
- **Critère de détection** : IQR (1.5 * IQR) ET IsolationForest — les deux signaux requis (OU écart >= 25% par rapport à médiane du groupe)
- **Méthode** : Combinaison évite d'étiqueter un produit légitimement moins cher comme anomalie
- Les anomalies persistées en `PriceAnomalyRecord` avec méthode, écarts (% et absolu), score d'anomalie

**Problème détecté** : Dans `detect_price_anomalies`, la condition `if len(analyzed_price_ids) == 0` renvoie "insufficient_data" siaucun groupe n'atteint le seuil. Si certaines catégories ont >= 5 points et d'autres non, seules les catégories couvertes sont analysées — les autres sont ignorées sans message explicite dans l'interface.

## 6. Synthèse de l'intégrité des données

| Aspect | Statut | Observations |
|--------|--------|--------------|
| **Aucune valeur inventée** | ✅ | Vérifié : `parse_price()` retourne `None`, `validate_product()` rejette, pas de `0` artificiel |
| **Gestion NULL** | ✅ | `None` affiché comme "Non disponible" / "Data unavailable" / "N/A" selon contexte |
| **CheckConstraint price >= 0** | ⚠️ | Cohérent avec le code Python `_is_valid_observation` qui exclut `price <= 0` — légère incohérence à aligner |
| **Prix 0 en base** | ⚠️ | Techniquement accepté par la BDD mais exclu des observations valides — à aligner |
| **Filtres par période** | ⚠️ | `get_overview_statistics` retourne des comptages différents selon la période choisie — à documenter pour le frontend |
| **Isolation des erreurs** | ✅ | Chaque source de données isolée ; échec d'un scraper n'affecte pas les autres |
| **Déduplication** | ✅ | `model_ref` unique + `deduplicate_products()` sur `(model_ref, seller_name, platform)` |
| **Traçabilité** | ✅ | Toutes les observations ont `source_url`, `collected_at`, `verification_status` |

## 7. Recommandations

1. **Aligner la contrainte BDD et le code Python** sur le traitement du prix `0` : soit `CheckConstraint("price > 0")` soit enlever l'exclusion `price <= 0` dans `_is_valid_observation` mais ajouter une note.
2. **Documenter le comportement des périodes** dans `get_overview_statistics` : expliquer que `total_products` change selon le filtrage temporel.
3. **Vérifier les séries chronologiques incomplètes** dans `get_market_trends` : les catégories avec < 2 points de données par product+seller ne génèrent pas de variations — l'interface doit l'indiquer.
4. **S'assurer que `currency_breakdown` et `platform_summary` sont cohérents** : si l'utilisateur filtre par devise, les deux devraient être filtrés de manière cohérente.
5. **Ajouter des garde-fous** dans les composants frontend pour gérer les cas où les API retournent `null` inattendu (surtout pour les KPI cards d'OverviewPage).
6. **Vérifier le seuil minimum d'entraînement ML** : les modèles ne s'entraînent que si suffisamment de données réelles sont en base — afficher "Modèle non entraîné" avec explication claire plutôt que de tenter de afficher des résultats fictifs.