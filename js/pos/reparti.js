// I reparti della cassa: in quali gruppi si scelgono i piatti quando si prende una comanda (vedi 0037). Solo logica.
//
// Ogni piatto può avere un «reparto di cassa» suo; se non ce l'ha, vale la categoria del magazzino, come prima.
// Il reparto vale SOLO per la cassa: categorie, costi, magazzino e menu non cambiano.

export const NASCOSTO = "Non in cassa";
// L'ordine in cui compaiono in cassa: prima da mangiare, poi da bere. Un reparto che non è qui va in fondo, per nome.
export const REPARTI = ["Antipasti", "Primi", "Secondi", "Pizze", "Contorni e insalate", "Dessert",
  "Bevande", "Birre", "Vini", "Aperitivi e cocktail", "Caffè e amari"];

const vero = (x) => x === true || x === 1;
const semplice = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

// Nomi diversi per lo stesso reparto finiscono insieme: quelli usati dalle prime versioni («Caffetteria», «Amari e
// liquori», «Analcolici») e le categorie del magazzino che in cassa stanno con un altro gruppo («Contorni», «Insalate»).
// Così in cassa non compaiono mai due reparti per la stessa cosa, anche se un piatto nuovo non è stato ancora sistemato.
const STESSO = { "caffetteria": "Caffè e amari", "amari e liquori": "Caffè e amari", "liquori": "Caffè e amari", "amari": "Caffè e amari", "caffe e amari": "Caffè e amari",
  "contorni": "Contorni e insalate", "insalate": "Contorni e insalate", "contorni e insalate": "Contorni e insalate",
  "analcolici": "Bevande", "bevande analcoliche": "Bevande", "bibite": "Bevande", "bevande": "Bevande", "pizza": "Pizze" };
export function canonico(nome) { const n = String(nome || "").replace(/\s+/g, " ").trim(); return STESSO[semplice(n)] || n; }
export function repartoDi(p) { return canonico(String((p && p.reparto_cassa) || "").trim() || (p && p.categoria) || "") || "Senza categoria"; }
export const inCassa = (p) => repartoDi(p) !== NASCOSTO;
// I reparti da mostrare per questi piatti, nell'ordine della cassa.
export function elenco(piatti) {
  const posto = (r) => { const i = REPARTI.indexOf(r); return i < 0 ? REPARTI.length : i; };
  return Array.from(new Set((piatti || []).filter(inCassa).map(repartoDi))).sort((a, b) => posto(a) - posto(b) || a.localeCompare(b, "it"));
}

// ----- l'ordine dei reparti lo sceglie il titolare, dalla cassa -----
// L'ordine di serie è REPARTI qui sopra. Il titolare lo cambia dalla cassa («⇅ Ordina» in fondo alla striscia dei
// reparti): la scelta è una riga del registro (tipo «reparti_ordine», senza tavolo), così arriva da sola a tutti i
// tablet come ogni altra cosa della cassa, vale anche senza rete e resta scritto chi l'ha cambiata e quando.
// Vale l'ultima riga. Un reparto nato dopo (che nella scelta non c'è) va in fondo, nell'ordine di serie.
export const TIPO_ORDINE = "reparti_ordine";
export function ordineScelto(eventi) {
  let ultima = null;
  (eventi || []).forEach((e) => {
    if (!e || e.tipo !== TIPO_ORDINE) return;
    if (!ultima || String(e.avvenuto_il) > String(ultima.avvenuto_il) || (String(e.avvenuto_il) === String(ultima.avvenuto_il) && (Number(e.seq) || 0) > (Number(ultima.seq) || 0))) ultima = e;
  });
  if (!ultima) return null;
  let d = ultima.dati;
  if (typeof d === "string") { try { d = JSON.parse(d || "{}"); } catch (x) { d = {}; } }
  const lista = d && Array.isArray(d.ordine) ? d.ordine.map((x) => String(x || "").trim()).filter(Boolean) : [];
  return lista.length ? lista : null;   // una scelta vuota = «torna all'ordine di serie»
}
// I reparti che ci sono (già nell'ordine di serie) messi nell'ordine scelto.
export function nellOrdineScelto(lista, scelto) {
  if (!scelto || !scelto.length) return (lista || []).slice();
  const ci = new Set(lista || []);
  const prima = scelto.filter((r, i) => ci.has(r) && scelto.indexOf(r) === i);
  return prima.concat((lista || []).filter((r) => prima.indexOf(r) < 0));
}
// Sposta di un posto il reparto in posizione i (passo −1 = prima, +1 = dopo). Ai due capi non succede niente.
export function spostaReparto(lista, i, passo) {
  const out = (lista || []).slice(), j = i + passo;
  if (i < 0 || i >= out.length || j < 0 || j >= out.length) return out;
  const x = out[i]; out[i] = out[j]; out[j] = x;
  return out;
}
// La riga da scrivere nel registro. Lista vuota = si torna all'ordine di serie.
export function datiOrdine(lista) {
  const visti = new Set();
  return { ordine: (lista || []).map((x) => String(x || "").trim().slice(0, 60)).filter((x) => { if (!x || visti.has(x)) return false; visti.add(x); return true; }).slice(0, 60) };
}

