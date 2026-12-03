// I reparti della cassa: in quali gruppi si scelgono i piatti quando si prende una comanda (vedi 0037). Solo logica.
//
// Ogni piatto può avere un «reparto di cassa» suo; se non ce l'ha, vale la categoria del magazzino, come prima.
// Il reparto vale SOLO per la cassa: categorie, costi, magazzino e menu non cambiano.

export const NASCOSTO = "Non in cassa";
// L'ordine in cui compaiono in cassa: prima da mangiare, poi da bere. Un reparto che non è qui va in fondo, per nome.
export const REPARTI = ["Antipasti", "Primi", "Secondi", "Pizze", "Contorni e insalate", "Dessert",
  "Analcolici", "Birre", "Vini", "Aperitivi e cocktail", "Caffè e amari"];

const vero = (x) => x === true || x === 1;
const semplice = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export function repartoDi(p) { return String((p && p.reparto_cassa) || "").trim() || (p && p.categoria) || "Senza categoria"; }
export const inCassa = (p) => repartoDi(p) !== NASCOSTO;
// I reparti da mostrare per questi piatti, nell'ordine della cassa.
export function elenco(piatti) {
  const posto = (r) => { const i = REPARTI.indexOf(r); return i < 0 ? REPARTI.length : i; };
  return Array.from(new Set((piatti || []).filter(inCassa).map(repartoDi))).sort((a, b) => posto(a) - posto(b) || a.localeCompare(b, "it"));
}

const DA_BERE = /alcolic|caffett|bevand|birr|liquor|vini|vino|drink|bibit/;
const REGOLE_BERE = [
  // prima i miscelati: «Spritz cynar» è un cocktail, non un amaro
  ["Aperitivi e cocktail", /spritz|sprtz|negroni|americano|cuba libre|tonic|cocktail|coktail|mojito|moscow|bellini/],
  ["Birre", /birr|\bipa\b|blanche|weiss|icnusa|ichnusa|corona|poretti|tennent|beck|peroni|moretti|heineken|menabrea|^(chiara|rossa|bionda|scura) (piccola|media|grande)/],
  ["Caffè e amari", /caff|\borzo\b|decaffeinato|cappuccino|ginseng|tisana|camomilla/],
  ["Caffè e amari", /amar[oi]|grappa|limoncello|sambuca|\brum\b|brancamenta|whisk|jeger|jager|unicum|fernet|montenegro|cynar|liquor|vodka|\bgin\b|cognac|brandy/],
  ["Vini", /vin[oi]|calice|prosecco|spumante|chianti|chardonnay|chardonay|brunello|montepulciano|passerina|pecorino|vermentino|falanghina|morellino|aglianico|montalcino|franciacorta|lambrusco/],
  ["Analcolici", /acqua|coca|fanta|sprite|\bthe\b|\bte\b|succo|lemon|aranciat|chinotto|gassosa|cedrata|analcolic/],
];
// Il reparto che si propone per un piatto, guardando categoria e nome. Vuoto = nessuna proposta: resta la categoria.
// È solo un punto di partenza: il titolare lo corregge dalla pagina Reparti.
export function proposto(p) {
  const nome = semplice(p.nome), cat = semplice(p.categoria);
  if (vero(p.aggiunta)) return "";
  if (vero(p.senza_merce) || cat === "senza merce") return /acqua/.test(nome) ? "Analcolici" : NASCOSTO;
  if (/pizz/.test(cat)) return "Pizze";
  if (/insalat|contorn/.test(cat)) return "Contorni e insalate";
  for (const r of ["Antipasti", "Primi", "Secondi", "Dessert"]) if (cat.startsWith(semplice(r).slice(0, 6))) return r;
  if (/dolc/.test(cat)) return "Dessert";
  if (!DA_BERE.test(cat)) return "";
  if (/birr/.test(nome)) return "Birre";               // anche analcolica e senza glutine: tutte le birre insieme
  for (const [reparto, regola] of REGOLE_BERE) if (regola.test(nome)) return reparto;
  if (/analcolic|bibit|drink/.test(cat)) return "Analcolici";
  if (/birr/.test(cat)) return "Birre";
  if (/liquor/.test(cat)) return "Caffè e amari";
  return "";
}
// Per la pagina Reparti: a quali piatti la proposta cambierebbe qualcosa. soloVuoti = non toccare quelli già scelti a mano.
export function daProporre(piatti, soloVuoti) {
  return (piatti || []).filter((p) => p.stato !== "archiviato" && !vero(p.aggiunta))
    .map((p) => ({ piatto: p, reparto: proposto(p) }))
    // chi è già nel gruppo giusto (anche solo per la sua categoria) non si tocca
    .filter((x) => x.reparto && x.reparto !== repartoDi(x.piatto) && !(soloVuoti && String(x.piatto.reparto_cassa || "").trim()));
}
// Ogni reparto ha un disegnino e un colore: in cassa si riconosce a colpo d'occhio, senza leggere.
// Si guarda il nome: vale anche per un reparto inventato dal titolare («Vini rossi» prende il calice).
const ASPETTO = [
  [/pizz/, "🍕", "#fb923c"], [/antipast/, "🍤", "#f59e0b"], [/prim/, "🍝", "#facc15"], [/second/, "🍖", "#ef4444"],
  [/insalat|contorn|verdur/, "🥗", "#22c55e"], [/dessert|dolc/, "🍰", "#ec4899"],
  [/birr/, "🍺", "#eab308"], [/vin[oi]|calic|bollicin|spumant/, "🍷", "#c026d3"], [/aperitiv|cocktail|spritz/, "🍹", "#fb7185"],
  [/caff|amar|liquor|digestiv/, "☕", "#b7791f"], [/analcolic|bibit|bevand|acqua|drink/, "🥤", "#38bdf8"],
  [/pesce|mare/, "🐟", "#22d3ee"], [/carne|grigl/, "🥩", "#f87171"], [/panin|hamburger/, "🍔", "#f59e0b"], [/bambin|baby/, "🧒", "#a3e635"]];
