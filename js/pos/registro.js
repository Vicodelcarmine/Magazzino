// Il registro come lo guarda il titolare. Solo logica, come regole.js.
//
// Le righe del registro (cassa_eventi) restano quelle: qui si RACCOLGONO per essere lette. Prima i mesi, dentro i
// giorni (la SERA di servizio: fino alle 6 del mattino vale la sera prima, come nel cruscotto), dentro i tavoli, e
// dentro un tavolo ciò che è successo, in ordine.
//
// Non tutte le righe pesano uguale. Che un caffè sia stato segnato conta poco; che sia stato TOLTO conta molto.
//   «cancellato» = roba tolta dopo che era partita: una riga tolta dopo l'invio, un conto annullato, un incasso annullato;
//   «regalato»   = soldi a cui si è rinunciato: un omaggio, un abbuono in euro.
// Il resto è la storia normale del tavolo.
//
// Un tavolo sta nella sera in cui è stato APERTO, con tutta la sua storia: se un incasso viene annullato il giorno
// dopo, lo si trova dentro quel tavolo, non sparso in un altro giorno.
import * as regole from "./regole.js";
import { seraDi } from "./cruscotto.js";

const soldi = (n) => Math.round((Number(n) || 0) * 100) / 100;
const datiDi = regole.datiDi;

export const CANCELLATO = ["riga_tolta", "conto_annullato", "incasso_annullato"];
export const REGALATO = ["riga_offerta", "abbuono_messo"];

// Quanto pesa una riga: "cancellato", "regalato" oppure "" (storia normale).
export function peso(e) {
  if (!e) return "";
  // un tavolo aperto e liberato senza ordinare niente non è una cancellazione: non c'era niente da cancellare
  if (e.tipo === "conto_annullato" && datiDi(e).vuoto === true) return "";
  if (CANCELLATO.indexOf(e.tipo) >= 0) return "cancellato";
  if (REGALATO.indexOf(e.tipo) >= 0) return "regalato";
  return "";
}

// Quanto valeva ciò che è stato cancellato o regalato (0 se non si sa o se la riga non pesa).
export function valore(e) {
  const d = datiDi(e);
  if (e.tipo === "riga_tolta" || e.tipo === "conto_annullato" || e.tipo === "riga_offerta") return soldi(d.valeva);
  if (e.tipo === "incasso_annullato") return soldi(d.totale);
  if (e.tipo === "abbuono_messo") return soldi(d.importo);
  return 0;
}

function somma() { return { cancellazioni: 0, valoreCancellato: 0, regali: 0, valoreRegalato: 0 }; }
function conta(dove, e) {
  const p = peso(e);
  if (p === "cancellato") { dove.cancellazioni += 1; dove.valoreCancellato = soldi(dove.valoreCancellato + valore(e)); }
  else if (p === "regalato") { dove.regali += 1; dove.valoreRegalato = soldi(dove.valoreRegalato + valore(e)); }
}

// Le sere, dalla più recente. Ognuna: { sera: "2026-12-09", tavoli: [...], cassa: [...], e le somme }.
//   tavoli = i conti aperti quella sera, in ordine di apertura: { id, tavolo, aperto_il, stato, totale, eventi, somme };
//   cassa  = ciò che non riguarda un tavolo (apertura, cassetto, chiusura, incassi veloci), in ordine.
export function sere(eventi) {
  const ordinati = regole.inOrdine(eventi);
  const conti = regole.conti(ordinati);
  const perSera = new Map(), tavoli = new Map();
  const seraPer = (s) => {
    if (!perSera.has(s)) perSera.set(s, Object.assign({ sera: s, tavoli: [], cassa: [] }, somma()));
    return perSera.get(s);
  };
  ordinati.forEach((e) => {
    if (e.tipo === "conto_aperto" && e.conto_id && !tavoli.has(e.conto_id)) {
      const c = conti.get(e.conto_id) || {};
      const t = Object.assign({ id: e.conto_id, tavolo: c.tavolo || datiDi(e).tavolo || "?", aperto_il: e.avvenuto_il, coperti: c.coperti || 0,
        stato: c.stato || "aperto", unito_in: c.unito_in ? c.unito_in.tavolo : "", totale: c.stato === "incassato" && c.incasso ? soldi(c.incasso.totale) : null, eventi: [], sera: seraDi(e.avvenuto_il) }, somma());
      tavoli.set(e.conto_id, t);
      seraPer(t.sera).tavoli.push(t);
    }
    const t = e.conto_id ? tavoli.get(e.conto_id) : null;
    const s = seraPer(t ? t.sera : seraDi(e.avvenuto_il));
    if (t) { t.eventi.push(e); conta(t, e); } else s.cassa.push(e);
    // la riga che fonde due tavoli si legge anche nella storia di quello che è entrato nell'altro
    const entrato = e.tipo === "tavoli_uniti" ? tavoli.get(datiDi(e).da_conto) : null;
    if (entrato && entrato !== t) entrato.eventi.push(e);
    conta(s, e);
  });
  return Array.from(perSera.values()).sort((a, b) => (a.sera < b.sera ? 1 : -1));
}

// I mesi che hanno qualcosa, dal più recente: { mese: "2026-12", sere: [...], e le somme del mese }.
export function mesi(tutteLeSere) {
  const per = new Map();
  (tutteLeSere || []).forEach((s) => {
    const m = s.sera.slice(0, 7);
    if (!per.has(m)) per.set(m, Object.assign({ mese: m, sere: [] }, somma()));
    const x = per.get(m);
    x.sere.push(s);
    x.cancellazioni += s.cancellazioni; x.valoreCancellato = soldi(x.valoreCancellato + s.valoreCancellato);
    x.regali += s.regali; x.valoreRegalato = soldi(x.valoreRegalato + s.valoreRegalato);
  });
  return Array.from(per.values()).sort((a, b) => (a.mese < b.mese ? 1 : -1));
}

// I nomi da leggere: «mercoledì 9 dicembre» e «dicembre 2026». Le date sono già sere di servizio: niente fusi.
export function nomeSera(sera) {
  return new Date(sera + "T12:00:00Z").toLocaleDateString("it-IT", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}
export function nomeMese(mese) {
  return new Date(mese + "-01T12:00:00Z").toLocaleDateString("it-IT", { month: "long", year: "numeric", timeZone: "UTC" });
}
