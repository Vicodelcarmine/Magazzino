// La dashboard del ristorante dentro il magazzino. Solo logica, come regole.js e cruscotto.js.
//
// Mostra gli stessi numeri degli «Incassi» della dashboard da computer del menu di Vico del Carmine, ma li RICAVA
// qui dal registro della cassa, senza mandarli da nessuna parte: così vale per ogni ristorante che usa la cassa
// (Il Vicolo non ha il programma del menu con il cruscotto). Le sere sono quelle di cruscotto.js: stessa regola
// (una sera dura fino alle 6 del mattino, ora di Roma), stessi conti, quindi stessi numeri che arrivano a Vico.
// In più, dal registro: le prenotazioni abbinate ai tavoli che hanno pagato (anche TheFork).
import * as regole from "./regole.js";
import * as cruscotto from "./cruscotto.js";

const soldi = (n) => Math.round((Number(n) || 0) * 100) / 100;
const tempo = (v) => { const t = typeof v === "number" ? v : Date.parse(v); return Number.isNaN(t) ? 0 : t; };

export const PERIODI = [["oggi", "Stasera"], ["ieri", "Ieri sera"], ["7", "7 giorni"], ["30", "30 giorni"], ["mese", "Questo mese"], ["scorso", "Mese scorso"], ["tutto", "Tutto"]];

// Quanti giorni fra due sere (date "2026-12-09"), estremi compresi.
export function giorniFra(dal, al) {
  return Math.round((Date.parse(al + "T12:00:00Z") - Date.parse(dal + "T12:00:00Z")) / 86400000) + 1;
}
const dopo = (sera, giorni) => cruscotto.seraPrima(sera, -giorni);

// Il periodo di un tasto: { dal, al }. primaSera = la prima sera che ha un incasso (serve a «Tutto»).
export function periodo(chiave, adesso, primaSera) {
  const oggi = cruscotto.seraDi(adesso);
  if (chiave === "oggi") return { dal: oggi, al: oggi };
  if (chiave === "ieri") { const i = cruscotto.seraPrima(oggi, 1); return { dal: i, al: i }; }
  if (chiave === "7") return { dal: cruscotto.seraPrima(oggi, 6), al: oggi };
  if (chiave === "mese") return { dal: oggi.slice(0, 8) + "01", al: oggi };
  if (chiave === "scorso") {
    const fine = cruscotto.seraPrima(oggi.slice(0, 8) + "01", 1);
    return { dal: fine.slice(0, 8) + "01", al: fine };
  }
  if (chiave === "tutto") return { dal: primaSera && primaSera < oggi ? primaSera : oggi, al: oggi };
  return { dal: cruscotto.seraPrima(oggi, 29), al: oggi };
}

// Il periodo di prima, lungo uguale, che finisce il giorno prima: serve al confronto.
export function periodoPrima(p) {
  const n = giorniFra(p.dal, p.al);
  return { dal: cruscotto.seraPrima(p.dal, n), al: cruscotto.seraPrima(p.dal, 1) };
}

// Di quanto è cambiato un numero rispetto a prima: 0.12 = +12%. null se prima non c'era niente.
export function variazione(ora, prima) {
  return prima > 0 ? (ora - prima) / prima : null;
}

// Le prenotazioni arrivate al tavolo, sera per sera: quelle abbinate a un conto che ha pagato.
// Map sera → { prenotazioni, persone, thefork, personeThefork }
export function prenotazioniPerSera(eventi) {
  const per = new Map();
  regole.conti(eventi).forEach((c) => {
    const p = c.prenotazione;
    if (c.stato !== "incassato" || !p || !tempo(c.chiuso_il) || p.tipo === "buono") return;
    const s = cruscotto.seraDi(c.chiuso_il);
    if (!per.has(s)) per.set(s, { prenotazioni: 0, persone: 0, thefork: 0, personeThefork: 0 });
    const x = per.get(s), persone = Math.max(0, Math.round(Number(p.persone) || 0));
    x.prenotazioni += 1; x.persone += persone;
    if (p.tipo === "thefork") { x.thefork += 1; x.personeThefork += persone; }
  });
  return per;
}

// La categoria di ogni articolo venduto, come la conosce la cassa (quella del piatto nel menu). Le aggiunte a parte.
export function categorieArticoli(eventi) {
  const mappa = new Map();
  regole.conti(eventi).forEach((c) => (c.righe || []).forEach((r) => {
    const nome = String((r.nome_intero || r.nome || "") + (r.baby ? " baby" : "")).trim();
    if (nome && r.categoria) mappa.set(nome, String(r.categoria));
  }));
  return mappa;
}
export const SENZA_CATEGORIA = "Senza categoria";
export const AGGIUNTE = "Aggiunte";
export function categoriaDi(nome, mappa) {
  if (/^\+ /.test(nome)) return AGGIUNTE;
  return (mappa && mappa.get(nome)) || SENZA_CATEGORIA;
}

