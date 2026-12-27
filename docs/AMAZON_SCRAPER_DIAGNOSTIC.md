# Diagnostic Scraper Amazon (`amazon_scraper.py`)

## 1. Problème observé
`HTTP 503 — https://www.amazon.fr/s?k=ordinateur+portable`

## 2. Cause réelle
Amazon.fr applique des protections anti-bot strictes (détection TLS/JA3, empreinte navigateur, CAPTCHA et limitation de trafic) sur les pages de recherche grand public, retournant `HTTP 503` (Service Unavailable) ou des pages sans fiches produits exploitables.

## 3. Évaluation des technologies
- **`curl_cffi` (Retenu)** : Léger, rapide, supporte l'impersonation TLS/browser fingerprint (`impersonate="chrome"`), aucune dépendance navigateur lourd.
- **Playwright / Selenium (Écartés)** : Lourds, inutiles pour contourner un blocage de politique d'accès, et interdits pour Amazon selon les consignes.

## 4. Corrections appliquées
- **Fichier** : `backend/app/scrapers/amazon_scraper.py` et `backend/requirements.txt` (`curl_cffi>=0.10.0`, installé `0.17.1` dans `backend\.venv`).
- Utilisation exclusive de `curl_cffi.requests.get(..., impersonate="chrome", timeout=15)`.
- Configuration centralisée (`DEFAULT_TARGET_URL`, `IMPERSONATE_BROWSER`, `REQUEST_TIMEOUT_SECONDS`, `MAX_RETRIES`, `DEFAULT_HEADERS`, `CAPTCHA_MARKERS`).
- Arrêt immédiat sans contournement sur HTTP `403`/`503` (`status="blocked_http"`) et CAPTCHA (`status="blocked_captcha"`).
- `BeautifulSoup4` utilisé uniquement pour parser le HTML déjà obtenu par `curl_cffi`.

## 5. Résultat réel et recommandation
- Test réel `AmazonScraper().scrape()` : `pages_visited=1`, `status="empty"` / `blocked_http` (HTTP 503), `products=0`.
- **Source autorisée recommandée** : Amazon Product Advertising API (PA-API 5.0) avec identifiants officiels.
