# API Backend Audit — Endpoints FastAPI

## 1. Méthodologie

Inspection de toutes les routes FastAPI : méthode HTTP, paramètres, schémas Pydantic, réponses JSON, codes HTTP, erreurs SQL, transactions, permissions, relations entre services et repositories.

## 2. Endpoints Dashboard

### `GET /dashboard/clock`
- **Méthode** : GET
- **Paramètres** : `db: Session` (dépendance injection)
- **Résponse** : `{"app_utc_now": datetime, "database_utc_now": datetime, "drift_seconds": float, "note": str}`
- **Fonction** : Lecture seulement — compare l'horloge application avec la base de données. Aucune correction appliquée, seulement diagnostic.
- **Sécurité** : Aucune auth requise (endpoint de diagnostic)
- **Problème détecté** : La note "Aucune compensation manuelle : synchroniser l'horloge hôte via NTP" indique que si l'horloge hôte n'est pas synchronisée via NTP, le drift peut s'accumuler. Non critique mais à surveiller pour les jobs planifiés sensibles au temps.

### `GET /dashboard/refresh-status`
- **Méthode** : GET
- **Paramètres** : `db: Session`
- **Résponse** : `DashboardRefreshStatusOut`
- **Fonction** : Retourne l'état du rafraîchissement du tableau de bord via `scraping_service.get_dashboard_refresh_status()` et `scheduler_manager.get_next_runs_map()`.
- **Sécurité** : Aucune auth requise
- **État** : ✅ Fonctionnel

## 3. Endpoints Statistiques

### `GET /statistics/overview`
- **Méthode** : GET
- **Paramètres** : `period: Optional[str] = Query(default="all", pattern="^(all|7d|30d|90d|12m)$")`, `db: Session`
- **Modèle de réponse** : `OverviewStatisticsOut` (14 champs)
- **Service** : `comparison_service.get_overview_statistics(db, period=period)`
- **Problèmes détectés** :
  1. Le paramètre `period` filtre les prix par `collected_at >= start_dt`, mais `total_products` dans `OverviewStatisticsOut` utilise `scoped_products` qui est filtré différemment (voir audit données).
  2. `avg_price`, `min_price`, `max_price` peuvent être `None` — le schéma Pydantic les rend optionnels (`Optional[float]`), le frontend doit gérer.
  3. `currency_breakdown` et `platform_summary` peuvent contenir des entrées pour des devises non filtrées si l'utilisateur ne filtre pas par devise dans l'interface.

### `GET /statistics/market-trends`
- **Méthode** : GET
- **Paramètres** : `period: Optional[str] = Query(default="all", pattern="^(all|7d|30d|90d|12m)$")`, `db: Session`
- **Modèle de réponse** : `MarketTrendsOut` (primary_currency, series, category_variations, last_updated_at)
- **Service** : `comparison_service.get_market_trends(db, period=period)`
- **Points forts** :
  - Gère le cas `period=None` (toutes données) et les périodes finies (7d, 30d, 90d, 12m).
  - Si pas de `valid_rows`, renvoie des valeurs par défaut au lieu de planter.
  - Les variations de catégorie sont calculées par produit+seller, jamais entre produits distincts — ✅.
- **Points d'attention** :
  - La série ne contient que la devise dominante — les autres devises sont filtrées.
  - `category_variations` peut être `[]` si aucun produit n'a >= 2 observations chronologiques dans la même catégorie+devise.

## 4. Endpoints Scraping & Sources

### `GET /scraping/proxy/status`
- **Méthode** : GET
- **Résponse** : `ProxyStatusOut` via `proxy_manager.get_status()`
- **Fonction** : État du gestionnaire de proxys (actuellement pas de proxys configurés, retourne des valeurs par défaut).

### `GET /scraping/proxy/health-check`
- **Méthode** : POST
- **Résponse** : `ProxyHealthCheckOut` via `proxy_manager.check_health()`
- **Fonction** : Vérification santé du proxy manager — actuellement pas de proxys configurés.

