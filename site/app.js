"use strict";
/* Sisme : tout ce qui vient d'une source est inséré en texte, jamais en HTML. */
const $ = s => document.querySelector(s);
const store = {
  get(k, d) { try { const v = localStorage.getItem("sisme:" + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("sisme:" + k, JSON.stringify(v)); } catch { /* stockage indisponible */ } },
  del(k) { try { localStorage.removeItem("sisme:" + k); } catch { /* idem */ } }
};
function el(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "class") n.className = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  n.append(...kids.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false));
  return n;
}
const NS = "http://www.w3.org/2000/svg";
function svg(w, h, d, cls) {
  const s = document.createElementNS(NS, "svg"); s.setAttribute("viewBox", `0 0 ${w} ${h}`); s.setAttribute("aria-hidden", "true"); if (cls) s.setAttribute("class", cls);
  const p = document.createElementNS(NS, "path"); p.setAttribute("d", d); s.append(p); return s;
}

/* ---------- état et données ---------- */
const S = { events: [], assets: [], news: [], meta: {}, ia: { brief: null, events: {} }, lexique: { entries: [] }, radar: { weeks: [], history: [] }, week: 0, rdOpen: null, lexCat: "actu", lexQ: "", lexOpen: null, tab: store.get("tab", "semaine"), cat: "tout", open: null, asset: null, range: "1A", vs: "", newsCat: "tout", busy: false };
const lastVisit = store.get("visit", null);
store.set("visit", new Date().toISOString());
const FILES = ["events", "assets", "news", "meta", "ia", "lexique", "radar"];
const EXTRA = { ia: { brief: null, events: {} }, lexique: { entries: [] }, radar: { weeks: [], history: [] } }; // facultatifs : leur absence ne bloque rien
const DC = "sisme-data";
async function cached(path) { try { const r = await (await caches.open(DC)).match("data/" + path); return r ? await r.json() : null; } catch { return null; } }
async function online(path) {
  const r = await fetch(`data/${path}?t=${Date.now()}`, { cache: "no-store" });
  if (!r.ok) throw new Error("HTTP " + r.status);
  const copy = r.clone(), js = await r.json();
  try { await (await caches.open(DC)).put("data/" + path, copy); } catch { /* sans cache */ }
  return js;
}
async function load(first) {
  if (first) {
    const old = await Promise.all(FILES.map(f => cached(f + ".json")));
    FILES.forEach((f, i) => { old[i] = old[i] || EXTRA[f]; });
    if (old.every(Boolean)) { FILES.forEach((f, i) => S[f] = old[i]); render(); }
  }
  const fresh = await Promise.all(FILES.map(f => EXTRA[f] ? online(f + ".json").catch(async () => await cached(f + ".json") || EXTRA[f]) : online(f + ".json")));
  const changed = JSON.stringify(fresh) !== JSON.stringify(FILES.map(f => S[f]));
  FILES.forEach((f, i) => S[f] = fresh[i]);
  prices.clear(); terms = null;
  if (changed || first) render();
  return changed;
}

