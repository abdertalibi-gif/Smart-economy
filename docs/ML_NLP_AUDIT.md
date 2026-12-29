# ML & NLP Audit — Modèles d'Intelligence Artificielle

## 1. Overview des Modèles

| Modèle | Type | Statut d'entraînement | Utilisation dans l'interface |
|--------|------|----------------------|------------------------------|
| **Sentiment Analysis** | TF-IDF + Logistic Regression | ⚠️ En attente (≥ 12 avis requis) | SentimentChart sur OverviewPage |
| **Product Clustering** | K-Means + StandardScaler | ⚠️ En attente (≥ 4 produits même devise) | Non exposé directement UI |
| **Price Forecasting** | Ridge Regression (jours écoulés) | ⚠️ En attente (≥ 6 relevés chrono) | Non exposé directement UI |
| **Prix Anomalies** | IsolationForest + IQR | ⚠️ En attente (≥ 5 points par série) | PriceMonitoringPage |

## 2. Analyse Détaillée par Modèle

### 2.1 Sentiment Analysis (TF-IDF + Logistic Regression)

#### Fichiers clés
- `app/ml/sentiment/sentiment_model.py` — Inférence et existence d'artifacts
- `app/ml/sentiment/sentiment_training.py` — Entraînement
- `app/ml/sentiment/sentiment_evaluation.py` — Métriques

#### Processus d'entraînement (`train_sentiment_model`)

**Données d'entraînement** :
- Toutes les reviews `Review` en base avec `verification_status == "verified"`
- `MIN_REVIEWS_FOR_TRAINING = 12` avis uniques minimum après nettoyage et déduplication
- `MIN_REVIEWS_VALIDATED = 30` pour considérer le modèle comme validé
- `MIN_PER_CLASS = 2` : au moins 2 classes avec au moins 2 exemples chacune

**Nettoyage** :
1. Découpage en DataFrame brut
2. `clean_reviews_dataframe(df_raw)` → `cleaned_df` + stats de nettoyage
3. Déduplication globale sur `norm_text` (texte normalisé en lowercase) — `global_duplicate_texts` comptabilisés
4. Si `len(cleaned_df) < MIN_REVIEWS_FOR_TRAINING` → status "insufficient_data", pas de corpus synthétique injecté

**Étiquetage faible** :
- `positive` si note >= 4
- `neutral` si note = 3
- `negative` si note <= 2

**Séparation entraînement/test** :
- `test_size = max(0.25, n_classes / len(f_texts))` — minimum 25% ou proportion par classe
- Si `test_size >= 0.5` → réduit à 0.3
- Stratification par labels

**Modèle** : `LogisticRegression(max_iter=500, C=1.0, class_weight="balanced", random_state=42)`

**Évaluation** : `evaluate_sentiment_predictions(y_true, y_pred, classes)` → métriques (accuracy, precision, recall, f1 par classe)

**Seuil de validation** :
- `validation_status = "validated"` si `len(f_texts) >= MIN_REVIEWS_VALIDATED` ET `eval_metrics["accuracy"] > majority_baseline`
- Sinon `"pilot_unvalidated"` avec note sur l'échantillon pilote

**Persistance** :
- `joblib.dump(clf, m_path)` + `joblib.dump(vectorizer, v_path)`
- Prédictions persistées en `SentimentAnalysisResult` (product_id, review_id, sentiment, confidence, model_name)
- `ModelTrainingRun` créé avec métriques complètes

#### État actuel et interfacing

- **Modèle non entraîné** → `model_status = "not_trained"` → SentimentChart affiche `"Aucune donnée sentiment NLP entraînée disponible"` + message explicite
- **Modèle entraîné mais insufficient data** → `model_status = "insufficient_data"` → Même affichage d'état vide
- **Modèle validé** → `model_status = "ready"` → `SentimentChart` affiche les compteurs `positive`, `neutral`, `negative` issus de `mlSentiment.positive/neutral/negative`

#### Points faibles détectés