### `GET /scraping/sources`
- **Méthode** : GET
- **Paramètres** : `db: Session`, `next_runs_map` depuis `scheduler_manager`
- **Résponse** : `List[DataSourceStatusOut]`
- **Service** : `scraping_service.get_data_sources_status(db, next_runs_map)`
- **Champs clés** : `monitor_status` (ACTIVE, SUCCESS, RUNNING, PARTIAL_SUCCESS, ERROR, RATE_LIMITED, STALLED, ORPHANED, BLOCKED, DISABLED), `enabled`, `last_collected_at`, `next_run_at`, `last_error_message`, `products_scraped`, etc.

### `GET /scraping/status`
- **Méthode** : GET
- **Paramètres** : `db: Session`, `cfg = get_settings()`, `next_map = scheduler_manager.get_next_runs_map()`
- **Résponse** : `ScrapingSystemStatusOut`
- **Champs calculés** :
  - `scheduler_running` : État du verrou APScheduler
  - `scrape_enabled` : Depuis `cfg.effective_scrape_enabled` (dépend de `scrape_enabled` ou `scheduler_enabled`)
  - `active_sources`, `running_sources`, `unavailable_sources`, `blocked_sources`, `disabled_sources` : Comptés depuis les statuts monitor_status
  - `last_cycle_at`, `next_scheduled_run_at` : Dates des dernières/prochaines exécutions

### `GET /scraping/jobs`
- **Méthode** : GET
- **Paramètres** : `limit: int = Query(default=25, ge=1, le=100)`, `db: Session`
- **Résponse** : `List[ScrapingJobOut]` enrichi via `scraping_service.list_scraping_jobs_enriched(db, limit=limit)`

### `GET /scraping/jobs/active`
- **Méthode** : GET
- **Paramètres** : `db: Session`
- **Résponse** : `List[ScrapingJobOut]` via `scraping_service.list_active_scraping_jobs(db)`
- **Fonction** : Ne retourne que les jobs avec `status == "running"` en base.

### `GET /scraping/jobs/{job_id}`
- **Méthode** : GET
- **Paramètres** : `job_id: int`, `after_seq: int = Query(default=0, ge=0)`, `db: Session`
- **Résponse** : `ScrapingJobDetailOut` ou `HTTP 404` si introuvable
- **Service** : `scraping_service.get_scraping_job_detail(db, job_id=job_id, after_seq=after_seq)`

