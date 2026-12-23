// Il menu digitale del ristorante, visto dal magazzino. SOLA LETTURA: qui non si scrive mai nel menu.
//
// Il menu è un sito pubblico: i piatti di partenza stanno in assets/js/menu-data.js, le modifiche fatte
// dal titolare col telefono (prezzi, nomi, piatti aggiunti o tolti, specialità, congelati) stanno
// nell'archivio online del menu, che il sito stesso legge con una chiave pubblica. Da qui si rifà lo
// stesso conto che fa il sito e si ottiene l'elenco dei piatti com'è adesso.
//
// Ogni piatto del menu ha una «chiave» che non deve cambiare: per i piatti di partenza è il loro codice
// (p001…); per quelli aggiunti dal telefono è il codice che il menu gli dà alla nascita e, finché il
// menu non lo fa, categoria + nome (che però cambia se il piatto viene rinominato: vedi «altre»).
import { parseNumero } from "./numeri.js";

// Le categorie del menu che sono bevande: servirà alla cassa (gli sconti valgono solo sui piatti).
export const BEVANDE = ["birre", "cocktail", "bevande", "vini"];

export function indirizzoPulito(testo) {
  let t = String(testo || "").trim();
  if (!t) return "";
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(t)) { if (!/^https?:\/\//i.test(t)) return ""; } else t = "https://" + t;
  let u;
  try { u = new URL(t); } catch (e) { return ""; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return "";
  let percorso = u.pathname.replace(/[^/]*\.html?$/i, "");
  if (!percorso.endsWith("/")) percorso += "/";
  return u.origin + percorso;
}

// Il file menu-data.js è «const MENU_DATA = { … };»: si prende ciò che sta fra le graffe.
export function datiDaFile(testo) {
  const t = String(testo || "");
  const da = t.indexOf("{", Math.max(0, t.indexOf("MENU_DATA")));
  const a = t.lastIndexOf("}");
  if (da < 0 || a <= da) throw new Error("A questo indirizzo non trovo i piatti del menu.");
  let dati;
  try { dati = JSON.parse(t.slice(da, a + 1)); } catch (e) { throw new Error("I piatti del menu non si leggono."); }
  if (!dati || !Array.isArray(dati.categorie)) throw new Error("A questo indirizzo non trovo le categorie del menu.");
  return dati;
}

// Il menu «semplice» (quello del Vicolo) è un altro programma: niente MENU_DATA e niente codici dei piatti. Il file
// è «const MENU = [ … ]» scritto a mano, e quando il titolare pubblica dal telefono nell'archivio del menu finisce
// il menu INTERO (riga «menu»: { menu: [categorie], specialita: [categorie] }), non le sole modifiche.
export const menuSemplice = (testo) => { const t = String(testo || ""); return t.indexOf("MENU_DATA") < 0 && /\bconst\s+MENU\s*=/.test(t); };
// Dal menu pubblicato alle stesse categorie di datiDaFile. Le specialità diventano categorie a parte, coi piatti
// segnati «speciale». null = nell'archivio il menu non c'è.
export function datiDaMenuPubblicato(d) {
  if (!d || !Array.isArray(d.menu)) return null;
  const categoria = (c, speciale) => {
    const visti = new Set();
    const piatti = ((c && c.piatti) || []).filter((x) => { const n = x && String(x.nome || "").trim(); if (!n || visti.has(n)) return false; visti.add(n); return true; })
      .map((x) => ({ nome: String(x.nome).trim(), prezzo: x.prezzo, speciale: speciale }));
    return { slug: String((c && (c.id || c.nome)) || "").trim(), nome: (speciale ? "Specialità · " : "") + String((c && (c.nome || c.id)) || "").trim(), piatti: piatti };
  };
  return { categorie: d.menu.map((c) => categoria(c, false)).concat((Array.isArray(d.specialita) ? d.specialita : []).map((c) => categoria(c, true))).filter((c) => c.slug) };
}

// ----- la piattaforma dei menu (menu.ai-io.it) -----
// Dal 23/12/2026 il menu del Vicolo sta lì: https://menu.ai-io.it/<nome>. Il suo contenuto è un file solo,
// { dati: { categorie: [{ slug, nome: { it }, piatti: [{ nome, prezzo, speciale }] }] }, modifiche: { added, edits,
// removed }, giorno: { attivo, giorni, apre, chiude, sezioni } }: la stessa forma del menu di Vico del Carmine, più il
// menu del giorno. Si legge tramite l'archivio (dati.menuPubblicato, vedi 0044), non direttamente.
// Il nome del menu da un indirizzo di quella piattaforma; vuoto se l'indirizzo è di un altro tipo.
export function nomeSuPiattaforma(indirizzo) {
  let u;
  try { u = new URL(indirizzoPulito(indirizzo)); } catch (e) { return ""; }
  if (u.hostname.toLowerCase() !== "menu.ai-io.it") return "";
  const nome = (u.searchParams.get("m") || u.pathname.split("/").filter(Boolean).pop() || "").toLowerCase();
  return /^[a-z0-9][a-z0-9-]{0,59}$/.test(nome) ? nome : "";
}
// Dal file della piattaforma a ciò che serve a piattiDelMenu: { dati, modifiche }. Lancia se non è un menu.
export function datiDaPiattaforma(file) {
  const dati = file && file.dati;
  if (!dati || !Array.isArray(dati.categorie)) throw new Error("A questo indirizzo non trovo le categorie del menu.");
  return { dati: dati, modifiche: (file.modifiche && typeof file.modifiche === "object") ? file.modifiche : null };
}
// Chiede il file all'archivio e dice in parole cosa non va. leggi(nome) = dati.menuPubblicato.
export async function filePiattaforma(nome, leggi) {
  if (typeof leggi !== "function") throw new Error("Questo menu si legge solo passando dall'archivio.");
  let r;
  try { r = await leggi(nome); } catch (e) {
    throw new Error(e && e.tipo === "rete" ? "Il menu non risponde (manca la rete?)." : "L'archivio non sa ancora leggere questo menu (va eseguito il testo 0044 in Supabase).");
  }
  if (r && r.esito === "ok" && r.menu) return r.menu;
  if (r && r.esito === "non_trovato") throw new Error("Su menu.ai-io.it non c'è un menu che si chiama «" + nome + "»: controlla l'indirizzo.");
  if (r && r.esito === "formato") throw new Error("L'indirizzo del menu non è valido.");
  throw new Error("Il menu non risponde: riprova fra poco.");
}

// Dove il menu tiene le sue modifiche: lo dice il suo stesso file store.js (indirizzo e chiave PUBBLICA).
export function archivioDaFile(testo) {
  const t = String(testo || "");
  const url = /SUPABASE_URL\s*=\s*"(https:\/\/[^"]+)"/.exec(t);
  const chiave = /SUPABASE_KEY\s*=\s*"(sb_publishable_[^"]+)"/.exec(t);
  if (!url || !chiave) return null;
  return { url: url[1].replace(/\/+$/, ""), chiave: chiave[1] };
}

