import pytest

from app.scrapers import (
    AmazonScraper,
    JumiaScraper,
)


def test_amazon_scraper_stops_on_http_403_and_captcha(monkeypatch):
    from types import SimpleNamespace
    from app.scrapers import amazon_scraper

    monkeypatch.setattr(
        amazon_scraper.requests,
        "get",
        lambda *args, **kwargs: SimpleNamespace(status_code=403, text="Forbidden"),
    )
    scraper = AmazonScraper()
    res_403 = scraper.scrape()
    assert res_403.status == "blocked_http"
    assert res_403.products == []
    assert len(res_403.errors) == 1

    monkeypatch.setattr(
        amazon_scraper.requests,
        "get",
        lambda *args, **kwargs: SimpleNamespace(
            status_code=200,
            text="<html>Type the characters you see in this image</html>",
        ),
    )
    res_captcha = scraper.scrape()
    assert res_captcha.status == "blocked_captcha"
    assert res_captcha.products == []
    assert len(res_captcha.errors) == 1

    monkeypatch.setattr(
        amazon_scraper.requests,
        "get",
        lambda *args, **kwargs: SimpleNamespace(status_code=429, text="Too Many Requests"),
    )
    res_429 = scraper.scrape()
    assert res_429.status == "rate_limited"
    assert res_429.http_status == 429

    monkeypatch.setattr(
        amazon_scraper.requests,
        "get",
        lambda *args, **kwargs: SimpleNamespace(status_code=503, text="Service Unavailable"),
    )
    res_503 = scraper.scrape()
    assert res_503.status == "blocked_http"
    assert res_503.http_status == 503


def test_amazon_validation_dedup_and_search_parsing(monkeypatch):
    from types import SimpleNamespace
    from app.scrapers import amazon_scraper
    from app.scrapers.amazon_scraper import (
        parse_amazon_html,
        validate_max_pages,
        validate_search_query,
    )

    with pytest.raises(ValueError):
        validate_search_query("")
    with pytest.raises(ValueError):
        validate_search_query("5")
    with pytest.raises(ValueError):
        validate_max_pages(0)
    with pytest.raises(ValueError):
        validate_max_pages(10)
    assert validate_search_query("  pc   portable  ") == "pc portable"

    search_html = """
    <div data-component-type="s-search-result" data-asin="B0TEST0001">
      <a class="a-link-normal s-line-clamp-2" href="/dp/B0TEST0001/ref=sr_1_1?qid=123">
        <h2><span>Dell XPS 15 Laptop</span></h2>
      </a>
      <span class="a-price"><span class="a-offscreen">$1,299.99</span></span>
      <span class="a-icon-alt">4.5 out of 5 stars</span>
      <span class="a-size-base s-underline-text">1,240</span>
      <img class="s-image" src="https://m.media-amazon.com/images/I/test.jpg" />
    </div>
    <div data-component-type="s-search-result" data-asin="B0TEST0001">
      <h2><span>Dell XPS 15 Laptop Duplicate</span></h2>
      <span class="a-price"><span class="a-offscreen">$1,299.99</span></span>
    </div>
    <div data-component-type="s-search-result" data-asin="B0ZERO0002">
      <h2><span>Free Zero Price Item</span></h2>
      <span class="a-price"><span class="a-offscreen">$0.00</span></span>
    </div>
    """
    rows = parse_amazon_html(search_html, base_host="https://www.amazon.com")
    assert len(rows) == 3
    assert rows[0]["asin"] == "B0TEST0001"
    assert rows[0]["product_url"] == "https://www.amazon.com/dp/B0TEST0001"
    assert rows[0]["current_price"] == 1299.99
    assert rows[0]["currency"] == "USD"
    assert rows[0]["rating"] == 4.5
    assert rows[0]["reviews_count"] == 1240
    assert rows[2]["current_price"] is None

    monkeypatch.setattr(
        amazon_scraper.requests,
        "get",
        lambda *args, **kwargs: SimpleNamespace(status_code=200, text=search_html),
    )
    scraper = AmazonScraper()
    res = scraper.scrape(target_url="https://www.amazon.com/s?k=dell+xps", max_pages=1)
    assert res.status == "success"
    assert len(res.products) == 1
    assert res.products[0].external_id == "B0TEST0001"
    assert res.examined_count == 3
    assert res.rejected_count == 2


