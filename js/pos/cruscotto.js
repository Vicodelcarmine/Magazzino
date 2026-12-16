// L'incasso della sera per il cruscotto del menu (la «dashboard da computer»). Solo logica, come regole.js.
//
// Prima lo mandava un programma di Google che leggeva il foglio su Drive scritto dalla cassa vecchia. Ora si
// RICAVA dal registro della cassa nuova, come tutto il resto: un conto incassato conta per la SERA in cui è stato
// chiuso, e fino alle 6 del mattino (ora di Roma) vale ancora la sera prima. È la stessa regola del cruscotto.
// Non dipende dalla chiusura di giornata: se una chiusura salta o ne capitano due, le sere restano giuste.
//
// Cosa si manda (vedi MENU/erp-collegamento/LEGGIMI.md): incasso = contanti più carta.
// I conti OFFERTI («amici») sono incasso in contanti (deciso dal titolare il 15/12/2026: li paga lui): stanno
// dentro incasso e contanti, e in più sono scritti a parte (dettaglio.offerto, e pagamenti.amici come prima) per
// poterli vedere. Vale per tutte le sere che si ricalcolano, quindi anche all'indietro.
// I pasti del personale NON sono incasso; gli incassi veloci senza tavolo nemmeno (stanno fuori dal totale anche
// nella chiusura). Gli articoli sono a prezzo pieno, gli sconti stanno a parte.
import * as regole from "./regole.js";

const soldi = (n) => Math.round((Number(n) || 0) * 100) / 100;
const tempo = (v) => { const t = typeof v === "number" ? v : Date.parse(v); return Number.isNaN(t) ? 0 : t; };
const ORE_DOPO_MEZZANOTTE = 6;

// La sera di servizio di un momento: "2026-12-09". Sempre con l'ora di Roma, qualunque ora abbia il dispositivo.
export function seraDi(quando) {
  const d = new Date(tempo(quando) - ORE_DOPO_MEZZANOTTE * 3600000);
  const p = {};
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d)
    .forEach((x) => { p[x.type] = x.value; });
  return p.year + "-" + p.month + "-" + p.day;
}
// La sera di N giorni prima di un'altra (i conti si fanno sulle date, senza fusi).
export function seraPrima(sera, giorni) {
  const d = new Date(sera + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - (giorni || 0));
  return d.toISOString().slice(0, 10);
}

