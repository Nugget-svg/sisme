#!/usr/bin/env python3
"""Radar de Sisme : 5 entreprises peu connues à étudier par semaine, États-Unis et Europe.

Tout est calculé à partir des comptes publiés (via Yahoo Finance). L'IA ne choisit rien :
elle résume seulement en français ce que fait l'entreprise. Ce n'est pas un conseil d'achat.
"""
import json, math, os, random, re, sys, time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "ia"), str(ROOT / "collector")]
import sisme_ia as ia

DATA = Path(os.environ.get("SISME_DOSSIER") or ROOT / "site" / "data")
PICKS, STUDY = 5, {"us": 42, "eu": 42}     # retenues par semaine, dossiers ouverts par zone
CAP = (4e8, 2.5e10)                          # valeur en bourse, en euros
MIN_TRADED = 1.5e6                           # euros échangés par jour
WORLD = "IWDA.AS"
US = ["NMS", "NYQ", "NGM", "ASE"]
EU = {"fr": ("PAR", "France"), "be": ("BRU", "Belgium"), "nl": ("AMS", "Netherlands"), "de": ("GER", "Germany"), "it": ("MIL", "Italy"),
      "es": ("MCE", "Spain"), "se": ("STO", "Sweden"), "dk": ("CPH", "Denmark"), "fi": ("HEL", "Finland"), "no": ("OSL", "Norway"),
      "ch": ("EBS", "Switzerland"), "gb": ("LSE", "United Kingdom")}
SCALE = {"se": 11, "no": 11.5, "dk": 7.5}    # couronnes : bornes adaptées avant la conversion exacte
PAYS = {"United States": "États-Unis", "Belgium": "Belgique", "Netherlands": "Pays-Bas", "Germany": "Allemagne", "Italy": "Italie", "Spain": "Espagne",
        "Sweden": "Suède", "Denmark": "Danemark", "Finland": "Finlande", "Norway": "Norvège", "Switzerland": "Suisse", "United Kingdom": "Royaume-Uni"}
SECTEURS = {"Industrials": "Industrie", "Technology": "Technologie", "Healthcare": "Santé", "Basic Materials": "Matériaux", "Energy": "Énergie",
            "Utilities": "Eau, gaz, électricité", "Consumer Cyclical": "Consommation et loisirs", "Consumer Defensive": "Produits du quotidien",
            "Communication Services": "Médias et télécoms"}

# Ce que les chiffres ne montrent pas, selon le métier (libellés de Yahoo).
METIERS = [("Gold|Silver|Copper|Precious|Mining|Steel|Aluminum|Metals", "Ses bénéfices suivent surtout le prix des métaux : ils peuvent fondre vite s'il baisse."),
           ("Oil|Gas|Coal|Uranium", "Ses bénéfices suivent surtout le prix de l'énergie : ils peuvent fondre vite s'il baisse."),
           ("Gambling|Casino", "Jeux d'argent : une nouvelle loi ou une taxe peut changer ses résultats."),
           ("Biotech|Drug|Diagnostics", "Santé : ses ventes dépendent d'autorisations, de brevets et de remboursements."),
           ("Semiconductor", "Puces : un secteur qui alterne fortes hausses et gros creux."),
           ("Residential Construction|Building|Auto|Travel|Leisure|Apparel|Luxury|Airlines", "Secteur sensible à l'économie : ses ventes souffrent quand les gens dépensent moins."),
           ("Marine|Shipping", "Transport maritime : les prix du fret montent et chutent très fort."),
           ("Education", "Formation : elle dépend des règles et des aides publiques.")]

def short_name(n):
    """« Mycronic AB (publ) » devient « Mycronic »."""
    n = re.sub(r"\s*\(publ\)", "", n).strip()
    for _ in range(2):
        n = re.sub(r"(?i),?\s+(?:incorporated|inc|corp|corporation|company|co|plc|ltd|limited|n\.?v|s\.?a|s\.?p\.?a|se|ag|ab|asa|a/s|oyj|holdings?|group|gmbh|kgaa|& co)\.?$", "", n).strip()
    return n

