from __future__ import annotations

import argparse
import json
import random
import re
import sys
import threading
import time
from pathlib import Path
from typing import Callable, Dict, List, Optional
from urllib.parse import quote_plus, urljoin, urlparse

import pandas as pd
from bs4 import BeautifulSoup
from selenium import webdriver
from selenium.webdriver.edge.options import Options

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = PROJECT_ROOT / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)

MARKETPLACES = {
    "fr": ("https://www.amazon.fr", "EUR", "fr-FR"),
    "com": ("https://www.amazon.com", "USD", "en-US"),
}
BASE_URL = MARKETPLACES["fr"][0]
ASIN_RE = re.compile(r"^[A-Z0-9]{10}$")


def _make_soup(html: str) -> BeautifulSoup:
    try:
        return BeautifulSoup(html, "lxml")
    except Exception:
        return BeautifulSoup(html, "html.parser")


def create_driver(lang: str = "fr-FR") -> webdriver.Edge:
    options = Options()
    options.add_argument(f"--lang={lang}")
    options.add_argument("--window-size=1366,768")
    return webdriver.Edge(options=options)


def clean_price(price_text: Optional[str]) -> Optional[float]:
    if not price_text:
        return None
    cleaned = (
        price_text.replace("\xa0", " ")
        .replace("\u202f", " ")
        .replace("€", "")
        .replace("$", "")
        .strip()
    )
    match = re.search(r"(\d[\d\s.,]*)", cleaned)
    if not match:
        return None
    token = match.group(1).replace(" ", "")
    if "," in token and "." in token:
        if token.rfind(",") > token.rfind("."):
            token = token.replace(".", "").replace(",", ".")
        else:
            token = token.replace(",", "")
    elif "," in token:
        parts = token.split(",")
        if len(parts[-1]) == 2 and all(p.isdigit() for p in parts):
            token = "".join(parts[:-1]) + "." + parts[-1]
        else:
            token = "".join(parts)
    try:
        val = float(token)
    except ValueError:
        return None
    return round(val, 2) if val > 0 else None


def parse_search_results(
    html: str,
    base_url: str = BASE_URL,
    currency: str = "EUR",
) -> List[Dict]:
    soup = _make_soup(html)
    cards = soup.select('div[data-component-type="s-search-result"]')
    products: List[Dict] = []
    allowed_host = (urlparse(base_url).netloc or "").lower().removeprefix("www.")

    for card in cards:
        asin = str(card.get("data-asin") or "").strip().upper()
        if not asin or not ASIN_RE.fullmatch(asin):
            continue

        title_el = (
            card.select_one("h2 a span")
            or card.select_one("a.a-link-normal.s-line-clamp-2 span")
            or card.select_one("h2 span")
        )
        title = title_el.get_text(" ", strip=True) if title_el else None

        link_el = (
            card.select_one("h2 a[href]")
            or card.select_one("a.a-link-normal.s-line-clamp-2[href]")
            or card.select_one("a.a-link-normal.s-no-outline[href]")
            or card.select_one("a.a-link-normal[href*='/dp/']")
        )
        href = str(link_el.get("href")).strip() if link_el and link_el.has_attr("href") else ""
        url: Optional[str] = None
        if href:
            joined = urljoin(base_url, href.split("?")[0])
            parsed = urlparse(joined)
            if parsed.scheme in ("http", "https") and allowed_host in (parsed.netloc or "").lower():
                url = joined

        price_raw: Optional[str] = None
        for span_price in card.select("span.a-price"):
            classes = span_price.get("class") or []
            if "a-text-price" in classes:
                continue
            offscreen = span_price.select_one("span.a-offscreen")
            if offscreen:
                price_raw = offscreen.get_text(" ", strip=True)
                break
        price = clean_price(price_raw)

        rating_el = card.select_one("span.a-icon-alt")
        rating_raw = rating_el.get_text(" ", strip=True) if rating_el else None
        rating: Optional[float] = None
        if rating_raw:
            m = re.search(r"(\d+[.,]\d+)", rating_raw)
            if m:
                cand = float(m.group(1).replace(",", "."))
                if 0.0 < cand <= 5.0:
                    rating = round(cand, 2)

        reviews_el = card.select_one("span.a-size-base.s-underline-text")
        reviews_raw = reviews_el.get_text(strip=True) if reviews_el else None
        reviews_count: Optional[int] = None
        if reviews_raw:
            digits = re.sub(r"\D", "", reviews_raw)
            reviews_count = int(digits) if digits else None

        img_el = card.select_one("img.s-image")
        image_url = str(img_el.get("src")).strip() if img_el and img_el.get("src") else None

        if title:
            products.append(
                {
                    "asin": asin,
                    "title": title,
                    "price": price,
                    "price_eur": price if currency == "EUR" else None,
                    "currency": currency,
                    "price_raw": price_raw,
                    "rating": rating,
                    "reviews_count": reviews_count,
                    "url": url,
                    "image_url": image_url,
                }
            )

    return products


def _save_outputs(products: List[Dict], csv_path: Path, json_path: Path) -> None:
    df = pd.DataFrame(products)
    df.to_csv(csv_path, index=False, encoding="utf-8-sig")
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(products, f, ensure_ascii=False, indent=2)


