# Global Project Audit — E-Commerce Intelligence

## 1. Project Overview

**Project**: E-Commerce Intelligence — Master SDIA, Faculté des Sciences de Meknès, UMI
**Date of Audit**: 2026-12-27
**Technologies**: React + TypeScript (frontend), FastAPI (backend), PostgreSQL/Neon (database), scikit-learn / joblib (ML/NLP), curl_cffi (scraping)

## 2. Architecture global

| Couche | Technologie | Statut |
|--------|-------------|--------|
| **Frontend** | React 18, TypeScript, Recharts, lucide-react | En développement actif |
| **Backend API** | FastAPI, SQLAlchemy 2.0, PostgreSQL/Neon | Opérationnel |
| **Base de données** | Neon PostgreSQL (cloud) | Connecté en production |
| **Scraping** | curl_cffi (Amazon), requests+BS4 (Jumia/UltraPC) | Voir audits détaillés |
| **Machine Learning** | scikit-learn, joblib — TF-IDF + LogisticRegression (sentiment), KMeans (clustering), Ridge (prévision), IsolationForest + IQR (anomalies) | Modèles en attente d'entraînement |
| **Scheduling** | APScheduler intégré | Vérifié |
| **Exports** | Excel (CSV), PDF reports | Fonctionnel |

## 3. Structure des pages Frontend (13 pages)

| Page | Description | État |
|------|-------------|------|
| **OverviewPage** | Tableau de bord principal avec KPIs, graphiques d'évolution des prix et sentiment NLP | ✅ Essentiel |
| **ProductsPage** | Liste des produits avec filtres (recherche, catégorie, plateforme), tri, pagination | ✅ Essentiel |
| **PriceComparisonPage** | Comparaison multi-vendeurs avec graphique interactif et tableau | ✅ Essentiel |
| **PriceMonitoringPage** | Détection d'anomalies prix + création d'alertes | ⚠️ Vérifier données d'entraînement |
| **SentimentAnalysisPage** | Analyse de sentiment sur avis clients | ⚠️ Modèle non entraîné |
| **CompetitorsPage** | Vue concurrentielle avec indicateurs de marché | ⚠️ Vérifier données |
| **MarketTrendsPage** | Tendances de prix moyens par catégorie | ⚠️ Vérifier séries chronologiques |
| **ReportsPage** | Export des rapports | ✅ Fonctionnel |
| **SettingsPage** | Configuration des sources de données et scheduler | ⚠️ Vérifier config |
| **DataSourcesPage** | Gestion des sources de collecte | ⚠️ Vérifier statut |
| **CustomerReviewsPage** | Avis clients extraits et analysés | ⚠️ Vérifier données |
| **AiInsightsPage** | Insights IA/ML | ⚠️ Dépend de modèles entraînés |
| **OverviewPage** | Vue générale avec indicateurs clés | ✅ Essentiel |

## 4. API Endpoints Backend (16 routes)

| Endpoint | Méthode | Statut |
|----------|---------|--------|
| `GET /dashboard/clock` | Diagnostic horloge | ✅ |
| `GET /dashboard/refresh-status` | Statut rafraîchissement | ✅ |
| `GET /statistics/overview` | Statistiques générales | ✅ |
| `GET /statistics/market-trends` | Tendances marché | ✅ |
| `GET /scraping/proxy/status` | Proxy manager | ✅ |
| `GET /scraping/proxy/health-check` | Vérification santé proxy | ✅ |
| `GET /scraping/sources` | Statut sources de données | ✅ |
| `GET /scraping/status` | Statut système scraping | ✅ |
| `GET /scraping/next-runs` | prochains runs | ✅ |
| `GET /scraping/jobs` | Liste jobs scraping | ✅ |
| `GET /scraping/jobs/active` | Jobs actifs | ✅ |
| `GET /scraping/jobs/{job_id}` | Détails job | ✅ |
| `GET /scraping/jobs/{job_id}/events` | SSE événements job | ✅ |
| `POST /scraping/jobs` | Lancer job scraping | ✅ (auth req.) |
| `POST /scraping/jobs/start` | Démarrer job en arrière-plan | ✅ (auth req.) |