pct = lambda v: f"{v * 100:+.0f} %".replace("-", "−")
nb = lambda v, d=1: f"{v:.{d}f}".replace(".", ",")
num = lambda x: float(x) if isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x) else None


# ---------- Yahoo ----------
def yf():
    import yfinance
    return yfinance

def screen(zone, strict=True):
    """Entreprises qui passent le premier filtre. Renvoie (nombre total de la zone, liste)."""
    Q = yf().EquityQuery
    exch, k = (US, 1) if zone == "us" else ([EU[zone][0]], SCALE.get(zone, 1))
    base = [Q("eq", ["region", zone]), Q("is-in", ["exchange", *exch]), Q("btwn", ["intradaymarketcap", CAP[0] * k * .8, CAP[1] * k * 1.25])]
    if not strict:
        return yf().screen(Q("and", base), size=1).get("total") or 0
    q = Q("and", base + [
        Q("gte", ["quarterlyrevenuegrowth.quarterly", 6]), Q("gte", ["totalrevenues1yrgrowth.lasttwelvemonths", 8]),
        Q("gte", ["netincomemargin.lasttwelvemonths", 4]), Q("gt", ["leveredfreecashflow.lasttwelvemonths", 0]),
        Q("lte", ["totaldebtequity.lasttwelvemonths", 90]), Q("gte", ["avgdailyvol3m", 15000]),
        Q("is-in", ["sector", *SECTEURS])])
    out = []
    for off in (0, 250):
        r = yf().screen(q, offset=off, size=250, sortField="intradaymarketcap", sortAsc=True)
        out += r.get("quotes") or []
        if len(r.get("quotes") or []) < 250:
            break
    return out

def dossier(symbol):
    t = yf().Ticker(symbol)
    d = {"info": t.info or {}, "income": t.income_stmt, "cash": t.cashflow, "balance": t.balance_sheet, "insiders": None}
    if "." not in symbol:
        try:
            d["insiders"] = t.insider_transactions
        except Exception:
            pass
    d["close"] = [c for _, c in closes([symbol], (date.today() - timedelta(370)).isoformat()).get(symbol, [])]
    return d

def closes(symbols, start):
    """Cours ajustés des divisions d'actions et des dividendes."""
    out = {}
    df = yf().download(sorted(set(symbols)), start=start, auto_adjust=True, progress=False, group_by="ticker", threads=False)
    for s in set(symbols):
        try:
            col = df[s]["Close"].dropna()
        except KeyError:
            continue
        if len(col):
            out[s] = [(i.strftime("%Y-%m-%d"), float(v)) for i, v in col.items()]
    return out

def fx_rates(currencies, start):
    """Valeur d'une unité de chaque monnaie en euros, jour par jour."""
    need = {c for c in currencies if c not in ("EUR",)}
    pairs = {c: f"EUR{'GBP' if c == 'GBp' else c}=X" for c in need}
    got = closes(pairs.values(), start) if pairs else {}
    out = {"EUR": None}
    for c, p in pairs.items():
        if p in got:
            out[c] = [(d, 1 / v / (100 if c == "GBp" else 1)) for d, v in got[p]]
    return out

def at(series, day):
    """Dernière valeur connue à cette date."""
    best = None
    for d, v in series:
        if d > day:
            break
        best = v
    return best if best is not None else (series[0][1] if series else None)


# ---------- étude d'une entreprise ----------
def row(table, *names):
    """Une ligne des comptes, de la plus ancienne année à la plus récente."""
    for n in names:
        if table is not None and hasattr(table, "index") and n in table.index:
            v = [num(x) for x in list(table.loc[n])][::-1]
            v = [x for x in v]
            while v and v[0] is None:
                v = v[1:]
            if v and None not in v:
                return v
    return []