/* ---------- dates ---------- */
const DAY = 864e5;
const key = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parse = k => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
const today = () => key(new Date());
const evDay = e => e.utc ? key(new Date(e.utc)) : e.date;
const daysTo = k => Math.round((parse(k) - parse(today())) / DAY);
const cap = s => s[0].toUpperCase() + s.slice(1);
const fmt = (k, o) => parse(k).toLocaleDateString("fr-BE", o);
const short = k => fmt(k, { day: "numeric", month: "short", ...(k.slice(0, 4) !== today().slice(0, 4) && Math.abs(daysTo(k)) > 180 ? { year: "numeric" } : {}) });
function rel(k) { const n = daysTo(k); return n === 0 ? "aujourd’hui" : n === 1 ? "demain" : n < 0 ? "passé" : `dans ${n} j`; }
function ago(t) {
  const m = Math.max(0, Math.round((Date.now() - new Date(t)) / 6e4));
  return m < 1 ? "à l’instant" : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j`;
}
const nf = (v, d = 2) => v.toLocaleString("fr-BE", { minimumFractionDigits: d, maximumFractionDigits: d });
const price = (v, c) => nf(v, v < 1 ? 4 : 2) + (c ? " " + (c === "USD" ? "$" : c === "EUR" ? "€" : c) : "");
const pct = v => (v > 0 ? "+" : v < 0 ? "−" : "") + nf(Math.abs(v)) + " %";
const big = v => v >= 1e9 ? nf(v / 1e9) + " milliards" : v >= 1e6 ? nf(v / 1e6, 0) + " millions" : nf(v, 0);

/* ---------- annonces ---------- */
const ABROAD = { TSM: "de dollars taïwanais", TM: "de yens", NVO: "de couronnes danoises", SAP: "d’euros", ASML: "d’euros" }; // entreprises qui ne publient pas en dollars américains
const STATUS = {
  officielle: ["date officielle", "Publiée par l’organisme lui-même."],
  concordant: ["sources d’accord", "Plusieurs sources donnent la même date. L’entreprise peut encore la changer."],
  estimee: ["date estimée", "Une seule source pour l’instant : à vérifier sur le site de l’entreprise."],
  desaccord: ["sources en désaccord", "Les sources ne donnent pas la même date : à vérifier sur le site de l’entreprise."]
};
const CATS = [["tout", "Tout"], ["suivis", "Mes suivis"], ["resultats", "Résultats"], ["banque", "Banques centrales"], ["eco", "Économie"]];
const TABS = [["jour", "Aujourd’hui", 0], ["semaine", "Semaine", 6], ["mois", "Mois", 30], ["avenir", "À venir", 9999]];
const followed = () => new Set(S.assets.map(a => a.symbol));
const inTab = (e, max) => { const n = daysTo(evDay(e)); return n >= 0 && n <= max; };
const inCat = e => S.cat === "tout" || (S.cat === "suivis" ? followed().has(e.symbol) : e.kind === S.cat);
function wave(mag, kind) { // tracé de sismographe : plus l'annonce compte, plus il secoue
  const a = [3, 6, 9, 12.5, 16][mag - 1] || 3, y = v => (17 - v * a).toFixed(1);
  const w = svg(44, 34, `M1 17H8L11 ${y(.45)}L15 ${y(-.6)}L20 ${y(1)}L25 ${y(-1)}L29 ${y(.55)}L32 ${y(-.3)}L35 17H43`, "wave k-" + kind);
  w.removeAttribute("aria-hidden"); w.setAttribute("role", "img"); w.setAttribute("aria-label", `Magnitude ${mag} sur 5`); return w;
}
const hour = e => e.utc ? new Date(e.utc).toLocaleTimeString("fr-BE", { hour: "2-digit", minute: "2-digit" }) : e.when === "amc" ? "Le soir" : e.when === "bmo" ? "Avant l’ouverture" : "";
function moved(c) { return `${c.source} : ${short(c.from)} → ${short(c.to)}`; }
function eventRow(e) {
  const open = S.open === e.id, d = evDay(e), lastMove = e.changes.at(-1);
  const recent = lastMove && Date.now() - new Date(lastMove.at) < 14 * DAY;
  const row = el("article", { class: "ev" }, el("button", { "aria-expanded": String(open), onclick: () => { S.open = open ? null : e.id; const y = scrollY; render(); scrollTo(0, y); } },
    wave(e.magnitude, e.kind),
    el("span", {}, el("span", { class: "t" }, e.title), el("span", { class: "m" }, el("span", { class: "st-" + e.status }, STATUS[e.status][0]), recent ? el("span", { class: "moved" }, " · date déplacée") : null)),
    el("span", { class: "h" }, el("b", {}, rel(d)), hour(e))));
  if (open) {
    const x = e.expected || {}, det = el("div", { class: "det" }), dl = el("dl");
    const add = (t, ...v) => dl.append(el("dt", {}, t), el("dd", {}, ...v));
    add("Date", cap(fmt(d, { weekday: "long", day: "numeric", month: "long", year: "numeric" })) + (e.utc ? ` à ${hour(e)} (ton heure)` : ""));
    for (const s of e.sources) add(s.name, s.url && /^https:\/\//.test(s.url) ? el("a", { href: s.url, target: "_blank", rel: "noopener noreferrer" }, "voir la source") : short(s.date) + (s.date_end ? ` au ${short(s.date_end)}` : ""));
    if (typeof x.eps === "number") add("Bénéfice attendu", nf(x.eps) + " par action");
    if (typeof x.revenue === "number") add("Ventes attendues", big(x.revenue) + (ABROAD[e.symbol] ? " " + ABROAD[e.symbol] : ""));
    for (const c of e.changes) add("Changement", el("span", { class: "moved" }, moved(c)), ` (${ago(c.at)})`);
    det.append(dl, el("p", { class: "dim" }, e.note || STATUS[e.status][1]));
    if (e.stale) det.append(el("p", { class: "moved" }, "Aucune source n’a répondu au dernier passage : ancienne date conservée."));
    const ia = iaEvent(e); if (ia) det.append(ia);
    if (S.assets.some(a => a.symbol === e.symbol)) det.append(el("button", { class: "btn", onclick: () => { S.asset = e.symbol; location.hash = "cours"; } }, "Voir le cours"));
    row.append(det);
  }
  return row;
}
const safe = u => /^https?:\/\//.test(u);
/* ---------- lexique ---------- */
const KINDS = { personne: "Personne", entreprise: "Entreprise", organisme: "Organisme", crypto: "Crypto", notion: "Notion" };
let terms = null; // tous les noms connus, du plus long au plus court
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function termIndex() {
  if (terms) return terms;
  const map = new Map();
  for (const e of S.lexique.entries) for (const a of new Set([e.name, ...e.aliases])) if (!map.has(a.toLowerCase())) map.set(a.toLowerCase(), e);
  const names = [...new Set(S.lexique.entries.flatMap(e => [e.name, ...e.aliases]))].sort((a, b) => b.length - a.length);
  // les noms propres respectent la casse, sinon « meta » ou « visa » seraient reconnus partout
  terms = { map, re: names.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.map(esc).join("|")})(?![\\p{L}\\p{N}])`, "gu") : null };
  return terms;
}
function rich(text) { // souligne la première apparition de chaque nom connu
  const { map, re } = termIndex(); if (!re) return [text];
  const out = [], seen = new Set(); let at = 0;
  for (const m of text.matchAll(re)) {
    const e = map.get(m[0].toLowerCase()); if (!e || seen.has(e)) continue;
    seen.add(e); out.push(text.slice(at, m.index), el("button", { class: "term", onclick: () => showCard(e) }, m[0])); at = m.index + m[0].length;
  }
  out.push(text.slice(at)); return out;
}
let mentions = { news: null, map: null };
function mentionsOf(e) {
  if (mentions.news !== S.news || mentions.lex !== S.lexique) {
    const { map, re } = termIndex(), by = new Map();
    if (re) for (const n of S.news) for (const x of new Set([...n.title.matchAll(re)].map(m => map.get(m[0].toLowerCase())))) by.set(x, [...(by.get(x) || []), n]);
    mentions = { news: S.news, lex: S.lexique, map: by };
  }
  return mentions.map.get(e) || [];
}
function cardBody(e) {
  const m = mentionsOf(e);
  return [el("p", {}, e.text), m.length ? [el("h3", {}, "Pourquoi on en parle"), el("ul", {}, m.slice(0, 3).map(n => el("li", {}, safe(n.url) ? el("a", { href: n.url, target: "_blank", rel: "noopener noreferrer" }, n.title) : n.title)))] : null,
    e.url ? el("p", { class: "dim small", style: "margin-top:12px" }, "D’après ", el("a", { href: /^https:\/\/[a-z]+\.wikipedia\.org\//.test(e.url) ? e.url : null, target: "_blank", rel: "noopener noreferrer" }, "Wikipédia"), e.main ? ", texte écrit pour Sisme, fiche du " : " (CC BY-SA), fiche du " + new Date(e.made).toLocaleDateString("fr-BE") + ".") : null];
}
function showCard(e) {
  $("#cardt").textContent = e.name;
  $("#cardb").replaceChildren(...[el("p", { class: "dim small" }, [KINDS[e.type], e.short].filter(Boolean).join(" · ")), ...cardBody(e)].flat().filter(Boolean));
  $("#card").showModal(); $("#card").scrollTop = 0;
}
function lexList() {
  const q = fold(S.lexQ.trim()), all = S.lexique.entries;
  let l = q ? all.filter(e => [e.name, ...e.aliases, e.short].some(s => fold(s || "").includes(q))) : S.lexCat === "actu" ? all.filter(e => mentionsOf(e).length) : all.filter(e => S.lexCat === "entreprise" ? ["entreprise", "crypto"].includes(e.type) : S.lexCat === "organisme" ? e.type === "organisme" : e.type === S.lexCat);
  l = [...l].sort((a, b) => S.lexCat === "actu" && !q ? mentionsOf(b).length - mentionsOf(a).length : a.name.localeCompare(b.name, "fr"));
  if (!l.length) return [el("div", { class: "empty" }, q ? "Rien trouvé. Les noms manquants s’ajoutent quand l’actu en parle." : "Les fiches arrivent avec le prochain passage de l’IA.")];
  return l.map(e => {
    const open = S.lexOpen === e.name, n = mentionsOf(e).length;
    return el("article", { class: "lx" }, el("button", { "aria-expanded": String(open), onclick: () => { S.lexOpen = open ? null : e.name; $("#lxl").replaceChildren(...lexList()); } },
      el("span", {}, el("b", {}, e.name), el("span", { class: "dim" }, [KINDS[e.type], e.short].filter(Boolean).join(" · "))), n ? el("span", { class: "n" }, n === 1 ? "1 article" : `${n} articles`) : null),
      open ? el("div", { class: "in" }, cardBody(e)) : null);
  });
}
function viewLexicon() {
  const cats = [["actu", "Dans l’actu"], ["personne", "Personnes"], ["entreprise", "Entreprises et cryptos"], ["organisme", "Organismes"], ["notion", "Notions"]];
  const list = el("div", { id: "lxl" }, lexList());
  return [el("h1", {}, "Lexique"), el("p", { class: "dim" }, "Qui est qui, et c’est quoi. Dans les résumés, touche un nom souligné pour ouvrir sa fiche."),
    el("input", { class: "find", type: "search", placeholder: "Cathie Wood, ETF, SEC…", "aria-label": "Chercher dans le lexique", value: S.lexQ, oninput: e => { S.lexQ = e.target.value; S.lexOpen = null; list.replaceChildren(...lexList()); } }),
    el("div", { class: "chips" }, cats.map(([id, l]) => el("button", { "aria-pressed": String(S.lexCat === id), onclick: () => { S.lexCat = id; S.lexQ = ""; S.lexOpen = null; render(); } }, l))), list];
}

const EXPLAIN = [ // écrites à la main : un petit modèle se trompe trop souvent sur ces mécanismes
  [/Décision de taux de la Fed/, "La Fed fixe le coût de l’argent aux États-Unis. Le ton de la conférence de presse compte souvent autant que la décision.", "Des taux plus bas que prévu, ou l’annonce de baisses à venir : l’argent coûte moins cher.", "Des taux plus hauts que prévu, ou un discours plus dur : ça pèse surtout sur la tech et les cryptos."],
  [/Décision de taux de la BCE/, "La BCE fixe le coût de l’argent en zone euro, donc aussi celui des crédits en Belgique.", "Des taux plus bas que prévu, ou l’annonce de baisses à venir.", "Des taux plus hauts que prévu, ou une inflation jugée encore trop forte."],
  [/Inflation américaine/, "Ce chiffre mesure la hausse des prix aux États-Unis. La Fed s’en sert pour décider de ses taux.", "Une inflation plus basse que prévu : la Fed a moins de raisons de garder des taux élevés.", "Une inflation plus haute que prévu : les taux pourraient rester élevés plus longtemps."],
  [/Emploi américain/, "Ce rapport donne les créations d’emplois et le chômage aux États-Unis.", "Un emploi solide mais sans surchauffe : l’économie tient et la Fed n’a pas à durcir le ton.", "Un chiffre bien trop fort fait craindre des taux élevés, un chiffre très faible fait craindre une récession."]
];
function iaEvent(e) {
  const fixed = EXPLAIN.find(x => x[0].test(e.title)), part = (t, c, l) => l.length ? [el("h3", { class: c }, t), el("ul", {}, l)] : null;
  if (fixed) return el("section", { class: "ia" }, el("p", {}, fixed[1]), part("Souvent bien vu", "up", [el("li", {}, fixed[2])]), part("Souvent mal vu", "down", [el("li", {}, fixed[3])]),
    el("p", { class: "dim small" }, "Explication générale. C’est surtout l’écart avec les attentes qui fait bouger les cours."));
  const x = S.ia.events[e.id]; if (!x || !(x.v >= 2)) return null; // écrit par le modèle, toujours signalé comme tel
  const li = l => (l || []).map(p => el("li", {}, rich(p.text), " ", safe(p.url) ? el("a", { href: p.url, target: "_blank", rel: "noopener noreferrer" }, "source") : null));
  return el("section", { class: "ia" }, el("p", {}, rich(x.resume)), part("Points favorables", "up", li(x.hausse)), part("Points défavorables", "down", li(x.baisse)),
    x.past ? [el("h3", {}, "Les fois précédentes"), el("p", {}, x.past)] : null,
    el("p", { class: "dim small" }, `Écrit par la petite IA de Sisme ${ago(x.made)}. Elle peut se tromper : ouvre la source avant de décider.`));
}
function iaBrief() {
  const b = S.ia.brief; if (!b) return null;
  const d = el("details", { class: "brief", open: store.get("brief", true) }, el("summary", {}, el("h2", {}, "L’essentiel"), el("span", { class: "dim small" }, ago(b.made))),
    el("ul", {}, b.points.map(p => el("li", {}, rich(p.text), " ", safe(p.url) ? el("a", { href: p.url, target: "_blank", rel: "noopener noreferrer" }, "source") : null))),
    el("p", { class: "dim small" }, "Écrit par la petite IA de Sisme à partir des titres de presse. Elle peut se tromper."));
  d.addEventListener("toggle", () => store.set("brief", d.open)); return d;
}
function since() {
  if (!lastVisit) return null;
  const f = followed(), li = [];
  for (const e of S.events) {
    const ch = e.changes.filter(c => c.at > lastVisit);
    if (ch.length) li.push([9, el("li", {}, el("span", { class: "moved" }, "Date déplacée : "), `${e.title} (${moved(ch.at(-1))})`)]);
    else if (e.first_seen > lastVisit) li.push([e.magnitude + (f.has(e.symbol) ? 2 : 0), el("li", {}, `Nouveau : ${e.title}, le ${short(evDay(e))}`)]);
  }
  const n = S.news.filter(x => x.at > lastVisit && (x.kind === "banque" || x.symbols.some(s => f.has(s)))).length;
  if (!li.length && !n) return null;
  li.sort((a, b) => b[0] - a[0]);
  return el("section", { class: "news-since" }, el("h2", {}, "Depuis ta dernière visite"), el("ul", {}, li.slice(0, 5).map(x => x[1]),
    li.length > 5 ? el("li", { class: "dim" }, `et ${li.length - 5} autres annonces ajoutées`) : null,
    n ? el("li", {}, el("a", { href: "#infos" }, n === 1 ? "1 nouveau titre de presse" : `${n} nouveaux titres de presse`)) : null));
}
function viewEvents() {
  const max = TABS.find(t => t[0] === S.tab)[2], out = [el("h1", {}, "Annonces"), since(), iaBrief()];
  out.push(el("div", { class: "tabs", role: "tablist" }, TABS.map(([id, label, m]) => el("button", { role: "tab", "aria-selected": String(S.tab === id), onclick: () => { S.tab = id; S.open = null; store.set("tab", id); render(); } }, label, el("i", {}, String(S.events.filter(e => inTab(e, m) && inCat(e)).length))))));
  out.push(el("div", { class: "chips" }, CATS.map(([id, label]) => el("button", { "aria-pressed": String(S.cat === id), onclick: () => { S.cat = id; S.open = null; render(); } }, label))));
  const list = S.events.filter(e => inTab(e, max) && inCat(e)).sort((a, b) => evDay(a).localeCompare(evDay(b)) || b.magnitude - a.magnitude);
  if (!list.length) { // période vide : on montre quand même la suite
    const next = S.events.filter(e => inTab(e, 9999) && inCat(e)).sort((a, b) => evDay(a).localeCompare(evDay(b)) || b.magnitude - a.magnitude).slice(0, 5);
    out.push(el("div", { class: "empty" }, (S.tab === "jour" ? "Rien de prévu aujourd’hui." : "Rien de prévu sur cette période.") + (next.length ? " Voici les prochaines annonces." : "")));
    list.push(...next);
  }
  let day = null;
  for (const e of list) {
    const d = evDay(e);
    if (d !== day) { day = d; out.push(el("div", { class: "day" }, el("b", {}, cap(fmt(d, { weekday: "long", day: "numeric", month: "long" }))))); }
    out.push(eventRow(e));
  }
  return out;
}

/* ---------- radar ---------- */
const plus = v => pct(v * 100);
function radarCard(p) {
  const open = S.rdOpen === p.symbol, h = S.radar.history.find(x => x.symbol === p.symbol && x.date === p.date), seen = h && typeof h.ret === "number" && daysTo(p.date) <= -7;
  const row = el("article", { class: "rd" }, el("button", { "aria-expanded": String(open), onclick: () => { S.rdOpen = open ? null : p.symbol; const y = scrollY; render(); scrollTo(0, y); } },
    el("span", {}, el("b", {}, p.name), el("span", { class: "dim" }, [p.sector, p.country, `${nf(p.cap, 1)} Md\u00a0€`].filter(Boolean).join(" · "))),
    seen ? el("span", { class: "pf" }, delta(h.ret * 100), el("span", { class: "dim" }, "World " + plus(h.world))) : null));
  if (!open) return row;
  row.append(el("div", { class: "in" }, p.about ? el("p", {}, p.about) : null,
    el("h3", { class: "up" }, "Pourquoi elle est là"), el("ul", {}, p.good.map(x => el("li", {}, x))),
    el("h3", { class: "moved" }, "À surveiller"), p.warn.length ? el("ul", {}, p.warn.map(x => el("li", {}, x))) : el("p", {}, "Aucune alerte dans les chiffres. Ça ne veut pas dire qu’il n’y a pas de risque."),
    el("p", { class: "dim small", style: "margin-top:14px" }, [p.symbol, p.facts.pe ? `${nf(p.facts.pe, 0)} fois le bénéfice` : null, `${p.facts.year < 0 ? "−" : "+"}${nf(Math.abs(p.facts.year) * 100, 0)} % en un an`, "repérée le " + short(p.date)].filter(Boolean).join(" · ")),
    el("div", { class: "row" }, followed().has(p.symbol) ? el("span", { class: "dim" }, "Déjà suivie") : el("button", { class: "btn gold", onclick: () => follow({ s: p.symbol, n: p.name, t: "action" }) }, "Suivre"),
      el("a", { class: "btn", style: "text-decoration:none;color:inherit;display:inline-flex;align-items:center", href: "https://finance.yahoo.com/quote/" + encodeURIComponent(p.symbol), target: "_blank", rel: "noopener noreferrer" }, "Voir les comptes"))));
  return row;
}
function radarScore() {
  const h = S.radar.history.filter(x => typeof x.ret === "number" && daysTo(x.date) <= -7); if (!h.length) return el("div", { class: "score" }, el("h2", {}, "Bulletin du Radar"), el("p", { class: "dim", style: "margin:8px 0 0" }, "Chaque entreprise repérée est suivie en euros et comparée au World. Les premiers chiffres arrivent dans une semaine."));
  const avg = (l, k) => l.reduce((s, x) => s + k(x), 0) / l.length, done = h.filter(x => x.m6), y = h.filter(x => x.m12);
  const line = (t, l, a, b) => [el("dt", {}, t), el("dd", {}, delta(avg(l, a) * 100), el("span", { class: "dim" }, " · World " + plus(avg(l, b))))];
  return el("div", { class: "score" }, el("h2", {}, "Bulletin du Radar"), el("dl", {}, line(`Depuis leur repérage (${h.length})`, h, x => x.ret, x => x.world), done.length ? line(`Après 6 mois (${done.length})`, done, x => x.m6[0], x => x.m6[1]) : null, y.length ? line(`Après 12 mois (${y.length})`, y, x => x.m12[0], x => x.m12[1]) : null,
    el("dt", {}, "Font mieux que le World"), el("dd", {}, `${h.filter(x => x.ret > x.world).length} sur ${h.length}`)),
    el("p", { class: "dim small", style: "margin:0" }, done.length >= 30 ? "En euros, dividendes compris." : "En euros, dividendes compris. Trop tôt pour juger : il faut au moins 6 mois et une trentaine d’entreprises."));
}
function viewRadar() {
  const w = S.radar.weeks[S.week] || S.radar.weeks[0], out = [el("h1", {}, "Radar")];
  if (!w) return [...out, el("div", { class: "empty" }, "La première sélection arrive avec le prochain passage de Sisme.")];
  out.push(el("p", { class: "lead dim" }, `${w.picks.length} entreprises dont on parle peu, choisies par calcul parmi ${nf(w.scanned, 0)} aux États-Unis et en Europe. `, el("b", { style: "color:var(--txt)" }, "À étudier, pas à acheter les yeux fermés.")));
  if (S.radar.weeks.length > 1) out.push(el("div", { class: "chips" }, S.radar.weeks.map((x, i) => el("button", { "aria-pressed": String(x === w), onclick: () => { S.week = i; S.rdOpen = null; render(); } }, i ? short(x.date) : "Cette semaine"))));
  out.push(...w.picks.map(radarCard), radarScore(),
    el("details", { style: "margin-top:18px" }, el("summary", { class: "dim" }, "Comment elles sont choisies"), el("p", { class: "dim small", style: "margin-top:10px" },
      `${nf(w.passed, 0)} entreprises sur ${nf(w.scanned, 0)} ont des ventes en hausse, des bénéfices et peu de dettes. Sisme a ouvert les comptes de ${w.opened} d’entre elles, tirées au sort, et a gardé les mieux notées : croissance régulière, marges, argent vraiment encaissé, dettes, achats des dirigeants. Sont exclues les très petites entreprises, les banques, l’immobilier, celles qui créent beaucoup d’actions et les bénéfices exceptionnels. Ces chiffres décrivent le passé.`)));
  return out;
}

/* ---------- cours ---------- */
const prices = new Map();
async function getPrices(a) {
  if (!a || !a.file) return null;
  if (!prices.has(a.symbol)) prices.set(a.symbol, online(a.file).catch(() => cached(a.file)));
  return prices.get(a.symbol);
}
function spark(v) {
  if (!v || v.length < 2) return el("span");
  const lo = Math.min(...v), hi = Math.max(...v), s = svg(84, 32, "M" + v.map((y, i) => `${(i / (v.length - 1) * 82 + 1).toFixed(1)} ${(29 - (y - lo) / (hi - lo || 1) * 26).toFixed(1)}`).join("L"));
  s.firstChild.setAttribute("style", `fill:none;stroke-width:2;stroke:var(--${v.at(-1) >= v[0] ? "up" : "down"})`); return s;
}
function delta(v) { return el("span", { class: v >= 0 ? "up" : "down" }, pct(v)); }
function viewPrices() {
  const a = S.assets.find(x => x.symbol === S.asset);
  if (a) return viewChart(a);
  return [el("h1", {}, "Cours"), el("p", { class: "dim" }, "Derniers cours enregistrés, avec la variation de la dernière séance. Pour le prix exact, regarde chez ton courtier."),
    ...S.assets.map(x => el("button", { class: "as", onclick: () => { S.asset = x.symbol; S.vs = ""; render(); scrollTo(0, 0); } },
      el("span", {}, el("b", {}, x.name), el("span", { class: "small dim" }, x.symbol + (x.day ? " · " + short(x.day) : ""))), spark(x.spark),
      el("span", { class: "p" }, x.last ? el("b", {}, price(x.last, x.currency)) : el("span", { class: "small dim" }, "en attente"), x.last ? delta((x.last / x.prev - 1) * 100) : null)))];
}
const RANGES = { "1S": 7, "1M": 31, "6M": 183, "1A": 366, "5A": 1830 };
function viewChart(a) {
  const box = el("div", { class: "chart" }), cv = el("canvas", { role: "img", "aria-label": `Graphique du cours de ${a.name}` }), tip = el("div", { class: "tip", "aria-live": "off" }), marks = el("div");
  box.append(cv);
  const others = S.assets.filter(x => x.symbol !== a.symbol && x.file);
  const sel = el("select", { "aria-label": "Comparer avec", onchange: e => { S.vs = e.target.value; render(); } }, el("option", { value: "" }, "Comparer avec…"), others.map(x => el("option", { value: x.symbol, selected: S.vs === x.symbol }, x.name)));
  Promise.all([getPrices(a), getPrices(S.assets.find(x => x.symbol === S.vs))]).then(([p, q]) => {
    if (!cv.isConnected) return;
    if (!p || p.c.length < 2) { box.replaceChildren(el("div", { class: "empty" }, "Le graphique apparaîtra après la première collecte réussie.")); return; }
    drawChart(cv, tip, marks, a, p, q);
  });
  return [el("button", { class: "btn", onclick: () => { S.asset = null; render(); } }, "Toutes les valeurs"), el("h1", { style: "margin-top:18px" }, a.name),
    el("div", { class: "big" }, a.last ? el("strong", {}, price(a.last, a.currency)) : null, a.last ? delta((a.last / a.prev - 1) * 100) : null, a.day ? el("span", { class: "small dim" }, "dernière séance, " + short(a.day)) : null),
    el("div", { class: "row" }, el("div", { class: "seg" }, Object.keys(RANGES).map(r => el("button", { "aria-pressed": String(S.range === r), onclick: () => { S.range = r; render(); } }, r))), others.length ? sel : null),
    tip, box, marks];
}
function drawChart(cv, tip, marks, a, p, q) {
  const from = key(new Date(parse(p.d.at(-1)) - RANGES[S.range] * DAY)), i0 = Math.max(0, p.d.findIndex(d => d >= from));
  const D = p.d.slice(i0), C = p.c.slice(i0);
  let Q = null;
  if (q && q.c.length) { let j = -1; Q = D.map(d => { while (j + 1 < q.d.length && q.d[j + 1] <= d) j++; return j < 0 ? null : q.c[j]; }); }
  const qi = Q ? Q.findIndex(v => v !== null) : 0;                 // départ commun aux deux courbes
  const Y = Q && qi >= 0 ? C.map((v, i) => i < qi ? null : (v / C[qi] - 1) * 100) : C;
  const Z = Q && qi >= 0 ? Q.map(v => v === null ? null : (v / Q[qi] - 1) * 100) : null;
  const M = (p.marks || []).filter(m => m.d >= D[0]).map(m => ({ ...m, i: D.indexOf(m.d) })).filter(m => m.i >= 0);
  const name2 = Z ? S.assets.find(x => x.symbol === S.vs).name : "";
  let hover = null;
  const paint = () => {
    const w = cv.clientWidth, h = cv.clientHeight, r = devicePixelRatio || 1; if (!w) return;
    cv.width = w * r; cv.height = h * r; const g = cv.getContext("2d"); g.scale(r, r); g.font = "13px Archivo, sans-serif";
    const all = [...Y, ...(Z || [])].filter(v => v !== null), lo0 = Math.min(...all), hi0 = Math.max(...all), pad = (hi0 - lo0 || Math.abs(hi0) || 1) * .08, lo = lo0 - pad, hi = hi0 + pad;
    const lab = v => Z ? pct(v).replace(/,\d+/, "") : nf(v, hi < 10 ? 3 : hi < 1000 ? 0 : 0), R = Math.max(g.measureText(lab(hi)).width, g.measureText(lab(lo)).width) + 12, W = w - R, H = h - 28;
    const X = i => D.length < 2 ? 0 : i / (D.length - 1) * (W - 6) + 3, V = v => 8 + (hi - v) / (hi - lo) * (H - 16);
    g.strokeStyle = "#24231f"; g.fillStyle = "#a29d8f"; g.lineWidth = 1; g.textBaseline = "middle";
    const raw = (hi - lo) / 4, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].find(k => k * mag >= raw) * mag;
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) { const y = V(v); g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); g.textAlign = "left"; g.fillText(lab(v), W + 8, y); }
    const n = Math.max(2, Math.floor(W / 110)); g.textBaseline = "alphabetic";
    for (let k = 0; k < n; k++) { const i = Math.round(k / (n - 1) * (D.length - 1)); g.textAlign = k === 0 ? "left" : k === n - 1 ? "right" : "center"; g.fillText(fmt(D[i], S.range === "5A" ? { month: "short", year: "numeric" } : S.range === "1A" ? { month: "short", year: "2-digit" } : { day: "numeric", month: "short" }), X(i), h - 6); }
    const line = (arr, c) => { g.strokeStyle = c; g.lineWidth = 2; g.lineJoin = "round"; g.beginPath(); let on = false; arr.forEach((v, i) => { if (v === null) return; on ? g.lineTo(X(i), V(v)) : g.moveTo(X(i), V(v)); on = true; }); g.stroke(); };
    if (Z) line(Z, "#74b2ff"); line(Y, "#ffcb05");
    for (const m of M) { if (Y[m.i] === null) continue; g.beginPath(); g.arc(X(m.i), V(Y[m.i]), 5.5, 0, 7); g.fillStyle = m.r >= 0 ? "#58cf86" : "#ff7a6b"; g.fill(); g.lineWidth = 2; g.strokeStyle = "#0a0a0a"; g.stroke(); }
    if (hover !== null) { g.strokeStyle = "#a29d8f"; g.lineWidth = 1; g.beginPath(); g.moveTo(X(hover), 0); g.lineTo(X(hover), H); g.stroke(); }
    cv._x = px => Math.max(0, Math.min(D.length - 1, Math.round((px - 3) / (W - 6) * (D.length - 1)))); cv._near = 10 / ((W - 6) / Math.max(1, D.length - 1));
  };
  const say = () => {
    const i = hover ?? D.length - 1, m = hover === null ? null : M.find(m => m.i === i), s = Y.findIndex(v => v !== null);
    tip.replaceChildren();
    if (hover === null) tip.append(el("span", { class: "dim" }, "Sur la période : "), delta((C.at(-1) / C[s] - 1) * 100));
    else tip.append(el("b", {}, fmt(D[i], { day: "numeric", month: "long", year: "numeric" })), " · " + price(C[i], p.currency), Z && Y[i] !== null ? el("span", {}, " · ", delta(Y[i])) : "");
    if (Z && Z[i] !== null) tip.append(el("span", { style: "color:var(--blue)" }, ` · ${name2} `), delta(Z[i]));
    if (m) tip.append(el("br"), typeof m.eps === "number" ? `Résultats : bénéfice de ${nf(m.eps)}${typeof m.exp === "number" ? ` par action, ${nf(m.exp)} attendu` : " par action"}. Réaction : ` : `${m.t}, réaction : `, delta(m.r));
  };
  const at = e => { let i = cv._x(e.clientX - cv.getBoundingClientRect().left); const m = M.map(m => [Math.abs(m.i - i), m.i]).sort((a, b) => a[0] - b[0])[0]; if (m && m[0] <= cv._near) i = m[1]; hover = i; paint(); say(); };
  cv.addEventListener("pointermove", at); cv.addEventListener("pointerdown", at);
  cv.addEventListener("pointerleave", e => { if (e.pointerType !== "mouse") return; hover = null; paint(); say(); });
  new ResizeObserver((_, o) => cv.isConnected ? paint() : o.disconnect()).observe(cv);
  document.fonts?.ready.then(() => cv.isConnected && paint()); say();
  if (M.length) marks.replaceChildren(el("p", { class: "small dim" }, "Les points marquent les résultats publiés : vert si l’action a monté à la séance suivante, rouge si elle a baissé. Touche un point pour le détail."));
  else marks.replaceChildren(el("p", { class: "small dim" }, "Pas de publication de résultats repérée sur cette période."));
}

/* ---------- infos ---------- */
function viewNews() {
  const f = followed(), cats = [["tout", "Tout"], ["suivis", "Mes suivis"], ["banque", "Banques centrales"], ["crypto", "Crypto"]];
  const list = S.news.filter(n => S.newsCat === "tout" || (S.newsCat === "suivis" ? n.symbols.some(s => f.has(s)) : n.kind === S.newsCat));
  return [el("h1", {}, "Infos"), el("div", { class: "chips" }, cats.map(([id, l]) => el("button", { "aria-pressed": String(S.newsCat === id), onclick: () => { S.newsCat = id; render(); } }, l))),
    list.length ? null : el("div", { class: "empty" }, "Aucun titre pour l’instant. Ils arrivent avec la première collecte."),
    ...list.slice(0, 80).map(n => el("a", { class: "nw", href: /^https?:\/\//.test(n.url) ? n.url : null, target: "_blank", rel: "noopener noreferrer" }, el("b", {}, n.title), el("span", {}, [n.source, n.symbols.join(", "), ago(n.at)].filter(Boolean).join(" · "))))];
}

/* ---------- GitHub : + et collecte ---------- */
function repo() {
  const h = location.hostname.match(/^([\w-]+)\.github\.io$/), p = location.pathname.split("/").filter(Boolean)[0];
  return store.get("repo", null) || (h ? `${h[1]}/${p && !p.includes(".") ? p : h[0]}` : "");
}
async function gh(path, opt = {}) {
  const token = store.get("token", "");
  if (!token || !repo()) throw new Error("connexion");
  const r = await fetch(`https://api.github.com/repos/${repo()}/${path}`, { cache: "no-store", ...opt, headers: { Accept: "application/vnd.github+json", Authorization: "Bearer " + token } });
  if (!r.ok) throw new Error(r.status === 401 ? "Clé refusée ou expirée." : r.status === 403 ? "La clé n’a pas les bons droits." : r.status === 404 ? "Projet introuvable avec cette clé." : r.status === 409 ? "conflit" : "GitHub a répondu " + r.status + ".");
  return r.status === 204 ? null : r.json();
}
const b64e = s => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const b64d = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, "")), c => c.charCodeAt(0)));
async function editList(fn, msg, again = true) { // relit toujours la liste avant d'écrire : un autre appareil a pu la changer
  const f = await gh("contents/config/watchlist.json"), js = JSON.parse(b64d(f.content));
  js.assets = fn(js.assets);
  const body = '{\n  "assets": [\n' + js.assets.map(a => "    " + JSON.stringify(a)).join(",\n") + "\n  ]\n}\n";
  try { await gh("contents/config/watchlist.json", { method: "PUT", body: JSON.stringify({ message: msg, content: b64e(body), sha: f.sha }) }); }
  catch (e) { if (e.message === "conflit" && again) return editList(fn, msg, false); throw e; }
}
function needKey(e) { if (e.message === "connexion") { $("#dlg").close(); location.hash = "reglages"; toast("Connecte d’abord cet appareil à GitHub, ci-dessous."); } else toast(e.message); }
async function follow(c) {
  try {
    await editList(l => l.some(a => a.symbol === c.s) ? l : [...l, { symbol: c.s, name: c.n, type: c.t }], `Suivre ${c.s}`);
    if (!S.assets.some(a => a.symbol === c.s)) S.assets.push({ symbol: c.s, name: c.n, type: c.t, file: null });
    $("#dlg").close(); render(); toast(`${c.n} ajouté. Les données arrivent dans quelques minutes.`); watchUpdate();
  } catch (e) { needKey(e); }
}
async function unfollow(a) {
  if (!confirm(`Ne plus suivre ${a.name} ?`)) return;
  try { await editList(l => l.filter(x => x.symbol !== a.symbol), `Ne plus suivre ${a.symbol}`); S.assets = S.assets.filter(x => x.symbol !== a.symbol); render(); toast(`${a.name} retiré.`); } catch (e) { needKey(e); }
}
let watching = false;
async function watchUpdate() { // attend que GitHub ait publié la nouvelle collecte (10 min maximum)
  if (watching) return; watching = true;
  const was = S.meta.updated;
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 15000));
    try { if ((await online("meta.json")).updated !== was) { await load(); toast("Nouvelle collecte reçue."); break; } } catch { /* on réessaie */ }
  }
  watching = false;
}
async function collect() {
  try { await gh("actions/workflows/sisme.yml/dispatches", { method: "POST", body: JSON.stringify({ ref: "main" }) }); toast("Collecte complète lancée. Compte quelques minutes."); watchUpdate(); } catch (e) { needKey(e); }
}
async function refresh() {
  if (S.busy) return; S.busy = true; $("#refresh").classList.add("busy");
  try { toast(await load() ? "C’est à jour." : `Déjà à jour. Dernière collecte ${ago(S.meta.updated)}.`); } catch { toast("Pas de connexion : dernières données enregistrées."); }
  S.busy = false; $("#refresh").classList.remove("busy");
}