// Il riepilogo di un periodo.
//   sere          = cruscotto.sere(eventi, adesso)
//   prenotazioni  = prenotazioniPerSera(eventi), facoltativo
//   mappa         = categorieArticoli(eventi), facoltativo
export function riepilogo(sere, dal, al, prenotazioni, mappa) {
  const dentro = (sere || []).filter((s) => s.sera >= dal && s.sera <= al);
  const t = { dal: dal, al: al, sere: dentro.length, incasso: 0, coperti: 0, conti: 0, contanti: 0, carte: 0, offerto: 0, thefork: 0, delivery: 0,
    sconti: 0, coperto: 0, omaggi: 0, inCorso: dentro.some((s) => !s.pronta),
    prenotazioni: { prenotazioni: 0, persone: 0, thefork: 0, personeThefork: 0 } };
  const articoli = new Map(), perSera = new Map();
  dentro.forEach((s) => {
    const d = s.dettaglio || {}, p = d.pagamenti || {};
    t.incasso = soldi(t.incasso + s.incasso); t.coperti += s.coperti; t.conti += s.conti;
    t.contanti = soldi(t.contanti + (p.contanti || 0)); t.carte = soldi(t.carte + (p.carte || 0));
    t.offerto = soldi(t.offerto + (d.offerto || 0)); t.thefork = soldi(t.thefork + (p.thefork || 0)); t.delivery = soldi(t.delivery + (p.delivery || 0));
    t.sconti = soldi(t.sconti + (d.sconti || 0)); t.coperto = soldi(t.coperto + (d.coperto || 0)); t.omaggi = soldi(t.omaggi + (d.omaggi || 0));
    (d.articoli || []).forEach((a) => {
      if (!articoli.has(a.nome)) articoli.set(a.nome, { nome: a.nome, categoria: categoriaDi(a.nome, mappa), qta: 0, euro: 0, sere: 0 });
      const x = articoli.get(a.nome);
      x.qta += a.qta; x.euro = soldi(x.euro + a.euro); x.sere += 1;
    });
    perSera.set(s.sera, s);
  });
  if (prenotazioni) prenotazioni.forEach((x, sera) => {
    if (sera < dal || sera > al) return;
    Object.keys(t.prenotazioni).forEach((k) => { t.prenotazioni[k] += x[k]; });
  });
  t.daClienti = soldi(t.incasso - t.offerto);
  t.aCoperto = t.coperti ? soldi(t.incasso / t.coperti) : null;
  t.contoMedio = t.conti ? soldi(t.incasso / t.conti) : null;
  // un giorno per riga, anche quelli senza incasso (chiuso, o niente in cassa): servono al grafico
  t.giorni = [];
  const quanti = Math.min(giorniFra(dal, al), 400);
  for (let i = 0; i < quanti; i += 1) {
    const g = dopo(dal, i), s = perSera.get(g), pr = prenotazioni && prenotazioni.get(g);
    t.giorni.push({ sera: g, incasso: s ? s.incasso : null, coperti: s ? s.coperti : null, conti: s ? s.conti : null,
      offerto: s ? s.dettaglio.offerto || 0 : 0, pronta: s ? s.pronta : true, prenotati: pr ? pr.persone : 0 });
  }
  t.articoli = Array.from(articoli.values()).sort((a, b) => b.euro - a.euro || a.nome.localeCompare(b.nome, "it"));
  return t;
}

// Gli articoli raggruppati per categoria, dalla categoria che incassa di più.
export function perCategoria(articoli) {
  const per = new Map();
  (articoli || []).forEach((a) => {
    if (!per.has(a.categoria)) per.set(a.categoria, { categoria: a.categoria, qta: 0, euro: 0, articoli: [] });
    const k = per.get(a.categoria);
    k.qta += a.qta; k.euro = soldi(k.euro + a.euro); k.articoli.push(a);
  });
  return Array.from(per.values()).sort((a, b) => b.euro - a.euro || a.categoria.localeCompare(b.categoria, "it"));
}

// Le sere con un incasso raggruppate per mese, dal più recente; dentro, dalla sera più recente.
export function perMese(giorni) {
  const per = new Map();
  (giorni || []).filter((g) => g.incasso != null).forEach((g) => {
    const k = g.sera.slice(0, 7);
    if (!per.has(k)) per.set(k, { mese: k, incasso: 0, offerto: 0, coperti: 0, conti: 0, sere: [] });
    const m = per.get(k);
    m.incasso = soldi(m.incasso + g.incasso); m.offerto = soldi(m.offerto + g.offerto); m.coperti += g.coperti; m.conti += g.conti; m.sere.unshift(g);
  });
  return Array.from(per.values()).sort((a, b) => (a.mese < b.mese ? 1 : -1));
}