const senzaStella = (nome) => String(nome || "").replace(/⭐/g, "").replace(/\s+/g, " ").trim();
const nomeIt = (n) => (n && typeof n === "object" ? n.it || "" : String(n || ""));

// L'elenco dei piatti com'è adesso nel menu: di partenza, meno i tolti, più gli aggiunti, con le modifiche.
// Ci sono anche i congelati (nascosti ai clienti): per il magazzino esistono lo stesso.
export function piattiDelMenu(dati, modifiche) {
  const edits = (modifiche && modifiche.edits) || {};
  const tolti = new Set((modifiche && modifiche.removed) || []);
  const aggiunti = (modifiche && modifiche.added) || {};
  const out = [];
  (dati.categorie || []).forEach((cat) => {
    const categoria = nomeIt(cat.nome) || cat.slug;
    let base = [];
    if (Array.isArray(cat.piatti)) base = cat.piatti;
    else if (Array.isArray(cat.sezioni)) cat.sezioni.forEach((s) => { base = base.concat(s.piatti || []); });
    base.forEach((p) => {
      const vecchia = cat.slug + "::" + p.nome;
      if (tolti.has(vecchia)) return;
      const ov = edits[vecchia] || {};
      out.push({
        chiave: p.id ? String(p.id) : vecchia, altre: p.id ? [vecchia] : [],
        slug: cat.slug, categoria: categoria, aggiunto: false, nomeBase: p.nome, codice: p.id ? String(p.id) : "",
        nome: senzaStella(ov.nome || p.nome),
        prezzo: parseNumero(ov.prezzo != null && ov.prezzo !== "" ? ov.prezzo : p.prezzo),
        speciale: !!("speciale" in ov ? ov.speciale : p.speciale),
        congelato: !!("congelato" in ov ? ov.congelato : p.congelato),
      });
    });
    (aggiunti[cat.slug] || []).forEach((a) => {
      if (!a || !senzaStella(a.nome)) return;
      const vecchia = "+" + cat.slug + "::" + a.nome;
      out.push({
        chiave: a.id ? String(a.id) : vecchia, altre: a.id ? [vecchia] : [],
        slug: cat.slug, categoria: categoria, aggiunto: true, nomeBase: a.nome, codice: a.id ? String(a.id) : "",
        nome: senzaStella(a.nome), prezzo: parseNumero(a.prezzo),
        speciale: !!a.speciale, congelato: !!a.congelato,
      });
    });
  });
  return out;
}

