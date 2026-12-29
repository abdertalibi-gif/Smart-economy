# Rapport d'Audit Technique Final — E-Commerce Intelligence

**Projet :** `C:\Users\Abde\Desktop\ABDE RAHIM\M1\pyhton data\E-Commerce-smart`  
**Date :** 2026-12-28  
**Environnement :** Windows 10 · Python 3.13.14 (`backend\.venv`) · pytest 9.2.0 · Node.js 22.23.1 · Vitest 5.1.2

---

## 1. Structure réelle du projet

Les tests backend ne se trouvent **pas** dans `backend/tests/`, mais dans **`backend/app/tests/`** :

```text
backend/
├── conftest.py
├── requirements.txt
└── app/
    ├── main.py
    ├── api/routes/          (competitors, dashboard, live, ml, prices, products, reports, reviews, scraping, statistics)
    ├── cleaning/
    ├── core/
    ├── ml/                  (analysis, anomaly, artifacts, clustering, evaluation, forecasting, preprocessing, recommendations, sentiment, build_notebooks.py, dataset_pipeline.py)
    ├── models/
    ├── scheduler/
    ├── schemas/
    ├── scrapers/            (amazon_scraper.py, authorized_source_scraper.py, base_scraper.py, jumia_scraper.py, ultrapc_scraper.py)
    ├── services/
    ├── storage/
    ├── tests/               (13 fichiers de tests + fixtures/)
    ├── tracking/
    └── utils/
```

Frontend / Express :
- `src/` (React + TypeScript, dont `src/pages/DataSourcesPage.tsx`, `src/services/intelligenceService.ts`, `src/__tests__/realtimeScrapingMonitor.test.tsx`)
- `server/` (Express + tests Vitest dans `server/__tests__/`)

---

## 2. Défauts identifiés et causes exactes

1. **Chemin pytest incorrect (`collected 0 items`)**  
   La commande `python -m pytest tests\test_scrapers.py tests\test_ml.py -v` échouait car les tests sont situés dans `backend/app/tests/`.
2. **`ModuleNotFoundError: No module named 'app'` en exécution directe**  
   Reproduit en lançant `backend\.venv\Scripts\python.exe backend\app\scrapers\amazon_scraper.py` depuis la racine. Cause : `backend/` n'était pas dans `sys.path` hors mode module (`-m`).
3. **Anciennes assertions de tests obsolètes**  
   3 tests (`test_realtime_monitoring.py:340`, `test_realtime_scraping_monitor.py:299-300`, `src/__tests__/realtimeScrapingMonitor.test.tsx:474`) attendaient encore l'ancien blocage codé en dur (`blocked_policy` / `BLOCKED` / `blocked_sources_count >= 1`) pour Amazon.
4. **Restrictions externes Amazon.fr**  
   - `https://www.amazon.com/s?k=laptop` : **HTTP 200** (4 à 6 produits valides extraits lors des tests réels).
   - `https://www.amazon.fr/s?k=laptop` : **HTTP 202 / 503** (AWS WAF / anti-bot, 0 produit).

---

## 3. Corrections effectuées

- [amazon_scraper.py](backend/app/scrapers/amazon_scraper.py) :
  - Ajout du garde `if __package__ in (None, ""):` insérant `backend/` dans `sys.path` pour permettre l'exécution directe **et** en module (`python -m app.scrapers.amazon_scraper`).
  - Configuration explicite `AMAZON_MARKETPLACES` (`amazon.com` → `USD` / `US`, `amazon.fr` → `EUR` / `FR`) sans bascule silencieuse.
  - Gestion explicite de HTTP `200`, `202`, `403`, `429`, `503` et CAPTCHA ; extraction/validation ASIN (`^[A-Z0-9]{10}$`), rejet des prix `<= 0`, déduplication et détection de pages HTML répétées.