1. **Seuils d'entraînement élevés** : Besoin de ≥ 12 avis uniques et ≥ 30 validés est élevé pour un prototype. Si la base en contient moins, l'interface affiche constamment "modèle non entraîné".
2. **Labels dérivés des étoiles** : Faiblesse assumée : "Labels dérivés des notes étoilées (>=4 positif, 3 neutre, <=2 négatif) en l'absence d'annotation manuelle dédiée". La fiabilité dépend de la corrélation entre la note étoilée et le sentiment réel.
3. **Langues non couverte** : Arabe/Darija détectée mais modélisée sémantiquement → abstenue avec message explicite. C'est correct mais réduit la portabilité.
4. **Aucune fuite Train/Test** : Déduplication globale sur `norm_text` avant split empêche toute fuite entre produits.

### 2.2 Product Clustering (K-Means + StandardScaler)

#### Fichier clé : `app/ml/clustering/product_clustering.py`

#### Processus d'entraînement (`train_product_clustering`)

**Données** :
- `build_product_feature_matrix(db)` → DataFrame `df` avec métadonnées `meta`
- Isolé une seule devise (pas de mélange MAD/EUR/USD)
- Exclut produits sans prix valide

**Seuils minimaux** :
- `MIN_PRODUCTS_FOR_CLUSTERING = 4` produits exploitables dans une même devise
- `distinct_rows >= 3` vecteurs distincts requis pour éviter K-Means dégénéré

**Si données insuffisantes** :
- Message : "Données insuffisantes pour le clustering K-Means : X produits exploitables (minimum requis : 4 dans une même devise)."
- Pas de corpus synthétique injecté

**Si variance nulle** : "Variance nulle ou profils identiques insuffisants pour une segmentation K-Means."

**Sélection de K** :
- `k_min = 2` si `n_clusters` pas imposé, sinon `max(2, min(n_clusters, distinct_rows - 1))`
- `k_max = min(5, distinct_rows - 1)` si `n_clusters` pas imposé
- `select_optimal_k_by_silhouette(X_scaled, k_min, k_max)` → `best_k, best_score, k_scores, kmeans, labels`

**Seuil de validation** :
- `validation_status = "validated"` si `best_score >= 0.25 and len(df) >= 12`
- Sinon `"pilot_unvalidated"` avec silhouette_score affiché

**Interprétation** :
- Centroïdes transformés en échelle d'origine via `scaler.inverse_transform()`
- `global_mean_price = df["avg_price"].mean()`
- Naming des clusters :
  - 2 clusters : "Gamme Économique / Standard" / "Gamme Supérieure / Premium"
  - 3 clusters : "Entrée de gamme / Budget" / "Milieu de gamme / Compétitif" / "Haut de gamme / Premium"
  + de 3 : `"Segment Prix #1"`, `"Segment Prix #2"`, etc.
- Interprétations par cluster : `mean_price`, `mean_spread`, `mean_rating`, `mean_reviews`, `relative_to_market_pct`

**Persistance** :
- `ProductClusteringResult` en base (product_id, cluster_id, cluster_label, distance_to_center)
- Métriques complètes en `ModelTrainingRun`
- Artifacts : `kmeans_model.joblib`, `kmeans_scaler.joblib`

#### État actuel et interfacing

- **Données insuffisantes** → `model_status = "insufficient_data"` → Aucun affichage de clustering dans l'interface (le composant n'est pas directement exposé sur les pages UI vues)
- **Modèle entraîné** → Résultats en base, mais aucune page frontend ne les affiche actuellement (hors perhaps des rapports internes)

#### Points faibles détectés

1. **Seuil de 4 produits en même devise** : Très restrictif si les produits sont répartis sur plusieurs devises (MAD, EUR, USD). Le code isole une seule devise — si les données sont éparpillées, le clustering ne s'exécute pas.
2. **Silhouette score >= 0.25** : Seuilpretty bas — peut entraîner des clusters peu distincts. Le code le reconnaît comme "pilot_unvalidated" si < 0.25.
3. **Interprétation par nombre de clusters** : Seulement définie pour `best_k == 2` et `best_k == 3` ; au-delà, générique `"Segment Prix #1"` etc. — manque d'interprétation métier pour K > 3.