// Ciò che serve alla funzione «congela solo questo piatto» dell'archivio del menu (erp_congela,
// vedi archivio/menu/01-congela-piatto.sql) per trovare questo piatto. La chiave del gestionale la
// aggiunge chi chiama: qui non c'è e non ci deve stare.
export function perCongelare(voce, congelato) {
  return { p_tipo: voce.aggiunto ? "aggiunto" : "base", p_slug: voce.slug, p_nome: voce.nomeBase,
    p_id: voce.aggiunto && voce.codice ? voce.codice : null, p_congelato: congelato === true };
}

// Legge il menu dal suo indirizzo pubblico. Se le modifiche non si riescono a leggere NON si va avanti
// coi soli piatti di partenza: l'elenco sarebbe sbagliato (piatti tolti che ricompaiono, prezzi vecchi).
export async function leggiMenu(indirizzo, prendi, leggiPiattaforma) {
  const base = indirizzoPulito(indirizzo);
  if (!base) throw new Error("L'indirizzo del menu non è valido.");
  // Sulla piattaforma dei menu: un file solo, chiesto all'archivio.
  const suPiattaforma = nomeSuPiattaforma(indirizzo);
  if (suPiattaforma) { const p = datiDaPiattaforma(await filePiattaforma(suPiattaforma, leggiPiattaforma)); return piattiDelMenu(p.dati, p.modifiche); }
  if (/(^|\.)menu\.ai-io\.it$/i.test(new URL(base).hostname)) throw new Error("L'indirizzo del menu non è valido: deve finire col nome del menu, per esempio menu.ai-io.it/il-vicolo.");
  const chiedi = prendi || ((u, o) => fetch(u, o));
  const testo = async (u) => {
    let r;
    try { r = await chiedi(u, { cache: "no-store" }); } catch (e) { throw new Error("Il menu non risponde (manca la rete?)."); }
    if (!r.ok) throw new Error("A questo indirizzo non trovo il menu (" + r.status + ").");
    return r.text();
  };
  const [filePiatti, fileArchivio] = await Promise.all([testo(base + "assets/js/menu-data.js"), testo(base + "assets/js/store.js")]);
  const arch = archivioDaFile(fileArchivio);
  if (menuSemplice(filePiatti)) {
    // Il menu del Vicolo: i piatti di adesso sono quelli pubblicati nel suo archivio, tutti interi.
    if (!arch) throw new Error("Nel sito del menu non trovo l'indirizzo del suo archivio.");
    let r;
    try { r = await chiedi(arch.url + "/rest/v1/menu_content?key=eq.menu&select=data", { headers: { apikey: arch.chiave }, cache: "no-store" }); }
    catch (e) { throw new Error("Il menu pubblicato non si legge (manca la rete?)."); }
    if (!r.ok) throw new Error("Il menu pubblicato non si legge (" + r.status + ").");
    const righe = await r.json();
    const pubblicato = datiDaMenuPubblicato(righe[0] && righe[0].data);
    if (!pubblicato) throw new Error("Questo menu non è ancora stato pubblicato dal suo pannello: apri il menu, entra come titolare e premi «Pubblica menu» una volta, poi riprova.");
    return piattiDelMenu(pubblicato, null);
  }
  const dati = datiDaFile(filePiatti);
  let modifiche = null;
  if (arch) {
    let r;
    try { r = await chiedi(arch.url + "/rest/v1/menu_content?key=eq.overrides&select=data", { headers: { apikey: arch.chiave }, cache: "no-store" }); }
    catch (e) { throw new Error("Le modifiche del menu non si leggono (manca la rete?)."); }
    if (!r.ok) throw new Error("Le modifiche del menu non si leggono (" + r.status + ").");
    const righe = await r.json();
    modifiche = (righe[0] && righe[0].data) || null;
  }
  return piattiDelMenu(dati, modifiche);
}

