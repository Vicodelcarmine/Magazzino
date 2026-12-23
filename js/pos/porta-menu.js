// La porta verso il programma del menu (vedi archivio/menu/02-porta-cassa.sql): le prenotazioni di oggi,
// i buoni degli agenti, i premi del Club. La cassa ci arriva con una chiave sua, che apre solo questo.
// Qui c'è anche come si LEGGE un premio: nel menu i premi sono scritti a parole («−20% sul conto», «Dolce
// offerto»), quindi la cassa cerca la percentuale nel testo e la propone; il resto lo mostra per intero.
import { indirizzoPulito, archivioDaFile } from "../menu.js";

// Dove sta l'archivio del menu e qual è la sua chiave pubblica: lo dice il sito del menu (file store.js).
export async function trovaArchivioMenu(indirizzo, prendi) {
  const base = indirizzoPulito(indirizzo);
  if (!base) throw new Error("Prima va scritto l'indirizzo del menu: Home → Menu → tasto «Allinea col menu» in alto.");
  let r;
  try { r = await (prendi || ((u, o) => fetch(u, o)))(base + "assets/js/store.js", { cache: "no-store" }); }
  catch (e) { throw new Error("Il sito del menu non risponde (manca la rete?)."); }
  const arch = r.ok ? archivioDaFile(await r.text()) : null;
  if (!arch) throw new Error("Nel sito del menu non trovo l'indirizzo del suo archivio.");
  return arch;
}

// Il collegamento salvato sul ristorante. null = non collegato.
export function leggiPorta(ristorante) {
  let v = ristorante && ristorante.menu_porta;
  if (typeof v === "string") { try { v = JSON.parse(v || "null"); } catch (e) { v = null; } }
  return v && v.url && v.chiave ? { url: String(v.url).replace(/\/+$/, ""), pubblica: v.pubblica || "", chiave: v.chiave } : null;
}

export class ErrorePorta extends Error {
  constructor(tipo, messaggio) { super(messaggio); this.tipo = tipo; }   // "rete" | "chiave" | "no"
}

export function creaPorta(conf, prendi) {
  const chiedi = prendi || ((u, o) => fetch(u, o));
  async function funzione(nome, argomenti) {
    const intestazioni = { "Content-Type": "application/json" };
    if (conf.pubblica) { intestazioni.apikey = conf.pubblica; intestazioni.Authorization = "Bearer " + conf.pubblica; }
    let r;
    try { r = await chiedi(conf.url + "/rest/v1/rpc/" + nome, { method: "POST", headers: intestazioni, body: JSON.stringify(Object.assign({ p_chiave: conf.chiave }, argomenti)) }); }
    catch (e) { throw new ErrorePorta("rete", "Il programma del menu non risponde (manca la rete?)."); }
    const testo = await r.text();
    let dati = null;
    if (testo) { try { dati = JSON.parse(testo); } catch (e) { dati = null; } }
    if (r.ok) return dati;
    if (dati && dati.code === "28000") throw new ErrorePorta("chiave", "La chiave del collegamento col menu non vale più: va rifatta (magazzino → Sala).");
    // I «no» del menu arrivano già in parole: «Buono già usato», «Buono scaduto», «Nessun buono con questo codice»…
    throw new ErrorePorta("no", (dati && dati.message) || "Il programma del menu ha risposto con un errore (" + r.status + ").");
  }
  return {
    async giorno() { const g = (await funzione("cassa_giorno", {})) || {}; return { sera: g.sera || "", lista: Array.isArray(g.lista) ? g.lista : [] }; },
    arrivo(tipo, id) { return funzione("cassa_arrivo", { p_tipo: tipo, p_id: String(id) }); },
    // Toglie l'«arrivati» messo abbinando la prenotazione sbagliata (vedi 03-porta-cassa-annulla-arrivo.sql).
    nonArrivato(tipo, id) { return funzione("cassa_arrivo_annulla", { p_tipo: tipo, p_id: String(id) }); },
    // I coperti del conto incassato di una prenotazione TheFork: se sono meno dei prenotati, il programma del menu
    // li fa scrivere su TheFork (che fa pagare i coperti prenotati). Vedi MENU/…/supabase/53-thefork-segna-arrivi.sql.
    coperti(id, n) { return funzione("cassa_coperti", { p_id: String(id), p_coperti: Math.max(0, Math.round(Number(n) || 0)) }); },
    buono(codice) { return funzione("cassa_buono", { p_codice: pulisciCodice(codice) }); },
    usa(codice, persone) { return funzione("cassa_usa", { p_codice: pulisciCodice(codice), p_persone: Math.max(1, Math.round(Number(persone) || 1)) }); },
  };
}

