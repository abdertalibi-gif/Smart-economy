from __future__ import annotations

import hashlib
import logging
import random
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional, Tuple
from urllib.parse import parse_qs, quote_plus, urlparse

import pandas as pd
import requests
from bs4 import BeautifulSoup

# Permet l'exécution directe (`python backend/app/scrapers/amazon_scraper.py`) autant que `python -m app.scrapers.amazon_scraper`
if __package__ in (None, ""):
    _backend_root = str(Path(__file__).resolve().parents[2])
    if _backend_root not in sys.path:
        sys.path.insert(0, _backend_root)

from app.scrapers.base_scraper import BaseScraper, ScrapedProduct, ScrapeResult

logger = logging.getLogger("smart_ecommerce.scrapers.amazon")

# En-têtes HTTP standards (repris du scraper autonome)
HEADERS: Dict[str, str] = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/122.0.0.0 Safari/537.36"
    ),
    "Accept-Language": "en-US,en;q=0.9",
    "Accept-Encoding": "gzip, deflate, br",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Connection": "keep-alive",
}

ASIN_RE = re.compile(r"^[A-Z0-9]{10}$")
ASIN_URL_RE = re.compile(r"/(?:dp|gp/product)/([A-Z0-9]{10})(?:[/?#]|$)", re.IGNORECASE)

CAPTCHA_MARKERS = (
    "captcha",
    "validatecaptcha",
    "type the characters you see in this image",
    "saisissez les caractères que vous voyez",
    "sorry, we just need to make sure you're not a robot",
    "api-services-support@amazon.",
)
ACCESS_DENIED_MARKERS = (
    "access denied",
    "automated access to amazon data",
    "request was blocked",
    "waf challenge",
    "sorry! something went wrong",
)
CONSENT_MARKERS = (
    "sp-cc-accept",
    "select your cookie preferences",
    "choisir vos préférences en matière de cookies",
)

AMAZON_MARKETPLACES: Dict[str, Dict[str, str]] = {
    "amazon.com": {
        "id": "amazon.com",
        "base_url": "https://www.amazon.com",
        "currency": "USD",
        "country": "US",
        "seller_name": "Amazon US",
        "availability_status": "available",
        "note": "Dernier test vérifié : HTTP 200 (4 produits valides extraits).",
    },
    "amazon.fr": {
        "id": "amazon.fr",
        "base_url": "https://www.amazon.fr",
        "currency": "EUR",
        "country": "FR",
        "seller_name": "Amazon EU Sarl",
        "availability_status": "restricted",
        "note": "Dernier test vérifié : HTTP 202/503 (AWS WAF, 0 produit). Import local conseillé.",
    },
}


def resolve_amazon_marketplace(target_url: Optional[str] = None) -> Dict[str, str]:
    """Résout la configuration exacte d'un marketplace Amazon sans bascule silencieuse."""
    if target_url:
        host = (urlparse(target_url).netloc or "").lower()
        if "amazon.fr" in host:
            return AMAZON_MARKETPLACES["amazon.fr"]
        if "amazon.com" in host:
            return AMAZON_MARKETPLACES["amazon.com"]
    return AMAZON_MARKETPLACES["amazon.com"]


def build_amazon_search_url(marketplace: str, query: str, page: int = 1) -> str:
    """Construit l'URL de recherche Amazon propre à un marketplace donné."""
    cfg = AMAZON_MARKETPLACES.get(marketplace) or resolve_amazon_marketplace(marketplace)
    valid_query = validate_search_query(query)
    valid_page = max(1, int(page))
    return f"{cfg['base_url']}/s?k={quote_plus(valid_query)}&page={valid_page}"


CSV_COLUMNS = [
    "platform",
    "product_id",
    "asin",
    "title",
    "brand",
    "category",
    "current_price",
    "currency",
    "rating",
    "reviews_count",
    "seller",
    "availability",
    "image_url",
    "product_url",
    "scraped_at",
]


def _make_soup(html: str) -> BeautifulSoup:
    try:
        return BeautifulSoup(html, "lxml")
    except Exception:
        return BeautifulSoup(html, "html.parser")