def test_amazon_marketplaces_http_202_empty_and_csv_export(monkeypatch, tmp_path):
    from types import SimpleNamespace
    import pandas as pd
    from app.scrapers import amazon_scraper
    from app.scrapers.amazon_scraper import (
        AMAZON_MARKETPLACES,
        CSV_COLUMNS,
        build_amazon_search_url,
        resolve_amazon_marketplace,
        save_to_csv,
    )

    assert AMAZON_MARKETPLACES["amazon.com"]["currency"] == "USD"
    assert AMAZON_MARKETPLACES["amazon.com"]["country"] == "US"
    assert AMAZON_MARKETPLACES["amazon.fr"]["currency"] == "EUR"
    assert AMAZON_MARKETPLACES["amazon.fr"]["country"] == "FR"
    assert resolve_amazon_marketplace("https://www.amazon.fr/s?k=laptop")["currency"] == "EUR"
    assert resolve_amazon_marketplace("https://www.amazon.com/s?k=laptop")["currency"] == "USD"
    assert build_amazon_search_url("amazon.fr", "pc portable", 2) == (
        "https://www.amazon.fr/s?k=pc+portable&page=2"
    )
    assert build_amazon_search_url("amazon.com", "laptop", 1) == (
        "https://www.amazon.com/s?k=laptop&page=1"
    )

    scraper = AmazonScraper()

    # Amazon.fr HTTP 202 (AWS WAF / non-accepted for normal extraction)
    monkeypatch.setattr(
        amazon_scraper.requests,
        "get",
        lambda *args, **kwargs: SimpleNamespace(status_code=202, text="<html>challenge</html>"),
    )
    res_202 = scraper.scrape(target_url="https://www.amazon.fr/s?k=laptop", max_pages=1)
    assert res_202.status == "blocked_http"
    assert res_202.http_status == 202
    assert res_202.products == []
    assert "amazon.fr" in res_202.errors[0]

    # Amazon.fr HTTP 503
    monkeypatch.setattr(
        amazon_scraper.requests,
        "get",
        lambda *args, **kwargs: SimpleNamespace(status_code=503, text="Service Unavailable"),
    )
    res_503_fr = scraper.scrape(target_url="https://www.amazon.fr/s?k=laptop", max_pages=1)
    assert res_503_fr.status == "blocked_http"
    assert res_503_fr.http_status == 503
    assert res_503_fr.products == []

    # Empty HTTP 200 -> never report success with 0 products
    monkeypatch.setattr(
        amazon_scraper.requests,
        "get",
        lambda *args, **kwargs: SimpleNamespace(status_code=200, text="<html><body></body></html>"),
    )
    res_empty = scraper.scrape(target_url="https://www.amazon.com/s?k=laptop", max_pages=1)
    assert res_empty.status == "empty"
    assert res_empty.products == []

    # CSV export schema check
    monkeypatch.chdir(tmp_path)
    out = save_to_csv(
        [
            {
                "platform": "amazon",
                "asin": "B0TEST0001",
                "title": "Test Laptop",
                "current_price": 899.99,
                "currency": "USD",
            }
        ],
        "laptop",
    )
    assert out == "amazon_laptop.csv"
    df = pd.read_csv(tmp_path / out)
    assert list(df.columns) == CSV_COLUMNS
    assert df.loc[0, "currency"] == "USD"


def test_amazon_html_parser_bs4():
    html = """
    <div data-asin="B09XS7JWHH">
      <h2>Sony WH-1000XM5 Casque Sans Fil</h2>
      <span class="a-price"><span class="a-offscreen">329,99 €</span></span>
    </div>
    """
    scraper = AmazonScraper()
    items = scraper.parse_html(html)
    assert len(items) == 1
    assert items[0].model_ref == "ASIN-B09XS7JWHH"
    assert items[0].price == 329.99


