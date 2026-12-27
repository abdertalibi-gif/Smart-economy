# ML_CORRECTIONS_REPORT — Corrections Appliquées et Tests Exécutés

**Date** : 27 décembre 2026

---

## 1. Fichiers modifiés / ajoutés
- [server/mlEngine.ts](file:///c:/Users/Abde/Desktop/ABDE%20RAHIM/M1/pyhton%20data/E-Commerce-smart/E-Commerce-smart-main/server/mlEngine.ts) :
  - Ajout de `inferSubCategory()` (`12` sous-catégories cohérentes).
  - Suppression des métriques sentiment codées en dur (`accuracy: 0.85`, `f1_macro: 0.82` → `null` + `unverified_weak_labels`).
  - Ajout de `computeDaviesBouldin()` et `computeCalinskiHarabasz()` au clustering K-Means.
  - Refonte de `detectPriceAnomalies()` par sous-catégorie homogène + devise (`anomaly_type: data_error | statistical_outlier`, `peer_group_size`, exclusion de `other`).
  - Refonte de `generatePriceRecommendations()` (médiane, moyenne, intervalle IQR `[Q1 ; Q3]`, confiance multi-facteurs transparente, `null` si `CV > 1.2`).
  - Correction de `statsSummary()` (`null` si vide, ajout de `q1`, `q3`, `iqr`, `mean_median_gap_pct`).
  - Ajout de `ultrapc: 7` dans `STALE_DAYS_BY_SOURCE`.
- [server/__tests__/mlAudit.test.ts](file:///c:/Users/Abde/Desktop/ABDE%20RAHIM/M1/pyhton%20data\E-Commerce-smart\E-Commerce-smart-main\server\__tests__\mlAudit.test.ts) : **7 nouveaux tests unitaires scientifiques**.

## 2. Tests exécutés et résultats réels
- **`npm run lint` (`tsc --noEmit`)** : **OK (`exit 0`, `0` erreur)**
- **`npm test` (Vitest)** : **OK (`exit 0`, `5/5` fichiers, `31/31` tests réussis)**
  - `server/__tests__/mlAudit.test.ts` (7/7)
  - `server/__tests__/timestampSerialization.test.ts` (4/4)
  - `server/__tests__/moduleAudit.test.ts` (6/6)
  - `server/__tests__/realtimeScraping.test.ts` (11/11)
  - `src/__tests__/realtimeScrapingMonitor.test.tsx` (3/3)
- **`npm run build` (`vite build`)** : **OK (`exit 0`, `3.79s`, `dist/assets/index-B6KUGTjN.js`)**
- **API Live (`http://localhost:3000/api/v1/ml/*`)** : vérifiée après redémarrage du serveur.

## 3. Modèles validés vs nécessitant davantage de données
- **Scientifiquement corrigés et cohérents** : EDA par devise, Détection d'anomalies (sous-catégories homogènes), Recommandations (confiance transparente + IQR), Clustering K-Means (3 indices de validité).
- **Nécessitent davantage de données** :
  - **Prévisions temporelles (Ridge)** : `0` série ≥ `6` relevés chronologiques (`insufficient_data`).
  - **NLP Sentiment** : nécessite un jeu de test annoté humainement (FR/AR/Darija) pour évaluer `precision`, `recall`, `F1` et matrice de confusion réels.

## 4. Conclusion honnête
Le module **Analyses IA & Modèles ML** est **assaini, reproductible et scientifiquement défendable** (aucune métrique inventée, aucune comparaison inter-catégories aberrante, aucun `0` artificiel). Il est **prêt pour démonstration académique (Master SDIA) avec limitations documentées**, mais **pas encore prêt pour une prise de décision tarifaire automatisée en production** sans données multi-dates et annotations NLP humaines.