// La stessa porta, ma verso le prenotazioni tenute DENTRO il magazzino (0045/0046): per i ristoranti che non hanno
// il programma del menu. Stessa forma di creaPorta, così la cassa non distingue. Qui non ci sono buoni né premi.
export function creaPortaInterna(dati) {
  const niente = () => Promise.reject(new ErrorePorta("no", "Qui non ci sono buoni o premi da leggere."));
  return {
    interna: true,
    async giorno() { const g = (await dati.prenotazioniGiorno()) || {}; return { sera: g.sera || "", lista: Array.isArray(g.lista) ? g.lista : [] }; },
    arrivo(tipo, id) { return dati.prenotazioneArrivo(String(id), true); },
    nonArrivato(tipo, id) { return dati.prenotazioneArrivo(String(id), false); },
    coperti(id, n) { return dati.prenotazioneCoperti(String(id), Math.max(0, Math.round(Number(n) || 0))); },
    buono: niente, usa: niente,
  };
}
// La porta giusta per questo ristorante: il programma del menu se è collegato (Vico del Carmine), altrimenti le
// prenotazioni del magazzino. null solo se mancano i dati (non dovrebbe capitare).
export function portaPer(ristorante, dati, prendi) {
  const conf = leggiPorta(ristorante);
  if (conf) return creaPorta(conf, prendi);
  return dati && typeof dati.prenotazioniGiorno === "function" ? creaPortaInterna(dati) : null;
}

export function pulisciCodice(codice) { return String(codice || "").replace(/\s+/g, "").toUpperCase(); }
// 6 caratteri = buono di un agente, 7 = premio del Club. Altro = non è un codice.
export function tipoDiCodice(codice) { const n = pulisciCodice(codice).length; return n === 6 ? "buono" : (n === 7 ? "club" : null); }

// Un testo che nel menu può essere scritto in più lingue: si prende l'italiano.
const inItaliano = (v) => (v && typeof v === "object" ? (v.it || v.en || "") : String(v || ""));
// Il premio per intero, come lo leggerebbe il personale: «🍰 Dolce omaggio — un dolce a scelta per il tavolo».
export function testoPremio(premio) {
  if (!premio) return "";
  const nome = inItaliano(premio.nome), spiega = inItaliano(premio.desc || premio.descr);
  return [(premio.emoji ? premio.emoji + " " : "") + nome, spiega].filter((x) => String(x).trim()).join(" — ");
}
// La percentuale scritta nel testo di un premio («−20% sul conto», «30 % sul menù»). null = non è uno sconto.
export function percentoDa(testo) {
  const m = /(\d{1,3})\s*%/.exec(String(testo || ""));
  const n = m ? Number(m[1]) : 0;
  return n >= 1 && n <= 100 ? n : null;
}
// Una prenotazione dell'elenco, in una riga: «20:30 · Rossi · 4 persone».
export function rigaPrenotazione(v) {
  return [v.ora, v.nome || "senza nome", v.persone + (v.persone === 1 ? " persona" : " persone")].filter(Boolean).join(" · ");
}
// Ciò che una prenotazione porta con sé: i segni da mostrare accanto.
export function segniDi(v) {
  const out = [];
  if (v.tipo === "thefork") out.push(v.sconto > 0 ? "TheFork −" + v.sconto + "%" : "TheFork, prezzo pieno");
  if (v.benvenuto > 0) out.push("🥂 prosecco per " + v.benvenuto);
  if (v.regalo && !v.regalo.usato) out.push((v.regalo.emoji ? "" : "🎁 ") + testoPremio(v.regalo));
  if (v.nota) out.push("📝 " + v.nota);
  if (v.stato === "arrivati") out.push("già arrivati");
  return out;
}
// I dati dell'evento «prenotazione abbinata al tavolo»: solo ciò che serve al conto, niente altro del cliente.
export function datiAbbinamento(conto, v) {
  return { tavolo: conto.tavolo, tipo: v.tipo, id: String(v.id), nome: v.nome || "", ora: v.ora || "", persone: Math.max(0, Math.round(Number(v.persone) || 0)),
    fonte: v.fonte || v.tipo, sconto: v.tipo === "thefork" ? Math.max(0, Number(v.sconto) || 0) : 0, benvenuto: Math.max(0, Number(v.benvenuto) || 0),
    regalo: v.regalo && !v.regalo.usato ? { codice: v.regalo.codice, testo: testoPremio(v.regalo) } : null,
    // segnato = l'«arrivati» nel pannello l'ha messo la cassa adesso: se la prenotazione si toglie dal tavolo, va tolto anche quello.
    segnato: v.stato !== "arrivati" };
}

// I coperti da dire al programma del menu: un conto INCASSATO da poco, abbinato a una prenotazione TheFork.
// giaDetti = { conto_id: "id|coperti" } (ciò che è già stato mandato): così si manda una volta sola, e di nuovo
// solo se l'incasso viene annullato e il conto richiuso con un altro numero.
export function copertiDaDire(contiTutti, giaDetti, adesso) {
  const detti = giaDetti || {}, ora = adesso || Date.now(), out = [];
  (contiTutti || []).forEach((k) => {
    if (!k || k.stato !== "incassato" || !k.prenotazione || k.prenotazione.tipo !== "thefork") return;
    const quando = Date.parse(k.chiuso_il || "");
    if (!(ora - quando < 36 * 3600e3)) return;                    // solo le ultime sere: il resto è storia
    const n = Math.max(0, Math.round(Number(k.coperti) || 0));
    if (n < 1) return;
    const segno = String(k.prenotazione.id) + "|" + n;
    if (detti[k.id] !== segno) out.push({ conto: k.id, id: String(k.prenotazione.id), coperti: n, segno: segno });
  });
  return out;
}