def study(q, d, today):
    """Renvoie (note, points forts, alertes, chiffres), ou (None, raison du refus)."""
    i, good, warn, score = d["info"], [], [], 0
    rev = row(d["income"], "Total Revenue", "Operating Revenue")[-4:]
    ope = row(d["income"], "Operating Income", "EBIT")[-4:]
    net = row(d["income"], "Net Income", "Net Income Common Stockholders")[-4:]
    fcf = row(d["cash"], "Free Cash Flow")[-4:]
    cfo = row(d["cash"], "Operating Cash Flow", "Cash Flow From Continuing Operating Activities")[-4:]
    if min(len(rev), len(ope), len(net), len(fcf), len(cfo)) < 3 or min(rev) <= 0:
        return None, "comptes incomplets"
    n = len(rev) - 1
    ups = sum(b > a for a, b in zip(rev, rev[1:]))
    growth = (rev[-1] / rev[0]) ** (1 / n) - 1
    if ups < n or growth < .07:
        return None, "croissance irrégulière"
    good.append(f"Ventes en hausse {n} années sur {n}, {pct(growth)} par an en moyenne.")
    score += min(30, growth * 120)
    m0, m1 = ope[0] / rev[0], ope[-1] / rev[-1]
    if m1 < .05:
        return None, "marge trop faible"
    if m1 - m0 > .01:
        good.append(f"Marge d'exploitation passée de {nb(m0 * 100, 0)} % à {nb(m1 * 100, 0)} % en {n} ans.")
        score += min(18, (m1 - m0) * 180)
    elif m0 - m1 > .02:
        warn.append(f"La marge d'exploitation recule : {nb(m0 * 100, 0)} % il y a {n} ans, {nb(m1 * 100, 0)} % maintenant.")
        score -= 10
    score += min(12, m1 * 50)
    if sum(x > 0 for x in cfo) < len(cfo) or fcf[-1] <= 0 or net[-1] <= 0:
        return None, "argent encaissé insuffisant"
    ratio = sum(fcf[-3:]) / sum(net[-3:]) if sum(net[-3:]) > 0 else 0
    if ratio > 1.5:
        good.append("Encaisse bien plus d'argent que son bénéfice comptable, souvent grâce à des clients qui paient d'avance ou à des salaires versés en actions.")
        score += 9
    elif ratio >= .8:
        good.append(f"Bénéfices réellement encaissés : {nb(ratio * 100, 0)} % se retrouvent en argent disponible sur 3 ans.")
        score += 14
    elif ratio < .5:
        warn.append(f"Seulement {nb(max(ratio, 0) * 100, 0)} % du bénéfice des 3 dernières années se retrouve en argent disponible.")
        score -= 6
    debt, cash, ebitda = num(i.get("totalDebt")) or 0, num(i.get("totalCash")) or 0, num(i.get("ebitda"))
    if cash > debt:
        good.append("Plus d'argent en caisse que de dettes.")
        score += 12
    elif ebitda and ebitda > 0:
        lev = (debt - cash) / ebitda
        if lev > 3:
            return None, "trop de dettes"
        if lev > 1.8:
            warn.append(f"Dette à surveiller : {nb(lev)} années de résultat brut pour la rembourser.")
        else:
            score += 6
    # dirigeants : seulement les vrais achats en bourse, pas les actions reçues en salaire
    t = d["insiders"]
    if t is not None and hasattr(t, "iterrows") and "Text" in getattr(t, "columns", []):
        since = today - timedelta(200)
        buys = {str(r.get("Insider")) for _, r in t.iterrows() if str(r.get("Text") or "").startswith("Purchase at price")
                and hasattr(r.get("Start Date"), "date") and r["Start Date"].date() >= since}
        if buys:
            good.append("Un dirigeant a acheté des actions" if len(buys) == 1 else f"{len(buys)} dirigeants ont acheté des actions")
            good[-1] += " en bourse avec son argent ces 6 derniers mois." if len(buys) == 1 else " en bourse avec leur argent ces 6 derniers mois."
            score += 8 + 3 * min(len(buys), 3)
    analysts = num(i.get("numberOfAnalystOpinions"))
    if analysts is not None and analysts <= 7:
        good.append(f"Peu suivie : {int(analysts)} analyste{'s' if analysts > 1 else ''} seulement.")
        score += 8 - analysts / 2
    # pièges
    sh = row(d["income"], "Diluted Average Shares", "Basic Average Shares")[-4:]
    if len(sh) >= 3 and sh[0] > 0:
        dil = (sh[-1] / sh[0]) ** (1 / (len(sh) - 1)) - 1
        if dil > .08:
            return None, "trop de nouvelles actions créées"
        if dil > .025:
            warn.append(f"Le nombre d'actions augmente de {nb(dil * 100)} % par an : ta part diminue.")
            score -= 6
        elif dil < -.01:
            good.append(f"Rachète ses actions : {nb(-dil * 100)} % de moins par an.")
            score += 4
    odd = row(d["income"], "Total Unusual Items")
    if net[-1] > ope[-1] * 1.25 or (odd and odd[-1] > .25 * net[-1]):
        return None, "bénéfice exceptionnel"
    if odd and odd[-1] > .1 * net[-1]:
        warn.append("Une partie du dernier bénéfice vient d'éléments exceptionnels, qui ne se répéteront peut-être pas.")
    c = d["close"]
    if len(c) < 200:
        return None, "cotée depuis trop peu de temps"
    moves = [abs(b / a - 1) for a, b in zip(c[-31:], c[-30:])]
    if sum(moves) / len(moves) < .0025:
        return None, "cours figé, sans doute un rachat en cours"
    year = c[-1] / c[0] - 1
    if year > .8:
        warn.append(f"L'action a déjà pris {nb(year * 100, 0)} % en un an : beaucoup d'espoirs sont dans le prix.")
        score -= 8
    elif year < -.3:
        warn.append(f"L'action a perdu {nb(-year * 100, 0)} % en un an : cherche pourquoi avant d'y voir une bonne affaire.")
        score -= 4
    pe = num(i.get("trailingPE"))
    if pe and pe > 40:
        warn.append(f"Chère : on paie {nb(pe, 0)} fois le bénéfice annuel.")
        score -= min(14, (pe - 40) / 4 + 4)
    elif pe and 0 < pe < 22:
        score += 6
    last = num(i.get("revenueGrowth"))
    if last is not None and last < growth * .5:
        warn.append(f"La croissance ralentit : {pct(last)} au dernier trimestre sur un an.")
        score -= 6
    if (num(i.get("beta")) or 0) > 1.6:
        warn.append("Action très nerveuse : elle bouge nettement plus que le marché.")
    job = next((m for k, m in METIERS if re.search(k, i.get("industry") or "")), None)
    if re.search(r"(?i)\b(gambling|casino|slot games?|slots|betting|igaming)\b", i.get("longBusinessSummary") or ""):
        job = next(m for k, m in METIERS if k.startswith("Gambling"))
    if job:
        warn.insert(0, job)
        score -= 5
    if q["cap_eur"] < 1.5e9:
        warn.append("Petite entreprise : le cours peut varier fort, à la hausse comme à la baisse.")
    return {"score": round(score, 1), "good": good[:6], "warn": warn[:5],
            "facts": {"growth": round(growth, 4), "margin": round(m1, 4), "pe": round(pe, 1) if pe else None, "year": round(year, 4)}}, None