// ----- confronto fra i nomi -----
const VUOTE = new Set(["pizza", "di", "del", "della", "dello", "dei", "degli", "delle", "al", "alla", "alle", "allo", "ai", "agli",
  "con", "e", "ed", "la", "il", "le", "lo", "i", "gli", "in", "a", "da", "o"]);

export function semplice(nome) {
  return senzaStella(nome).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}
// Le parole che contano, senza l'ultima vocale (margherita/margherite, fungo/funghi restano vicine).
function parole(nome) {
  const tutte = semplice(nome).split(" ").filter(Boolean);
  const buone = tutte.filter((p) => !VUOTE.has(p));
  return (buone.length ? buone : tutte).map((p) => (p.length > 3 ? p.replace(/h?[aeiou]$/, "") : p));
}
// Da 0 (niente in comune) a 1 (stesse parole).
export function somiglianza(a, b) {
  const A = new Set(parole(a)), B = new Set(parole(b));
  if (!A.size || !B.size) return 0;
  let comuni = 0;
  A.forEach((p) => { if (B.has(p)) comuni += 1; });
  if (!comuni) return 0;
  const unione = A.size + B.size - comuni;
  const dentro = comuni === Math.min(A.size, B.size) ? (Math.min(A.size, B.size) >= 2 ? 0.85 : 0.6) : 0;
  return Math.max(comuni / unione, dentro);
}

export const SOGLIA = 0.5;

// In che cosa il piatto del magazzino è diverso da com'è nel menu (comanda il menu).
export function differenze(piatto, voce) {
  const d = {};
  if (voce.nome && voce.nome !== String(piatto.nome || "").trim()) d.nome = voce.nome;
  const qui = piatto.prezzo_listino == null ? null : Number(piatto.prezzo_listino);
  if (voce.prezzo != null && (qui == null || Math.abs(qui - voce.prezzo) > 0.004)) d.prezzo_listino = voce.prezzo;
  if (!!piatto.speciale !== !!voce.speciale) d.speciale = !!voce.speciale;
  return d;
}