def validate_search_query(query: str, *, allow_numeric: bool = False) -> str:
    """Valide un mot-clé de recherche Amazon (bloque les saisies accidentelles type '5')."""
    cleaned = re.sub(r"\s+", " ", (query or "").strip())
    if not cleaned:
        raise ValueError("Le mot-clé de recherche ne peut pas être vide.")
    if len(cleaned) < 2:
        raise ValueError(
            f"Mot-clé '{cleaned}' trop court (minimum 2 caractères)."
        )
    if not allow_numeric and cleaned.isdigit():
        raise ValueError(
            f"Mot-clé purement numérique '{cleaned}' rejeté pour éviter une saisie accidentelle."
        )
    return cleaned


def validate_max_pages(max_pages: int, *, min_pages: int = 1, upper_limit: int = 15) -> int:
    """Valide le nombre de pages demandé."""
    try:
        n = int(max_pages)
    except (TypeError, ValueError) as exc:
        raise ValueError("Le nombre de pages doit être un entier valide.") from exc
    if n < min_pages or n > upper_limit:
        raise ValueError(
            f"Le nombre de pages doit être compris entre {min_pages} et {upper_limit}."
        )
    return n


def extract_asin(card, href: Optional[str] = None) -> Optional[str]:
    """Extrait et valide un ASIN (10 caractères alphanumériques majuscules)."""
    raw_attr = str(card.get("data-asin") or "").strip().upper()
    if ASIN_RE.fullmatch(raw_attr):
        return raw_attr
    if href:
        m = ASIN_URL_RE.search(href)
        if m:
            cand = m.group(1).upper()
            if ASIN_RE.fullmatch(cand):
                return cand
    return None


def _detect_currency(raw_price: str, base_host: str) -> str:
    txt = (raw_price or "").upper()
    if "MAD" in txt or "DH" in txt:
        return "MAD"
    if "€" in txt or "EUR" in txt:
        return "EUR"
    if "$" in txt or "USD" in txt:
        return "USD"
    return "EUR" if "amazon.fr" in base_host.lower() else "USD"


def _parse_price_number(raw: str) -> Optional[float]:
    """Parse un prix numérique et rejette les valeurs <= 0 (jamais 0.00 inventé)."""
    if not raw:
        return None
    cleaned = raw.replace("\u00a0", " ").replace("\u202f", " ").strip()
    m = re.search(r"(\d[\d\s.,]*)", cleaned)
    if not m:
        return None
    num = m.group(1).replace(" ", "")
    if "," in num and "." in num:
        if num.rfind(",") > num.rfind("."):
            num = num.replace(".", "").replace(",", ".")
        else:
            num = num.replace(",", "")
    elif "," in num:
        parts = num.split(",")
        if len(parts[-1]) == 2:
            num = "".join(parts[:-1]) + "." + parts[-1]
        else:
            num = "".join(parts)
    try:
        val = float(num)
    except ValueError:
        return None
    if val <= 0:
        return None
    return round(val, 2)


def _parse_rating(raw: Optional[str]) -> Optional[float]:
    if not raw:
        return None
    m = re.search(r"(\d+(?:[.,]\d+)?)\s*(?:out\s*of|sur)\s*5", raw, re.IGNORECASE)
    if not m:
        return None
    try:
        val = float(m.group(1).replace(",", "."))
    except ValueError:
        return None
    return round(val, 2) if 0.0 < val <= 5.0 else None


def _parse_reviews_count(card) -> Optional[int]:
    el = card.select_one(
        "span.a-size-base.s-underline-text, "
        "[aria-label*='ratings'], [aria-label*='évaluations'], "
        "a[href*='#customerReviews'] span"
    )
    if not el:
        return None
    txt = el.get("aria-label") or el.get_text(" ", strip=True)
    digits = re.sub(r"[^\d]", "", str(txt))
    if not digits:
        return None
    try:
        val = int(digits)
        return val if val >= 0 else None
    except ValueError:
        return None


def _detect_block_reason(html: str, soup: BeautifulSoup) -> Optional[Tuple[str, str]]:
    """Retourne (status_code_label, message) si la page est un CAPTCHA / refus / consentement."""
    lower = html.lower()
    if soup.find("form", action="/errors/validateCaptcha") or any(
        m in lower for m in CAPTCHA_MARKERS
    ):
        return ("blocked_captcha", "CAPTCHA détecté par Amazon. Arrêt sans contournement.")
    if any(m in lower for m in ACCESS_DENIED_MARKERS) and not soup.select(
        'div[data-component-type="s-search-result"]'
    ):
        return ("blocked_http", "Page de refus d'accès / WAF détectée sur Amazon.")
    if any(m in lower for m in CONSENT_MARKERS) and not soup.select(
        'div[data-component-type="s-search-result"]'
    ):
        return ("blocked_policy", "Page de consentement cookies détectée sans résultats produits.")
    return None