/* ---------- réglages ---------- */
function viewSettings() {
  const tok = store.get("token", ""), rep = el("input", { id: "rep", value: repo(), placeholder: "compte/sisme", autocomplete: "off", spellcheck: "false" }), t = el("input", { id: "tok", type: "password", placeholder: "github_pat_…", autocomplete: "off" });
  const save = async () => {
    store.set("repo", rep.value.trim()); store.set("token", t.value.trim());
    try { await gh("contents/config/watchlist.json"); toast("Appareil connecté."); render(); } catch (e) { store.del("token"); toast(e.message === "connexion" ? "Remplis les deux cases." : e.message); }
  };
  return [el("h1", {}, "Réglages"),
    el("section", { class: "set" }, el("h2", {}, "Connexion à GitHub"), tok
      ? [el("p", { class: "dim" }, `Cet appareil est connecté à ${repo()}.`), el("button", { class: "btn", onclick: () => { store.del("token"); render(); } }, "Déconnecter cet appareil")]
      : [el("p", { class: "dim" }, "Nécessaire seulement pour ajouter une valeur ou lancer une collecte depuis cet appareil. La clé reste dans ce navigateur. Le guide explique comment la créer."),
        el("div", { class: "row" }, el("label", { for: "rep" }, "Projet"), rep), el("div", { class: "row", style: "margin:10px 0" }, el("label", { for: "tok" }, "Clé"), t), el("button", { class: "btn gold", onclick: save }, "Connecter")]),
    el("section", { class: "set" }, el("h2", {}, "Collecte"), el("p", { class: "dim" }, S.meta.updated ? `Dernière collecte ${ago(S.meta.updated)}. Automatique 4 fois par jour.` : "Pas encore de collecte."), el("button", { class: "btn", onclick: collect }, "Lancer une collecte complète")),
    el("section", { class: "set" }, el("h2", {}, "Valeurs suivies"), S.assets.map(a => el("div", { class: "wl" }, el("span", {}, a.name, el("span", { class: "dim small" }, " " + a.symbol)), el("button", { class: "btn", "aria-label": `Ne plus suivre ${a.name}`, onclick: () => unfollow(a) }, "Retirer")))),
    el("section", { class: "set" }, el("h2", {}, "État des sources"), (S.meta.sources || []).length ? S.meta.sources.map(s => el("div", { class: "src" }, el("i", { class: s.state }), el("span", {}, s.name, el("span", { class: "dim small" }, ` · ${s.state === "ok" ? "fonctionne" : s.state === "cle" ? "à compléter" : "en panne"}${s.detail ? ", " + s.detail : ""}${!s.ok && s.last_ok ? ", dernière réussite " + ago(s.last_ok) : ""}`)))) : el("p", { class: "dim" }, "L’état apparaîtra après la première collecte.")),
    el("section", { class: "set" }, el("p", { class: "dim small" }, "Sisme informe, il ne conseille pas. Les dates et les cours viennent de sources gratuites qui peuvent se tromper : vérifie toujours avant d’acheter ou de vendre."))];
}

