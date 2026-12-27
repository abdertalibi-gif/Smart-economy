# Audit Scraper Jumia (`jumia_scraper.py`)

## 1. Technologie
- `requests` + `BeautifulSoup4` (conservé : stable et adapté au HTML statique de Jumia Maroc).

## 2. Points vérifiés
- **Robots.txt** : Vérifié avant chaque requête HTTP.
- **Extraction produits** : Titre, prix (`MAD`), SKU (`data-gtm-id`), marque, catégorie, URL produit.
- **Avis clients** : Extraction depuis `/catalog/productratingsreviews/sku/{SKU}/` avec date réelle obligatoire (aucune date inventée).
- **Gestion d'erreurs** : HTTP 403 → `blocked_policy`, timeouts/erreurs réseau → `source_unavailable`.
- **Pagination & Doublons** : Gérés via `deduplicate_products()` sur `model_ref`.

## 3. Conclusion
Aucune régression détectée ; les tests unitaires Jumia passent sans erreur.
