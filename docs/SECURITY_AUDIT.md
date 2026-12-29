# Security Audit — Sécurité et Validation

## 1. Secret et Configuration

### Fichier `.env` et variables d'environnement

| Fichier | Contenu | Sécurité |
|---------|---------|----------|
| `backend/.env` | `DATABASE_URL=postgresql://neondb_owner:npg_2z9eYbpSBHRJ@ep-lucky-hill-bdyuvjx0-pooler.c-8.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require` | ⚠️ **À ne jamais committer** — contient des identifiants de connexion PostgreSQL réels. Doit être dans `.gitignore`. |
| `backend/.env.example` | Variables d'exemple sans valeurs réelles | ✅ Bonnes pratiques |
| `backend/.env` en production | Vaut via le système de déploiement (Secrets Manager, Docker secrets, etc.) | ✅ Requis |

**Vérification** : Le `.env` actuel contient la DATABASE_URL complète. Vérifiez qu'il est ajouté au `.gitignore` pour ne pas être poussé en public.

### Configuration Pydantic Settings

- `app/core/config.py` : `get_settings()` lu via `pydantic_settings.BaseSettings` à partir de `backend/.env`.
- `BaseSettings.model_config = SettingsConfigDict(env_file=str(_BACKEND_ENV_FILE), env_file_encoding="utf-8", extra="ignore")`.
- Les variables d'environnement non définies gardent leurs valeurs par défaut définies dans la classe `Settings`.
- `extra="ignore"` ignore les variables non définies — aucun secrêt n'est durcodé par défaut dans le code Python.

### Points forts
- Pas de `SECRET_KEY` codé en dur dans le Python.
- Pas de `API_KEY` en dur.
- La DATABASE_URL vient du fichier `.env` externe.
- Le mode test force `sqlite://` via `conftest.py` (voir section Tests).

### Points faibles
- La DATABASE_URL en clair dans `.env` si ce fichier est versionné — **action immédiate** : ajouter `.env` au `.gitignore`.

### Authentification et Autorisations

#### `require_scraper_auth`
- Dépendance FastAPI utilisée pour `POST /scraping/jobs` et `POST /scraping/jobs/start`.
- Vérifie probablement un token/API key dans les en-têtes de requête.
- En cas d'échec → `HTTP 409 Conflict` (RuntimeError) ou `400 Bad Request` (ValueError).
- **À vérifier** : Le mécanisme exact d'authentification (quel en-tête, quelle clé). S'il n'est pas correctement configuré pour le développement local, cela peut bloquer le travail.

#### Sécurité des URLs (schémas)
- `_validate_http_url(value)` : Interdit tout schéma autre que `http://` et `https://`.
- Levée `ValueError("URL invalide : seuls les schémas http:// et https:// sont autorisés.")` si invalide.
- Appliqué sur :
  - `ScrapingJobCreate.target_url`
  - `ProductCreate.image_url` et `source_url`
  - `PriceHistoryPointOut.source_url`
  - Autres champs URL

#### Sanitisation des URLs sources
- `_public_source_url(value)` + `sanitize_public_url()` : Empêche les pages de connexion/checkout d'être exposées comme provenance d'un enregistrement.
- Appliqué sur `ProductOut.source_url`, `PriceHistoryPointOut.source_url`, `ReviewOut.source_url`, `PriceOfferOut.source_url`, `ComparisonOfferOut.source_url`.

## 3. Vulnérabilités Potentielles

### 3.1 Injection SQL
- **Utilisation de SQLAlchemy ORM** : Toutes les requêtes utilisent le ORM SQLAlchemy avec des paramètres bound — **peu probable d'injection SQL** directe.
- **Requêtes brutes** : Quelques utilisations de `text()` dans `dashboard.py` (`SELECT CURRENT_TIMESTAMP`) et `price_stmt` en `comparison_service.py` — mais avec paramètres via SQLAlchemy `select()` qui sont sûrs.
- **Vérification** : Aucune concaténation de chaînes SQL détectée dans le code examiné.