def parse_amazon_html(
    html: str,
    base_host: str = "https://www.amazon.com",
    scraped_at: Optional[datetime] = None,
) -> List[Dict[str, Optional[object]]]:
    """Parse le HTML d'une page de recherche Amazon et retourne des dicts normalisés."""
    soup = _make_soup(html)
    block = _detect_block_reason(html, soup)
    if block is not None:
        raise RuntimeError(block[1])

    ts_iso = (scraped_at or datetime.now(timezone.utc)).isoformat()
    is_fr = "amazon.fr" in base_host.lower()
    default_seller = "Amazon EU Sarl" if is_fr else "Amazon US"
    products: List[Dict[str, Optional[object]]] = []
    items = soup.select('div[data-component-type="s-search-result"]')

    for item in items:
        title_tag = (
            item.select_one("h2 a span")
            or item.select_one("h2 span")
            or item.select_one("a.s-line-clamp-2 span")
            or item.select_one("h2")
        )
        title = title_tag.get_text(" ", strip=True) if title_tag else None
        if not title:
            continue

        # Extraction URL corrigée : supporte <h2><a> ET <a><h2>
        link_tag = (
            item.select_one("h2 a[href]")
            or item.select_one("a.a-link-normal.s-line-clamp-2[href]")
            or item.select_one("a.a-link-normal[href*='/dp/']")
            or item.select_one("a.a-link-normal[href*='/gp/product/']")
        )
        raw_href = str(link_tag.get("href")).strip() if link_tag and link_tag.has_attr("href") else None
        asin = extract_asin(item, raw_href)

        if asin:
            product_url: Optional[str] = f"{base_host.rstrip('/')}/dp/{asin}"
        elif raw_href:
            product_url = (
                raw_href
                if raw_href.startswith("http")
                else f"{base_host.rstrip('/')}/{raw_href.lstrip('/')}"
            )
        else:
            product_url = None

        # Extraction prix et devise (rejette 0.00 / valeurs négatives)
        offscreen_el = item.select_one(".a-price .a-offscreen")
        price_val: Optional[float] = None
        currency: str = "EUR" if is_fr else "USD"
        if offscreen_el:
            raw_price = offscreen_el.get_text(" ", strip=True)
            price_val = _parse_price_number(raw_price)
            currency = _detect_currency(raw_price, base_host)
        else:
            price_whole = item.select_one("span.a-price-whole")
            price_frac = item.select_one("span.a-price-fraction")
            if price_whole:
                whole = re.sub(r"[^\d]", "", price_whole.get_text(strip=True))
                frac = re.sub(r"[^\d]", "", price_frac.get_text(strip=True)) if price_frac else "00"
                if whole:
                    price_val = _parse_price_number(f"{whole}.{frac}")
                symbol_el = item.select_one(".a-price-symbol")
                if symbol_el:
                    currency = _detect_currency(symbol_el.get_text(strip=True), base_host)

        old_price_el = item.select_one(".a-text-price .a-offscreen")
        old_price_val: Optional[float] = None
        if old_price_el and price_val is not None:
            parsed_old = _parse_price_number(old_price_el.get_text(" ", strip=True))
            if parsed_old is not None and parsed_old > price_val:
                old_price_val = parsed_old

        discount_el = item.select_one(".savingsPercentage")
        discount_val = discount_el.get_text(" ", strip=True) if discount_el else None

        rating_tag = item.select_one("span.a-icon-alt")
        rating_val = _parse_rating(rating_tag.get_text(" ", strip=True) if rating_tag else None)
        reviews_count = _parse_reviews_count(item)

        brand_el = item.select_one(".a-row .a-size-base-plus, .brand-name")
        brand = brand_el.get_text(" ", strip=True) if brand_el else None
        if brand and brand.lower() in ("non spécifiée", "sponsored", "sponsorisé"):
            brand = None

        img_el = item.select_one("img.s-image, img")
        img_url = str(img_el.get("src")).strip() if img_el and img_el.get("src") else None
        if img_url and not img_url.startswith("http"):
            img_url = None

        card_text = item.get_text(" ", strip=True).lower()
        if any(k in card_text for k in ("currently unavailable", "temporarily out of stock", "indisponible", "rupture")):
            availability = "out_of_stock"
        elif any(k in card_text for k in ("in stock", "en stock")):
            availability = "in_stock"
        else:
            availability = "unverified"

        products.append(
            {
                "platform": "amazon",
                "product_id": f"ASIN-{asin}" if asin else None,
                "asin": asin,
                "title": title,
                "brand": brand,
                "category": None,
                "current_price": price_val,
                "old_price": old_price_val,
                "discount": discount_val,
                "currency": currency,
                "rating": rating_val,
                "reviews_count": reviews_count,
                "seller": default_seller,
                "availability": availability,
                "image_url": img_url,
                "product_url": product_url,
                "scraped_at": ts_iso,
            }
        )

    return products