// Le sere che hanno almeno un incasso, dalla più recente: una voce per sera, già nella forma da mandare.
//   pronta = la sera è finita: sono passate le 6 del mattino dopo, oppure la giornata è stata chiusa dopo il suo
//            ultimo incasso. Una sera non pronta non si manda (a metà servizio l'incasso sarebbe a metà).
export function sere(eventi, adesso) {
  const per = new Map();
  const di = (s) => {
    if (!per.has(s)) per.set(s, { sera: s, incasso: 0, coperti: 0, conti: 0, ultimo: 0, contanti: 0, carte: 0, thefork: 0, delivery: 0, amici: 0, sconti: 0, omaggi: 0, coperto: 0, articoli: new Map() });
    return per.get(s);
  };
  regole.conti(eventi).forEach((c) => {
    if (c.stato !== "incassato" || !tempo(c.chiuso_il)) return;
    const i = c.incasso || {};
    if (regole.soloPersonale(i.pagamenti)) return;
    const s = di(seraDi(c.chiuso_il));
    let presi = 0;
    (Array.isArray(i.pagamenti) ? i.pagamenti : []).forEach((p) => {
      if (!p || p.modo === regole.MODO_PERSONALE) return;
      const quanto = regole.incassato(p);
      if (p.modo === "amici") s.amici = soldi(s.amici + quanto);
      presi = soldi(presi + quanto);
      // TheFork Pay e delivery non sono contanti: stanno fra le carte (contanti + carte = incasso, sempre) e in più si
      // scrive a parte quanta parte sono
      if (p.modo === "thefork") s.thefork = soldi(s.thefork + quanto);
      if (p.modo === "delivery") s.delivery = soldi(s.delivery + quanto);
      if (p.modo === "carta" || p.modo === "thefork" || p.modo === "delivery") s.carte = soldi(s.carte + quanto); else s.contanti = soldi(s.contanti + quanto);
    });
    s.ultimo = Math.max(s.ultimo, tempo(c.chiuso_il));
    s.omaggi = soldi(s.omaggi + (Number(i.omaggi) || 0));
    (c.righe || []).forEach((r) => {
      const n = regole.paganti(r);
      if (!(n > 0)) return;
      const metti = (nome, prezzo) => {
        const k = String(nome || "").trim();
        if (!k) return;
        if (!s.articoli.has(k)) s.articoli.set(k, { codice: "", nome: k, qta: 0, euro: 0, sconti: 0 });
        const a = s.articoli.get(k);
        a.qta += n; a.euro = soldi(a.euro + (Number(prezzo) || 0) * n);
      };
      metti((r.nome_intero || r.nome) + (r.baby ? " baby" : ""), r.prezzo);
      (r.aggiunte || []).forEach((a) => metti("+ " + (a.nome_intero || a.nome), a.prezzo));
    });
    s.incasso = soldi(s.incasso + presi);
    s.conti += 1;
    s.coperti += Math.max(0, Math.round(Number(i.coperti) || 0));
    s.coperto = soldi(s.coperto + (Number(i.coperto) || 0));
    s.sconti = soldi(s.sconti + ((i.sconto && Number(i.sconto.importo)) || 0) + (Number(i.abbuono) || 0));
  });
  const chiusure = (eventi || []).filter((e) => e.tipo === "cassa_chiusa").map((e) => tempo(e.avvenuto_il));
  const oggi = seraDi(adesso);
  return Array.from(per.values()).sort((x, y) => (x.sera < y.sera ? 1 : -1)).map((s) => ({
    sera: s.sera, incasso: s.incasso, coperti: s.coperti, conti: s.conti,
    pronta: s.sera < oggi || chiusure.some((t) => t >= s.ultimo),
    dettaglio: {
      fonte: "cassa-nuova", sconti: s.sconti, abbuono: 0, coperto: s.coperto, omaggi: s.omaggi,
      // offerto = la parte dell'incasso offerta dal titolare: è GIÀ dentro incasso e dentro contanti
      offerto: s.amici,
      pagamenti: Object.assign({ contanti: s.contanti, carte: s.carte, amici: s.amici }, s.thefork ? { thefork: s.thefork } : {}, s.delivery ? { delivery: s.delivery } : {}),
      articoli: Array.from(s.articoli.values()).sort((a, b) => b.euro - a.euro || a.nome.localeCompare(b.nome, "it")),
    },
  }));
}

// Le sere da proporre all'archivio adesso: pronte, degli ultimi 7 giorni, non prima della partenza (dal, se si sa).
// Rimandare una sera non fa danni: l'archivio salta quelle già mandate uguali, e il cruscotto tiene l'ultima.
// E in più, sempre, le sere dal 7/12/2026 (RICONTA_DAL) in cui c'è un offerto: prima l'offerto non era incasso, e
// il titolare ha voluto che lo diventasse anche all'indietro. Sono poche, e una volta rimandate l'archivio le salta.
export const RICONTA_DAL = "2026-12-07";
export function daMandare(eventi, adesso, dal) {
  const limite = seraPrima(seraDi(adesso), 7);
  const sua = (s) => s.sera >= limite || (s.sera >= RICONTA_DAL && s.dettaglio.offerto > 0);
  return sere(eventi, adesso).filter((s) => s.pronta && sua(s) && (!dal || s.sera >= dal));
}

// Cosa ha risposto l'archivio, in una frase.
export function esitoInParole(r) {
  const e = r && r.esito;
  if (e === "ok") return "mandata";
  if (e === "gia") return "già mandata";
  if (e === "spento") return "il cruscotto non è collegato";
  if (e === "prima") return "prima della data di partenza";
  if (e === "non_risponde") return "il cruscotto non risponde: si riprova da solo";
  if (e === "errore") return "rifiutata" + (r.dettaglio === "chiave" ? ": la chiave non è più quella giusta" : (r.dettaglio ? ": " + r.dettaglio : ""));
  return "non mandata";
}