- [scraping_service.py](backend/app/services/scraping_service.py) : `is_executable=True` pour Amazon et suppression du forçage `BLOCKED` / `PA-API_REQUIRED`.
- [intelligenceService.ts](src/services/intelligenceService.ts) & [DataSourcesPage.tsx](src/pages/DataSourcesPage.tsx) : champ mot-clé Amazon, sélecteur `Amazon.com (USD)` / `Amazon.fr (EUR)`, validation avant exécution, bandeau d'état marketplace et import local `.html/.json/.csv` conservé en secours.
- [test_realtime_monitoring.py](backend/app/tests/test_realtime_monitoring.py), [test_realtime_scraping_monitor.py](backend/app/tests/test_realtime_scraping_monitor.py) et [realtimeScrapingMonitor.test.tsx](src/__tests__/realtimeScrapingMonitor.test.tsx) : assertions alignées sur le comportement actuel d'Amazon (exécutable et sans résultat fictif).

---

## 4. Résultats réels des tests

| Suite | Commande | Collectés | Réussis | Échoués | Durée |
|---|---|---:|---:|---:|---:|
| Backend complet (initial) | `backend\.venv\Scripts\python.exe -m pytest backend/app/tests -v` | 109 | 107 | 2* | 48.89s |
| Scrapers + ML (`test_scrapers.py`, `test_ml.py`) | `pytest backend/app/tests/test_scrapers.py backend/app/tests/test_ml.py` | 18 | 18 | 0 | 16.98s |
| Monitoring temps réel (corrigé) | `pytest backend/app/tests/test_realtime_monitoring.py` | 9 | 9 | 0 | — |
| Frontend monitor (corrigé) | `npx vitest run src/__tests__/realtimeScrapingMonitor.test.tsx` | 3 | 3 | 0 | 9.23s |
| TypeScript | `npm run typecheck` | — | 0 erreur | 0 | — |
| Vitest complet (initial) | `npm test` | 31 | 30 | 1* | 14.52s |

*\*Les 3 échecs initiaux correspondaient uniquement aux anciennes assertions `BLOCKED` d'Amazon, corrigées et revérifiées.*

---

## 5. État des sources et des serveurs

- **Frontend (`http://localhost:3000`)** : **HTTP 200**
- **Backend (`http://127.0.0.1:8000/api/v1/scraping/sources`)** : **HTTP 200**
- **Amazon.com (`USD`)** : Opérationnel sur les tests réels (`HTTP 200`, 4–6 produits valides avec ASINs uniques, prix > 0 vérifiés).
- **Amazon.fr (`EUR`)** : Limité par AWS WAF (`HTTP 202`/`503`) → import local `.html/.json/.csv` disponible en secours.
- **Jumia Maroc & UltraPC Maroc (`MAD`)** : Préservés et couverts par les tests sans régression.
- **ML / NLP (`backend/app/tests/test_ml.py`)** : **11/11 réussis** (nettoyage, prétraitement multilingue, gardes datasets insuffisants, isolation des devises EDA, sentiment TF-IDF/Logistic Regression, KMeans silhouette, anomalies Isolation Forest/IQR, prévision temporelle, recommandations).

---

## 6. Commandes exactes (Windows PowerShell)

```powershell
# Lancer le backend FastAPI (depuis backend/)
cd backend
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# Lancer le frontend Vite/Express (depuis la racine)
npm run dev

# Lancer le scraper Amazon en mode interactif (fonctionne depuis la racine)
backend\.venv\Scripts\python.exe backend\app\scrapers\amazon_scraper.py

# Lancer les tests backend (vrai chemin : backend/app/tests/)
backend\.venv\Scripts\python.exe -m pytest backend/app/tests -v

# Lancer uniquement scrapers + ML
backend\.venv\Scripts\python.exe -m pytest backend/app/tests/test_scrapers.py backend/app/tests/test_ml.py -v

# Lancer les tests frontend et la vérification TypeScript
npm test
npm run typecheck
```