/* ---------- recherche ---------- */
let catalog = null;
const fold = s => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
async function search() {
  const raw = $("#q").value.trim(), q = fold(raw), box = $("#hits");
  if (!catalog) { try { catalog = await online("catalog.json"); } catch { catalog = await cached("catalog.json") || []; } }
  if (fold($("#q").value.trim()) !== q) return;
  if (!q) { box.replaceChildren(el("p", { class: "dim small", style: "margin-top:12px" }, "Actions, ETF, indices et cryptos.")); return; }
  const f = followed(), sc = c => { const s = fold(c.s), n = fold(c.n); return s === q ? 0 : n.startsWith(q) ? 1 : s.startsWith(q) ? 2 : n.includes(" " + q) ? 3 : n.includes(q) ? 4 : 9; };
  const hits = catalog.map(c => [sc(c), c]).filter(x => x[0] < 9).sort((a, b) => a[0] - b[0]).slice(0, 12).map(x => x[1]);
  const btn = c => el("button", { class: "hit", disabled: f.has(c.s), onclick: e => { e.currentTarget.disabled = true; follow(c).finally(() => search()); } }, el("span", {}, c.n), el("span", { class: "dim small" }, f.has(c.s) ? "déjà suivi" : `${c.s} · ${c.t}`));
  const code = raw.toUpperCase(), free = /^[\^A-Z0-9][A-Z0-9.\-=^]{0,14}$/.test(code) && !hits.some(h => h.s === code);
  box.replaceChildren(...hits.map(btn), free ? el("div", { class: "row", style: "margin-top:14px" }, el("span", { class: "small dim" }, `Pas dans la liste ? Suivre le code Yahoo ${code} comme :`), ["action", "etf", "crypto"].map(t => el("button", { class: "btn", onclick: () => follow({ s: code, n: code, t }) }, t === "etf" ? "ETF" : cap(t)))) : "");
}

