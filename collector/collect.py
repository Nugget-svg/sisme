#!/usr/bin/env python3
"""Sisme : collecte des annonces, des cours et des titres de presse.

Chaque source est indépendante : si l'une tombe, les autres continuent, les
anciennes données restent et la panne est inscrite dans site/data/meta.json.
"""
import csv, hashlib, io, json, os, re, sys, time
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import requests
from defusedxml import ElementTree as ET

ROOT = Path(os.environ.get("SISME_ROOT", Path(__file__).resolve().parents[1]))
CONF, DATA = ROOT / "config", ROOT / "site" / "data"
HORIZON = 120          # jours d'annonces à venir
SAME_EVENT = 45        # deux dates à moins de 45 jours = le même rendez-vous
REPO = os.environ.get("GITHUB_REPOSITORY", "local/sisme")
OWNER = REPO.split("/")[0]
UA = {"User-Agent": f"Sisme/1.0 ({OWNER}@users.noreply.github.com)"}

NEWS_FEEDS = [
    ("Réserve fédérale", "https://www.federalreserve.gov/feeds/press_monetary.xml", "banque"),
    ("BCE", "https://www.ecb.europa.eu/rss/press.html", "banque"),
    ("CoinDesk", "https://www.coindesk.com/arc/outboundfeeds/rss/", "crypto"),
    ("Cointelegraph", "https://cointelegraph.com/rss", "crypto"),
]


# ---------- outils ----------
def now():
    return datetime.now(timezone.utc)

def iso(d):
    return d.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

def load(path, default):
    try:
        return json.loads(Path(path).read_text("utf-8"))
    except FileNotFoundError:
        return default

def save(path, obj):
    """N'écrit que si le contenu change, pour garder un historique Git léger."""
    path = Path(path)
    text = json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    if path.exists() and path.read_text("utf-8") == text:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, "utf-8")

def get(url, **kw):
    r = requests.get(url, headers=UA, timeout=25, **kw)
    if r.status_code != 200:                 # jamais l'URL : elle peut contenir une clé
        raise RuntimeError(f"réponse HTTP {r.status_code}")
    return r

def num(x):
    try:
        x = float(x)
        return x if x == x and abs(x) != float("inf") else None
    except (TypeError, ValueError):
        return None

def slug(symbol):
    return re.sub(r"[^A-Za-z0-9]+", "_", symbol).strip("_") + "_" + hashlib.sha1(symbol.encode()).hexdigest()[:4]

def clean_error(e):
    """Message court, sans adresse ni clé (les journaux sont publics)."""
    if isinstance(e, requests.RequestException):
        return "connexion impossible"
    msg = re.sub(r"https?://\S+", "", str(e)) or type(e).__name__
    for k in ("FINNHUB_KEY", "ALPHAVANTAGE_KEY"):
        if os.environ.get(k):
            msg = msg.replace(os.environ[k], "***")
    return msg[:140]


class Health:
    def __init__(self, old):
        self.old = {s["name"]: s for s in old}
        self.items = []

    def add(self, name, ok, detail="", state=None):
        last = iso(now()) if ok else self.old.get(name, {}).get("last_ok")
        self.items.append({"name": name, "ok": bool(ok), "state": state or ("ok" if ok else "panne"),
                           "detail": detail, "last_ok": last})
        print(("OK    " if ok else "ÉCHEC ") + name + (f" : {detail}" if detail else ""))

    def run(self, name, fn, default):
        try:
            value, detail = fn()
            self.add(name, True, detail)
            return value
        except Exception as e:                       # une source ne doit jamais bloquer les autres
            self.add(name, False, clean_error(e))
            return default


