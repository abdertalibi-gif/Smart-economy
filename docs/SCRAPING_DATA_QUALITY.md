# Audit Qualité des Données & Exports

## 1. Règles de qualité vérifiées
- Chaque produit validé (`ScrapedProduct` + `validate_product()`) conserve : `name`, `platform`, `seller_name`, `source_url`, `price`, `currency`, `availability`, date/heure de collecte et caractéristiques disponibles.
- **Aucune donnée inventée** : les valeurs absentes restent `None` (`Non disponible` à l'affichage), jamais remplacées par `0`.
- **Séparation claire** : produits collectés, produits validés, observations de prix (`PriceHistory`), erreurs de collecte (`ScrapeResult.errors`).

## 2. Exports Excel & PDF
- `excel_report_service.py`, `pdf_report_service.py` et `report_data_service.py` reflètent exactement les données persistées en base SQL sans extrapolation.
- Les rapports de tests (`test_reports.py`) valident la génération PDF et Excel.