const DA_BERE = /alcolic|caffett|bevand|birr|liquor|vini|vino|drink|bibit/;
const REGOLE_BERE = [
  // prima i miscelati: «Spritz cynar» è un cocktail, non un amaro
  ["Aperitivi e cocktail", /spritz|sprtz|negroni|americano|cuba libre|tonic|cocktail|coktail|mojito|moscow|bellini/],
  ["Birre", /birr|\bipa\b|blanche|weiss|icnusa|ichnusa|corona|poretti|tennent|beck|peroni|moretti|heineken|menabrea|^(chiara|rossa|bionda|scura) (piccola|media|grande)/],
  ["Caffè e amari", /caff|\borzo\b|decaffeinato|cappuccino|ginseng|tisana|camomilla/],
  ["Caffè e amari", /amar[oi]|grappa|limoncello|sambuca|\brum\b|brancamenta|whisk|jeger|jager|unicum|fernet|montenegro|cynar|liquor|vodka|\bgin\b|cognac|brandy/],
  // il vino sfuso (calice, mezzo, litro) è ciò che si serve di più: sta con le bevande, non con le bottiglie
  ["Bevande", /(calice|1\/2|mezzo|\b1 ?l\b|litro|sfus|della casa|caraffa|quartino).*(vin|bianc|ross|prosecc)|(vin|bianc|ross|prosecc).*(calice|1\/2|mezzo|\b1 ?l\b|litro|sfus|della casa|caraffa|quartino)/],
  ["Vini", /vin[oi]|calice|prosecco|spumante|chianti|chardonnay|chardonay|brunello|montepulciano|passerina|pecorino|vermentino|falanghina|morellino|aglianico|montalcino|franciacorta|lambrusco/],
  ["Bevande", /acqua|coca|fanta|sprite|\bthe\b|\bte\b|succo|lemon|aranciat|chinotto|gassosa|cedrata|analcolic/],
];
// Il reparto che si propone per un piatto, guardando categoria e nome. Vuoto = nessuna proposta: resta la categoria.
// È solo un punto di partenza: il titolare lo corregge dalla pagina Reparti.
export function proposto(p) {
  const nome = semplice(p.nome), cat = semplice(p.categoria);
  if (vero(p.aggiunta)) return "";
  if (vero(p.senza_merce) || cat === "senza merce") return /acqua/.test(nome) ? "Bevande" : NASCOSTO;
  if (/pizz/.test(cat)) return "Pizze";
  if (/insalat|contorn/.test(cat)) return "Contorni e insalate";
  for (const r of ["Antipasti", "Primi", "Secondi", "Dessert"]) if (cat.startsWith(semplice(r).slice(0, 6))) return r;
  if (/dolc/.test(cat)) return "Dessert";
  if (!DA_BERE.test(cat)) return "";
  if (/birr/.test(nome)) return "Birre";               // anche analcolica e senza glutine: tutte le birre insieme
  for (const [reparto, regola] of REGOLE_BERE) if (regola.test(nome)) return reparto;
  if (/analcolic|bibit|drink/.test(cat)) return "Bevande";
  if (/birr/.test(cat)) return "Birre";
  if (/liquor/.test(cat)) return "Caffè e amari";
  return "";
}
// Per la pagina Reparti: a quali piatti la proposta cambierebbe qualcosa. soloVuoti = non toccare quelli già scelti a mano.
// soloVuoti = vero: solo i piatti senza reparto. falso: tutti quelli che la proposta metterebbe altrove.
// spostati(piatti) = quelli che un reparto ce l'hanno già, ma secondo le regole di oggi starebbero in un altro
// (per esempio il vino sfuso, che prima andava coi vini e ora con le bevande): si mostrano prima di spostarli.
export function spostati(piatti) { return daProporre(piatti, false).filter((x) => String(x.piatto.reparto_cassa || "").trim()); }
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
  return GRUPPI_AGGIUNTE.map((g) => Object.assign({}, g, { voci: (aggiunte || []).filter((a) => gruppoDi(a) === g.id).sort((a, b) => nomeCassa(a).localeCompare(nomeCassa(b), "it")) }))
    .filter((g) => g.voci.length);
}