# ---------- dates de résultats ----------
def src_alphavantage(key, symbols):
    text = get("https://www.alphavantage.co/query",
               params={"function": "EARNINGS_CALENDAR", "horizon": "6month", "apikey": key}).text
    if not text.lstrip().lower().startswith("symbol,"):
        raise RuntimeError("limite gratuite atteinte ou clé refusée")
    out = {}
    for r in csv.DictReader(io.StringIO(text)):
        if r["symbol"] in symbols and r.get("reportDate"):
            when = (r.get("timeOfTheDay") or "").lower()
            out.setdefault(r["symbol"], []).append({
                "source": "Alpha Vantage", "date": r["reportDate"], "eps": num(r.get("estimate")),
                "currency": r.get("currency"),
                "when": "amc" if "post" in when or "after" in when else "bmo" if "pre" in when or "before" in when else None})
    return out, f"{len(out)} entreprises"

def src_finnhub(key, symbols):
    today, out, n = date.today(), {}, 0
    for i in range(0, HORIZON, 15):                  # par tranches : la réponse est plafonnée
        a, b = today + timedelta(i), today + timedelta(min(i + 14, HORIZON))
        js = get("https://finnhub.io/api/v1/calendar/earnings",
                 params={"from": a.isoformat(), "to": b.isoformat(), "token": key}).json()
        for r in js.get("earningsCalendar") or []:
            n += 1
            if r.get("symbol") in symbols and r.get("date"):
                out.setdefault(r["symbol"], []).append({
                    "source": "Finnhub", "date": r["date"], "eps": num(r.get("epsEstimate")),
                    "revenue": num(r.get("revenueEstimate")),
                    "when": r.get("hour") if r.get("hour") in ("bmo", "amc") else None})
        time.sleep(1.1)
    if not n:
        raise RuntimeError("calendrier vide")
    return out, f"{len(out)} entreprises"

def src_yahoo_dates(symbols):
    import yfinance as yf
    out, fails = {}, 0
    for s in symbols:
        try:
            cal = yf.Ticker(s).calendar or {}
            days = [d for d in cal.get("Earnings Date") or [] if d]
            if days:                                 # Yahoo donne parfois une fourchette
                out[s] = [{"source": "Yahoo Finance", "date": min(days).isoformat(),
                           "date_end": max(days).isoformat() if max(days) != min(days) else None,
                           "eps": num(cal.get("Earnings Average")), "revenue": num(cal.get("Revenue Average")),
                           "when": None}]
        except Exception:
            fails += 1
        time.sleep(0.4)
    if not out and symbols:
        raise RuntimeError("aucune date reçue")
    return out, f"{len(out)} sur {len(symbols)}" + (f", {fails} en échec" if fails else "")

def merge_earnings(found, assets, majors, old_events, stamp, today):
    """Rassemble les sources, garde la trace des désaccords et des changements de date."""
    followed = {a["symbol"]: a for a in assets}
    big = {m["symbol"]: m for m in majors}
    upcoming_old = {}
    for e in old_events:
        if e["kind"] == "resultats" and e["date"] >= today:
            upcoming_old.setdefault(e["symbol"], []).append(e)
    limit = (date.fromisoformat(today) + timedelta(HORIZON)).isoformat()
    events, used = [], set()
    for sym in sorted(set(followed) | set(big)):
        rows = [r for r in found.get(sym, []) if today <= r["date"] <= limit]
        rows.sort(key=lambda r: r["date"])
        groups = []
        for r in rows:
            first = date.fromisoformat(groups[-1][0]["date"]) if groups else None
            if first and (date.fromisoformat(r["date"]) - first).days <= SAME_EVENT:
                if r["source"] not in [x["source"] for x in groups[-1]]:
                    groups[-1].append(r)
            else:
                groups.append([r])
        name = (followed.get(sym) or big.get(sym))["name"]
        for g in groups:
            votes = {}
            for r in g:
                votes.setdefault(r["date"], []).append(r["source"])
            best = max(len(v) for v in votes.values())
            day = min(d for d, v in votes.items() if len(v) == best)
            old = next((e for e in upcoming_old.get(sym, []) if e["id"] not in used and
                        abs((date.fromisoformat(e["date"]) - date.fromisoformat(day)).days) <= SAME_EVENT), None)
            status = "desaccord" if len(votes) > 1 else "concordant" if len(g) > 1 else "estimee"
            sources = [{"name": r["source"], "date": r["date"], "date_end": r.get("date_end")} for r in g]
            changes = list(old["changes"]) if old else []
            if old:
                used.add(old["id"])
                before = {s["name"]: s["date"] for s in old["sources"]}
                for s in sources:
                    b = before.get(s["name"])
                    if b and b != s["date"]:
                        changes.append({"at": stamp, "source": s["name"], "from": b, "to": s["date"]})
            pick = lambda k: next((r[k] for r in g if r.get(k) is not None), None)
            mag = big.get(sym, {}).get("magnitude", 3)
            events.append({
                "id": old["id"] if old else f"resultats:{sym}:{day}", "kind": "resultats", "symbol": sym,
                "title": "Résultats " + ("d’" if name[:1].lower() in "aeiouéè" else "de ") + name, "date": day, "utc": None, "when": pick("when"),
                "status": status, "sources": sources, "magnitude": max(mag, 4) if sym in followed else mag,
                "expected": {"eps": pick("eps"), "revenue": pick("revenue")},
                "note": None, "first_seen": old["first_seen"] if old else stamp, "changes": changes[-10:]})
    # Une source en panne ne doit pas faire disparaître une annonce connue.
    for sym, olds in upcoming_old.items():
        for e in olds:
            if e["id"] not in used and (sym in followed or sym in big) and not found.get(sym):
                events.append({**e, "status": "estimee", "stale": True})
    return events