def scrape_amazon_search(
    query: str,
    max_pages: int = 1,
    base_host: str = "https://www.amazon.com",
    *,
    allow_numeric: bool = False,
) -> List[Dict[str, Optional[object]]]:
    """Récupère et déduplique les produits Amazon pour un mot-clé validé."""
    valid_query = validate_search_query(query, allow_numeric=allow_numeric)
    valid_pages = validate_max_pages(max_pages, upper_limit=5)
    formatted_query = quote_plus(valid_query)

    all_products: List[Dict[str, Optional[object]]] = []
    seen_asins: set[str] = set()
    seen_page_hashes: set[str] = set()

    for page in range(1, valid_pages + 1):
        url = f"{base_host.rstrip('/')}/s?k={formatted_query}&page={page}"
        logger.info("Scraping Amazon page %d/%d : %s", page, valid_pages, url)
        print(f"Scraping page {page}/{valid_pages} : {url}")

        response = requests.get(url, headers=HEADERS, timeout=15)
        if response.status_code != 200:
            logger.warning("Erreur HTTP %s sur %s", response.status_code, url)
            print(f"Erreur HTTP {response.status_code}.")
            break

        page_hash = hashlib.sha256((response.text or "").encode("utf-8", errors="ignore")).hexdigest()
        if page_hash in seen_page_hashes:
            logger.warning("Page HTML répétée détectée à la page %d — arrêt de la pagination.", page)
            break
        seen_page_hashes.add(page_hash)

        try:
            page_products = parse_amazon_html(response.text, base_host=base_host)
        except RuntimeError as err:
            logger.warning("Collecte Amazon interrompue : %s", err)
            print(str(err))
            break

        added = 0
        for prod in page_products:
            asin = prod.get("asin")
            if isinstance(asin, str) and asin:
                if asin in seen_asins:
                    continue
                seen_asins.add(asin)
            all_products.append(prod)
            added += 1

        print(f"  -> {len(page_products)} bruts, {added} nouveaux uniques.")
        if page < valid_pages:
            time.sleep(random.uniform(2, 5))

    return all_products


def save_to_csv(
    products: List[Dict[str, Optional[object]]],
    query: str,
) -> Optional[str]:
    """Sauvegarde les produits dans un CSV au schéma normalisé."""
    if not products:
        return None
    slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", query.lower()).strip("_") or "search"
    output_file = f"amazon_{slug}.csv"
    df = pd.DataFrame(products)
    for col in CSV_COLUMNS:
        if col not in df.columns:
            df[col] = None
    df = df[CSV_COLUMNS]
    df.to_csv(output_file, index=False, encoding="utf-8-sig")
    return output_file


