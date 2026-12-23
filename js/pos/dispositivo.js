// Il collegamento di un dispositivo alla cassa (vedi archivio/migrazioni/0027 e 0028).
//
// Un tablet o un telefono che fa da cassa NON entra con email e password del titolare. Si collega una
// volta con un codice di otto cifre creato dal magazzino (vale dieci minuti), e in cambio riceve una
// chiave che resta su questo dispositivo. Con quella chiave l'archivio gli lascia fare solo la cassa:
// leggere piatti, tavoli, personale, comande e stampe, e aggiungere righe al registro e fogli da stampare.
//
// Qui si costruisce un «archivio» con la stessa forma di quello normale (archivio.js), così tutto il
// resto della cassa — copia sul dispositivo, coda senza rete, allineamento — funziona senza cambiare.
import { ErroreArchivio, erroreDa } from "../archivio.js";

const PAGINA = 1000;
const CHIAVE = "pos.collegamento";

export function creaDispositivo(opzioni) {
  const base = String(opzioni.url || "").replace(/\/+$/, "");
  const chiavePubblica = opzioni.chiave || "";
  const deposito = opzioni.deposito;
  const chiama = opzioni.fetch || ((u, o) => fetch(u, o));
  // Ogni archivio ha il suo collegamento: quello di prova non vale per quello online.
  const dove = CHIAVE + (opzioni.nome && opzioni.nome !== "prova" ? "." + opzioni.nome : "");
  let collegamento = null;
  try { collegamento = JSON.parse(deposito.getItem(dove) || "null"); } catch (e) { collegamento = null; }
  if (collegamento && !(collegamento.chiave && collegamento.dispositivo && collegamento.ristorante)) collegamento = null;

  function ricorda(c) {
    collegamento = c;
    try { if (c) deposito.setItem(dove, JSON.stringify(c)); else deposito.removeItem(dove); }
    catch (e) { /* deposito non disponibile: vale finché la pagina è aperta */ }
  }

  async function funzione(nome, argomenti) {
    const intestazioni = { "Content-Type": "application/json" };
    if (chiavePubblica) { intestazioni.apikey = chiavePubblica; intestazioni.Authorization = "Bearer " + chiavePubblica; }
    let r;
    try { r = await chiama(base + "/rest/v1/rpc/" + nome, { method: "POST", headers: intestazioni, body: JSON.stringify(argomenti) }); }
    catch (e) { throw new ErroreArchivio("rete", "Non riesco a raggiungere l'archivio. Controlla la connessione."); }
    const testo = await r.text();
    let dati = null;
    if (testo) { try { dati = JSON.parse(testo); } catch (e) { dati = null; } }
    if (!r.ok) {
      // 28000 = la chiave non vale più: il titolare ha spento questo dispositivo.
      if (dati && dati.code === "28000") throw new ErroreArchivio("sessione", "Questo dispositivo non è più collegato alla cassa.", "28000");
      throw erroreDa(r.status, dati);
    }
    return dati;
  }

  function conChiave(nome, argomenti) {
    if (!collegamento) return Promise.reject(new ErroreArchivio("sessione", "Questo dispositivo non è collegato alla cassa.", "28000"));
    return funzione(nome, Object.assign({ chiave: collegamento.chiave }, argomenti));
  }
  const dopoDi = (filtri) => (filtri && filtri.seq && typeof filtri.seq === "object" ? Number(filtri.seq.dopo) || 0 : 0);
  const vietato = () => Promise.reject(new ErroreArchivio("permesso", "Da un dispositivo della cassa questo non si può fare.", "42501"));

  return {
    collegato() { return !!collegamento; },
    // { dispositivo: { id, nome }, ristorante: {…} } — mai la chiave.
    collegamento() { return collegamento ? { dispositivo: collegamento.dispositivo, ristorante: collegamento.ristorante } : null; },
    ricordaRistorante(r) { if (collegamento && r && r.id === collegamento.ristorante.id) ricorda(Object.assign({}, collegamento, { ristorante: r })); },
    scollega() { ricorda(null); },

    // Scrive il codice creato dal magazzino: se è giusto questo dispositivo resta collegato.
    async collega(codice) {
      const pulito = String(codice || "").replace(/\D/g, "");
      if (pulito.length !== 8) throw new ErroreArchivio("dato", "Il codice è di otto cifre.");
      const c = await funzione("dispositivo_collega", { codice: pulito });
      if (!c || !c.chiave) throw new ErroreArchivio("dato", "Codice sbagliato o scaduto. Creane uno nuovo dal magazzino, pagina Dispositivi.");
      ricorda({ chiave: c.chiave, dispositivo: c.dispositivo, ristorante: c.ristorante });
      return this.collegamento();
    },

    // ----- la stessa forma di archivio.js -----
    utente() { return collegamento ? { id: collegamento.dispositivo.id, dispositivo: true } : null; },
    async esci() { ricorda(null); },

    // Il ristorante è sempre e solo quello del dispositivo: lo decide l'archivio dalla chiave.
    async leggi(tabella, filtri) {
      let tutte = [];
      for (;;) {
        const pagina = await conChiave("cassa_leggi", { tabella: tabella, dopo: dopoDi(filtri), limite: PAGINA, salto: tutte.length });
        tutte = tutte.concat(pagina || []);
        if (!pagina || pagina.length < PAGINA) return tutte;
      }
    },
    async leggiPagina(tabella, filtri, ordine, limite, salto) {
      return (await conChiave("cassa_leggi", { tabella: tabella, dopo: dopoDi(filtri), limite: limite, salto: salto })) || [];
    },
    // Solo registro della cassa e coda di stampa. Una riga già arrivata non si raddoppia.
    async inserisci(tabella, righe) {
      return (await conChiave("cassa_scrivi", { tabella: tabella, righe: Array.isArray(righe) ? righe : [righe] })) || [];
    },
    modifica: vietato,
    // Le sole funzioni che un dispositivo può chiamare: la ricerca di una partita IVA (per la fattura), l'invio
    // dell'incasso della sera al cruscotto e l'invio di una fattura ad Aruba. Il ristorante lo dice la chiave, non ciò che arriva da qui.
    funzione(nome, argomenti) {
      if (nome === "partita_iva" || nome === "menu_pubblicato") return conChiave(nome, argomenti || {});
      if (nome === "cruscotto_manda" || nome === "aruba_manda") { const a = Object.assign({}, argomenti); delete a.r; return conChiave(nome, a); }
      // Le prenotazioni tenute nel magazzino (0046): leggerle, segnarle arrivate, dire i coperti, scriverne una.
      if (nome === "prenotazioni_giorno" || nome === "prenotazioni_arrivo" || nome === "prenotazioni_coperti" || nome === "prenotazioni_scrivi") {
        const a = Object.assign({}, argomenti); delete a.r; return conChiave(nome, a);
      }
      return vietato();
    },
  };
}
