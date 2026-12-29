# Database Audit — PostgreSQL / SQLAlchemy

## 1. Connexion à la base

| Paramètre | Valeur |
|-----------|--------|
| **Type** | PostgreSQL (Neon cloud) |
| **URL** | `postgresql://neondb_owner:npg_2z9eYbpSBHRJ@ep-lucky-hill-bdyuvjx0-pooler.c-8.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require` |
| **Environnement** | `.env` fichier backend/ |
| **Mode test** | `sqlite://` (conftest.py force `APP_ENV=test`) |
| **Modèle ORM** | SQLAlchemy 2.0 style (`Mapped`, `mapped_column`) |

## 2. Modèles SQLAlchemy

### `Product` (table `products`)
- **Colonnes** : id (PK), name (not null, index), brand (not null, index), model_ref (unique, not null, index), category (not null, index), category_id (FK nullable, SET NULL), description (nullable), image_url (nullable), source (default "manual"), source_url (nullable), created_at (timezone, default now())
- **Relations** : `category_obj` → Category, `prices` → PriceHistory (cascade), `reviews` → Review (cascade)
- **Index** : `ix_products_brand_category` (brand + category)
- **Contraintes** : `model_ref` UNIQUE, `name` NOT NULL, `brand` NOT NULL

### `PriceHistory` (table `prices`)
- **Colonnes** : id (PK), product_id (FK, CASCADE, not null, index), seller_id (FK, CASCADE, not null, index), price (Numeric(12,2), not null, CheckConstraint `price >= 0`), currency (String(8), default "MAD"), availability (String(32), default "in_stock"), source (default "manual", index), source_url (nullable), verification_status (default "verified"), collected_at (timezone, default now(), index)
- **Relations** : `product` → Product (back_populates), `seller` → Seller (back_populates)
- **Index** : `ix_prices_product_seller_date` (product_id + seller_id + collected_at)
- **Contrainte importante** : `CheckConstraint("price >= 0", name="ck_prices_non_negative")`