def calendar_events(conf, old_events, stamp, today):
    seen = {e["id"]: e for e in old_events}
    out = []
    for c in conf["events"]:
        if c["date"] < today:
            continue
        utc = None
        if c.get("time"):
            utc = iso(datetime.fromisoformat(f"{c['date']}T{c['time']}").replace(tzinfo=ZoneInfo(c["tz"])))
        i = f"{c['kind']}:{hashlib.sha1((c['title'] + c['date']).encode()).hexdigest()[:10]}"
        out.append({"id": i, "kind": c["kind"], "symbol": None, "title": c["title"], "date": c["date"], "utc": utc,
                    "when": None, "status": "officielle", "magnitude": c["magnitude"], "note": c.get("note"),
                    "sources": [{"name": c["source"], "date": c["date"], "url": c["url"]}],
                    "expected": {}, "first_seen": seen.get(i, {}).get("first_seen", stamp), "changes": []})
    return out


# ---------- cours ----------
def fetch_history(symbol):
    import yfinance as yf
    h = yf.Ticker(symbol).history(period="5y", interval="1d", auto_adjust=False)
    if h is None or h.empty:
        raise RuntimeError("aucun cours")
    meta = {}
    try:
        meta = yf.Ticker(symbol).history_metadata or {}
    except Exception:
        pass
    rows = [(i.strftime("%Y-%m-%d"), num(c)) for i, c in h["Close"].items()]
    rows = [(d, round(c, 6 if c < 1 else 2)) for d, c in rows if c is not None]
    return rows, meta.get("currency")

def update_prices(assets, fetch=fetch_history):
    ok, bad = 0, []
    index = []
    for a in assets:
        f = DATA / "prices" / f"{slug(a['symbol'])}.json"
        try:
            rows, cur = fetch(a["symbol"])
            old = load(f, {})
            save(f, {"symbol": a["symbol"], "currency": cur or old.get("currency"),
                     "d": [r[0] for r in rows], "c": [r[1] for r in rows], "marks": old.get("marks", [])})
            ok += 1
        except Exception:
            bad.append(a["symbol"])
        p = load(f, None)
        item = {**a, "file": f"prices/{f.name}" if p else None}
        if p and len(p["c"]) > 1:
            item.update(currency=p["currency"], last=p["c"][-1], prev=p["c"][-2], day=p["d"][-1], spark=p["c"][-30:])
        index.append(item)
        time.sleep(0.4)
    save(DATA / "assets.json", index)
    if not ok and assets:
        raise RuntimeError("aucun cours reçu")
    return index, f"{ok} sur {len(assets)}" + (f", introuvables : {', '.join(bad)}" if bad else "")