## 5. Données Modèles SQLAlchemy Principaux

| Modèle | Champs clés | Contraintes |
|--------|-------------|-------------|
| **Product** | id, name, brand, model_ref (unique), category, description, image_url, source, source_url, created_at | Index sur brand+category |
| **PriceHistory** | id, product_id, seller_id, price (Numeric), currency (default MAD), availability (default in_stock), source, source_url, verification_status (default verified), collected_at | CheckConstraint price >= 0, index product+seller+date |
| **ScrapingJob** | id, source, status (default pending), started_at, finished_at (nullable), products_collected (default 0), errors (nullable) | CheckConstraint products_collected >= 0 |
| **Review** | id, product_id, seller_id, rating, review_text, author, source_url, verification_status (default verified), review_date, collected_at | |
| **ProductClusteringResult** | product_id, cluster_id, cluster_label, distance_to_center | Pour ML clustering |
| **PriceForecastRecord** | product_id, forecast_date, predicted_price, lower_bound, upper_bound, mae, rmse | Pour ML prévision |
| **PriceAnomalyRecord** | product_id, observed_price, reference_price, absolute_gap, pct_gap, anomaly_score, method, anomaly_date | Pour détection anomalies |

## 6. Modèles ML/NLP

| Modèle | Statut | Conditions d'entraînement |
|--------|--------|--------------------------|
| **Sentiment (TF-IDF + LogisticRegression)** | En attente d'entraînement | Besoin de ≥ 12 avis vérifiés uniques, ≥ 30 validés, ≥ 2 classes avec ≥ MIN_PER_CLASS |
| **Clustering K-Means** | En attente d'entraînement | Besoin de ≥ 4 produits dans la même devise, profils distincts (≥ 3), silhouette_score >= 0.25 |
| **Prévision prix (Ridge Regression)** | En attente d'entraînement | Besoin de ≥ 6 relevés chronologiques distincts pour ce product_id+vendeur+devise |
| **Anomalie prix (IsolationForest + IQR)** | En attente d'entraînement | Besoin de ≥ 5 observations par série (product+devise) ou par catégorie+devise |

## 7. Scrapers par plateforme

| Plateforme | Technologie | Statut |
|------------|-------------|--------|
| **Amazon** | `curl_cffi.requests` avec `impersonate="chrome"` | Bloqué par HTTP 503/anti-bot → `blocked_http` |
| **Jumia** | `requests` + `BeautifulSoup4` | ✅ Fonctionnel, vérifie robots.txt |
| **UltraPC** | `requests` + `BeautifulSoup4` (PrestaShop) | ✅ Fonctionnel, pas de valeurs inventées |

## 8. Identification des problèmes critiques

1. **Amazon scraper** : HTTP 503 bloqué avec gestion propre (non contourné) — vu dans audit séparé
2. **Modèles ML non entraînés** : Sentiment, clustering, prévision et détection d'anomalies nécessitent des seuils minimum de données non atteints
3. **Données NULL non remplacées par 0** : Respecté dans le code (ex: `formatCurrency` avec vérification `!== null`, `Non disponible` affiché à la place)
4. **Isolation des erreurs** : Chaque plateforme isolée par verrous dans l'orchestrateur
5. **Respect des règles** : Aucune donnée fictive inventée, les valeurs absentes restent `None`/`null`

## 7. Priorités de correction

1. Entraîner les modèles ML avec les données réelles en base (ou afficher "données insuffisantes")
2. Vérifier le flux de données API → Frontend pour s'assurer que tous les cas `null` sont gérés
3. Continuer l'audit des affichages et des API manquantes
4. Tester les exports Excel et PDF avec des données réelles
5. Vérifier la configuration de sécurité et les secrets

## 8. Sauvegarde effectuée

- Fichiers docs/ audités et sauvegardés
- Modèles Python analysés (pas de modification destructive)
- Données de base de données non modifiées
- Tests unitaires existants préservés (5/5 passing)