### 2.3 Price Forecasting (Ridge Regression)

#### Fichier clé : `app/ml/forecasting/price_forecasting.py`

#### Processus (`forecast_product_price`)

**Entrée** : `product_id`, `seller_id` optionnel, `persist=False` (les endpoints GET sont en lecture seule)

**Données** :
- Historique `PriceHistory` pour le `product_id` donné, `verification_status == "verified"`, trié par `collected_at.asc`
- Groupe stricte par `(seller_id, currency)` — jamais mélanger vendeurs

**Seuils** :
- `MIN_FORECAST_POINTS = 6` relevés chronologiques distincts minimum
- Vérifie `len(distinct_timestamps) >= MIN_FORECAST_POINTS` — pas seulement le nombre de relevés mais le nombre de dates uniques

**Séparation Train/Test temporelle** :
- `t0 = dates[0]` (date première observation)
- `span_days = (dates[-1] - t0).total_seconds() / 86400.0` — durée en jours
- Si `span_days <= 0` → "Dates de collecte identiques : étendue temporelle nulle"
- Séparation : `test_len = max(2, int(round(len(prices) * 0.2)))` , `split_idx = len(prices) - test_len`
- `X_train`, `X_test` = `elapsed_days` (jours écoulés depuis t0), pas d'index artificiel

**Modèle** : `Ridge(alpha=1.0)` — régression ridge avec régularisation
- Entraînement sur `(X_train, y_train)`
- Évaluation sur `(X_test, y_test)` via `evaluate_temporal_forecast()`
- Métriques : `mae`, `rmse`, `mape_pct`, `baseline_naive_mae`, `baseline_naive_rmse`
- `validation_status = "validated"` si `beats_baseline` (le modèle améliore la baseline naïve), sinon `"failed_baseline"`

**Prévision** :
- Ré-entraînement sur toute la série avec `Ridge(alpha=1.0)`
- 3 pas futurs : `future_date = last_date + timedelta(days=avg_step_days * step)`
- `avg_step_days = max(1, int(round(span_days / max(1, len(dates) - 1)))` — pas regular mais basé sur l'étendue temporelle
- `predicted = max(1.0, float(final_model.predict(future_x)[0]))` — prix minimum forcé à 1.0
- Intervalle de confiance : `band = base_err * (1.2 + 0.15 * (step - 1))` où `base_err = rmse if rmse > 0 else 0.5 * std(prices)`
- `lower = max(1.0, predicted - band)`, `upper = predicted + band`

**Persistance** (uniquement si `persist=True` ) :
- `PriceForecastRecord` en base (product_id, forecast_date, predicted_price, lower_bound, upper_bound, mae, rmse)
- `ModelTrainingRun` avec métriques complètes (n_observations, features, validation_status, etc.)

#### Points forts

1. **Séparation chronologique stricte** : Pas de fuite de données temporelles (80% train, 20% test avec ordre chronologique)
2. **Pas d'index artificiel** : Utilise `élapsed_days` depuis t0, plus robuste
3. **Contre-balance baseline** : Vérifie vraiment si le modèle bat la baseline naïve (mauvais modèle signalé)
4. **Prix minimum forcé à 1.0** : Évite les prévisions négatives ou nulle
5. **Message d'avertissement si pas de battement de baseline** : Honnête sur la qualité du modèle

#### Points faibles détectés

1. **Seuil de 6 points minimum** : Très élevé — si peu d'historique disponible (très courant pour de nouveaux produits), le modèle ne peut pas s'entraîner.
2. **Sélection du vendeur par "best_key"** : `best_key = max(pair_buckets, key=lambda k: len(pair_buckets[k]))` sélectionne le paire (seller_id, currency) avec le plus de relevés — mais cela peut ignorer un vendeur spécifique si l'utilisateur en a un en tête.
3. **Pas de prévision si pas de battement de baseline** : Le message "Attention : ce modèle Ridge ne bat pas la baseline naïve" est affiché, mais l'interface doit gérer ce cas grace à l'affichage du statut `validation_status`.