// Le birre alla spina si riconoscono dal nome («CHIARA MEDIA», «IPA PICCOLA»): in cassa stanno in cima al loro
// reparto, un colore per tipo e una sfumatura per misura (piccola più chiara, media piena), così si trovano a colpo.
const TIPI_SPINA = ["chiara", "rossa", "ipa", "blanche"], MISURE_SPINA = ["piccola", "media", "grande"];
export function spina(p) {
  const n = semplice(p && p.nome).trim();
  // Una spina ha la misura nel nome («CHIARA MEDIA», «Poretti 9 Luppoli IPA (Piccola)») ed è una birra: la parola
  // della misura da sola non basta, altrimenti anche una «frittura piccola» finirebbe fra le spine.
  const m = /\b(piccola|media|grande)\b/.exec(n);
  if (!m || !/birr|luppol|\bipa\b|blanche|weiss|lager|pils|spina|\b(chiara|bionda|rossa|scura)\b/.test(n)) return null;
  const tipo = /\bipa\b|india pale/.test(n) ? "ipa" : /blanche|weiss|weizen/.test(n) ? "blanche" : /ross|\bred\b|ambrat/.test(n) ? "rossa" : "chiara";
  return { tipo: tipo, misura: m[1], ordine: TIPI_SPINA.indexOf(tipo) * 10 + MISURE_SPINA.indexOf(m[1]) };
}
// I piatti di un reparto nell'ordine in cui si mostrano: prima le spine (per tipo, poi piccola e media), poi il resto per nome.
// Di che tipo è una birra, dal nome: vale per le spine e per le bottiglie. Quattro tipi, quattro colori.
// Chi non dice niente nel nome è una lager (chiara): Beck's, Corona, Ichnusa, analcolica, senza glutine…
export function birra(p) {
  const s = spina(p);
  if (s) return s.tipo;
  const n = semplice(p && p.nome);
  if (/\bipa\b|india pale|pale ale|apa\b/.test(n)) return "ipa";
  if (/blanche|weiss|weizen|bianca|witbier/.test(n)) return "blanche";
  if (/ross|\bred\b|ambrat|amber|doppio malto|bock|scura|stout/.test(n)) return "rossa";
  return "chiara";
}
export const repartoDiBirre = (reparto) => /birr/.test(semplice(reparto));