### 3.2 Cross-Site Scripting (XSS)
- **Frontend React** : JSX d'origine avec échappement automatique des valeurs insérées via `{prop}` — **peu probable de XSS** si les données viennent de sources fiables.
- **Affichage de URLs** : Les URLs sont affichées via `<a href={externalUrl}>`. Si `externalUrl` contient du code malveillant, l'attribut `href` ne l'exécutera pas directement, mais pourrait rediriger vers un site malveillant.
- **Aucun `innerHTML` ou `dangerouslySetHTMLValue`** détecté — **bon**.

### 3.3 Chemins de fichiers
- `ARTIFACTS_DIR` et les chemins de modèles ML utilisent `os.path.join` et des environnements `ML_ARTIFACTS_DIR`.
- Pas de chemin utilisateur fourni dynamiquement dans ces chemins — **peu probable de traversée de chemin (path traversal)**.

### 3.4 Déni de service (DoS)
- **Endpoints sans limite de requêtes** : Certains endpoints comme `/scraping/jobs/{job_id}/events` (SSE) ont un timeout de 15 seconde par message et un `keepalive` mais pas de limite de connexion stricte.
- **Requêtes lourdes** : `GET /statistics/overview` et `GET /scraping/status` exécutent des requêtes SQL aggregates sur potentiellement de grandes tables — avec des index en place, cela devrait être acceptable.

### 3.5 Configuration de production
- `APP_ENV` dans `.env` : Peut être "development", "production" ou "test".
- En production, le validateur `model_validator` de `Settings` vérifie :
  - Pas de wildcard CORS (`*`) — doit être des origines explicites.
  - `SCRAPER_API_KEY` si présent doit contenir au moins 16 caractères.
  - `DATABASE_URL` doit être PostgreSQL (pas SQLite).
- `scheduler_enabled`, `scrape_enabled` contrôlent l'exécution automatique des collectes.

## 4. Recommandations de Sécurité

1. **Ajouter `.env` au `.gitignore`** : La DATABASE_URL ne doit jamais être committée dans le dépôt Git.
2. **Vérifier `require_scraper_auth`** : S'assurer que le développement local peut se faire sans clé API stricte, ou fournir une clé de développement dans `.env` avec un nom clair (ex: `SCRAPER_DEV_KEY`).
3. **Limiter les taux d'appel** : Considérer l'ajout de `rate_limit` sur les endpoints lourds (`/statistics/overview`, `/scraping/status`) si le nombre d'utilisateurs augmente.
4. **Headers de sécurité HTTPS** : Vérifier que le déploiement derrière nginx (comme indiqué par `nginx.conf`) possède les headers de sécurité appropriés (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).
5. **Rotation des clés** : Si `SCRAPER_API_KEY` est utilisé, prévoir un mécanisme de rotation et ne pas mettre la même clé en développement et production.
6. **HTTPS partout** : La DATABASE_URL utilise `sslmode=require&channel_binding=require` — bonne pratique. S'assurer que toute la communication frontend↔backend se fait en HTTPS.
7. **Auditer les logs** : S'assurer que les logs ne contiennent pas de `DATABASE_URL`, de clés API ou de données sensibles. Le code de logging n'a pas été intégralement examiné mais la règle "Ne jamais exposer les secrets" doit s'appliquer.

## 5. Synthèse

| Aspect | Statut | Observations |
|--------|--------|--------------|
| **Fichier .env** | ⚠️ | DATABASE_URL en clair — à ajouter au .gitignore |
| **Authentication API** | ⚠️ | `require_scraper_auth` présent — mécanisme à vérifier pour le dev local |
| **Validation des URLs** | ✅ | `_validate_http_url()` et `_public_source_url()` bien implémentés |
| **Aucun code SQL en dur** | ✅ | Toutes les requêtes utilisent SQLAlchemy ORM/parametrized |
| **Aucun innerHTML/dangerousSetHTML** | ✅ | Pas de risque XSS détecté dans le code examiné |
| **Chemins de fichiers sécurisés** | ✅ | Pas de path traversal détecté |
| **Sensibilité des logs** | ⚠️ | À vérifier — les logs ne doivent pas contenir de DATABASE_URL ou de clés |

**Priorité absolue** : Ajouter `.env` au `.gitignore` pour éviter le leak de la chaîne de connexion PostgreSQL.