# ---------- choix de la semaine ----------
def candidates(done, week):
    """Premier filtre, puis tirage au sort des dossiers à ouvrir : toute la liste y passe en quelques semaines."""
    scanned, passed, out = 0, 0, {"us": [], "eu": []}
    zones, errors = ["us", *EU], []
    for z in zones:
        try:
            scanned += screen(z, strict=False)
            quotes = screen(z)
        except Exception as e:
            errors.append(f"{z} ({type(e).__name__})")
            continue
        passed += len(quotes)
        for q in quotes:
            if q.get("symbol") and q["symbol"] not in done and q.get("quoteType", "EQUITY") == "EQUITY":
                out["us" if z == "us" else "eu"].append({"symbol": q["symbol"], "zone": z, "name": q.get("longName") or q.get("shortName") or q["symbol"],
                    "currency": q.get("currency") or "USD", "cap": num(q.get("marketCap")), "vol": num(q.get("averageDailyVolume3Month")), "price": num(q.get("regularMarketPrice"))})
        time.sleep(1)
    if errors:
        print("Zones sans réponse : " + ", ".join(errors))
    if not passed:
        raise ia.Stop("Le filtre de Yahoo ne répond pas.")
    fx = fx_rates({q["currency"] for v in out.values() for q in v}, (date.today() - timedelta(10)).isoformat())
    rnd = random.Random(week)
    for k, v in out.items():
        keep = []
        for q in v:
            r = 1 if q["currency"] == "EUR" else (fx.get(q["currency"]) or [(None, None)])[-1][1]
            if not r or not q["cap"] or not q["vol"] or not q["price"]:
                continue
            q["cap_eur"] = q["cap"] * r * (100 if q["currency"] == "GBp" else 1)      # Londres : cours en pence, valeur en livres
            if CAP[0] <= q["cap_eur"] <= CAP[1] and q["vol"] * q["price"] * r >= MIN_TRADED:
                keep.append(q)
        rnd.shuffle(keep)
        out[k] = keep
    return out, scanned, passed