**Problème détecté** : La contrainte `CheckConstraint("price >= 0")` accepte `0.00` comme valeur valide, mais la fonction `_is_valid_observation()` dans `comparison_service.py` exclut `float(pr.price) <= 0`. Cela crée une légère incohérence : la base de données permet `0.00` mais le code Python le rejette. **Recommandation** : Aligner soit la contrainte BDD (`price > 0`), soit le code Python (accepter `0` comme prix valide si c'est une observation réelle).

### `ScrapingJob` (table `scraping_jobs`)
- **Colonnes** : id (PK), source (not null, index "amazon"/"jumia"/"ultrapc"), status (default "pending", not null, index), started_at (default now(), not null, index), finished_at (nullable), products_collected (default 0, not null, CheckConstraint `>= 0`), errors (nullable text)
- **Contrainte** : `CheckConstraint("products_collected >= 0", name="ck_scraping_jobs_non_negative")`

### `Review` (table `reviews`)
- **Colonnes** : id (PK), product_id (FK), seller_id (FK), rating (1-5), review_text, author (nullable), source (default "manual"), source_url (nullable), verification_status (default "verified"), review_date, collected_at
- Pas de contrainte CHECK sur la plage 1-5 dans le schéma, mais la validation a lieu au niveau Python dans `validate_product()` et `sentiment_training.py` (`if not (1 <= r.rating <= 5 and r.review_text.strip())`).

### Tables ML (nouveaux)
- **`ml_models`** : model_type, model_version, status, metrics_json, trained_at, error_message
- **`sentiment_analysis_results`** : product_id, review_id, sentiment, confidence, model_name
- **`product_clustering_results`** : product_id, cluster_id, cluster_label, distance_to_center
- **`price_forecast_records`** : product_id, forecast_date (YYYY-MM-DD), predicted_price, lower_bound, upper_bound, mae, rmse
- **`price_anomaly_records`** : product_id, observed_price, reference_price, absolute_gap, pct_gap, anomaly_score, method, anomaly_date

## 3. Migrations Alembic

**Fichier de base** : `backend/alembic.ini` et `backend/app/alembic/`

**Problème détecté** : Il existe une sauvegarde `backup_pre_migration.dump` dans le répertoire backend/ — cela indique qu'une migration a été effectuée précédemment et qu'une sauvegarde a été prise. À vérifier si des migrations supplémentaires sont nécessaires.

**Recommandation** : Ne lancer aucune migration destructive sans sauvegarde récente et vérification du schéma actuel.

## 4. Requêtes SQL Observées

### Principales requêtes repérées :

1. **Produits** : `select(Product).order_by(Product.id.asc())` — liste tous les produits.
2. **Prix vérifiés** : `select(PriceHistory, Seller).join(Seller, Seller.id == PriceHistory.seller_id).where(PriceHistory.verification_status == "verified").order_by(...)` — historique prix validé.
3. **Avis vérifiés** : `select(Review).where(Review.verification_status == "verified")` — compte les avis.
4. **Jointures récurrentes** : `select(PriceHistory, Product).join(Product, Product.id == PriceHistory.product_id)` — jointure produit+prix pour les tendances.
5. **Dernier prix par vendeur** : Schéma de dicteur `latest_by_pair: dict[tuple[int, int], tuple[PriceHistory, Seller]]` — dernier prix valide par (product_id, seller_id).
6. **Historique par paire** : `history_by_pair_curr: dict[tuple[int, int, str], list[float]]` — tous les prix par (product_id, seller_id, currency).

## 5. Cohérence et Intégrité des Données

| Vérification | Résultat | Observations |
|-------------|----------|--------------|
| **Clés étrangères respectées** | ✅ | SQLAlchemy gère les cascades (CASCADE sur Product→PriceHistory, Product→Review) |
| **Pas de NULL non prévu** | ✅ | Les colonnes `nullable=False` sont respectées dans les modèles |
| **Dates UTC** | ✅ | `default=lambda: datetime.now(timezone.utc)` et `DateTime(timezone=True)` partout |
| **Contraintes CHECK** | ⚠️ | `price >= 0` en BDD mais `_is_valid_observation` exclut `<= 0` — légère incohérence |
| **Valeurs par défaut** | ✅ | `verification_status="verified"`, `availability="in_stock"`, `source="manual"` sont cohérents |
| **Index pour les performances** | ✅ | Plusieurs index sur `product_id`, `seller_id`, `collected_at`, `model_ref`, `brand+category` |
| **Sauvegarde existante** | ✅ | `backup_pre_migration.dump` présent — bonne pratique |

## 4. Problèmes de Synchronisation Base → Schéma

1. **Contrainte `price >= 0` vs code Python** : Voir problème ci-dessus.
2. **Colonne `price` en `Numeric(12,2)`** : Précision de 2 décimales — adaptée aux prix MAD (ex: 129.99) ou EUR.
3. **Index sur `collected_at`** : Permet les tris temporels et les filtres de période (7d, 30d, etc.) sans performance significative.

## 5. Recommandations Database

1. **Aligner la contrainte `price >= 0`** avec le comportement Python : soit changer en `CheckConstraint("price > 0")` soit enlever l'exclusion `price <= 0` dans `_is_valid_observation` avec une note.
2. **Vérifier que les migrations Alembic sont à jour** avec le schéma PostgreSQL actuel — la présence de `backup_pre_migration.dump` suggère qu'une migration a été effectuée, mais il faut s'assurer qu'il n'y a pas de dérive.
3. **Conserver la politique de sauvegarde** : les sauvegardes régulières de Neon sont gérées par le fournisseur, mais avoir `backup_pre_migration.dump` local est une bonne pratique pour les migrations personnalisées.
4. **S'assurer que les relations CASCADE** ne suppriment pas accidentnellement des données historiques importantes — les jobs de scraping et l'historique de prix doivent être conservés pour les analyses de tendance.
5. **Vérifier les jeux de caractères et tri** : PostgreSQL par défaut utilise `utf-8` et le tri dépend du `LC_COLLATE` du serveur — s'assurer que le tri par défaut convient pour les noms de produits en français/arabe.
