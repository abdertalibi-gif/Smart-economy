# ML_MODEL_EVALUATION — Évaluation Scientifique des Modèles ML

**Date** : 27 décembre 2026

---

## 1. NLP Sentiment (`weak_supervision_star_rating`)
- **Échantillons** : `101` avis vérifiés (Jumia)
- **Distribution des classes (déséquilibrée)** : `positive: 84 (83.2%)`, `neutral: 7 (6.9%)`, `negative: 10 (9.9%)`
- **`accuracy` / `f1_macro`** : **`null` / `null`** (anciennes valeurs codées en dur `0.85` / `0.82` supprimées)
- **Statut d'évaluation** : `unverified_weak_labels` — nécessite un jeu de test annoté humainement pour calculer precision, recall, F1 macro/par classe et matrice de confusion réels.

## 2. Clustering Produits (`KMeans + StandardScaler v1.2.0`)
- **Produits exploitables** : `180` (`MAD`)
- **Variables** : `[avgPrice, spread, reviewCount, availRatio]` standardisées (z-score)
- **Choix de K** : recherche `K ∈ {2..5}` → **`K = 5`** retenu :
  - `K=2` : Silhouette `0.6213`
  - `K=3` : Silhouette `0.6442`
  - `K=4` : Silhouette `0.7354`
  - `K=5` : Silhouette **`0.7731`**
- **Indices de validité internes complémentaires** :
  - **Davies-Bouldin Index** : **`0.5643`** (plus bas = mieux)
  - **Calinski-Harabasz Index** : **`222.24`** (plus haut = mieux)
- **Distribution des clusters** : `#1: 12`, `#2: 100`, `#3: 57`, `#4: 2`, `#5: 9`
- **Limite** : segmentation dominée par le niveau de prix (le segment `#4` ne contient que `2` produits).

## 3. Détection d'anomalies (`IQR + Z-Score robuste`)
- **Stratégie** : séries produit (`n >= 5`), puis sous-catégories homogènes (`tv`, `projector`, `tv_box`, `mount_support`, `cable_accessory`, `smartphone`, `laptop_pc`, `desktop_pc`, `audio`, `peripheral`, `storage_network`) + devise ; exclusion de la catégorie fourre-tout `other`.
- **Résultats réels** :
  - Observations analysées : **`211`**
  - Anomalies détectées : **`9`** (taux `4.27%`)
  - Séparation explicite `data_error` vs `statistical_outlier`
  - **Preuve de correction** : les TV (`3 395 – 6 199 MAD`) et projecteurs (`6 900 MAD`) ne sont **plus** comparés à la médiane hétérogène de `329 MAD`.

## 4. Recommandations de prix
- **Résultats réels** : **`146`** recommandations générées (paires homogènes `sous-catégorie + devise`, `n >= 3`).
- **Confiance calculée** (multi-facteurs, non constante) : **`28` valeurs distinctes** de **`0.18` à `0.56`** (au lieu de `0.50` constant) :
  - `0.35 * sample_factor + 0.35 * stability_factor + 0.20 * freshness_factor + 0.10 * availability_factor`
- **Intervalle d'incertitude** : `[Q1 ; Q3]` + médiane et moyenne des pairs.
- Si `CV > 1.2`, le système retourne `recommended_price: null` (« Données insuffisantes »).

## 5. Prévisions temporelles (`Ridge Regression`)
- **Statut** : **`insufficient_data`**
- **Séries éligibles (`>= 6` relevés chronologiques par `(produit, vendeur, devise)`)** : **`0`**
- **Validation chronologique** implémentée dans `forecastProductPrice()` avec comparaison à la baseline naïve (persistance). Aucune prédiction n'est fabriquée tant que l'historique est insuffisant.