def scrape_amazon(
    query: str,
    marketplace: str = "fr",
    start_page: int = 1,
    max_pages: int = 2,
    output_prefix: str = "amazon_produits_15pages",
    *,
    stop_event: Optional[threading.Event] = None,
    progress_callback: Optional[Callable[[Dict], None]] = None,
    non_interactive: bool = True,
) -> pd.DataFrame:
    cleaned_query = (query or "").strip()
    if len(cleaned_query) < 2:
        raise ValueError("Le mot-clé de recherche doit contenir au moins 2 caractères.")
    base_url, currency, lang = MARKETPLACES.get(marketplace.lower(), MARKETPLACES["fr"])
    start_p = max(1, min(15, int(start_page)))
    end_p = max(start_p, min(15, int(max_pages)))

    csv_path = DATA_DIR / f"{output_prefix}.csv"
    json_path = DATA_DIR / f"{output_prefix}.json"

    all_products: List[Dict] = []
    seen_asins: set[str] = set()

    if start_p > 1 and json_path.exists():
        with open(json_path, "r", encoding="utf-8") as f:
            all_products = json.load(f)
        seen_asins = {p["asin"] for p in all_products if "asin" in p}
        print(f"Reprise avec {len(all_products)} produits déjà enregistrés.", flush=True)

    driver = create_driver(lang=lang)
    try:
        for page in range(start_p, end_p + 1):
            if stop_event and stop_event.is_set():
                if progress_callback:
                    progress_callback(
                        {
                            "status": "stopped",
                            "current_page": page,
                            "total_pages": end_p,
                            "products_count": len(all_products),
                            "message": "Collecte arrêtée par l'utilisateur.",
                        }
                    )
                break

            url = f"{base_url}/s?k={quote_plus(cleaned_query)}&page={page}"
            print(f"[Page {page}/{end_p}] Chargement : {url}", flush=True)
            try:
                driver.get(url)
            except Exception as exc:
                print(f"Erreur connexion page {page} : {exc}", flush=True)
                if progress_callback:
                    progress_callback(
                        {
                            "status": "partial" if all_products else "failed",
                            "current_page": page,
                            "total_pages": end_p,
                            "products_count": len(all_products),
                            "error": str(exc),
                        }
                    )
                break

            time.sleep(random.uniform(3.5, 6.0))
            html = driver.page_source

            if "validateCaptcha" in html or "Robot Check" in html:
                if non_interactive or not sys.stdin.isatty():
                    msg = f"CAPTCHA détecté à la page {page}. Arrêt propre."
                    print(msg, flush=True)
                    if progress_callback:
                        progress_callback(
                            {
                                "status": "blocked",
                                "current_page": page,
                                "total_pages": end_p,
                                "products_count": len(all_products),
                                "error": msg,
                            }
                        )
                    break
                input("CAPTCHA détecté ! Résolvez-le dans Edge puis appuyez sur Entrée...")
                html = driver.page_source

            page_products = parse_search_results(html, base_url=base_url, currency=currency)
            if not page_products:
                print(f"Aucun produit trouvé à la page {page}.", flush=True)
                if progress_callback:
                    progress_callback(
                        {
                            "status": "completed" if all_products else "failed",
                            "current_page": page,
                            "total_pages": end_p,
                            "products_count": len(all_products),
                            "error": None if all_products else f"Aucun produit trouvé à la page {page}.",
                        }
                    )
                break

            nouveaux = 0
            for prod in page_products:
                if prod["asin"] not in seen_asins:
                    seen_asins.add(prod["asin"])
                    all_products.append(prod)
                    nouveaux += 1

            print(f"  -> {nouveaux} nouveaux produits (total unique : {len(all_products)})", flush=True)
            _save_outputs(all_products, csv_path, json_path)

            if progress_callback:
                progress_callback(
                    {
                        "status": "running",
                        "current_page": page,
                        "total_pages": end_p,
                        "products_count": len(all_products),
                        "products": list(all_products),
                    }
                )

            if page < end_p:
                time.sleep(random.uniform(3.0, 6.0))
    finally:
        driver.quit()

    return pd.DataFrame(all_products)


def scrape_amazon_15_pages(
    query: str,
    start_page: int = 1,
    max_pages: int = 6,
    output_prefix: str = "amazon_produits_15pages",
    *,
    marketplace: str = "fr",
    stop_event: Optional[threading.Event] = None,
    progress_callback: Optional[Callable[[Dict], None]] = None,
    interactive_captcha: bool = False,
) -> pd.DataFrame:
    return scrape_amazon(
        query=query,
        marketplace=marketplace,
        start_page=start_page,
        max_pages=max_pages,
        output_prefix=output_prefix,
        stop_event=stop_event,
        progress_callback=progress_callback,
        non_interactive=not interactive_captcha,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Scraper Amazon Selenium Edge (FR / COM)")
    parser.add_argument("--query", "-q", type=str, default="laptop")
    parser.add_argument("--marketplace", "-m", choices=["fr", "com"], default="fr")
    parser.add_argument("--start-page", "-s", type=int, default=1)
    parser.add_argument("--pages", "-p", type=int, default=2)
    parser.add_argument("--output", "-o", type=str, default="amazon_produits_15pages")
    args = parser.parse_args()

    df = scrape_amazon(
        query=args.query,
        marketplace=args.marketplace,
        start_page=args.start_page,
        max_pages=args.pages,
        output_prefix=args.output,
        non_interactive=True,
    )
    print(f"DONE: {len(df)} produits enregistrés dans data\\{args.output}.json et .csv", flush=True)