// Mette a confronto il menu coi piatti del magazzino. Non scrive niente: dice cosa c'è da fare.
//  collegati:   già legati (con le eventuali differenze, e la chiave da aggiornare se il menu gliene ha data una nuova)
//  sicuri:      stesso nome, un solo piatto possibile → si possono legare senza pensarci
//  dubbi:       nomi simili → decide il titolare fra i candidati
//  nuovi:       nel menu ma non nel magazzino
//  spariti:     legati a un piatto che nel menu non c'è più
export function confronta(voci, piatti, collegamenti) {
  const perId = new Map(piatti.map((p) => [p.id, p]));
  const legami = collegamenti.filter((c) => c.sistema === "menu" && perId.has(c.piatto_id));
  const perChiave = new Map(legami.map((c) => [c.chiave, c]));
  const esito = { collegati: [], sicuri: [], dubbi: [], nuovi: [], spariti: [] };
  const usate = new Set(), daLegare = [];
  voci.forEach((v) => {
    let legame = perChiave.get(v.chiave), vecchia = false;
    if (!legame) { legame = (v.altre || []).map((k) => perChiave.get(k)).find(Boolean); vecchia = !!legame; }
    if (!legame) { daLegare.push(v); return; }
    usate.add(legame.chiave);
    const piatto = perId.get(legame.piatto_id);
    esito.collegati.push({ voce: v, piatto: piatto, collegamento: legame, chiaveVecchia: vecchia, differenze: differenze(piatto, v) });
  });
  // Il menu ha cambiato casa (successo il 23/12/2026: il Vicolo è passato a menu.ai-io.it, dove le specialità stanno
  // nella loro categoria e non più in una a parte): i piatti sono gli stessi ma le chiavi no. Un piatto già legato a
  // una chiave che nel menu non c'è più, e che ha lo STESSO nome di una voce ancora da legare (una sola da una parte
  // e una sola dall'altra), è quel piatto: resta collegato, e la chiave si aggiorna come per ogni chiave vecchia.
  const orfani = new Map();
  legami.forEach((c) => { if (usate.has(c.chiave)) return; const p0 = perId.get(c.piatto_id); if (!p0 || p0.stato === "archiviato") return;
    const k = semplice(p0.nome); orfani.set(k, (orfani.get(k) || []).concat(c)); });
  const stesseVoci = new Map();
  daLegare.forEach((v) => { const k = semplice(v.nome); stesseVoci.set(k, (stesseVoci.get(k) || 0) + 1); });
  daLegare.slice().forEach((v) => {
    const k = semplice(v.nome), suoi = orfani.get(k) || [];
    if (suoi.length !== 1 || stesseVoci.get(k) !== 1) return;
    const legame = suoi[0], piatto = perId.get(legame.piatto_id);
    usate.add(legame.chiave); daLegare.splice(daLegare.indexOf(v), 1);
    esito.collegati.push({ voce: v, piatto: piatto, collegamento: legame, chiaveVecchia: true, differenze: differenze(piatto, v) });
  });
  const legati = new Set(legami.map((c) => c.piatto_id));
  // Le aggiunte («Bufala +2 €») nel menu non ci sono: non si propongono come candidati.
  const liberi = piatti.filter((p) => p.stato !== "archiviato" && !legati.has(p.id) && !(p.aggiunta === true || p.aggiunta === 1));
  const perNome = new Map();
  liberi.forEach((p) => { const k = semplice(p.nome); perNome.set(k, (perNome.get(k) || []).concat(p)); });
  const quanteVoci = new Map();
  daLegare.forEach((v) => { const k = semplice(v.nome); quanteVoci.set(k, (quanteVoci.get(k) || 0) + 1); });
  daLegare.forEach((v) => {
    const k = semplice(v.nome);
    const uguali = perNome.get(k) || [];
    if (uguali.length === 1 && quanteVoci.get(k) === 1) { esito.sicuri.push({ voce: v, piatto: uguali[0] }); return; }
    const candidati = liberi.map((p) => ({ piatto: p, quanto: somiglianza(v.nome, p.nome) }))
      .filter((c) => c.quanto >= SOGLIA).sort((x, y) => y.quanto - x.quanto || String(x.piatto.nome).localeCompare(String(y.piatto.nome), "it")).slice(0, 3);
    if (candidati.length) esito.dubbi.push({ voce: v, candidati: candidati.map((c) => c.piatto) });
    else esito.nuovi.push({ voce: v });
  });
  legami.forEach((c) => {
    const p = perId.get(c.piatto_id);
    if (!usate.has(c.chiave) && p.stato !== "archiviato") esito.spariti.push({ piatto: p, collegamento: c });
  });
  return esito;
}

const ALCOLICO = /vin[oi]|birr|liquor|amar[oi]|cocktail|coktail|aperitiv|spirit|alcolic|digestiv|grapp|distillat|bollicin|spumant|champagne/;
// La categoria del magazzino per un piatto nuovo che arriva dal menu: quella che c'è già e somiglia,
// altrimenti il nome breve della categoria del menu («pizze» → «Pizze»).
export function categoriaPer(voce, esistenti) {
  // «spec-primi» (le specialità del menu semplice) va con i «Primi»: essere una specialità è un segno sul piatto.
  const slug = String(voce.slug || "").replace(/^spec-/, "");
  // Vini, birre, amari, cocktail: se nel magazzino c'è già la categoria degli alcolici («Alcolici e Caffetteria») vanno
  // lì con le altre bottiglie, invece di far nascere una categoria «Vini» con dentro un piatto solo (successo il 20/12/2026
  // col «Rosato del salento», aggiunto dal telefono in «Vini in Bottiglia»).
  const dove = semplice(slug + " " + (voce.categoria || ""));
  if (ALCOLICO.test(dove) && !/analcolic/.test(dove)) {
    const alcolici = (esistenti || []).find((c) => /(^| )alcolic/.test(semplice(c)));
    if (alcolici) return alcolici;
  }
  const radice = semplice(slug).slice(0, 4);
  const trovata = (esistenti || []).find((c) => radice && semplice(c).split(" ").some((p) => p.startsWith(radice)));
  if (trovata) return trovata;
  const s = String(slug || voce.categoria || "").replace(/-/g, " ").trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : "Menu";
}

// Quante cose aspettano il titolare (per il segno sulla Home).
export function daFare(c) {
  return c.nuovi.length + c.dubbi.length + c.sicuri.length;
}