def choose(found):
    """Les meilleures notes, sans mettre tout dans le même secteur ni le même continent."""
    out = []
    for f in sorted(found, key=lambda f: -f["score"]):
        zone = "us" if f["zone"] == "us" else "eu"
        if sum(x["sector"] == f["sector"] for x in out) < 2 and sum(("us" if x["zone"] == "us" else "eu") == zone for x in out) < 3:
            out.append(f)
        if len(out) == PICKS:
            break
    return out

def describe(name, text):
    if not text:
        return None
    try:
        model, _ = ia.pick_model()
        text = re.sub(r"\s*(?:It|The company) was (?:founded|incorporated|formerly)[^.]*\.", "", text)
        r = ia.ask(model, f"Explique en français, en 2 phrases courtes, ce que vend ou fait l'entreprise {name}, et à quel type de clients. Mots simples, aucun compliment. Ne cite aucun pays ni aucun lieu.", text[:2500],
                   {"type": "object", "additionalProperties": False, "required": ["resume"], "properties": {"resume": {"type": "string"}}})
        return ia.guard((r or {}).get("resume", ""), ia.allowed_numbers(text)) or None
    except (ia.Stop, OSError):
        return None

def new_week(old, today, stamp):
    limit = (today - timedelta(300)).isoformat()
    done = {h["symbol"] for h in old["history"] if h["date"] >= limit}
    majors = json.loads((ROOT / "config" / "majors.json").read_text("utf-8"))["companies"]
    done |= {m["symbol"] for m in majors} | {a["symbol"] for a in json.loads((ROOT / "config" / "watchlist.json").read_text("utf-8"))["assets"]}
    pools, scanned, passed = candidates(done, today.strftime("%G-%V"))
    print(f"{scanned} entreprises, {passed} passent le premier filtre, {sum(map(len, pools.values()))} assez échangées")
    found, refused, opened = [], {}, 0
    for k, pool in pools.items():
        for q in pool[:STUDY[k]]:
            country = None
            try:
                d = dossier(q["symbol"])
                country = d["info"].get("country")
                if (country if q["zone"] == "us" else country != EU[q["zone"]][1]) and (q["zone"] != "us" or country != "United States"):
                    res, why = None, "siège dans un autre pays"
                else:
                    opened += 1
                    res, why = study(q, d, today)
            except Exception as e:
                res, why = None, f"données illisibles ({type(e).__name__})"
            if res:
                sec = SECTEURS.get(d["info"].get("sector"), d["info"].get("sector") or "")
                found.append({**q, **res, "sector": sec, "country": PAYS.get(country, country), "about": d["info"].get("longBusinessSummary")})
                print(f"  {q['symbol']} : note {res['score']}")
            else:
                refused[why] = refused.get(why, 0) + 1
            time.sleep(0.6)
    print(f"{opened} dossiers ouverts, {len(found)} retenus. Refus : " + ", ".join(f"{v} {k}" for k, v in sorted(refused.items(), key=lambda x: -x[1])))
    best = choose(found)
    if not best:
        raise ia.Stop("Aucune entreprise ne passe tous les filtres cette semaine.")
    picks = [{"symbol": b["symbol"], "name": short_name(b["name"]), "date": today.isoformat(), "country": b["country"], "sector": b["sector"], "currency": b["currency"],
              "cap": round(b["cap_eur"] / 1e9, 2), "about": describe(b["name"], b["about"]), "good": b["good"], "warn": b["warn"], "facts": b["facts"]} for b in best]
    return {"date": today.isoformat(), "scanned": scanned, "passed": passed, "opened": opened, "picks": picks}