def test_amazon_dp_detail_page_html_parser_bs4():
    html = """
    <html>
      <head><link rel="canonical" href="https://www.amazon.com/dp/B0D1XD1ZV3" /></head>
      <body>
        <input id="ASIN" value="B0D1XD1ZV3" />
        <span id="productTitle">Apple AirPods Pro 2</span>
        <a id="bylineInfo">Visit the Apple Store</a>
        <div id="corePriceDisplay_desktop_feature_div">
          <span class="a-price"><span class="a-offscreen">$189.99</span></span>
        </div>
        <div id="availability"><span>In Stock</span></div>
      </body>
    </html>
    """
    scraper = AmazonScraper()
    items = scraper.parse_html(html)
    assert len(items) == 1
    assert items[0].model_ref == "ASIN-B0D1XD1ZV3"
    assert items[0].brand == "Apple"
    assert items[0].price == 189.99
    assert items[0].currency == "USD"
    assert items[0].availability == "in_stock"


def test_jumia_catalog_and_reviews_parser_and_ssrf_guard():
    html = """
    <article class="prd" data-id="JUM9981">
      <a class="core" href="/produit-test.html" data-gtm-brand="Samsung" data-gtm-category="Smartphones/Android">
        <h3 class="name">Samsung Galaxy S24 Ultra</h3>
        <div class="prc">2,149.00 Dhs</div>
        <span class="rv-cnt">(3)</span>
      </a>
    </article>
    <a aria-label="Page suivante" href="/electronique/?page=2">Suivant</a>
    """
    scraper = JumiaScraper()
    items, next_url, rev_counts = scraper.parse_catalog_html(html)
    assert len(items) == 1
    assert items[0].model_ref == "JUM-JUM9981"
    assert items[0].price == 2149.0
    assert items[0].currency == "MAD"
    assert items[0].source_url == "https://www.jumia.ma/produit-test.html"
    assert items[0].verification_status == "verified"
    assert next_url == "/electronique/?page=2"
    assert rev_counts["JUM9981"] == 3

    rev_html = """
    <article>
      <div class="stars">5 out of 5</div>
      <h3>Excellent produit</h3>
      <p class="-pvm">Fonctionne parfaitement.</p>
      <span>08-12-2026</span>
      <span>par Karim</span>
      <span>Achat vérifié</span>
    </article>
    """
    reviews = scraper.parse_reviews_html(
        rev_html,
        review_page_url="https://www.jumia.ma/catalog/productratingsreviews/sku/JUM9981/",
    )
    assert len(reviews) == 1
    assert reviews[0].rating == 5
    assert reviews[0].author == "Karim"
    assert reviews[0].verification_status == "verified"
    assert "Fonctionne parfaitement" in reviews[0].review_text

    with pytest.raises(ValueError):
        scraper.validate_target_url("http://127.0.0.1:8000/internal")
    with pytest.raises(ValueError):
        scraper.validate_target_url("https://evil.example.org/test")


def test_jumia_product_link_wins_over_earlier_login_anchor():
    """Régression : un lien de connexion placé avant la fiche produit ne doit
    jamais devenir la provenance enregistrée."""
    html = """
    <article class="prd">
      <a href="/customer/account/login/"><span>Mon compte</span></a>
      <a class="core" href="/itel-smart-tv-43.html" data-gtm-id="IT879EA0J5XK4NAFAMZ"
         data-gtm-brand="Itel" data-gtm-category="Electronics/TV">
        <h3 class="name">Itel Smart TV 43 Pouces</h3>
        <div class="prc">2 149,00 Dhs</div>
      </a>
    </article>
    <article class="prd">
      <a href="/customer/account/login/"><span>Connexion</span></a>
      <h3 class="name">Carte sans fiche produit</h3>
      <div class="prc">99,00 Dhs</div>
    </article>
    """
    scraper = JumiaScraper()
    items, _, _ = scraper.parse_catalog_html(html)
    assert len(items) == 1
    assert items[0].model_ref == "JUM-IT879EA0J5XK4NAFAMZ"
    assert items[0].source_url == "https://www.jumia.ma/itel-smart-tv-43.html"
    assert "customer/account/login" not in items[0].source_url