/* ---------- affichage ---------- */
let tt; function toast(m) { const t = $("#toast"); t.textContent = m; t.classList.add("on"); clearTimeout(tt); tt = setTimeout(() => t.classList.remove("on"), 4200); }
const VIEWS = { annonces: viewEvents, lexique: viewLexicon, radar: viewRadar, cours: viewPrices, infos: viewNews, reglages: viewSettings };
function render() {
  const v = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : "annonces";
  document.querySelectorAll(".nav a, #gear").forEach(a => a.hash === "#" + v ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  const down = (S.meta.sources || []).filter(s => s.state === "panne").length;
  $("#fresh").textContent = S.meta.updated ? ago(S.meta.updated) + (down ? ` · ${down} en panne` : "") : "";
  $("#main").replaceChildren(...VIEWS[v]().flat().filter(Boolean));
}
addEventListener("hashchange", () => { S.open = null; if (location.hash !== "#cours") S.asset = null; render(); scrollTo(0, 0); });
document.querySelector('.nav a[href="#cours"]').addEventListener("click", () => { if (location.hash === "#cours") { S.asset = null; render(); } });
$("#add").onclick = () => { $("#q").value = ""; $("#dlg").showModal(); search(); };
$("#dclose").onclick = () => $("#dlg").close();
$("#dlg").addEventListener("click", e => { if (e.target === $("#dlg")) $("#dlg").close(); });
$("#q").addEventListener("input", search);
$("#cclose").onclick = () => $("#card").close();
$("#card").addEventListener("click", e => { if (e.target === $("#card")) $("#card").close(); });
let hold, held = false; const rb = $("#refresh");
rb.addEventListener("pointerdown", () => { held = false; hold = setTimeout(() => { held = true; collect(); }, 700); });
for (const t of ["pointerup", "pointerleave", "pointercancel"]) rb.addEventListener(t, () => clearTimeout(hold));
rb.addEventListener("contextmenu", e => e.preventDefault());
rb.addEventListener("click", () => { if (held) { held = false; return; } refresh(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) load().catch(() => {}); }); // retour dans l'app = actualisation
load(true).catch(() => { if (!S.events.length) $("#main").replaceChildren(el("div", { class: "empty" }, "Impossible de charger les données. Vérifie ta connexion, puis appuie sur Actualiser.")); else toast("Hors ligne : dernières données enregistrées."); });
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