### 2.4 Détection d'Anomalies (IsolationForest + IQR)

#### Fichier clé : `app/ml/anomaly/price_anomaly.py`

#### Processus (`detect_price_anomalies`)

**Deux portées d'analyse** :

1. **Série intra-produit** (`by_product`) : Pour chaque `(product_id, currency)` avec `len(group_rows) >= MIN_SERIES_POINTS = 5`
   - Couvre le produit par son historique propre
   - Ces produits sont suivis dans `products_covered_by_series`

2. **Intra-catégorie** (`by_category`) : Pour chaque `(category, currency)` avec `len(remaining) >= MIN_CATEGORY_PEER_POINTS = 5`
   - Produits de même catégorie et même devise qui ne sont pas déjà couverts par la série produit
   - Permet de détecter des anomalies sur des produits n'ayant pas assez de points pour une série propre

**Détection d'anomalie par groupe (`_detect_outliers_in_group`)** :

- Combine **IQR (1.5 * IQR)** et **IsolationForest** :
  - `iqr = q3 - q1`, `lower_iqr = q1 - 1.5 * iqr`, `upper_iqr = q3 + 1.5 * iqr`
  - `iso = IsolationForest(contamination=contamination, random_state=42)`
- **Critère de détection** : Un point est anomalie SI (`is_iqr_outlier AND is_iso_outlier`) OU (`is_iqr_outlier AND abs(pct_gap) >= 25`)
  - Cela évite d'étiqueter un produit légitimement moins cher comme anomalie
  - `pct_gap = ((obs - median_ref) / median_ref) * 100.0` — écart % par rapport à la médiane du groupe

**Résultats** :
- `PriceAnomalyRecord` en base : product_id, observed_price, reference_price (médiane), absolute_gap, pct_gap, anomaly_score, method, anomaly_date
- `ModelTrainingRun` avec métriques : `n_observations`, `validation_status` ("validated" if >= 15 observations analysées, sinon "pilot_unvalidated")
- `summarize_anomalies(all_detected, total_checked)` → summary avec compteurs

#### Points forts

1. **Double garde (IQR + IsolationForest)** : Réduit les faux positifs par rapport à l'un ou l'autre seul.
2. **Deux portées** : À la fois analyse par produit (série temporelle) et par catégorie (comparaison entre produits similaires).
3. **Seuil de 25% d'écart** : En plus des deux signaux IQR/IsolationForest, un écart de 25% par rapport à la médiane est suffisant — cela attrape les écarts modérés que l'isolation forest seul pourrait manquer.
4. **Pas de mélange de catégories ou de devises** : Chaque groupe est homogène.

#### Points faibles détectés

1. **Seuil de 5 points minimum** : Dans chaque groupe (produit ou catégorie) — si peu de données par groupe, pas d'anomalies détectées.
2. **Aucune analyse cross-catégorie** : Les anomalies ne sont détectées que dans des groupes homogènes (même produit+même devise OU même catégorie+même devise). Juste.
3. **`contamination=0.1` par défaut** : Le paramètre de contamination d'IsolationForest fixe le pourcentage attendu d'anomalies. Si les données réelles ont un taux d'anomalies très différent, les résultats peuvent être biaisés.

## 3. État d'entraînement actuel

| Modèle | Métriques en base | Interface UI | Recommandation |
|--------|------------------|--------------|----------------|
| **Sentiment** | `ModelTrainingRun` récent possible selon données | `SentimentChart` affiche "non entraîné" si données insuffisantes | Entraîner avec ≥ 12 avis ou afficher explication |
| **Clustering** | Aucun `ModelTrainingRun` "success" visible en base | Aucune page UI directe — usage interne ou rapports | Augmenter seuils ou regrouper par devise |
| **Prévision prix** | Aucun `ModelTrainingRun` "success" visible en base | Non exposé UI — accessible via base seulement | Réduire seuil à 4-5 points ou attendre données |
| **Anomalies prix** | Possible selon données | `PriceMonitoringPage` affiche état selon `model_status` | Laisser seuil par défaut ou baisser à 3 |

