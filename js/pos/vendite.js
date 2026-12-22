// Dal registro della cassa nuova alle vendite che scaricano il magazzino, e ai piatti a cui manca un ingrediente.
//
// La cassa NON scrive movimenti di magazzino: le sue vendite si RICAVANO dal registro (cassa_eventi), come lo
// stato dei tavoli. Così non c'è niente da tenere allineato: una riga tolta dopo l'invio smette da sola di
// scaricare, un conto annullato non scarica, omaggi, conti offerti e pasti del personale scaricano (la merce è stata consumata), e
// alla romana si scaricano i piatti veri, perché le righe del conto non cambiano con il modo di pagare.
import * as regole from "./regole.js";
import * as motore from "../motore.js";
import { delGiorno } from "./giorno.js";

const tempo = (v) => { const t = Date.parse(v); return Number.isNaN(t) ? null : t; };

// Le vendite della cassa nuova, nella forma dei movimenti di magazzino (tipo «vendita»). Una per ogni riga di
// comanda ancora sul tavolo, datata al momento in cui la comanda è partita (non all'incasso). Le aggiunte sono
// vendite a parte, del loro piatto. dal = non prima di questo momento (vedi ristoranti.cassa_nuova_dal).
export function venditeDaCassa(eventi, dal) {
  const da = tempo(dal), out = [];
  regole.conti(eventi).forEach((c) => {
    if (c.stato === "annullato" || c.stato === "unito") return;   // «unito»: le sue righe sono passate a un altro conto, che le scarica
    // Il pasto del personale scarica la merce ma non è una vendita: senza prezzo, così non entra nei prezzi medi.
    const personale = c.stato === "incassato" && regole.soloPersonale(c.incasso && c.incasso.pagamenti);
    c.righe.forEach((r) => {
      const n = regole.vive(r), t = tempo(r.inviata_il);
      // I piatti del menu del giorno (giorno.js) non sono nel magazzino: non hanno una ricetta, non scaricano niente.
      if (!n || t == null || (da != null && t < da) || !r.piatto_id || delGiorno(r.piatto_id)) return;
      const base = { tipo: "vendita", articolo_id: null, annulla_id: null, quantita: n, avvenuto_il: r.inviata_il, origine: "cassa", riferimento: "pos" };
      out.push(Object.assign({ id: "pos:" + r.id, piatto_id: r.piatto_id, importo_unitario: personale ? null : Number(r.prezzo) || 0,
        varianti: motore.scriviVarianti({ senza: (r.senza || []).map((x) => x.id), baby: r.baby === true }) }, base));
      (r.aggiunte || []).forEach((a, i) => { if (a.piatto_id) out.push(Object.assign({ id: "pos:" + r.id + ":" + i, piatto_id: a.piatto_id, importo_unitario: personale ? null : Number(a.prezzo) || 0, varianti: "" }, base)); });
    });
  });
  return out;
}

// I movimenti con cui fare i conti di magazzino. Interruttore spento (dal vuoto): quelli dell'archivio, come sempre.
// Acceso: da quel momento in poi le vendite sono quelle della cassa nuova, e quelle arrivate dalle chiusure della
// cassa vecchia con data successiva si lasciano fuori, così lo stesso piatto non viene scaricato due volte.
export function movimentiPerIConti(movimenti, eventi, dal) {
  const da = tempo(dal);
  if (da == null) return movimenti || [];
  const vecchi = (movimenti || []).filter((m) => { if (m.tipo !== "vendita" || m.origine !== "cassa") return true; const t = tempo(m.avvenuto_il); return t == null || t < da; });
  return vecchi.concat(venditeDaCassa(eventi, dal));
}

// A quali piatti manca un ingrediente, adesso: piatto → nomi degli ingredienti che non bastano per una porzione.
// c = motore.prepara(…). Conta solo ciò che è stato INVENTARIATO almeno una volta: di un articolo mai contato non
// si sa niente, e segnarlo come mancante colorerebbe di rosso mezzo menu. È un avviso, non un divieto.
// Quali piatti sono «di pesce»: quelli che fra gli ingredienti (anche dentro una preparazione) ne hanno uno della
// categoria del pesce in magazzino. Si guarda la ricetta, non il nome: «Chitarrina allo scoglio» è di pesce.
export function piattiDiPesce(c, piatti) {
  const out = new Set();
  (piatti || []).forEach((p) => {
    let pesce = false;
    c.ricetta(p.id, c.adesso).forEach((dose, articoloId) => {
      const a = c.articoli.get(articoloId);
      if (a && dose > 0 && /pesce|frutti di mare|ittic|crostace|mollusc/i.test(String(a.categoria || ""))) pesce = true;
    });
    if (pesce) out.add(p.id);
  });
  return out;
}
export function piattiSenzaMerce(c, piatti) {
  const out = new Map(), giacenze = new Map();
  const quanta = (id) => { if (!giacenze.has(id)) giacenze.set(id, motore.giacenza(c, id)); return giacenze.get(id); };
  (piatti || []).forEach((p) => {
    const mancano = [];
    c.ricetta(p.id, c.adesso).forEach((dose, articoloId) => {
      const a = c.articoli.get(articoloId);
      if (!a || a.tipo === "tempo" || !(dose > 0)) return;
      const g = quanta(articoloId);
      if (g.contatoIl != null && g.valore < dose - 1e-9) mancano.push(a.nome);
    });
    if (mancano.length) out.set(p.id, mancano.sort((x, y) => x.localeCompare(y, "it")));
  });
  return out;
}