def reaction(dates, closes, accepted):
    """Variation de la première séance qui a pu réagir à une publication."""
    ny = accepted.astimezone(ZoneInfo("America/New_York"))
    day = ny.date() + timedelta(1) if ny.hour >= 16 else ny.date()
    for i, d in enumerate(dates):
        if d >= day.isoformat():
            return (d, round((closes[i] / closes[i - 1] - 1) * 100, 2)) if i else None
    return None

def update_marks(assets):
    """Résultats passés d'après Yahoo : date, bénéfice attendu et publié, réaction du cours."""
    import yfinance as yf
    stocks = [a for a in assets if a["type"] == "action"]
    n = 0
    for a in stocks:
        f = DATA / "prices" / f"{slug(a['symbol'])}.json"
        p = load(f, None)
        if not p:
            continue
        try:
            table = yf.Ticker(a["symbol"]).get_earnings_dates(limit=28)
        except Exception:
            continue
        marks = {}
        for at, row in (table.iterrows() if table is not None else ()):
            eps = num(row.get("Reported EPS"))
            if eps is None or at > now():
                continue
            r = reaction(p["d"], p["c"], at.to_pydatetime())
            if r:
                marks[r[0]] = {"d": r[0], "t": "Résultats publiés", "r": r[1], "eps": eps, "exp": num(row.get("EPS Estimate"))}
        if marks:
            p["marks"] = sorted(marks.values(), key=lambda m: m["d"])
            save(f, p)
            n += 1
        time.sleep(0.5)
    if stocks and not n:
        raise RuntimeError("aucun historique reçu")
    return None, f"{n} sur {len(stocks)}"

def update_catalog():
    """Valeurs proposées par le bouton + : liste maison, puis grands indices mondiaux."""
    from pytickersymbols import PyTickerSymbols
    out = load(CONF / "catalog_extra.json", [])
    out += [{"s": m["symbol"], "n": m["name"], "t": "action"} for m in load(CONF / "majors.json", {"companies": []})["companies"]]
    known = {c["s"] for c in out}
    for s in PyTickerSymbols().get_all_stocks():
        code = s.get("symbol") or ""
        if s.get("country") == "United States":
            code = code.replace(".", "-")            # BRK.B s'écrit BRK-B chez Yahoo
        elif "." not in code:                        # code local sans place boursière
            code = next((y["yahoo"] for y in s.get("symbols", []) if y.get("yahoo")), "")
        if code and code not in known:
            known.add(code)
            out.append({"s": code, "n": s["name"], "t": "action"})
    save(DATA / "catalog.json", out)
    return None, f"{len(out)} valeurs"


# ---------- presse ----------
def parse_feed(content, source, kind, symbol=None):
    out = []
    for el in ET.fromstring(content).iter():
        if el.tag.split("}")[-1] not in ("item", "entry"):
            continue
        f = {}
        for c in el:
            tag = c.tag.split("}")[-1]
            f.setdefault(tag, (c.text or c.attrib.get("href") or "").strip())
        url, title = f.get("link", ""), re.sub(r"\s+", " ", f.get("title", ""))
        raw = f.get("pubDate") or f.get("date") or f.get("updated") or f.get("published") or ""
        try:
            at = parsedate_to_datetime(raw) if "," in raw else datetime.fromisoformat(raw.replace("Z", "+00:00"))
            at = at if at.tzinfo else at.replace(tzinfo=timezone.utc)
        except (ValueError, TypeError):
            continue
        if title and url.startswith(("https://", "http://")):
            out.append({"id": hashlib.sha1(url.encode()).hexdigest()[:12], "title": title[:220], "url": url,
                        "at": iso(min(at, now())), "source": source, "kind": kind, "symbols": [symbol] if symbol else []})
    if not out:
        raise RuntimeError("flux vide ou illisible")
    return out