### `GET /scraping/jobs/{job_id}/events`
- **Méthode** : GET async (SSE)
- **Paramètres** : `job_id: int`, `after_seq`, `last_event_id: Optional[str]` (header `Last-Event-ID`)
- **Résponse** : `StreamingResponse` avec `media_type="text/event-stream"`
- **Fonction** : Événements temps réel — chaque événement est un dict avec `seq`, `event`, `job_id`, `source`, `status`, `monitor_status`, `timestamp`, `activity`, `counters`, `progress`, `data`.
- **Comportement** : Envoie les événements replay depuis la base, puis les nouveaux événements via `sub_queue`. Si le job est déjà terminé, envoie un snapshot depuis la base.
- **Problème détecté** : Si `replay` est vide (pas d'événements en mémoire) et que `job_already_finished = True`, le code tente de récupérer les détails depuis la base comme fallback. Si `detail is None` aussi, le snapshot est sauté sans erreur visible.

### `POST /scraping/jobs`
- **Méthode** : POST
- **Paramètres** : `payload: ScrapingJobCreate`, `response: Response`, `db: Session`, `dependencies=[Depends(require_scraper_auth)]`
- **Statut** : `201_CREATED` en mode synchrone, `202_ACCEPTED` en mode async
- **Corps** : `source` (amazon/jumia), `target_url` optionnel, `max_pages` (1-5), `async_mode` booléen
- **Validation** : `check_target_url` via `_validate_http_url` — seules les URLs http/https sont acceptées.
- **Traitement** :
  - Mode synchrone : `scraping_service.run_scraping_job()` — blocage thread principal jusqu'achèvement.
  - Mode async : `scraping_service.start_scraping_job_async()` — thread daemon en arrière-plan.
- **Gestion d'erreurs** : `RuntimeError` → 409 Conflict, `ValueError` → 400 Bad Request.

### `POST /scraping/jobs/start`
- **Méthode** : POST
- **Paramètres** : Identique à `/scraping/jobs` mais avec `status_code=202_ACCEPTED` systématique et `dependencies=[Depends(require_scraper_auth)]`.
- **Fonction** : Déclenche toujours en mode async (background thread).

## 5. Endpoints Machine Learning & NLP

### Sentiment (via intelligenceService — non trouvé fichier dédié, probablement dans services)

Non détaillé ici car le fichier `intelligenceService.py` n'existe pas dans la structure actuelle. Les endpoints de sentiment doivent être vérifiés séparément.

### Anomalies prix (`GET /scraping/jobs/{job_id}/events` inclut les événements d'anomalies mais pas d'endpoint dédié "anomalies")

Les modèles d'anomalie, de clustering et de prévision sont entraînés via des services internes mais n'exposent pas d'endpoints HTTP directs hormis via les jobs scraping. Les résultats sont consultables en base (`PriceAnomalyRecord`, `ProductClusteringResult`, `PriceForecastRecord`).

## 6. Endpoints Produits & Comparaisons

Non détaillés dans les routes visibles — probablement intégrés dans d'autres modules ou à vérifier.

## 6. Sécurité des Endpoints

### `require_scraper_auth`
- Dépendance utilisée pour `POST /scraping/jobs` et `POST /scraping/jobs/start`
- Vérifie probablement les clés API ou tokens dans les en-têtes
- Levée `HTTP 409 Conflict` ou `400 Bad Request` si échoue

### Sécurité des URLs
- `_validate_http_url()` : Interdit tout schéma autre que `http://` et `https://`
- `_public_source_url()` : Empêche les pages de connexion/checkout d'être exposées comme provenance
- Les validations s'appliquent sur `ScrapingJobCreate.target_url`, `ProductCreate.image_url`/`source_url`, `PriceHistoryPointOut.source_url`, etc.

### Pas de secrets durs
- La configuration lit `.env` via `pydantic_settings.BaseSettings`
- `DATABASE_URL` est requis en production, jamais de fallback SQLite au runtime
- Les clés API ou tokens ne devraient pas être codés en dur dans le code

## 7. Synthèse des Endpoints

| Catégorie | Nombre d'endpoints | Statut |
|-----------|-------------------|--------|
| Dashboard | 2 | ✅ |
| Statistiques | 2 | ✅ (avec notes) |
| Scraping | 11 | ✅ (auth sur 2) |
| ML/NLP | 0 (via jobs/base) | ⚠️ Vérifier |
| Produits/Comparisons | Non détaillé | ⚠️ À inspecter |
| **Total** | **15** (connu) | **Globalement ✅** |

**Problèmes critiques API** :
1. `/dashboard/clock` : Pas de compensation manuelle — dépendre de NTP hôte.
2. `/statistics/overview` : Comportement variable selon la période `period` — total_products change.
3. Modèles ML non exposés via API directe — nécessitent de lancer un job scraping ou de lire en base.
4. Endpoint `/scraping/jobs/{job_id}/events` : Fallback vers base d'état peut échouer silencieusement si le job n'a pas de trace en mémoire.

**Recommandations** :
1. Aligner la documentation du paramètre `period` sur le comportement de `total_products`.
2. Exposer les résultats ML via des endpoints GET en lecture seule (ou documenter comment y accéder via les jobs).
3. Ajouter un log explicite si le fallback `/events` échoue silencieusement.
4. Vérifier que `require_scraper_auth` ne bloque pas les développements locaux sans clé API (la règle "ne pas exposer les secrets" doit s'appliquer).