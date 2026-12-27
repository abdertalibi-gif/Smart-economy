# ML_AUDIT_REPORT — Audit Scientifique du Module Analyses IA & Modèles ML

**Projet** : Smart E-Commerce Intelligence (Master SDIA — Faculté des Sciences de Meknès — UMI)  
**Date** : 27 décembre 2026  
**Périmètre audité** : [server/mlEngine.ts](file:///c:/Users/Abde/Desktop/ABDE%20RAHIM/M1/pyhton%20data/E-Commerce-smart/E-Commerce-smart-main/server/mlEngine.ts), endpoints `/api/v1/ml/*` ([server/apiRouter.ts](file:///c:/Users/Abde/Desktop/ABDE%20RAHIM/M1/pyhton%20data/E-Commerce-smart/E-Commerce-smart-main/server/apiRouter.ts)), composants frontend ML, Neon PostgreSQL (`neondb`).

---

## 1. Synthèse des problèmes découverts (lecture seule initiale)

| ID | Gravité | Modèle | Problème identifié | Cause racine réelle |
|---|---|---|---|---|
| **ML-01** | **CRITIQUE** | NLP Sentiment | Métriques `accuracy: 0.85` et `f1_macro: 0.82` **codées en dur** | `trainSentimentModel()` copiait `rating >= 4 / <= 2` (supervision faible) et écrivait deux constantes sans évaluation supervisée ni validation croisée |
| **ML-02** | **CRITIQUE** | Anomalies de prix | Référence **`329 MAD`** appliquée à des TV 65" (`5 139 MAD`) et vidéoprojecteurs (`6 900 MAD`) | `detectPriceAnomalies()` agrégeait toute la catégorie `Électronique` (câbles, TV box, supports, TV, projecteurs) en un seul groupe hétérogène dont la médiane était `329 MAD` |
| **ML-03** | **CRITIQUE** | Recommandations | Confiance figée à **`0.50` (50%)** sur la majorité des `178` recommandations | Formule `0.4 + 0.5 * sampleFactor * stabilityFactor` où `cv >= 0.8` saturait le plancher `stabilityFactor = 0.2`, donnant `0.4 + 0.1 = 0.50` |
| **ML-04** | **ÉLEVÉE** | Clustering K-Means | `silhouette_score` (`0.7731`) présenté seul comme preuve de qualité | Absence des indices `Davies-Bouldin` et `Calinski-Harabasz`, et mélange inter-catégories |
| **ML-05** | **MOYENNE** | EDA / Statistiques | `statsSummary([])` retournait `0` au lieu de `null` ; absence de `Q1`, `Q3`, `IQR` | Valeurs sentinelles `0` masquant l'absence de données |
| **ML-06** | **MOYENNE** | Qualité des données | `STALE_DAYS_BY_SOURCE` n'incluait pas `ultrapc` | Clé manquante dans la constante de fraîcheur |

---

## 2. Inventaire des modèles et état réel

| Modèle | Implémentation | Entrées | Statut après audit |
|---|---|---|---|
| **NLP Sentiment** | `trainSentimentModel()`, `classifyTextSentiment()` | `101` avis vérifiés (Jumia) | `ready` (**non validé supervisé** — `weak_supervision_star_rating`, `accuracy: null`, `f1_macro: null`) |
| **Clustering K-Means** | `trainProductClustering()` | `180` produits (`MAD`), 4 features standardisées | `ready` (`K=5`, Silhouette `0.7731`, DB `0.5643`, CH `222.24`) |
| **Détection d'anomalies** | `detectPriceAnomalies()` | `211` observations groupées par sous-catégorie homogène | `ready` (`9` anomalies, `0` fausse alerte TV vs `329 MAD`) |
| **Recommandations** | `generatePriceRecommendations()` | Pairs homogènes (`sous-catégorie + devise`, `n >= 3`) | `ready` (`146` recommandations, confiance multi-facteurs `0.18 → 0.56`) |
| **Prévisions Ridge** | `forecastProductPrice()` | Séries `(produit, vendeur, devise)` `>= 6` relevés | `insufficient_data` (`0` série éligible) |