# ---------- bulletin de notes ----------
def report(history, today):
    """Performance en euros depuis chaque sélection, comparée au MSCI World."""
    if not history:
        return history
    start = (date.fromisoformat(min(h["date"] for h in history)) - timedelta(8)).isoformat()
    got = closes([h["symbol"] for h in history] + [WORLD], start)
    fx = fx_rates({h["currency"] for h in history}, start)
    world = got.get(WORLD)
    if not world:
        raise ia.Stop("Pas de cours pour le World.")
    def perf(h, day):
        s, r = got.get(h["symbol"]), fx.get(h["currency"])
        if not s or (h["currency"] != "EUR" and not r):
            return None
        val = lambda d: at(s, d) * (at(r, d) if r else 1)
        return round(val(day) / val(h["date"]) - 1, 4), round(at(world, day) / at(world, h["date"]) - 1, 4)
    for h in history:
        p = perf(h, today.isoformat())
        if p:
            h["ret"], h["world"] = p
        for k, days in (("m6", 182), ("m12", 365)):
            end = date.fromisoformat(h["date"]) + timedelta(days)
            if k not in h and end <= today:
                p = perf(h, end.isoformat())
                if p:
                    h[k] = list(p)
    return history

def main():
    path = DATA / "radar.json"
    old = json.loads(path.read_text("utf-8")) if path.exists() else {"weeks": [], "history": []}
    now = datetime.now(timezone.utc)
    today, stamp = now.date(), now.strftime("%Y-%m-%dT%H:%M:%SZ")
    last = old["weeks"][0]["date"] if old["weeks"] else None
    due = "--forcer" in sys.argv or not last or (today - date.fromisoformat(last)).days >= 7
    if not due:                                      # présentation manquante : nouvel essai
        for p in old["weeks"][0]["picks"]:
            if not p.get("about"):
                try:
                    p["about"] = describe(p["name"], (yf().Ticker(p["symbol"]).info or {}).get("longBusinessSummary"))
                    print(f"Présentation de {p['name']} : {p['about'] or 'toujours vide'}")
                    path.write_text(json.dumps(old, ensure_ascii=False, separators=(",", ":"), allow_nan=False), "utf-8")
                except Exception as e:
                    print(f"Présentation de {p['name']} : {type(e).__name__}")
    if not due and (old.get("updated") or "")[:10] == today.isoformat():
        print("Radar déjà à jour aujourd'hui.")
        return
    if due:
        try:
            w = new_week(old, today, stamp)
            old["weeks"] = [w, *[x for x in old["weeks"] if x["date"] != w["date"]]][:8]
            old["history"] = [h for h in old["history"] if h["date"] != w["date"]] + [{k: p[k] for k in ("symbol", "name", "date", "currency")} for p in w["picks"]]
            print("Sélection : " + ", ".join(p["name"] for p in w["picks"]))
        except ia.Stop as e:
            print(e)                                 # on réessaiera au prochain passage
            if not old["history"]:
                return
    try:
        old["history"] = report(old["history"], today)
        old["updated"] = stamp
    except Exception as e:
        print(f"Bulletin non mis à jour ({type(e).__name__})")
    path.write_text(json.dumps(old, ensure_ascii=False, separators=(",", ":"), allow_nan=False), "utf-8")

if __name__ == "__main__":
    main()
