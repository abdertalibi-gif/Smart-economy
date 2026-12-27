# Audit Scraper UltraPC (`ultrapc_scraper.py`)

## 1. Technologie
- `requests` + `BeautifulSoup4` sur catalogue PrestaShop (conservé).

## 2. Points vérifiés
- **Robots.txt** : Vérifié avant chaque requête HTTP.
- **Extraction fiches produits** : Titre, prix (`MAD`), ancien prix, remise, disponibilité (`in_stock`, `out_of_stock`, `unverified`), URL absolue via `urljoin`, image.
- **Identifiant** : `UPC-{data-id-product}` ou hash SHA-1 de l'URL en secours.
- **Validation** : Champs absents conservés à `None` (jamais remplacés par `0`).
- **Doublons** : Déduplication active via `deduplicate_products()`.

## 3. Conclusion
Le collecteur UltraPC fonctionne conformément aux attentes.