def yahoo_news(assets):
    out, n = [], 0
    for a in assets:
        try:
            r = get("https://feeds.finance.yahoo.com/rss/2.0/headline",
                    params={"s": a["symbol"], "region": "US", "lang": "en-US"})
            out += parse_feed(r.content, "Yahoo Finance", "crypto" if a["type"] == "crypto" else "action", a["symbol"])[:15]
            n += 1
        except Exception:
            pass
        time.sleep(0.5)
    if not n:
        raise RuntimeError("aucun titre reçu")
    return out, f"{n} sur {len(assets)}"

def merge_news(old, new, today):
    floor = (date.fromisoformat(today) - timedelta(14)).isoformat()
    by = {n["id"]: n for n in old}
    for n in new:
        if n["id"] in by:
            by[n["id"]]["symbols"] = sorted(set(by[n["id"]]["symbols"]) | set(n["symbols"]))
        else:
            by[n["id"]] = n
    seen, out = set(), []
    for n in sorted(by.values(), key=lambda n: n["at"], reverse=True):
        key = re.sub(r"\W+", "", n["title"].lower())
        if n["at"][:10] >= floor and key not in seen:
            seen.add(key)
            out.append(n)
    return out[:300]


# ---------- programme ----------
def main():
    stamp, today = iso(now()), datetime.now(ZoneInfo("Europe/Brussels")).date().isoformat()
    assets = load(CONF / "watchlist.json", {"assets": []})["assets"]
    majors = load(CONF / "majors.json", {"companies": []})["companies"]
    calendar = load(CONF / "calendar.json", {"events": []})
    old_events = load(DATA / "events.json", [])
    health = Health(load(DATA / "meta.json", {}).get("sources", []))

    stocks = {a["symbol"] for a in assets if a["type"] == "action"}
    symbols = stocks | {m["symbol"] for m in majors}
    found = {}
    def absorb(res):
        for s, rows in res.items():
            found.setdefault(s, []).extend(rows)
    for name, env, fn in (("Alpha Vantage (dates)", "ALPHAVANTAGE_KEY", src_alphavantage),
                          ("Finnhub (dates)", "FINNHUB_KEY", src_finnhub)):
        key = os.environ.get(env, "").strip()
        if key:
            absorb(health.run(name, lambda: fn(key, symbols), {}))
        else:
            health.add(name, False, f"clé gratuite à ajouter ({env})", state="cle")
    absorb(health.run("Yahoo Finance (dates)", lambda: src_yahoo_dates(sorted(symbols)), {}))

    events = merge_earnings(found, assets, majors, old_events, stamp, today)
    events += calendar_events(calendar, old_events, stamp, today)
    last = max((e["date"] for e in calendar["events"]), default="")
    if last < (date.fromisoformat(today) + timedelta(60)).isoformat():
        health.add("Calendrier Fed, BCE et BLS", False, "à compléter dans config/calendar.json", state="cle")
    else:
        health.add("Calendrier Fed, BCE et BLS", True, f"dates vérifiées le {calendar.get('verified')}")
    save(DATA / "events.json", sorted(events, key=lambda e: (e["date"], -e["magnitude"], e["title"])))

    health.run("Yahoo Finance (cours)", lambda: update_prices(assets), None)
    health.run("Yahoo Finance (résultats passés)", lambda: update_marks(assets), None)
    health.run("Catalogue du bouton +", update_catalog, None)

    news = health.run("Yahoo Finance (presse)", lambda: yahoo_news(assets), [])
    for name, url, kind in NEWS_FEEDS:
        def feed():
            items = parse_feed(get(url).content, name, kind)[:30]
            return items, f"{len(items)} titres"
        news += health.run(name, feed, [])
    save(DATA / "news.json", merge_news(load(DATA / "news.json", []), news, today))
    save(DATA / "meta.json", {"updated": stamp, "sources": health.items})
    if not any(s["ok"] for s in health.items if not s["name"].startswith(("Calendrier", "Catalogue"))):
        sys.exit("Toutes les sources en ligne sont en panne.")

if __name__ == "__main__":
    main()