class AmazonScraper(BaseScraper):
    """
    Collecteur Amazon intégré basé sur le scraper autonome (`requests` + `BeautifulSoup`).
    - Extrait et valide les ASINs (10 caractères alphanumériques).
    - Déduplique les produits et détecte les pages HTML répétées.
    - Rejette les prix absents ou <= 0 (jamais de 0.00 fabriqué).
    - Conserve la séparation stricte par devise (EUR pour amazon.fr, USD pour amazon.com).
    - S'arrête proprement sur HTTP 403 / 429 / 503, CAPTCHA ou page d'accès refusé.
    """

    source_name = "amazon"
    allowed_domains = ("amazon.fr", "amazon.com", "webservices.amazon.fr")
    DEFAULT_TARGET_URL = "https://www.amazon.com/s?k=laptop"
    REQUEST_TIMEOUT_SECONDS = 15
    DEFAULT_HEADERS: Dict[str, str] = HEADERS

    def parse_html(self, html: str, website_url: str = "https://www.amazon.fr") -> List[ScrapedProduct]:
        """Parse une page de recherche ou une fiche produit (/dp/ASIN) Amazon."""
        soup = _make_soup(html)
        items: List[ScrapedProduct] = []

        # 1) Page de résultats de recherche (utilise le parseur autonome amélioré)
        if soup.select('div[data-component-type="s-search-result"]'):
            raw_rows = parse_amazon_html(html, base_host=website_url)
            for row in raw_rows:
                price = row.get("current_price")
                if not isinstance(price, (int, float)) or price <= 0:
                    continue
                asin = row.get("asin") if isinstance(row.get("asin"), str) else None
                title = str(row.get("title") or "").strip()
                if not title:
                    continue
                model_ref = (
                    f"ASIN-{asin}"
                    if asin
                    else f"AMZ-{re.sub(r'[^A-Z0-9]+', '', title.upper())[:12]}"
                )
                candidate = ScrapedProduct(
                    name=title,
                    brand=str(row.get("brand") or "Non spécifiée"),
                    model_ref=model_ref,
                    external_id=asin,
                    category="Non spécifiée",
                    price=float(price),
                    old_price=float(row["old_price"]) if isinstance(row.get("old_price"), (int, float)) else None,
                    discount=str(row["discount"]) if row.get("discount") else None,
                    currency=str(row.get("currency") or ("EUR" if "amazon.fr" in website_url else "USD")),
                    rating=float(row["rating"]) if isinstance(row.get("rating"), (int, float)) else None,
                    reviews_count=int(row["reviews_count"]) if isinstance(row.get("reviews_count"), int) else None,
                    seller_name=str(row.get("seller") or ("Amazon EU Sarl" if "amazon.fr" in website_url else "Amazon US")),
                    platform="Amazon",
                    website_url=website_url,
                    source_url=str(row.get("product_url")) if row.get("product_url") else None,
                    availability=str(row.get("availability") or "unverified"),
                    image_url=str(row.get("image_url")) if row.get("image_url") else None,
                )
                validated = self.validate_product(candidate)
                if validated:
                    items.append(validated)
            return self.deduplicate_products(items)

        # 2) Fallback cartes génériques [data-asin] (fixtures HTML historiques)
        for card in soup.select("[data-asin]"):
            asin = extract_asin(card)
            if not asin:
                continue
            title_el = card.select_one("h2, .a-text-normal")
            price_el = card.select_one(".a-price .a-offscreen, .a-price-whole")
            brand_el = card.select_one(".a-row .a-size-base-plus, .brand-name")
            img_el = card.select_one("img")
            if not title_el or not price_el:
                continue
            raw_price = price_el.get_text(" ", strip=True)
            price = _parse_price_number(raw_price)
            if price is None:
                continue
            link_el = card.select_one("a[href]")
            raw_href = str(link_el.get("href")).strip() if link_el and link_el.has_attr("href") else ""
            product_url = (
                f"{website_url.rstrip('/')}/{raw_href.lstrip('/')}"
                if raw_href and not raw_href.startswith("http")
                else (raw_href or f"{website_url.rstrip('/')}/dp/{asin}")
            )
            old_price_el = card.select_one(".a-text-price .a-offscreen")
            old_price: Optional[float] = None
            if old_price_el:
                parsed_old = _parse_price_number(old_price_el.get_text(" ", strip=True))
                if parsed_old is not None and parsed_old > price:
                    old_price = parsed_old
            discount_el = card.select_one(".savingsPercentage")
            discount_val = discount_el.get_text(" ", strip=True) if discount_el else None

            candidate = ScrapedProduct(
                name=title_el.get_text(" ", strip=True),
                brand=brand_el.get_text(" ", strip=True) if brand_el else "Non spécifiée",
                model_ref=f"ASIN-{asin}",
                external_id=asin,
                category="Non spécifiée",
                price=price,
                old_price=old_price,
                discount=discount_val,
                currency=_detect_currency(raw_price, website_url),
                rating=_parse_rating(card.select_one(".a-icon-alt").get_text(" ", strip=True)) if card.select_one(".a-icon-alt") else None,
                reviews_count=_parse_reviews_count(card),
                seller_name="Amazon EU Sarl" if "amazon.fr" in website_url else "Amazon US",
                platform="Amazon",
                website_url=website_url,
                source_url=product_url,
                availability="unverified",
                image_url=str(img_el.get("src")) if img_el and img_el.get("src") else None,
            )
            validated = self.validate_product(candidate)
            if validated:
                items.append(validated)

        if items:
            return self.deduplicate_products(items)

        # 3) Fiche produit individuelle (/dp/ASIN)
        title_el = soup.select_one("#productTitle")
        price_el = soup.select_one(
            "#corePriceDisplay_desktop_feature_div .a-price .a-offscreen, "
            "#corePrice_feature_div .a-price .a-offscreen, "
            "#priceblock_ourprice, #priceblock_dealprice, "
            "#tp_price_block_total_price_ww .a-offscreen, .apexPriceToPay .a-offscreen"
        )
        if title_el and price_el:
            raw_price_text = price_el.get_text(" ", strip=True)
            price = _parse_price_number(raw_price_text)
            if price is not None:
                canonical_el = soup.select_one('link[rel="canonical"], meta[property="og:url"]')
                canonical_raw = (
                    str(canonical_el.get("href") or canonical_el.get("content") or "").strip()
                    if canonical_el
                    else ""
                )
                asin_el = soup.select_one('input#ASIN, input[name="ASIN"]')
                asin_raw = str(asin_el.get("value") or "").strip().upper() if asin_el else ""
                asin = asin_raw if ASIN_RE.fullmatch(asin_raw) else None
                if not asin and canonical_raw:
                    m_asin = ASIN_URL_RE.search(canonical_raw)
                    if m_asin:
                        asin = m_asin.group(1).upper()
                effective_base = (
                    "https://www.amazon.com"
                    if "amazon.com" in canonical_raw.lower()
                    else website_url
                )
                product_url = canonical_raw or (f"{effective_base.rstrip('/')}/dp/{asin}" if asin else None)
                brand_el = soup.select_one("#bylineInfo, #brand")
                raw_brand = brand_el.get_text(" ", strip=True) if brand_el else ""
                brand = re.sub(
                    r"^(?:Marque\s*:\s*|Brand\s*:\s*|Visiter la boutique\s*|Visit the\s*)",
                    "",
                    raw_brand,
                    flags=re.IGNORECASE,
                )
                brand = re.sub(r"\s*Store$", "", brand, flags=re.IGNORECASE).strip()
                img_el = soup.select_one("#landingImage, #imgBlkFront")
                img_url = None
                if img_el:
                    cand_img = str(img_el.get("data-old-hires") or img_el.get("src") or "").strip()
                    if cand_img.startswith("http"):
                        img_url = cand_img
                currency = _detect_currency(raw_price_text, effective_base)
                avail_el = soup.select_one("#availability")
                avail_raw = avail_el.get_text(" ", strip=True).lower() if avail_el else ""
                availability = (
                    "in_stock"
                    if ("in stock" in avail_raw or "en stock" in avail_raw)
                    else ("out_of_stock" if ("unavailable" in avail_raw or "rupture" in avail_raw or "indisponible" in avail_raw) else "unverified")
                )
                model_ref = f"ASIN-{asin}" if asin else f"AMZ-{re.sub(r'[^A-Z0-9]+', '', title_el.get_text(strip=True).upper())[:12]}"
                candidate = ScrapedProduct(
                    name=title_el.get_text(" ", strip=True),
                    brand=brand or "Non spécifiée",
                    model_ref=model_ref,
                    external_id=asin,
                    category="Non spécifiée",
                    price=price,
                    currency=currency,
                    seller_name="Amazon US" if "amazon.com" in effective_base.lower() else "Amazon EU Sarl",
                    platform="Amazon",
                    website_url=effective_base,
                    source_url=product_url,
                    availability=availability,
                    image_url=img_url,
                )
                validated = self.validate_product(candidate)
                if validated:
                    items.append(validated)

        return self.deduplicate_products(items)

    def scrape(
        self,
        target_url: Optional[str] = None,
        max_pages: int = 1,
    ) -> ScrapeResult:
        url = target_url or self.DEFAULT_TARGET_URL
        parsed = urlparse(url)
        marketplace = resolve_amazon_marketplace(url)
        base_host = marketplace["base_url"]
        marketplace_id = marketplace["id"]
        seller_name = marketplace["seller_name"]
        default_currency = marketplace["currency"]

        query_params = parse_qs(parsed.query)
        raw_query = (query_params.get("k") or ["laptop"])[0].replace("+", " ")

        try:
            query = validate_search_query(raw_query)
            pages_limit = validate_max_pages(max_pages, upper_limit=15)
        except ValueError as exc:
            return ScrapeResult(
                source=self.source_name,
                status="error",
                products=[],
                errors=[str(exc)],
                pages_visited=0,
            )

        valid_products: List[ScrapedProduct] = []
        seen_asins: set[str] = set()
        seen_page_hashes: set[str] = set()
        errors: List[str] = []
        rejection_reasons: List[str] = []
        examined_count = 0
        rejected_count = 0
        duplicates_count = 0
        pages_visited = 0
        last_http_status: Optional[int] = None

        for page in range(1, pages_limit + 1):
            page_url = build_amazon_search_url(marketplace_id, query, page=page)
            try:
                response = requests.get(
                    page_url,
                    headers=self.DEFAULT_HEADERS,
                    timeout=self.REQUEST_TIMEOUT_SECONDS,
                )
                pages_visited += 1
                last_http_status = response.status_code

                if response.status_code == 202:
                    msg = (
                        f"HTTP 202 sur {marketplace_id} ({page_url}) : requête non acceptée pour "
                        "l'extraction normale (vérification / AWS WAF). 0 produit extrait. "
                        "Alternative autorisée : import local (.html, .json, .csv) ou sélectionner Amazon.com (USD)."
                    )
                    logger.warning(msg)
                    return ScrapeResult(
                        source=self.source_name,
                        status="blocked_http",
                        products=valid_products,
                        errors=errors + [msg],
                        pages_visited=pages_visited,
                        examined_count=examined_count,
                        rejected_count=rejected_count + duplicates_count,
                        rejection_reasons=rejection_reasons,
                        http_status=202,
                    )

                if response.status_code == 429:
                    msg = (
                        f"HTTP 429 (rate limit) sur {marketplace_id} ({page_url}) : collecte Amazon arrêtée. "
                        "Réessayez plus tard ou utilisez l'import local (.html, .json, .csv)."
                    )
                    logger.warning(msg)
                    return ScrapeResult(
                        source=self.source_name,
                        status="rate_limited",
                        products=valid_products,
                        errors=errors + [msg],
                        pages_visited=pages_visited,
                        examined_count=examined_count,
                        rejected_count=rejected_count + duplicates_count,
                        rejection_reasons=rejection_reasons,
                        http_status=429,
                    )

                if response.status_code == 403:
                    msg = (
                        f"HTTP 403 (accès refusé) sur {marketplace_id} ({page_url}). "
                        "Alternative autorisée : import local (.html, .json, .csv)."
                    )
                    logger.warning(msg)
                    return ScrapeResult(
                        source=self.source_name,
                        status="blocked_http",
                        products=valid_products,
                        errors=errors + [msg],
                        pages_visited=pages_visited,
                        examined_count=examined_count,
                        rejected_count=rejected_count + duplicates_count,
                        rejection_reasons=rejection_reasons,
                        http_status=403,
                    )

                if response.status_code == 503:
                    msg = (
                        f"HTTP 503 (indisponibilité temporaire / restriction AWS WAF) sur {marketplace_id} ({page_url}). "
                        "Alternative autorisée : import local (.html, .json, .csv) ou sélectionner Amazon.com (USD)."
                    )
                    logger.warning(msg)
                    return ScrapeResult(
                        source=self.source_name,
                        status="blocked_http",
                        products=valid_products,
                        errors=errors + [msg],
                        pages_visited=pages_visited,
                        examined_count=examined_count,
                        rejected_count=rejected_count + duplicates_count,
                        rejection_reasons=rejection_reasons,
                        http_status=503,
                    )

                if response.status_code != 200:
                    msg = f"Erreur HTTP {response.status_code} sur {marketplace_id} ({page_url})."
                    logger.warning(msg)
                    return ScrapeResult(
                        source=self.source_name,
                        status="error",
                        products=valid_products,
                        errors=errors + [msg],
                        pages_visited=pages_visited,
                        examined_count=examined_count,
                        rejected_count=rejected_count + duplicates_count,
                        rejection_reasons=rejection_reasons,
                        http_status=response.status_code,
                    )

                html = response.text or ""
                soup = _make_soup(html)
                block = _detect_block_reason(html, soup)
                if block is not None:
                    block_status, block_msg = block
                    logger.warning(block_msg)
                    return ScrapeResult(
                        source=self.source_name,
                        status=block_status,
                        products=valid_products,
                        errors=errors + [block_msg],
                        pages_visited=pages_visited,
                        examined_count=examined_count,
                        rejected_count=rejected_count + duplicates_count,
                        rejection_reasons=rejection_reasons,
                        http_status=response.status_code,
                    )

                page_hash = hashlib.sha256(html.encode("utf-8", errors="ignore")).hexdigest()
                if page_hash in seen_page_hashes:
                    msg = f"Page HTML répétée détectée (page {page}) — arrêt de la pagination."
                    logger.warning(msg)
                    errors.append(msg)
                    break
                seen_page_hashes.add(page_hash)

                rows = parse_amazon_html(html, base_host=base_host)
                examined_count += len(rows)

                for row in rows:
                    asin = row.get("asin") if isinstance(row.get("asin"), str) else None
                    price = row.get("current_price")
                    title = str(row.get("title") or "").strip()

                    if not title:
                        rejected_count += 1
                        rejection_reasons.append("missing_title")
                        continue
                    if not isinstance(price, (int, float)) or price <= 0:
                        rejected_count += 1
                        rejection_reasons.append("missing_or_invalid_price")
                        continue
                    if asin and asin in seen_asins:
                        duplicates_count += 1
                        rejection_reasons.append(f"duplicate_asin:{asin}")
                        continue

                    if asin:
                        seen_asins.add(asin)

                    model_ref = (
                        f"ASIN-{asin}"
                        if asin
                        else f"AMZ-{re.sub(r'[^A-Z0-9]+', '', title.upper())[:12]}"
                    )
                    candidate = ScrapedProduct(
                        name=title,
                        brand=str(row.get("brand") or "Non spécifiée"),
                        model_ref=model_ref,
                        external_id=asin,
                        category="Non spécifiée",
                        price=float(price),
                        currency=str(row.get("currency") or default_currency),
                        rating=float(row["rating"]) if isinstance(row.get("rating"), (int, float)) else None,
                        reviews_count=int(row["reviews_count"]) if isinstance(row.get("reviews_count"), int) else None,
                        seller_name=str(row.get("seller") or seller_name),
                        platform="Amazon",
                        website_url=base_host,
                        source_url=str(row.get("product_url")) if row.get("product_url") else None,
                        availability=str(row.get("availability") or "unverified"),
                        image_url=str(row.get("image_url")) if row.get("image_url") else None,
                    )
                    validated = self.validate_product(candidate)
                    if validated:
                        valid_products.append(validated)
                    else:
                        rejected_count += 1
                        rejection_reasons.append("validation_failed")

                if page < pages_limit:
                    time.sleep(random.uniform(2, 5))

            except requests.Timeout as exc:
                msg = f"Timeout réseau Amazon sur {page_url} : {exc}"
                logger.warning(msg)
                errors.append(msg)
                break
            except Exception as exc:
                msg = f"Erreur réseau/parsing Amazon sur {page_url} : {exc}"
                logger.warning(msg)
                errors.append(msg)
                break

        if not valid_products:
            return ScrapeResult(
                source=self.source_name,
                status="source_unavailable" if errors else "empty",
                products=[],
                errors=errors or ["Aucun produit Amazon valide récupéré."],
                pages_visited=pages_visited,
                examined_count=examined_count,
                rejected_count=rejected_count + duplicates_count,
                rejection_reasons=rejection_reasons,
                http_status=last_http_status,
            )

        logger.info(
            "Amazon scraping terminé : %d examinés, %d valides, %d ASINs uniques, %d doublons, %d rejetés.",
            examined_count,
            len(valid_products),
            len(seen_asins),
            duplicates_count,
            rejected_count,
        )
        return ScrapeResult(
            source=self.source_name,
            status="success" if not errors else "partial_success",
            products=valid_products,
            errors=errors,
            pages_visited=pages_visited,
            examined_count=examined_count,
            rejected_count=rejected_count + duplicates_count,
            rejection_reasons=rejection_reasons,
            http_status=last_http_status,
        )


if __name__ == "__main__":
    recherche = input("Quel produit voulez-vous chercher sur Amazon ? : ").strip()
    try:
        recherche = validate_search_query(recherche)
    except ValueError as err:
        conf = input(f"Attention : {err} Continuer quand même ? (o/N) : ").strip().lower()
        if conf != "o":
            raise SystemExit(1)
    pages_raw = input("Combien de pages voulez-vous scraper ? (1-5, défaut 1) : ").strip() or "1"
    pages = validate_max_pages(int(pages_raw), upper_limit=5)
    data = scrape_amazon_search(recherche, max_pages=pages, allow_numeric=True)
    fichier = save_to_csv(data, recherche)
    if fichier:
        print(f"\nTerminé ! {len(data)} produits uniques sauvegardés dans '{fichier}'.")
    else:
        print("\nAucun produit récupéré.")