// Un vino è bianco o rosso? Dal nome: prima le parole chiare («bianco», «rosso»), poi i vitigni e le zone più comuni.
// null = non si capisce (resta del colore normale). Serve solo dentro i reparti dei vini.
const BIANCHI = /chardonn?ay|vermentino|falanghina|passerina|pecorino|prosecco|spumante|greco|fiano|pinot grigio|sauvignon|gewurz|ribolla|vernaccia|trebbiano|franciacorta|muller|soave|lugana|verdicchio|moscato|bollicin/;
const ROSSI = /chianti|brunello|montepulciano|morellino|aglianico|montalcino|nero d.avola|primitivo|barolo|barbera|sangiovese|merlot|cabernet|syrah|nebbiolo|bolgheri|lambrusco|amarone|valpolicella|negroamaro|dolcetto|pinot nero/;
export function vino(p) {
  const n = semplice(p && p.nome);
  if (/bianc/.test(n)) return "bianco";
  if (/ross/.test(n)) return "rosso";
  if (BIANCHI.test(n)) return "bianco";
  if (ROSSI.test(n)) return "rosso";
  return null;
}
export const repartoDiVini = (reparto) => /vin[oi]/.test(semplice(reparto));
// Nel reparto «Caffè e amari»: che cos'è? «caffe» = la caffetteria (caffè, decaffeinato, orzo, ginseng, cappuccino,
// tè, tisane), «amaro» = tutto il resto (amari, grappe, limoncello, liquori). Si guarda il nome VERO: quello corto
// («Montenegro») non dice più niente.
export function dopoPasto(p) {
  return /caff|decaf|\bdeca\b|orzo|ginseng|cappucc|espress|macchiat|marocchin|\bthe\b|\bte\b|tisan|camomill|infus|cioccolat|\blatte\b/.test(semplice(p && p.nome)) ? "caffe" : "amaro";
}
export const repartoDiCaffe = (reparto) => /caff/.test(semplice(reparto)) && /amar/.test(semplice(reparto));
// Nel reparto «Bevande»: che cos'è? Acqua naturale e gassata (due toni di azzurro), bibite e lattine, vino sfuso
// (calice di vino compreso), calici di altro. Si guarda il nome VERO. Un'acqua che non dice niente è naturale; ciò che non è acqua né vino è una bibita.
const ORDINE_BEVANDE = ["acqua-naturale", "acqua-gassata", "lattina", "vino", "calice"];
export function bevanda(p) {
  const n = semplice(p && p.nome);
  if (/acqua/.test(n) && !/tonica|brillante/.test(n)) return /gas|frizz|effervesc|bollicin/.test(n) && !/senza gas|non gas/.test(n) ? "acqua-gassata" : "acqua-naturale";
  // Il calice di vino bianco o rosso esce dallo stesso bag-in-box del mezzo litro e del litro: è vino della casa, e
  // prende il suo colore (deciso dal titolare il 20/12/2026). Il calice di prosecco no: resta un calice.
  if (/calic|bicchier|flute/.test(n)) return /\bvin[oi]\b|bianc|ross|rosat|\brose\b/.test(n) && !/prosecc|spumant|bollicin|champagne|franciacorta/.test(n) ? "vino" : "calice";
  if (/\bvin[oi]\b|prosecco|spumante|caraffa|sfuso/.test(n)) return "vino";
  return "lattina";
}
export const repartoDiBevande = (reparto) => /bevand|analcolic|bibit/.test(semplice(reparto));
// I piatti di un reparto nell'ordine in cui si mostrano. Di solito: prima le spine, poi il resto per nome.
// Nel reparto «Caffè e amari»: prima la caffetteria, poi gli amari. Nelle «Bevande»: acque, bibite, vino sfuso, calici.
// Nel reparto dei vini: prima i bianchi, poi i rossi, poi gli altri, ognuno per nome.
export function inOrdine(piatti, reparto) {
  const vini = repartoDiVini(reparto) || repartoDiCaffe(reparto) || repartoDiBevande(reparto);
  const posto = repartoDiBevande(reparto) ? (p) => ORDINE_BEVANDE.indexOf(bevanda(p)) : repartoDiCaffe(reparto) ? (p) => (dopoPasto(p) === "caffe" ? 0 : 1) : (p) => { const v = vino(p); return v === "bianco" ? 0 : v === "rosso" ? 1 : 2; };
  return (piatti || []).slice().sort((a, b) => {
    const x = spina(a), y = spina(b);
    if (x && y) return x.ordine - y.ordine;
    if (x || y) return x ? -1 : 1;
    // per nome come si legge in cassa (quello corto, se c'è): è l'ordine in cui lo si cerca con gli occhi
    return (vini ? posto(a) - posto(b) : 0) || nomeCassa(a).localeCompare(nomeCassa(b), "it", { sensitivity: "base" });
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
// ----- il nome corto dei piatti in cassa (vedi 0038_nome_cassa.sql) -----
// In cassa e sulle comande di cucina si usa il nome corto, se c'è; altrimenti il nome del piatto.
export function nomeCassa(p) { return String((p && p.nome_cassa) || "").replace(/\s+/g, " ").trim() || String((p && p.nome) || ""); }
export function pulisciNome(testo) { return String(testo || "").replace(/\s+/g, " ").trim().slice(0, 40); }
export const NOME_LUNGO = 22;   // oltre queste lettere il nome sul riquadro va su tre righe e sulla comanda a capo
// Una proposta di nome corto: ciò che sta prima della virgola o della parentesi; se è ancora lungo, anche prima
// di «con», «in», «su». È solo un punto di partenza: il titolare la corregge prima di salvare.
export function nomeProposto(nome) {
  let n = String(nome || "").split(/[,(]/)[0].replace(/\s+/g, " ").trim();
  if (n.length > NOME_LUNGO + 4) { const m = /^(.{8,}?)\s+(con|in|su)\s+/i.exec(n); if (m) n = m[1].trim(); }
  return n;
}
// I piatti il cui nome in cassa è lungo e non hanno ancora un nome corto, con la proposta accanto.
export function nomiLunghi(piatti) {
  return (piatti || []).filter((p) => p.stato !== "archiviato" && !vero(p.aggiunta) && inCassa(p) && !String(p.nome_cassa || "").trim() && String(p.nome || "").length > NOME_LUNGO)
    .map((p) => ({ piatto: p, proposta: nomeProposto(p.nome) }))
    .sort((a, b) => repartoDi(a.piatto).localeCompare(repartoDi(b.piatto), "it") || String(a.piatto.nome).localeCompare(String(b.piatto.nome), "it"));
}
export function pulisciReparto(testo) { return String(testo || "").replace(/\s+/g, " ").trim().slice(0, 40); }