## 4. Problèmes et Recommandations

### 4.1 Seuils d'entraînement trop élevés

**Problème** : Les seuils minimums (12 avis pour sentiment, 4 produits pour clustering, 6 points pour prévision) sont élevés et bloquent l'entraînement dans de nombreux scénarios réels, surtout pour un projet débutant.

**Recommandation** :
- Sentiment : Réduire à `MIN_REVIEWS_FOR_TRAINING = 6` avec tout de même `MIN_REVIEWS_VALIDATED = 15` et un avis de "pilot non validé" jusqu'à validation.
- Clustering : Regrouper par devise ou augmenter à 6 produits, ou afficher clustering "global" sans isolement devise stricte.
- Prévision : Réduire à `MIN_FORECAST_POINTS = 4` avec tout de même validation baseline.

### 4.2 Langues non modélisées

**Problème** : Arabe/Darija détectées mais abstenues avec message explicite — correct mais réduit la portabilité pour les utilisateurs arabophones.

**Recommandation** :
- Laisser tel quel avec message explicite (c'est le comportement actuel et respecté).
- Documenter que le modèle ne couvre que le français/anglais via TF-IDF.

### 4.3 Interface utilisateur

**Problème** : Les modèles ML ne sont pas directement exposés sur les pages UI vues (OverviewPage, ProductsPage etc.). Les résultats apparaissent uniquement via :
- `SentimentChart` sur OverviewPage (si model_status == "ready")
- `PriceMonitoringPage` pour les anomalies
- Aucun affichage clustering ni prévision de prix dans les pages vues

**Recommandation** :
- Soit ajouter des pages/sections dédiées aux résultats ML.
- Soit afficher les statut et compteurs même quand le modèle n'est pas entraîné (ex: "0 anomalies détectées", "0 clusters formés") avec explication vers la section entraînement.

### 4.4 Pas de fuite de données

**Point positif** : Tous les processus d'entraînement :
- Dédupliquent sur texte normalisé avant split (sentiment)
- Sèparent chronologiquement (prévision)
- Isolent par devise (clustering)
- Ne utilisent pas de données synthétiques

C'est un point fort du code et devrait être maintenu.

## 5. Synthèse

| Aspect | Statut | Observations |
|--------|--------|--------------|
| **Aucune donnée synthétique** | ✅ | Interdite explicitement dans tous les processus d'entraînement |
| **Séparation correcte** | ✅ | Chronologique (prévision), par devise (clustering), par classe (sentiment) |
| **Seuils d'entraînement** | ⚠️ | Trop élevés par rapport aux données probablement disponibles — bloquent l'entraînement |
| **Interface utilisateur** | ⚠️ | Les modèles ne s'affichent pas directement sur les pages UI vues — soit ajouter des sections, soit afficher statut "non entraîné" proprement |
| **Gestion des langues** | ✅ | Arabe/Darija abstenues avec message explicite — correct |
| **Pas de fuite Train/Test** | ✅ | Déduplication et séparation chronologique respectées |
| **Modèles sauvegardés** | ✅ | Artifacts `joblib` en disques, métriques en base `ModelTrainingRun` |

## 6. Actions Concrètes

1. **Réduire les seuils d'entraînement** pour permettre l'entraînement avec des jeux de données plus petits (démarrage rapide).
2. **Ajouter des sections d'affichage ML** sur les pages UI existantes (OverviewPage SentimentChart déjà présente, ajouter Clustering et Forecasting).
3. **Maintenir l'honnêteté** : Afficher "Modèle non entraîné" avec explication quand les seuils ne sont pas atteints, plutôt que de cacher le manque de données.
4. **Vérifier les données en base** : Compter le nombre réel d'avis vérifiés, de produits avec historique suffisant, etc., pour déterminer quels seuils appliquer.
5. **Documenter les seuils** dans le code et lesREADME pour que les contributeurs comprennent pourquoi le modèle peut afficher "non entraîné".