export function aspetto(reparto) {
  const n = semplice(reparto), t = ASPETTO.find((x) => x[0].test(n));
  return t ? { icona: t[1], colore: t[2] } : { icona: "🍽️", colore: "#94a3b8" };
}

// Le aggiunte in cassa stanno in quattro gruppi, ognuno col suo colore: se chiedono le zucchine si va nel verde.
// Il gruppo si ricava dal nome dell'aggiunta e, se il nome non dice niente, dalla categoria che il suo ingrediente
// ha in magazzino.
export const GRUPPI_AGGIUNTE = [
  { id: "latticini", nome: "Latticini", icona: "🧀" }, { id: "carne", nome: "Carne e insaccati", icona: "🥓" },
  { id: "verdure", nome: "Verdure", icona: "🥬" }, { id: "altro", nome: "Altro", icona: "➕" }];
const REGOLE_AGGIUNTE = [
  ["latticini", /lattic|formagg|mozzarell|fiordilatte|fior di latte|burrat|bufal|ricott|scamorz|gorgonzol|parmigian|grana|pecorino|panna|stracciatell|provol|mascarpon|taleggi|caciocavall/],
  ["carne", /carne|salum|insaccat|prosciutt|salam|salsicc|wurstel|speck|pancett|nduja|ventricin|sbriciolon|mortadell|bresaol|guancial|porchett|pollo|manzo|lardo|spianata|cotto|crudo/],
  ["verdure", /verdur|frutta|ortagg|zucchin|melanzan|peperon|fungh|cipoll|pomodo|rucol|basilic|carciof|carcif|cime di rapa|friariell|patat|oliv[ea]|spinac|insalat|radicchi|aglio|mais|capper|asparag|broccol|porcin/]];
export function gruppoAggiunta(nome, categoriaArticolo) {
  for (const testo of [semplice(nome), semplice(categoriaArticolo)]) {
    if (/olio/.test(testo) && testo === semplice(nome)) continue;        // «olio d'oliva» non è una verdura
    const t = REGOLE_AGGIUNTE.find((x) => x[1].test(testo));
    if (t) return t[0];
  }
  return "altro";
}
// Le aggiunte divise nei gruppi, ognuno in ordine alfabetico; i gruppi vuoti non ci sono. gruppoDi(a) → id del gruppo.
export function aggiunteInGruppi(aggiunte, gruppoDi) {
  return GRUPPI_AGGIUNTE.map((g) => Object.assign({}, g, { voci: (aggiunte || []).filter((a) => gruppoDi(a) === g.id).sort((a, b) => String(a.nome).localeCompare(String(b.nome), "it")) }))
    .filter((g) => g.voci.length);
}

// Le birre alla spina si riconoscono dal nome («CHIARA MEDIA», «IPA PICCOLA»): in cassa stanno in cima al loro
// reparto, un colore per tipo e una sfumatura per misura (piccola più chiara, media piena), così si trovano a colpo.
const TIPI_SPINA = ["chiara", "rossa", "ipa", "blanche"], MISURE_SPINA = ["piccola", "media", "grande"];
export function spina(p) {
  const m = /^(chiara|bionda|rossa|ipa|blanche|weiss)\s+(piccola|media|grande)\b/.exec(semplice(p && p.nome).trim());
  if (!m) return null;
  const tipo = m[1] === "bionda" ? "chiara" : m[1] === "weiss" ? "blanche" : m[1];
  return { tipo: tipo, misura: m[2], ordine: TIPI_SPINA.indexOf(tipo) * 10 + MISURE_SPINA.indexOf(m[2]) };
}
// I piatti di un reparto nell'ordine in cui si mostrano: prima le spine (per tipo, poi piccola e media), poi il resto per nome.
export function inOrdine(piatti) {
  return (piatti || []).slice().sort((a, b) => {
    const x = spina(a), y = spina(b);
    if (x && y) return x.ordine - y.ordine;
    if (x || y) return x ? -1 : 1;
    return String(a.nome).localeCompare(String(b.nome), "it");
  });
}
// Le spine di un elenco, a righe di due: [piccola, media] per ogni tipo, nell'ordine dei tipi. Una misura che non
// c'è lascia il posto vuoto (null). Una «grande» va su una riga sua, a destra.
export function righeSpine(piatti) {
  const perTipo = new Map();
  (piatti || []).forEach((p) => { const s = spina(p); if (!s) return; if (!perTipo.has(s.tipo)) perTipo.set(s.tipo, {}); if (!perTipo.get(s.tipo)[s.misura]) perTipo.get(s.tipo)[s.misura] = p; });
  const out = [];
  TIPI_SPINA.filter((t) => perTipo.has(t)).forEach((t) => {
    const m = perTipo.get(t);
    if (m.piccola || m.media) out.push([m.piccola || null, m.media || null]);
    if (m.grande) out.push([null, m.grande]);
  });
  return out;
}
export function pulisciReparto(testo) { return String(testo || "").replace(/\s+/g, " ").trim().slice(0, 40); }
