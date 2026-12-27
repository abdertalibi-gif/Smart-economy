# ML_DATA_QUALITY_REPORT — Qualité, Provenance et Préparation des Données

**Date** : 27 décembre 2026  
**Source de vérité** : Neon PostgreSQL (`neondb`, `PostgreSQL 18.7`) + API live `/api/v1/ml/data-quality`

---

## 1. Volumétrie & provenance réelle (Neon PostgreSQL)
- **`products`** : `655` (`jumia`: `414`, `ultrapc`: `196`, `authorized_catalog`: `40`, `amazon`: `5`)
- **`prices`** : `519` (`jumia MAD`: `368`, `ultrapc MAD`: `146`, `amazon EUR`: `4`, `amazon USD`: `1`)
- **`reviews`** : `101` (exclusivement Jumia Maroc)
- **`verification_observations`** : `9 251`

## 2. Qualité du jeu actif en mémoire / API (`/api/v1/ml/data-quality`)
- **Score qualité global** : `86 / 100`
- **Devises présentes** : `MAD` (`511` relevés dans le datastore actif, séparation stricte par devise)
- **Répartition fraîcheur** : `VERIFIED` (`260`), `STALE` (`251`, > 7 jours), `UNVERIFIED` (`0`), `REJECTED` (`0`)
- **Doublons potentiels (nom normalisé)** : `26`
- **URLs manquantes** : `9` produits / `9` relevés de prix
- **Distribution linguistique des 101 avis** :
  - `fr` : `32` · `ar` : `25` · `darija` : `8` · `en` : `2` · `unknown` : `34`
  - Limitation : absence de corpus annoté humainement en arabe/Darija.
- **Séries chronologiques éligibles à la prévision (`>= 6` relevés)** : **`0`**

## 3. Traitement des valeurs manquantes et des zéros
- `statsSummary([])` retourne désormais `null` pour toutes les statistiques (`mean`, `median`, `min`, `max`, `std`, `q1`, `q3`, `iqr`, `mean_median_gap_pct`).
- Les prix invalides (`<= 0` ou non numériques) et les devises absentes sont exclus avant toute agrégation.
- Les devises ne sont jamais mélangées.
