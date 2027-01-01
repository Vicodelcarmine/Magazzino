// Le regole della cassa nuova (POS). Solo logica: niente rete, niente pagina. Vedi PROGETTO-CASSA.md.
//
// Tutto ciò che succede in cassa è una riga del registro (cassa_eventi), che non si modifica e non si
// cancella. Lo stato dei tavoli e dei conti NON è scritto da nessuna parte: si ricava dal registro.
import { pulisci } from "../numeri.js";
import { nomeCassa, repartoDi } from "./reparti.js";

// ----- permessi: ciò che il titolare accende e spegne, persona per persona -----
// [chiave, cosa permette, acceso di serie per un cameriere]
export const PERMESSI = [
  ["comande", "Prendere comande e mandare il preconto", true],
  ["abbina", "Abbinare prenotazione o buono al tavolo", true],
  ["sposta", "Spostare o unire tavoli", true],
  ["togli_prima", "Togliere una riga prima che parta la comanda", true],
  ["togli_dopo", "Togliere una riga già partita in cucina", false],
  ["incassa", "Incassare e fare lo scontrino", false],
  ["sconti", "Sconti a mano, omaggi a mano, cambio prezzo", false],
  ["congela", "Congelare un piatto", false],
  ["riprendi", "Riprendere uno scontrino per aggiungere", false],
  ["chiusura", "Aprire la cassa e fare la chiusura di giornata", false],
];
export const PERMESSI_DI_SERIE = PERMESSI.filter((p) => p[2]).map((p) => p[0]);
const CHIAVI = new Set(PERMESSI.map((p) => p[0]));
// Restano sempre e solo al codice del titolare (non sono nell'elenco: non si accendono a nessuno).
export const SOLO_TITOLARE = ["annulla_incassato", "totale_piu_basso", "reso", "registro", "personale"];

const vero = (x) => x === true || x === 1;

export function permessiDi(persona) {
  let v = persona && persona.permessi;
  if (typeof v === "string") { try { v = JSON.parse(v || "[]"); } catch (e) { v = []; } }
  return Array.isArray(v) ? v.filter((k) => CHIAVI.has(k)) : [];
}
export function scriviPermessi(lista) {
  return JSON.stringify(PERMESSI.map((p) => p[0]).filter((k) => (lista || []).indexOf(k) >= 0));
}
// Il codice del titolare può tutto; gli altri solo ciò che hanno acceso. Una persona spenta, niente.
export function puo(persona, permesso) {
  if (!persona || persona.attivo === false || persona.attivo === 0) return false;
  if (vero(persona.titolare)) return true;
  return permessiDi(persona).indexOf(permesso) >= 0;
}

// ----- il codice -----
export function codiceValido(codice) { return /^\d{4}$/.test(String(codice || "")); }

function esa(buffer) { return Array.from(new Uint8Array(buffer)).map((b) => b.toString(16).padStart(2, "0")).join(""); }
// L'impronta del codice. Nell'archivio va questa, mai il codice. Si calcola sul dispositivo perché la cassa
// deve riconoscere le persone anche senza rete. Il «sale» è il ristorante: lo stesso codice in due locali
// dà due impronte diverse; nello stesso locale dà la stessa, ed è così che l'archivio rifiuta i doppioni.
// Sia chiaro a cosa serve: con sole quattro cifre non ferma chi sa programmare. Dice CHI ha fatto una cosa,
// fra colleghi; la protezione vera è il registro che non si cancella.
export async function improntaCodice(ristoranteId, codice, cripto) {
  const c = cripto || (typeof crypto !== "undefined" ? crypto.subtle : null);
  if (!c) throw new Error("Questo dispositivo non può controllare i codici (serve una connessione sicura).");
  const te = new TextEncoder();
  const chiave = await c.importKey("raw", te.encode(String(codice)), "PBKDF2", false, ["deriveBits"]);
  const bit = await c.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: te.encode("cassa:" + ristoranteId), iterations: 20000 }, chiave, 256);
  return esa(bit);
}
// Chi è la persona con questa impronta (fra quelle attive). null = codice sbagliato.
export function personaDaImpronta(personale, impronta) {
  return (personale || []).find((p) => p.impronta === impronta && p.attivo !== false && p.attivo !== 0) || null;
}

// ----- controlli prima di scrivere -----
function no(errore) { return { ok: false, errore: errore }; }

export function tavolo(input, esistenti) {
  const nome = pulisci(input.nome);
  if (!nome) return no("Scrivi il nome o il numero del tavolo.");
  if (nome.length > 20) return no("Il nome del tavolo è troppo lungo (al più 20 lettere).");
  const k = nome.toLocaleLowerCase("it");
  if ((esistenti || []).some((t) => t.id !== input.id && String(t.nome || "").toLocaleLowerCase("it") === k)) return no("C'è già un tavolo «" + nome + "».");
  let posti = null;
  if (input.posti != null && String(input.posti).trim() !== "") {
    posti = Number(String(input.posti).trim());
    if (!Number.isInteger(posti) || posti < 0 || posti > 99) return no("I posti sono un numero intero.");
  }
  let ordine = Number(input.ordine);
  if (!Number.isFinite(ordine)) ordine = /^\d+$/.test(nome) ? Number(nome) : 0;
  return { ok: true, dati: { nome: nome, zona: pulisci(input.zona) || "Sala", posti: posti, ordine: Math.round(ordine), attivo: input.attivo !== false } };
}

// «Da 1 a 30»: i nomi dei tavoli da creare, saltando quelli che ci sono già.
export function serieTavoli(da, a, esistenti) {
  const x = Number(da), y = Number(a);
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < x) return { ok: false, errore: "Scrivi due numeri: dal tavolo… al tavolo…" };
  if (y - x > 199) return { ok: false, errore: "Sono troppi tavoli in una volta (al più 200)." };
  const gia = new Set((esistenti || []).map((t) => String(t.nome || "").toLocaleLowerCase("it")));
  const nomi = [];
  for (let n = x; n <= y; n += 1) if (!gia.has(String(n))) nomi.push(String(n));
  return { ok: true, nomi: nomi, saltati: y - x + 1 - nomi.length };
}

// codice: obbligatorio per una persona nuova; vuoto su una che c'è già = resta quello di prima.
export function persona(input, esistenti) {
  const nome = pulisci(input.nome);
  if (!nome) return no("Scrivi il nome della persona.");
  const k = nome.toLocaleLowerCase("it");
  if ((esistenti || []).some((p) => p.id !== input.id && String(p.nome || "").toLocaleLowerCase("it") === k)) return no("C'è già «" + nome + "».");
  const codice = String(input.codice == null ? "" : input.codice).trim();
  if (!input.id && !codice) return no("Scrivi il codice di quattro cifre.");
  if (codice && !codiceValido(codice)) return no("Il codice è di quattro cifre.");
  const titolare = input.titolare === true;
  return { ok: true, codice: codice,
    dati: { nome: nome, titolare: titolare, permessi: scriviPermessi(titolare ? [] : input.permessi), attivo: input.attivo !== false } };
}

// ----- il registro: tipi di evento e stato che se ne ricava -----
export const EVENTI = {
  conto_aperto: "Tavolo aperto",
  conto_coperti: "Coperti cambiati",
  conto_spostato: "Conto spostato",
  tavoli_uniti: "Tavoli uniti o separati",
  conto_annullato: "Conto annullato",
  comanda_inviata: "Comanda inviata",
  riga_tolta: "Riga tolta dopo l'invio",
  turno_chiamato: "Portata chiamata",
  preconto_stampato: "Preconto stampato",
  conto_incassato: "Conto incassato",
  conto_diviso: "Conto diviso alla romana",
  conto_pagamento: "Pagamento di una parte del conto",
  sconto_messo: "Sconto messo sul conto",
  sconto_tolto: "Sconto tolto dal conto",
  riga_sconto: "Piatto scontato o no, deciso a mano",
  abbuono_messo: "Abbuono in euro messo sul conto",
  abbuono_tolto: "Abbuono tolto dal conto",
  riga_offerta: "Omaggio",
  riga_non_offerta: "Omaggio tolto",
  prenotazione_abbinata: "Prenotazione abbinata al tavolo",
  buono_usato: "Buono o premio usato",
  prenotazione_tolta: "Prenotazione tolta dal tavolo",
  cassa_aperta: "Cassa aperta",
  cassa_movimento: "Soldi tolti o messi nel cassetto",
  cassa_chiusa: "Chiusura di giornata",
  incasso_annullato: "Incasso annullato: tavolo riaperto",
  incasso_veloce: "Incasso veloce senza tavolo",
  fattura_cliente: "Dati del cliente per la fattura",
  fattura_fatta: "Fattura fatta",
  fattura_non_fatta: "Fattura da rifare",
  fattura_caricata: "Fattura caricata su Aruba",
  fattura_intestazione: "Dati di chi emette le fatture",
  reparti_ordine: "Ordine dei reparti in cassa",
};

// ----- le righe della comanda -----
// Una riga è «tante porzioni di un piatto, fatte così»: senza certi ingredienti, baby, con certe aggiunte,
// con una nota per la cucina, per una certa uscita. Nel registro la riga porta con sé nome e prezzo com'erano
// in quel momento: se domani il piatto cambia prezzo, il conto di ieri non cambia.
const soldi = (n) => Math.round((Number(n) || 0) * 100) / 100;
// Le portate: in che momento esce la riga (nei dati il campo si chiama «uscita»). Tre bastano.
export const PORTATE = [1, 2, 3];
export const NOME_PORTATA = { 1: "Prima portata", 2: "Seconda portata", 3: "Terza portata" };
const acceso = (x) => x === true || x === 1;

// Il prezzo di UNA porzione della riga: il piatto (baby = scontato come dice il ristorante) più le aggiunte,
// che restano sempre a prezzo pieno.
export function prezzoPorzione(riga) {
  return soldi((Number(riga.prezzo) || 0) + (riga.aggiunte || []).reduce((s, a) => s + (Number(a.prezzo) || 0), 0));
}
// Le porzioni di una riga ancora sul tavolo, quelle offerte (omaggi) e quelle che si pagano.
export function vive(riga) { return Math.max(0, (Number(riga.qta) || 0) - (Number(riga.tolte) || 0)); }
export function offerteDi(riga) { return Math.min(vive(riga), Math.max(0, Number(riga.offerte) || 0)); }
export function paganti(riga) { return vive(riga) - offerteDi(riga); }
export function totaleRiga(riga) { return soldi(prezzoPorzione(riga) * paganti(riga)); }

// ----- i piatti venduti a peso (le bistecche) -----
// Un piatto è «a peso» quando nel suo nome, o nel nome che ha in cassa, c'è scritto «all'etto» (o «/etto», «a peso»):
// lo decide il titolare scrivendolo, senza altre impostazioni. Il suo prezzo di listino è il prezzo di UN ETTO.
// In cassa, toccandolo, si sceglie il peso in etti: la riga è una sola («Fiorentina 1,3 kg»), col prezzo già fatto.
const SEGNO_PESO = /\s*[(\-–]?\s*(all['’`´ ]?\s*etto|\/\s*etto|a peso)\s*\)?/i;
export function aPeso(piatto) { return !!piatto && (SEGNO_PESO.test(String(piatto.nome_cassa || "")) || SEGNO_PESO.test(String(piatto.nome || ""))); }
export const senzaSegnoPeso = (nome) => String(nome || "").replace(SEGNO_PESO, "").replace(/\s+/g, " ").trim();
// 8 → «8 etti», 10 → «1 kg», 13 → «1,3 kg».
export function pesoInParole(etti) {
  const n = Math.round(Number(etti) || 0);
  if (n <= 0) return "";
  if (n < 10) return n === 1 ? "1 etto" : n + " etti";
  return (n % 10 === 0 ? String(n / 10) : (n / 10).toFixed(1).replace(".", ",")) + " kg";
}
export const ETTI_MASSIMI = 99;

// Una riga nuova per la bozza. babyPrezzo = quanto costa la baby rispetto al piatto intero (0,6 = il 40% in meno).
export function rigaDaPiatto(piatto, opz) {
  const o = opz || {};
  const baby = o.baby === true;
  const listino = Number(piatto.prezzo_listino) || 0;
  const quota = Number(o.babyPrezzo) > 0 && Number(o.babyPrezzo) <= 1 ? Number(o.babyPrezzo) : 0.6;
  // A peso: il nome porta il peso e il prezzo è etti × prezzo di un etto. La riga resta UNA (qta = quante bistecche così).
  const etti = aPeso(piatto) ? Math.min(ETTI_MASSIMI, Math.max(0, Math.round(Number(o.etti) || 0))) : 0;
  if (etti > 0) {
    const peso = pesoInParole(etti);
    return Object.assign(rigaDaPiatto(Object.assign({}, piatto, { nome: senzaSegnoPeso(piatto.nome), nome_cassa: senzaSegnoPeso(piatto.nome_cassa) }), Object.assign({}, o, { etti: 0, baby: false })), {
      nome: (senzaSegnoPeso(piatto.nome_cassa) || senzaSegnoPeso(piatto.nome)) + " " + peso,
      nome_intero: senzaSegnoPeso(piatto.nome) + " " + peso + " (" + listino.toFixed(2).replace(".", ",") + " €/etto)",
      prezzo: soldi(listino * etti), etti: etti });
  }
  return {
    // nome = quello corto della cassa (riquadri, comanda, stampa in cucina); nome_intero = quello vero, che va sul
    // preconto del cliente. Se sono uguali il secondo non si scrive.
    piatto_id: piatto.id, nome: nomeCassa(piatto), nome_intero: nomeCassa(piatto) !== String(piatto.nome || "") ? String(piatto.nome || "") : "", categoria: piatto.categoria || "", listino: listino,
    prezzo: baby ? soldi(listino * quota) : soldi(listino), qta: Math.max(1, Math.round(Number(o.qta) || 1)),
    senza: (o.senza || []).map((x) => ({ id: x.id, nome: x.nome })),
    baby: baby,
    // Anche le aggiunte hanno il nome corto (cassa e cucina) e quello vero (preconto), come i piatti.
    aggiunte: (o.aggiunte || []).map((a) => { const corto = nomeCassa(a), intero = String(a.nome || "");
      return { piatto_id: a.piatto_id || a.id, nome: corto, nome_intero: a.piatto_id ? a.nome_intero || "" : (corto !== intero ? intero : ""), prezzo: soldi(a.prezzo != null ? a.prezzo : a.prezzo_listino) }; }),
    nota: pulisci(o.nota), uscita: PORTATE.indexOf(Number(o.uscita)) >= 0 ? Number(o.uscita) : 1,
    // «di fine pasto» (caffè, amari): ordinarlo dice che il tavolo è alla fine. Lo decide la scheda del piatto.
    fine: acceso(piatto.fine_pasto),
    // «specialità» del menu: non entra negli sconti automatici.
    speciale: acceso(piatto.speciale),
    // del menu del giorno (vedi giorno.js): non entra MAI negli sconti. Il segno viaggia con la riga, perché il piatto
    // del giorno non sta nel magazzino e domani può non esserci più: senza segno la riga sembrerebbe un primo qualunque.
    ...(piatto.del_giorno === true ? { del_giorno: true } : {}),
    // da bere (vedi piattoDaBere): non entra MAI negli sconti, anche quando la sua categoria del magazzino non lo dice.
    ...(piattoDaBere(piatto) ? { bere: true } : {}),
  };
}
// Due righe «uguali» (stesso piatto fatto allo stesso modo) nella bozza diventano una sola con le quantità sommate.
export function chiaveRiga(r) {
  return [r.piatto_id, r.baby ? "b" : "", (r.senza || []).map((x) => x.id).sort().join(","),
    (r.aggiunte || []).map((a) => a.piatto_id).sort().join(","), r.nota || "", r.uscita || 1].concat(r.etti > 0 ? ["e" + r.etti] : []).join("|");
}
// Stacca UNA porzione da una riga che ne ha di più, per lavorarla da sola (due Margherite, la bufala solo su una;
// oppure una subito e una alla seconda portata). Restituisce la bozza senza quella porzione.
export function staccaUna(bozza, riga) {
  return (bozza || []).map((r) => (r === riga ? Object.assign({}, r, { qta: r.qta - 1 }) : r)).filter((r) => r.qta > 0);
}
// Toglie UNA porzione di un piatto dalla comanda da inviare, toccando il suo riquadro: prima quella «liscia»
// (senza modifiche), che è quella appena aggiunta col tocco; se non c'è, l'ultima riga messa di quel piatto.
export function togliUnaDelPiatto(bozza, piattoId) {
  const sue = (bozza || []).filter((r) => r.piatto_id === piattoId);
  if (!sue.length) return bozza || [];
  const liscia = sue.filter((r) => !(r.senza || []).length && !(r.aggiunte || []).length && !r.baby && !r.nota).pop();
  return staccaUna(bozza, liscia || sue[sue.length - 1]);
}
// Tocco lungo su un piatto che è GIÀ nella comanda da inviare: quale riga si apre per aggiunte e modifiche.
// Quella dell'ultima porzione messa (chiaveUltima = la chiaveRiga dell'ultima riga toccata di quel piatto); se non
// si sa o non c'è più, l'ultima riga di quel piatto. null = il piatto non è nella comanda: se ne apre una nuova.
export function rigaDaModificare(bozza, piattoId, chiaveUltima) {
  const sue = (bozza || []).filter((r) => r.piatto_id === piattoId);
  if (!sue.length) return null;
  return (chiaveUltima && sue.filter((r) => chiaveRiga(r) === chiaveUltima).pop()) || sue[sue.length - 1];
}
// La bozza divisa per portata, nell'ordine in cui le righe sono state messe.
export function perPortata(bozza) {
  return PORTATE.map((n) => ({ portata: n, nome: NOME_PORTATA[n], righe: (bozza || []).filter((r) => (r.uscita || 1) === n) })).filter((g) => g.righe.length);
}
export function aggiungiAllaBozza(bozza, riga) {
  const k = chiaveRiga(riga);
  const gia = (bozza || []).find((r) => chiaveRiga(r) === k);
  if (gia) return bozza.map((r) => (r === gia ? Object.assign({}, r, { qta: r.qta + riga.qta }) : r));
  return (bozza || []).concat([riga]);
}
// Come una riga si legge, in breve: «BABY · SENZA mozzarella · + Bufala · nota».
export function variantiInParole(r) {
  const pezzi = [];
  if (r.baby) pezzi.push("BABY");
  (r.senza || []).forEach((x) => pezzi.push("SENZA " + x.nome));
  (r.aggiunte || []).forEach((a) => pezzi.push("+ " + a.nome));
  if (r.nota) pezzi.push("«" + r.nota + "»");
  return pezzi.join(" · ");
}
// I dati dell'evento «comanda inviata»: le righe ripulite, ognuna con la sua identità (ids = chi le genera).
export function datiComanda(conto, bozza, nuovoId) {
  const righe = (bozza || []).filter((r) => r && r.piatto_id && Number(r.qta) > 0).map((r) => Object.assign({
    id: nuovoId(), piatto_id: r.piatto_id, nome: r.nome, nome_intero: r.nome_intero || "", categoria: r.categoria || "", prezzo: soldi(r.prezzo), qta: Math.round(Number(r.qta)),
    senza: (r.senza || []).map((x) => ({ id: x.id, nome: x.nome })), baby: r.baby === true,
    aggiunte: (r.aggiunte || []).map((a) => ({ piatto_id: a.piatto_id, nome: a.nome, nome_intero: a.nome_intero || "", prezzo: soldi(a.prezzo) })),
    nota: r.nota || "", uscita: r.uscita || 1, fine: r.fine === true, speciale: r.speciale === true,
  }, Number(r.etti) > 0 ? { etti: Math.round(Number(r.etti)) } : {}, r.del_giorno === true ? { del_giorno: true } : {}, r.bere === true ? { bere: true } : {}));
  if (!righe.length) throw new Error("La comanda è vuota.");
  return { tavolo: conto.tavolo, numero: (conto.comande || 0) + 1, righe: righe };
}

// ----- per non rifare a ogni ridisegno il lavoro già fatto -----
// Il registro cresce ogni sera e non si accorcia mai; la cassa lo guarda a ogni tocco. Tre cose, quindi, si fanno
// una volta sola e poi si ricordano, finché le righe sono le stesse:
//   1. i particolari di una riga (il suo JSON) si leggono una volta per riga;
//   2. l'ordine dei fatti si calcola una volta per elenco;
//   3. i conti si ricavano una volta per elenco.
// «Lo stesso elenco» è proprio lo stesso oggetto in memoria: dati.js lo ridà identico finché nella copia non entra
// una riga nuova. Il ricordo si butta via da solo quando l'elenco non serve più (WeakMap).
// ATTENZIONE: per questo ciò che esce da conti() e da datiDi() si LEGGE soltanto. Chi vuole cambiarlo se ne fa una copia.
const lette = new WeakMap();      // riga → { testo, valore }
const ordinati = new WeakMap();   // elenco → { quante, ultima, righe }
const ricavati = new WeakMap();   // elenco → { quante, ultima, conti }
const stesso = (r, eventi) => r && r.quante === eventi.length && r.ultima === eventi[eventi.length - 1];

export function datiDi(e) {
  if (e && typeof e.dati === "object" && e.dati) return e.dati;
  if (!e || typeof e !== "object") return {};
  const gia = lette.get(e);
  if (gia && gia.testo === e.dati) return gia.valore;
  let valore;
  try { valore = JSON.parse(e.dati || "{}") || {}; } catch (x) { valore = {}; }
  lette.set(e, { testo: e.dati, valore: valore });
  return valore;
}
const tempo = (v) => { const t = Date.parse(v); return Number.isNaN(t) ? 0 : t; };

// L'ordine dei fatti: quando sono avvenuti (non quando sono arrivati all'archivio: senza rete arrivano dopo).
// La data di una riga si legge una volta sola e si ricorda, non a ogni confronto.
const chiavi = new WeakMap();     // riga → { e, t, s }
function chiave(e) {
  let c = chiavi.get(e);
  if (!c || c.quando !== e.avvenuto_il || c.seq !== e.seq) { c = { e: e, t: tempo(e.avvenuto_il), s: Number(e.seq) || Infinity, quando: e.avvenuto_il, seq: e.seq }; chiavi.set(e, c); }
  return c;
}
const prima = (a, b) => a.t - b.t || (a.s === b.s ? 0 : a.s - b.s) || String(a.e.id).localeCompare(String(b.e.id));
function ordina(lista) {
  // La stessa riga del registro arrivata due volte (non dovrebbe, ma costa poco) conta una volta sola.
  const visti = new Set();
  const una = lista.filter((e) => { if (e.id == null) return true; if (visti.has(e.id)) return false; visti.add(e.id); return true; });
  return una.map(chiave).sort(prima).map((x) => x.e);
}
// Restituisce sempre un elenco NUOVO: chi lo riceve può rigirarlo o tagliarlo senza toccare quello ricordato.
export function inOrdine(eventi) {
  const lista = Array.isArray(eventi) ? eventi : [];
  const gia = ordinati.get(lista);
  if (stesso(gia, lista)) return gia.righe.slice();
  const righe = ordinaTutto(lista);
  ordinati.set(lista, { quante: lista.length, ultima: lista[lista.length - 1], righe: righe });
  return righe.slice();
}
// Il registro intero: di solito è quello di prima con qualche riga in più in fondo, e le righe nuove sono le più
// recenti. Allora non si rimette in ordine tutto: si attaccano in coda. Se qualcosa non torna (una riga vecchia è
// cambiata, o ne arriva una di ieri da un tablet rimasto senza rete) si rifà l'ordine da capo, come sempre.
let ultimoOrdine = null;          // { lista, quante, righe, visti }
function ordinaTutto(lista) {
  const u = ultimoOrdine;
  if (u && lista.length >= u.quante && u.quante > 0) {
    let uguali = true;
    for (let i = 0; i < u.quante; i++) if (lista[i] !== u.lista[i]) { uguali = false; break; }
    if (uguali) {
      const visti = new Set(), nuove = [];
      for (let i = u.quante; i < lista.length; i++) {
        const e = lista[i];
        if (e.id != null) { if (u.visti.has(e.id) || visti.has(e.id)) continue; visti.add(e.id); }
        nuove.push(chiave(e));
      }
      nuove.sort(prima);
      const coda = u.righe.length ? chiave(u.righe[u.righe.length - 1]) : null;
      if (!nuove.length || !coda || prima(coda, nuove[0]) <= 0) {
        visti.forEach((id) => u.visti.add(id));
        const righe = nuove.length ? u.righe.concat(nuove.map((x) => x.e)) : u.righe;
        ultimoOrdine = { lista: lista.slice(), quante: lista.length, righe: righe, visti: u.visti };
        return righe;
      }
    }
  }
  const righe = ordina(lista), visti = new Set();
  lista.forEach((e) => { if (e.id != null) visti.add(e.id); });
  ultimoOrdine = { lista: lista.slice(), quante: lista.length, righe: righe, visti: visti };
  return righe;
}

// I conti come sono adesso, ricavati dal registro. Un tipo di evento che questa versione non conosce
// si salta: una cassa aggiornata e una vecchia possono lavorare sullo stesso registro.
//
// Un conto dipende SOLO dalle sue righe (quelle col suo conto_id), mai da quelle di un altro tavolo. Per questo, quando
// nel registro entra una riga nuova, si rifà soltanto il conto a cui appartiene: tutti gli altri — mesi di conti già
// chiusi — restano quelli già ricavati. È ciò che tiene veloce la cassa anche con anni di registro.
const perConto = new Map();       // conto_id → { eventi: le sue righe com'erano, conto, apertura }
export function conti(eventi) {
  const lista = Array.isArray(eventi) ? eventi : [];
  const gia = ricavati.get(lista);
  if (stesso(gia, lista)) return gia.conti;
  const gruppi = new Map();
  const metti = (id, e) => { const g = gruppi.get(id); if (g) g.push(e); else gruppi.set(id, [e]); };
  lista.forEach((e) => {
    if (!e || !e.conto_id) return;
    metti(e.conto_id, e);
    // La riga che fonde due conti riguarda tutti e due: quello che riceve (conto_id) e quello che entra (da_conto).
    // È una riga sola apposta: o è scritta, e vale per entrambi, o non c'è: non può restare un tavolo fuso a metà.
    if (e.tipo === "tavoli_uniti") { const altro = datiDi(e).da_conto; if (altro && altro !== e.conto_id) metti(altro, e); }
  });
  const trovati = [];
  gruppi.forEach((g, id) => {
    let r = perConto.get(id);
    if (!r || r.eventi.length !== g.length || !g.every((e, i) => e === r.eventi[i])) {
      const sue = ordina(g), apertura = sue.find((e) => e.tipo === "conto_aperto");
      r = { eventi: g, conto: apertura ? contiDi(sue).get(id) || null : null, apertura: apertura ? chiave(apertura) : null };
      perConto.set(id, r);
    }
    if (r.conto) trovati.push(r);
  });
  // Nell'ordine in cui i tavoli sono stati aperti, com'è sempre stato.
  const per = new Map();
  trovati.sort((a, b) => prima(a.apertura, b.apertura)).forEach((r) => per.set(r.conto.id, r.conto));
  ricavati.set(lista, { quante: lista.length, ultima: lista[lista.length - 1], conti: per });
  return per;
}
// I conti ricavati da righe GIÀ in ordine (di un conto solo, o di tutti: il risultato è lo stesso).
function contiDi(righeInOrdine) {
  const per = new Map();
  righeInOrdine.forEach((e) => {
    const d = datiDi(e);
    if (e.tipo === "conto_aperto") {
      if (!e.conto_id || per.has(e.conto_id)) return;
      per.set(e.conto_id, { id: e.conto_id, tavolo_id: d.tavolo_id || null, tavolo: d.tavolo || "", coperti: Number(d.coperti) || 0,
        stato: "aperto", aperto_il: e.avvenuto_il, aperto_da: e.persona_nome || "", eventi: 1, righe: [], comande: 0, totale: 0, chiamate: [], preconti: 0,
        // tavolo_solo = il nome del SUO tavolo; uniti = gli altri tavoli che occupa (tavolo grande); unitiDa = i conti entrati in questo
        tavolo_solo: d.tavolo || "", uniti: [], unitiDa: [],
        divisione: null, pagamenti: [], pagato: 0, quotePagate: 0, copertiPagati: 0, sconto: null, abbuono: null, prenotazione: null, buoni: [], pagamentiLettore: [] });
      return;
    }
    // Tavoli uniti. Tre casi con la stessa riga: si aggiungono tavoli liberi (tavolo grande), si separano (uniti vuoto),
    // oppure un altro conto entra in questo con tutto ciò che ha (da_conto, con le sue righe com'erano in quel momento).
    if (e.tipo === "tavoli_uniti") {
      const entra = d.da_conto && d.da_conto !== e.conto_id ? per.get(d.da_conto) : null;
      // il conto che entra si chiude qui: non è annullato né incassato, le sue righe sono passate all'altro
      if (entra && entra.stato === "aperto") { entra.stato = "unito"; entra.chiuso_il = e.avvenuto_il; entra.unito_in = { conto: e.conto_id, tavolo: d.tavolo || "", da: e.persona_nome || "" }; entra.righe = []; entra.eventi += 1; }
      const a = per.get(e.conto_id);
      if (!a || a.stato !== "aperto") return;
      a.eventi += 1;
      a.tavolo = d.tavolo || a.tavolo;
      a.uniti = (Array.isArray(d.uniti) ? d.uniti : []).filter((x) => x && x.id && x.id !== a.tavolo_id).map((x) => ({ id: x.id, nome: x.nome || "" }));
      if (d.da_conto && d.da_conto !== a.id && a.unitiDa.indexOf(d.da_conto) < 0) {
        a.unitiDa.push(d.da_conto);
        a.coperti += Math.max(0, Math.round(Number(d.coperti) || 0));
        (Array.isArray(d.righe) ? d.righe : []).forEach((r) => {
          if (!r || !r.id || a.righe.some((x) => x.id === r.id)) return;
          a.righe.push(Object.assign({ senza: [], aggiunte: [], nota: "", uscita: 1, tolte: 0, offerte: 0, scontata: null }, r, { pagate: 0, comanda: a.comande + (Number(r.comanda) || 1), da_tavolo: d.da_tavolo || "" }));
        });
        a.comande += Math.max(0, Math.round(Number(d.comande) || 0));
      }
      return;
    }
    const c = per.get(e.conto_id);
    if (!c) return;
    c.eventi += 1;
    // Un incasso sbagliato si può annullare (solo il titolare): il conto torna aperto com'era, con le sue righe e
    // con i pagamenti parziali fatti prima; sparisce solo l'ultimo pagamento, quello che lo aveva chiuso.
    if (e.tipo === "incasso_annullato") {
      if (c.stato === "incassato") { c.stato = "aperto"; c.riaperto = { il: e.avvenuto_il, da: e.persona_nome || "", motivo: d.motivo || "", era: c.incasso }; c.incasso = null; c.chiuso_il = null; c.incassato_da = ""; }
      return;
    }
    // La fattura si sistema anche a conto chiuso (i dati del cliente arrivano spesso dopo, dal magazzino).
    if (e.tipo === "fattura_cliente") { c.fatturaCliente = d.cliente && typeof d.cliente === "object" ? d.cliente : null; return; }
    if (e.tipo === "fattura_fatta") { c.fattura = { numero: d.numero || "", data: d.data || "", file: d.file || "", a_mano: d.a_mano === true, aruba: d.aruba === true, il: e.avvenuto_il, da: e.persona_nome || "",
      // per rifare lo stesso file quando si scaricano tutte insieme; caricata = quando è stata portata su Aruba a mano
      descrizione: d.descrizione || "", quantita: Number(d.quantita) || 0, caricata: null }; if (d.cliente && typeof d.cliente === "object") c.fatturaCliente = d.cliente; return; }
    if (e.tipo === "fattura_non_fatta") { c.fattura = null; return; }
    // «L'ho caricata su Aruba» (il file scaricato e portato a mano nel suo pannello). caricata: false la rimette da caricare.
    if (e.tipo === "fattura_caricata") { if (c.fattura) c.fattura.caricata = d.caricata === false ? null : e.avvenuto_il; return; }
    if (c.stato !== "aperto") return;                 // su un conto già finito non succede più niente
    if (e.tipo === "conto_coperti") c.coperti = Number(d.coperti) || 0;
    else if (e.tipo === "conto_spostato") { c.tavolo_id = d.tavolo_id || null; c.tavolo = d.tavolo || ""; c.tavolo_solo = c.tavolo; c.uniti = []; }
    else if (e.tipo === "conto_annullato") { c.stato = "annullato"; c.chiuso_il = e.avvenuto_il; c.motivo = d.motivo || ""; }
    else if (e.tipo === "comanda_inviata") {
      c.comande += 1;
      (Array.isArray(d.righe) ? d.righe : []).forEach((r) => {
        if (!r || !r.id || c.righe.some((x) => x.id === r.id)) return;      // la stessa riga non entra due volte
        c.righe.push(Object.assign({ senza: [], aggiunte: [], nota: "", uscita: 1 }, r,
          { tolte: 0, pagate: 0, offerte: 0, scontata: null, comanda: c.comande, inviata_il: e.avvenuto_il, inviata_da: e.persona_nome || "", evento_id: e.id }));
      });
    }
    else if (e.tipo === "preconto_stampato") { c.preconti = (c.preconti || 0) + 1; c.preconto_il = e.avvenuto_il; }
    else if (e.tipo === "conto_incassato") {
      c.stato = "incassato"; c.chiuso_il = e.avvenuto_il; c.incasso = d; c.incassato_da = e.persona_nome || "";
      (Array.isArray(d.pagamenti) ? d.pagamenti : []).forEach((p) => { if (p.pagamento_id && c.pagamentiLettore.indexOf(p.pagamento_id) < 0) c.pagamentiLettore.push(p.pagamento_id); });
    }
    else if (e.tipo === "sconto_messo") {
      // Uno sconto solo per tavolo, e quello di TheFork prevale: un altro sconto non lo scalza.
      const nuovo = { motivo: d.motivo || "altro", etichetta: d.etichetta || "Sconto", percento: Math.min(100, Math.max(0, Number(d.percento) || 0)),
        persone: Math.max(0, Math.round(Number(d.persone) || 0)), da: e.persona_nome || "", il: e.avvenuto_il };
      if (c.sconto && c.sconto.motivo === "thefork" && nuovo.motivo !== "thefork") return;
      c.sconto = nuovo.percento > 0 ? nuovo : null;
    }
    else if (e.tipo === "sconto_tolto") c.sconto = null;
    // L'abbuono: una cifra in euro tolta dal totale (il «prezzo tondo» per il cliente abituale). Uno solo per conto:
    // metterne un altro sostituisce il primo. Sta accanto allo sconto in percentuale, non al suo posto.
    else if (e.tipo === "abbuono_messo") { const n = soldi(d.importo); c.abbuono = n > 0 ? { importo: n, da: e.persona_nome || "", il: e.avvenuto_il } : null; }
    else if (e.tipo === "abbuono_tolto") c.abbuono = null;
    else if (e.tipo === "prenotazione_abbinata") c.prenotazione = Object.assign({}, d, { da: e.persona_nome || "", il: e.avvenuto_il });
    else if (e.tipo === "prenotazione_tolta") { if (c.prenotazione && (!d.id || String(c.prenotazione.id) === String(d.id))) c.prenotazione = null; }
    else if (e.tipo === "buono_usato") { if (!c.buoni.some((b) => b.codice === d.codice)) c.buoni.push({ tipo: d.tipo, codice: d.codice, testo: d.testo || "", agente: d.agente || "", da: e.persona_nome || "", il: e.avvenuto_il }); }
    else if (e.tipo === "riga_sconto") { const r = c.righe.find((x) => x.id === d.riga_id); if (r) r.scontata = d.scontata === true; }
    else if (e.tipo === "riga_offerta") {
      const r = c.righe.find((x) => x.id === d.riga_id);
      if (r) { r.offerte = Math.min(Math.max(0, r.qta - r.tolte - r.pagate), r.offerte + Math.max(1, Math.round(Number(d.qta) || 1))); r.omaggio = d.motivo || ""; }
    }
    else if (e.tipo === "riga_non_offerta") { const r = c.righe.find((x) => x.id === d.riga_id); if (r) r.offerte = Math.max(0, r.offerte - Math.max(1, Math.round(Number(d.qta) || 1))); }
    else if (e.tipo === "conto_diviso") { const n = Math.round(Number(d.quote) || 0); c.divisione = n >= 2 ? { quote: n } : null; }
    else if (e.tipo === "conto_pagamento") {
      if (c.pagamenti.some((x) => x.id === e.id)) return;
      const cosa = d.cosa && typeof d.cosa === "object" ? d.cosa : { tipo: "libero" };
      c.pagamenti.push({ id: e.id, modo: d.modo, importo: soldi(d.importo), arrotondamento: soldi(d.arrotondamento), cosa: cosa, il: e.avvenuto_il, da: e.persona_nome || "", lettore: d.lettore || "",
        fattura: d.fattura === true });   // «con fattura»: il cliente ha la fattura (fatta altrove), quindi niente scontrino
      if (d.pagamento_id) c.pagamentiLettore.push(d.pagamento_id);
      c.pagato = soldi(c.pagato + soldi(d.importo));
      if (cosa.tipo === "quote") c.quotePagate += Math.max(1, Math.round(Number(cosa.quante) || 1));
      if (cosa.tipo === "righe") {
        (Array.isArray(cosa.righe) ? cosa.righe : []).forEach((x) => { const r = c.righe.find((y) => y.id === x.riga_id); if (r) r.pagate = Math.min(r.qta - r.tolte, r.pagate + Math.max(1, Math.round(Number(x.qta) || 1))); });
        c.copertiPagati += Math.max(0, Math.round(Number(cosa.coperti) || 0));
      }
    }
    else if (e.tipo === "turno_chiamato") {
      const n = Number(d.portata);
      // Chiamare due volte la stessa portata si può (un sollecito): restano tutte e due, la sala guarda se ce n'è almeno una.
      if (PORTATE.indexOf(n) >= 0) c.chiamate.push({ portata: n, il: e.avvenuto_il, da: e.persona_nome || "", evento_id: e.id });
    }
    else if (e.tipo === "riga_tolta") {
      const r = c.righe.find((x) => x.id === d.riga_id);
      if (r) r.tolte = Math.min(r.qta, r.tolte + Math.max(1, Math.round(Number(d.qta) || 1)));
    }
  });
  per.forEach((c) => { c.totale = soldi(c.righe.reduce((s, r) => s + totaleRiga(r), 0)); });
  return per;
}

// ----- il conto: coperto, totale, incasso -----
// «amici»: il conto è offerto. Si registra per intero (come incasso e come merce consumata), ma non è un
// movimento fiscale: non andrà sullo scontrino.
// «personale»: il pasto di chi lavora. Si segna per scaricare il magazzino, ma non è un incasso nemmeno virtuale:
// niente scontrino, e nella chiusura di giornata non compare (né l'importo né il conto).
// «thefork»: il cliente paga dall'app di TheFork (TheFork Pay). È un incasso vero e va sullo scontrino come pagamento
// elettronico, ma i soldi non passano né dal cassetto né dal lettore: li versa TheFork. Nella chiusura sta a parte.
// «delivery»: il conto di una consegna (Glovo, Deliveroo…): i soldi li versa la piattaforma. È incasso, ma come
// l'offerto non fa scontrino, e a differenza dell'offerto NON sta nei contanti del cassetto.
export const MODI = { contanti: "Contanti", carta: "Carta", thefork: "TheFork Pay", delivery: "Delivery", amici: "Amici (offerto)", personale: "Pasto del personale" };
export const MODO_PERSONALE = "personale";
// Un conto chiuso TUTTO come pasto del personale: resta fuori da incassi, chiusura e prezzi medi di vendita.
export function soloPersonale(pagamenti) {
  return Array.isArray(pagamenti) && pagamenti.length > 0 && pagamenti.every((p) => p && p.modo === MODO_PERSONALE);
}
// I CONTANTI SI ARROTONDANO AI 5 CENTESIMI (come fa la cassa di prima e come vuole il registratore): 1 e 2 scendono,
// 3 e 4 salgono. Un importo sotto i 5 centesimi sale a 5: zero non si può incassare. Carta, TheFork Pay, delivery e «amici» mai.
// Nel pagamento «importo» resta ciò che si paga DEL CONTO (così quote, righe e resto del conto non cambiano);
// «arrotondamento» è la differenza, col segno; i soldi presi davvero sono incassato(p) = importo + arrotondamento.
export function arrotondaContanti(importo) {
  const c = Math.round((Number(importo) || 0) * 100);
  return c <= 0 ? 0 : Math.max(5, Math.round(c / 5) * 5) / 100;
}
// ALLA ROMANA IN CONTANTI LA QUOTA È TONDA (deciso dal titolare il 27/12/2026): a ognuno non si chiedono gli spiccioli.
//   - conto SENZA sconto: ogni quota va all'euro più vicino (13,40 → 13; 13,50 → 14; mai meno di 1 €);
//   - conto CON uno sconto (TheFork o altro, anche un abbuono in euro): ogni quota sale ai 50 centesimi, mai giù
//     (13,10 → 13,50; 13,50 resta 13,50; 13,60 → 14): chi ha già lo sconto non ne prende un altro.
// Vale solo per le quote alla romana pagate in contanti: con la carta si paga il centesimo, e un conto pagato tutto
// insieme resta ai 5 centesimi. La differenza viaggia nello stesso «arrotondamento» di sempre, quindi cassetto,
// chiusura e scontrino («Pasto completo» vale ciò che si è incassato davvero) tornano da soli.
export const contoScontato = (conto) => !!(conto && (conto.sconto || conto.abbuono));
export function arrotondaQuotaContanti(importo, conSconto) {
  const c = Math.round((Number(importo) || 0) * 100);
  if (c <= 0) return 0;
  return (conSconto ? Math.ceil(c / 50) * 50 : Math.max(100, Math.round(c / 100) * 100)) / 100;
}
// Il resto da dare: soldi ricevuti meno soldi da incassare (già arrotondati). Negativo = mancano soldi.
// null = chi incassa non ha scritto quanto ha ricevuto (è facoltativo).
export function restoDaDare(ricevuti, daIncassare) {
  if (ricevuti == null || ricevuti === "" || Number.isNaN(Number(ricevuti))) return null;
  return soldi(Number(ricevuti) - (Number(daIncassare) || 0));
}
export const incassato = (p) => soldi((Number(p && p.importo) || 0) + (Number(p && p.arrotondamento) || 0));
export const NON_FISCALI = ["amici", "personale", "delivery"];
// Come si chiama, in una parola, un pagamento che non fa scontrino.
export const senzaScontrino = (modo) => (modo === "personale" || modo === "delivery" ? modo : "offerto");
// Quanto costa un coperto in questo ristorante (0 = non si fa pagare).
export function prezzoCoperto(ristorante) { const n = Number(ristorante && ristorante.coperto_prezzo); return n > 0 ? soldi(n) : 0; }
// ----- sconti e omaggi -----
// Le impostazioni che servono a fare i conti: il prezzo del coperto e le categorie che si scontano.
// Dove serve si può passare anche solo il prezzo del coperto (un numero): vuol dire «nessuna regola sugli sconti».
const impostazioni = (x) => (x && typeof x === "object" ? x : { coperto: x, scontabili: null });
const minuscolo = (t) => String(t || "").trim().toLocaleLowerCase("it");
// Le categorie che il titolare ha segnato come scontabili (magazzino → Sala → Sconti). null = non le ha ancora scelte.
export function scontabiliDi(ristorante) {
  let v = ristorante && ristorante.sconto_categorie;
  if (typeof v === "string") { try { v = JSON.parse(v || "[]"); } catch (e) { v = []; } }
  return Array.isArray(v) && v.length ? new Set(v.map(minuscolo)) : null;
}
// DIVIETO FISSO (deciso dal titolare l'8/12/2026): ciò che è da bere e le aggiunte non si scontano MAI, qualunque cosa
// sia spuntata in Sala → Sconti e qualunque cosa si provi a fare a mano. Si riconoscono dal nome della categoria.
export function categoriaMaiScontata(categoria) {
  return /alcol|bevand|bibit|liquor|caff|birr|vin[oi]|cocktail|drink|spumant|aggiunt|(^|[^a-z])(acqu|amar[oi]|digestiv)/.test(minuscolo(categoria));
}
// Fra le altre categorie decide il titolare; finché non ha scelto si scontano tutti i piatti (dolci compresi), non le conserve.
export function categoriaScontabile(categoria, scontabili) {
  const k = minuscolo(categoria);
  if (!k || categoriaMaiScontata(k)) return false;
  if (scontabili) return scontabili.has(k);
  return !/conserv/.test(k);
}
// È una cosa da bere? Non basta la categoria del magazzino: l'acqua in un tavolo risultava scontata (visto dal titolare
// il 2/1/2027) perché la sua voce non stava in una categoria «di bevande» — una voce «senza merce» nata dalla cassa
// di prima, o una categoria scelta a mano. Si guarda quindi, nell'ordine: la categoria (come prima), il REPARTO in cui
// sta in cassa (Bevande, Birre, Vini, Aperitivi e cocktail, Caffè e amari), e per l'acqua anche il nome.
// Il nome si guarda solo all'inizio e solo per l'acqua («Acqua naturale», «1/2 acqua gassata»): un «Risotto al vino»
// o un'«Orata all'acqua pazza» restano piatti.
const REPARTO_DA_BERE = /bevand|bibit|analcolic|birr|vin[oi]|cocktail|aperitiv|caff|amar[oi]|liquor|drink|spumant/;
export function piattoDaBere(piatto) {
  if (!piatto) return false;
  if (categoriaMaiScontata(piatto.categoria) && !/aggiunt/.test(minuscolo(piatto.categoria))) return true;
  if (REPARTO_DA_BERE.test(minuscolo(repartoDi(piatto)))) return true;
  return /^(\d+\s*\/\s*\d+\s+)?acqua(\s|$)/.test(minuscolo(piatto.nome));
}
// Una riga che non entra mai negli sconti: una bevanda, un'aggiunta, una specialità (la stellina) o un piatto del menu
// del giorno (deciso dal titolare il 29/12/2026: con TheFork al 50% si scontava anche quello, perché nella comanda
// risultava un «primo» come gli altri). Vale il divieto fisso: nemmeno una scelta a mano del cassiere, anche già
// scritta nel registro, la fa scontare. Il coperto non è una riga: sta fuori dagli sconti per costruzione.
// Il segno «del_giorno» c'è sulle comande partite dalla 0.97.7 in poi: i conti di prima restano com'erano.
// Il segno «bere» c'è sulle comande partite dalla 0.97.15 in poi, come «del_giorno»: niente cambia all'indietro.
export function rigaMaiScontata(r) { return r.speciale === true || r.del_giorno === true || r.bere === true || categoriaMaiScontata(r.categoria); }
// Perché una riga non si sconta mai, in una parola (per dirlo a chi è in cassa).
export function motivoMaiScontata(r) { return r.del_giorno === true ? "menu del giorno" : r.speciale === true ? "specialità" : "bevanda"; }
export function impostazioniConto(ristorante) { return { coperto: prezzoCoperto(ristorante), scontabili: scontabiliDi(ristorante) }; }
// Questo piatto entra nello sconto? Prima il divieto fisso (bevande, aggiunte, specialità: mai). Poi, di regola:
// categoria scontabile e non baby. Sugli altri piatti il cassiere può decidere a mano il contrario, riga per riga
// (r.scontata vero/falso), e vale la sua scelta.
export function rigaScontata(r, scontabili) {
  if (rigaMaiScontata(r)) return false;
  if (r.scontata === true || r.scontata === false) return r.scontata;
  return r.baby !== true && r.speciale !== true && categoriaScontabile(r.categoria, scontabili);
}
export const MOTIVI_SCONTO = { thefork: "TheFork", regalo: "Regalo / prenotazione", buono: "Buono agente", club: "Premio Club", altro: "Sconto" };
export const MOTIVI_OMAGGIO = ["Offerto dalla casa", "Prosecco di benvenuto", "Premio del Club", "Buono"];
// Lo sconto del conto, com'è adesso. Regola unica:
//   - si applica al prezzo del PIATTO (le aggiunte restano sempre piene), solo sulle righe scontate e non offerte;
//   - se vale per meno persone di quante sono a tavola (prenotati 4, coperti 6) si applica in proporzione (4/6);
//   - coperto e bevande non c'entrano mai.
// Restituisce anche di quanto scende il prezzo di UNA porzione di ogni riga (per chi paga «ognuno il suo»).
export function scontoDelConto(conto, imp) {
  const s = conto && conto.sconto, vuoto = { importo: 0, base: 0, quota: 1, perRiga: new Map() };
  if (!s || !(s.percento > 0)) return vuoto;
  const coperti = Math.max(0, Math.round(Number(conto.coperti) || 0));
  const quota = s.persone > 0 && coperti > s.persone ? s.persone / coperti : 1;
  const tasso = quota * s.percento / 100, scontabili = impostazioni(imp).scontabili;
  let base = 0;
  const perRiga = new Map();
  (conto.righe || []).forEach((r) => {
    const n = paganti(r);
    if (!n || !rigaScontata(r, scontabili)) return;
    base += (Number(r.prezzo) || 0) * n;
    perRiga.set(r.id, (Number(r.prezzo) || 0) * tasso);
  });
  return { importo: soldi(base * tasso), base: soldi(base), quota: quota, perRiga: perRiga };
}
// Il conto in cifre. Il coperto non è una riga ordinata: è prezzo × coperti del tavolo COM'È ADESSO, quindi
// segue da solo ogni cambio (una persona in più, una in meno, zero per chi beve soltanto).
// piatti = ciò che si paga a prezzo pieno (gli omaggi sono già fuori); totale = piatti − sconto + coperto.
// sconto = TUTTO ciò che si toglie: lo sconto in percentuale (scontoPercento) più l'abbuono in euro (abbuono), che si
// toglie dal totale per ultimo e non può mai portarlo sotto zero. Preconto e scontrino leggono «sconto»: una riga sola.
export function contoInCifre(conto, imp) {
  const cop = impostazioni(imp).coperto;
  const piatti = soldi((conto && conto.totale) || 0), prezzo = Number(cop) > 0 ? soldi(cop) : 0;
  const coperti = Math.max(0, Math.round(Number(conto && conto.coperti) || 0)), coperto = soldi(prezzo * coperti);
  const sc = scontoDelConto(conto, imp);
  const omaggi = soldi(((conto && conto.righe) || []).reduce((t, r) => t + prezzoPorzione(r) * offerteDi(r), 0));
  const prima = Math.max(0, soldi(piatti - sc.importo + coperto));
  const abbuono = Math.min(prima, Math.max(0, soldi((conto && conto.abbuono && conto.abbuono.importo) || 0)));
  return { piatti: piatti, sconto: soldi(sc.importo + abbuono), scontoPercento: sc.importo, abbuono: abbuono, omaggi: omaggi, coperti: coperti, copertoPrezzo: prezzo, coperto: coperto,
    totale: soldi(prima - abbuono) };
}
// Lo sconto in una riga: «TheFork 50% · per 4 su 6».
export function scontoInParole(conto) {
  const s = conto && conto.sconto, a = conto && conto.abbuono;
  const coperti = Math.max(0, Math.round(Number(conto && conto.coperti) || 0));
  const pezzi = [];
  if (s) pezzi.push(s.etichetta + (s.persone > 0 && coperti > s.persone ? " · per " + s.persone + " su " + coperti : ""));
  if (a) pezzi.push((s ? "abbuono " : "Abbuono ") + soldi(a.importo).toFixed(2).replace(".", ",") + " €");
  return pezzi.join(" + ");
}
// L'abbuono pronto da scrivere nel registro. Si dice in uno dei due modi: quanto togliere (3 €), oppure il prezzo
// tondo che il cliente paga (70 €): in quel caso la cassa toglie la differenza da ciò che resta da pagare ADESSO.
// La cifra tolta resta quella anche se dopo si aggiungono piatti. Deve restare qualcosa da pagare.
export function datiAbbuono(conto, imp, togli, finale) {
  const numero = (x) => soldi(String(x == null ? "" : x).trim().replace(",", "."));
  const senza = contoInCifre(Object.assign({}, conto, { abbuono: null }), imp).totale, resta = Math.max(0, soldi(senza - ((conto && conto.pagato) || 0)));
  const euroTesto = (n) => soldi(n).toFixed(2).replace(".", ",") + " €";
  if (!(resta > 0)) throw new Error("Su questo conto non resta niente da pagare.");
  const conFinale = String(finale == null ? "" : finale).trim() !== "", conTogli = String(togli == null ? "" : togli).trim() !== "";
  if (conFinale && conTogli) throw new Error("Scrivi una cosa sola: quanto togliere, oppure il prezzo tondo.");
  if (!conFinale && !conTogli) throw new Error("Scrivi quanto togliere, oppure il prezzo tondo che paga.");
  let importo;
  if (conFinale) {
    const f = numero(finale);
    if (!(f > 0)) throw new Error("Il prezzo tondo non è un numero valido.");
    if (!(f < resta)) throw new Error("Il prezzo tondo deve essere più basso di ciò che resta da pagare (" + euroTesto(resta) + ").");
    importo = soldi(resta - f);
  } else {
    importo = numero(togli);
    if (!(importo > 0)) throw new Error("La cifra da togliere non è un numero valido.");
    if (!(importo < resta)) throw new Error("L'abbuono deve essere più basso di ciò che resta da pagare (" + euroTesto(resta) + ").");
  }
  return { tavolo: conto.tavolo, importo: importo, prima: resta, dopo: soldi(resta - importo) };
}
// Ciò che il personale deve ricordare su questo tavolo: chi sono, cosa gli spetta, quali buoni sono stati usati.
export function promemoria(conto) {
  const out = [], p = conto && conto.prenotazione;
  if (p) {
    out.push("📅 " + [p.ora, p.nome, p.persone ? p.persone + (p.persone === 1 ? " persona" : " persone") : ""].filter(Boolean).join(" · ")
      + (p.tipo === "thefork" ? " · TheFork" + (p.sconto > 0 ? " −" + p.sconto + "%" : "") : ""));
    if (p.benvenuto > 0) out.push("🥂 Da servire: prosecco di benvenuto per " + p.benvenuto);
    if (p.regalo && !(conto.buoni || []).some((b) => b.codice === p.regalo.codice)) out.push("Ha un regalo da usare: " + p.regalo.testo);
  }
  ((conto && conto.buoni) || []).forEach((b) => out.push("🎟 Usato: " + (b.testo || b.codice) + (b.agente ? " (agente " + b.agente + ")" : "")));
  return out;
}

// Dove è già stata usata ogni prenotazione: su un tavolo ancora aperto oppure su un conto già incassato.
// Una prenotazione vale per UN tavolo: dopo che ha pagato non deve poter dare lo sconto a un altro.
// I conti annullati non contano (tavolo aperto per sbaglio). Chiave: «tipo|id».
export function prenotazioniUsate(contiTutti, tranne) {
  const out = new Map();
  (contiTutti || []).forEach((k) => {
    if (!k.prenotazione || k.id === tranne || (k.stato !== "aperto" && k.stato !== "incassato")) return;
    out.set(k.prenotazione.tipo + "|" + k.prenotazione.id, { tavolo: k.tavolo, pagato: k.stato === "incassato" });
  });
  return out;
}

// Il disegnino di un omaggio, dal suo testo: calici, dolce, caffè… Se non si capisce, un regalo.
export function simboloOmaggio(testo) {
  const t = String(testo || "").toLocaleLowerCase("it");
  if (/prosecc|calic|bollicin|spumant|brindisi/.test(t)) return "🥂";
  if (/spritz|cocktail|aperitiv/.test(t)) return "🍹";
  if (/dolc|dessert|tiramis|bab[aà]|tort/.test(t)) return "🍰";
  if (/caff|amaro|limoncell/.test(t)) return "☕";
  return "🎁";
}
// Ciò che si vede sul tavolo in sala senza aprirlo:
//   pallino  "thefork" (verde) = viene da TheFork; "nostro" (giallo) = prenotazione, buono o sconto nostri; null = niente
//   sconto   { testo: "50%", forte } = lo sconto che c'è DAVVERO sul conto (forte = dal 50% in su: si scrive in rosso, sotto in giallo)
//   omaggi   i disegnini di ciò che gli spetta in omaggio (prosecco di benvenuto, regalo ancora da usare, buoni-omaggio usati)
export function segniTavolo(conto) {
  const p = conto && conto.prenotazione, s = conto && conto.sconto, buoni = (conto && conto.buoni) || [];
  const thefork = (p && p.tipo === "thefork") || (s && s.motivo === "thefork");
  const omaggi = [];
  const metti = (simbolo) => { if (omaggi.indexOf(simbolo) < 0) omaggi.push(simbolo); };
  if (p && p.benvenuto > 0) metti("🥂");
  if (p && p.regalo && !buoni.some((b) => b.codice === p.regalo.codice) && !/\d\s*%/.test(p.regalo.testo || "")) metti(simboloOmaggio(p.regalo.testo));
  buoni.forEach((b) => { if (!/\d\s*%/.test(b.testo || "")) metti(simboloOmaggio(b.testo)); });
  return {
    pallino: thefork ? "thefork" : (p || s || buoni.length ? "nostro" : null),
    sconto: s && s.percento > 0 ? { testo: String(s.percento).replace(".", ",") + "%", forte: s.percento >= 50 } : null,
    omaggi: omaggi,
  };
}
// Un tavolo con più conti (raro): i segni di tutti, TheFork e lo sconto più alto in vista.
export function segniDelTavolo(contiDelTavolo) {
  const tutti = (contiDelTavolo || []).map(segniTavolo), omaggi = [];
  tutti.forEach((x) => x.omaggi.forEach((o) => { if (omaggi.indexOf(o) < 0) omaggi.push(o); }));
  const sconti = tutti.map((x) => x.sconto).filter(Boolean).sort((a, b) => parseFloat(b.testo) - parseFloat(a.testo));
  return { pallino: tutti.some((x) => x.pallino === "thefork") ? "thefork" : (tutti.some((x) => x.pallino) ? "nostro" : null), sconto: sconti[0] || null, omaggi: omaggi };
}

// Lo sconto pronto da scrivere nel registro. Quello di TheFork prevale: se c'è, un altro non si mette.
export function datiSconto(conto, motivo, percento, persone) {
  const p = Math.round(Number(percento) * 100) / 100;
  if (!MOTIVI_SCONTO[motivo]) throw new Error("Scegli il motivo dello sconto.");
  if (!(p > 0) || p > 100) throw new Error("Lo sconto va da 1 a 100 per cento.");
  if (conto && conto.sconto && conto.sconto.motivo === "thefork" && motivo !== "thefork") throw new Error("Su questo tavolo c'è lo sconto di TheFork, che prevale sugli altri. Per metterne un altro, prima togli quello.");
  return { tavolo: conto.tavolo, motivo: motivo, etichetta: MOTIVI_SCONTO[motivo] + " " + String(p).replace(".", ",") + "%", percento: p, persone: Math.max(0, Math.round(Number(persone) || 0)) };
}
// Quante porzioni di una riga si possono ancora offrire (non quelle già pagate o già offerte).
export function offribili(riga) { return Math.max(0, vive(riga) - (Number(riga.pagate) || 0) - offerteDi(riga)); }
// Le righe del conto come si leggono su un preconto: i piatti uguali (stesso prezzo, stesse aggiunte) insieme,
// senza quelli tolti. «Senza» e note non contano: sono cose di cucina, non di prezzo.
export function righeDelConto(conto) {
  const per = new Map();
  const metti = (r, qta, omaggio) => {
    if (qta <= 0) return;
    const prezzo = omaggio ? 0 : prezzoPorzione(r);
    const nome = (r.nome_intero || r.nome) + (r.baby ? " baby" : "") + (r.aggiunte || []).map((a) => " + " + (a.nome_intero || a.nome)).join("") + (omaggio ? " (omaggio)" : "");
    const k = r.piatto_id + "|" + nome + "|" + prezzo;
    if (!per.has(k)) per.set(k, { nome: nome, qta: 0, prezzo: prezzo, totale: 0, omaggio: !!omaggio });
    const g = per.get(k);
    g.qta += qta; g.totale = soldi(g.totale + prezzo * qta);
  };
  // prima ciò che si paga, poi gli omaggi (a zero), così in fondo al foglio si vede cosa è stato offerto
  ((conto && conto.righe) || []).forEach((r) => metti(r, paganti(r), false));
  ((conto && conto.righe) || []).forEach((r) => metti(r, offerteDi(r), true));
  return Array.from(per.values());
}
// I dati dell'evento «conto incassato». Le cifre restano scritte com'erano in quel momento (anche il prezzo
// del coperto: se domani cambia, il conto di ieri no). Per ora un pagamento solo, per tutto il conto.
export function datiIncasso(conto, copertoPrezzo, modo) {
  if (!MODI[modo]) throw new Error("Scegli come hanno pagato.");
  const c = contoInCifre(conto, copertoPrezzo);
  if (!(c.totale > 0)) throw new Error("Questo conto è a zero: non c'è niente da incassare. Se è stato aperto per sbaglio, annullalo.");
  return Object.assign({ tavolo: conto.tavolo, piatti: c.piatti, coperti: c.coperti, coperto_prezzo: c.copertoPrezzo, coperto: c.coperto, totale: c.totale,
    pagamenti: [{ modo: modo, importo: c.totale }] }, scontoEOmaggi(conto, c));
}

// Ciò che dello sconto e degli omaggi resta scritto alla chiusura del conto.
function scontoEOmaggi(conto, c) {
  // sconto.importo = solo la parte in percentuale; l'abbuono in euro sta a parte (la giornata li somma).
  return { sconto: conto.sconto ? { motivo: conto.sconto.motivo, etichetta: conto.sconto.etichetta, percento: conto.sconto.percento, persone: conto.sconto.persone, importo: c.scontoPercento } : null,
    abbuono: c.abbuono || 0, omaggi: c.omaggi };
}

// ----- pagare a pezzi: alla romana, ognuno il suo, un importo a scelta -----
// Finché il conto non è tutto pagato resta aperto; ogni pagamento è una riga del registro (conto_pagamento) e
// l'ultimo lo chiude (conto_incassato, con dentro TUTTI i pagamenti: chi ha pagato cosa e come resta scritto).
export function restaDaPagare(conto, copertoPrezzo) {
  return Math.max(0, soldi(contoInCifre(conto, copertoPrezzo).totale - ((conto && conto.pagato) || 0)));
}
// Le quote alla romana, com'è adesso: quelle pagate (una voce per quota, con chi e come) e quelle da pagare.
// Una quota da pagare vale «quel che resta diviso le quote che restano»: se dopo si aggiunge un piatto, le quote
// non ancora pagate si aggiornano da sole. I centesimi che avanzano vanno sull'ultima.
export function quoteRomana(conto, copertoPrezzo) {
  const n = conto && conto.divisione ? conto.divisione.quote : 0;
  if (!n) return [];
  const out = [];
  (conto.pagamenti || []).filter((p) => p.cosa && p.cosa.tipo === "quote").forEach((p) => {
    const k = Math.max(1, Math.round(Number(p.cosa.quante) || 1)), una = Math.floor(p.importo * 100 / k) / 100;
    for (let i = 0; i < k; i += 1) out.push({ pagata: true, importo: i === k - 1 ? soldi(p.importo - una * (k - 1)) : una, modo: p.modo, da: p.da, il: p.il });
  });
  const restano = Math.max(0, n - out.length), resta = restaDaPagare(conto, copertoPrezzo);
  const una = restano ? Math.floor(resta * 100 / restano) / 100 : 0;
  for (let i = 0; i < restano; i += 1) out.push({ pagata: false, importo: i === restano - 1 ? soldi(resta - una * (restano - 1)) : una });
  return out.slice(0, Math.max(n, out.length)).map((q, i) => Object.assign({ numero: i + 1 }, q));
}
// «Ognuno il suo»: ciò che resta da pagare, riga per riga (i piatti com'erano ordinati, non raggruppati).
// prezzo = quanto costa UNA porzione a chi la paga: già tolto lo sconto del tavolo, se la riga è scontata.
// Gli omaggi non si pagano: non sono nel residuo.
export function righeDaPagare(conto, imp) {
  const sc = scontoDelConto(conto, imp);
  return ((conto && conto.righe) || []).map((r) => ({ riga: r, prezzo: soldi(prezzoPorzione(r) - (sc.perRiga.get(r.id) || 0)), pagate: r.pagate || 0, offerte: offerteDi(r),
    residuo: paganti(r) - (r.pagate || 0) }))
    .filter((x) => x.residuo > 0 || x.pagate > 0);
}
// «Ognuno il suo» si può usare solo finché tutti i pagamenti fatti sono stati «ognuno il suo»: dopo una quota
// alla romana o un importo a scelta non si sa più quali piatti sono già coperti.
export function puoPagareARighe(conto) { return ((conto && conto.pagamenti) || []).every((p) => p.cosa && p.cosa.tipo === "righe"); }
// Toccare una riga: una in più; passato il massimo si torna a zero, per ricominciare.
export function toccoRiga(scelte, massimo) { const n = (Number(scelte) || 0) + 1; return n > massimo ? 0 : n; }

// Un pagamento, pronto da scrivere. cosa:
//   { tipo: "tutto" }                         tutto ciò che resta
//   { tipo: "quote", quante }                 tante quote alla romana
//   { tipo: "righe", righe: [{ riga_id, qta }], coperti }   certi piatti e certi coperti
//   { tipo: "libero", importo }               un importo a scelta
// Restituisce { dati, chiude }: chiude = con questo il conto è tutto pagato.
export function datiPagamento(conto, copertoPrezzo, modo, cosa) {
  if (!MODI[modo]) throw new Error("Scegli come pagano.");
  const resta = restaDaPagare(conto, copertoPrezzo), prezzo = contoInCifre(conto, copertoPrezzo).copertoPrezzo, sc = scontoDelConto(conto, copertoPrezzo);
  if (!(resta > 0)) throw new Error("Su questo conto non resta niente da pagare.");
  const t = cosa && cosa.tipo;
  let importo = 0, pulita = { tipo: t }, quotePagate = null;
  if (t === "tutto") importo = resta;
  else if (t === "quote") {
    const libere = quoteRomana(conto, copertoPrezzo).filter((q) => !q.pagata);
    const k = Math.round(Number(cosa.quante) || 0);
    if (k < 1 || k > libere.length) throw new Error("Scegli quante quote pagano.");
    importo = k === libere.length ? resta : soldi(libere.slice(0, k).reduce((s, q) => s + q.importo, 0));
    quotePagate = libere.slice(0, k);
    pulita = { tipo: "quote", quante: k, di: conto.divisione.quote };
  } else if (t === "righe") {
    if (!puoPagareARighe(conto)) throw new Error("Su questo conto c'è già un pagamento a quote o a importo: non si può più pagare piatto per piatto.");
    const righe = [];
    (Array.isArray(cosa.righe) ? cosa.righe : []).forEach((x) => {
      const r = (conto.righe || []).find((y) => y.id === x.riga_id), q = Math.round(Number(x.qta) || 0);
      if (!r || q < 1) return;
      if (q > paganti(r) - (r.pagate || 0)) throw new Error("Di «" + r.nome + "» ne restano da pagare meno di " + q + ".");
      righe.push({ riga_id: r.id, nome: r.nome, qta: q });
      importo += soldi(prezzoPorzione(r) - (sc.perRiga.get(r.id) || 0)) * q;
    });
    const k = Math.max(0, Math.round(Number(cosa.coperti) || 0));
    if (k > Math.max(0, contoInCifre(conto, copertoPrezzo).coperti - (conto.copertiPagati || 0))) throw new Error("Non ci sono così tanti coperti ancora da pagare.");
    importo = soldi(importo + k * prezzo);
    if (!(importo > 0)) throw new Error("Tocca i piatti che paga questa persona.");
    pulita = { tipo: "righe", righe: righe, coperti: k };
  } else if (t === "libero") {
    importo = soldi(cosa.importo);
    if (!(importo > 0)) throw new Error("Scrivi l'importo.");
    if (importo > resta + 0.004) throw new Error("L'importo è più di quello che resta da pagare.");
    pulita = { tipo: "libero" };
  } else throw new Error("Pagamento non valido.");
  importo = Math.min(soldi(importo), resta);
  const dati = { tavolo: conto.tavolo, modo: modo, importo: importo, cosa: pulita };
  if (modo === "contanti") {
    // alla romana ogni quota è tonda (vedi arrotondaQuotaContanti); negli altri casi i contanti vanno ai 5 centesimi
    const scontato = contoScontato(conto);
    const presi = quotePagate ? soldi(quotePagate.reduce((s, q) => s + arrotondaQuotaContanti(q.importo, scontato), 0)) : arrotondaContanti(importo);
    const a = soldi(presi - importo);
    if (a) dati.arrotondamento = a;
    if (quotePagate) dati.quota_tonda = scontato ? 0.5 : 1;   // come è stata arrotondata: serve solo a dirlo a chi incassa
  }
  return { dati: dati, chiude: importo >= resta - 0.004 };
}
// I dati dell'evento che chiude un conto pagato a pezzi: le cifre del conto e l'elenco di tutti i pagamenti.
export function datiChiusura(conto, copertoPrezzo, ultimo) {
  const c = contoInCifre(conto, copertoPrezzo);
  const fatti = ((conto && conto.pagamenti) || []).map((p) => Object.assign({ modo: p.modo, importo: p.importo, cosa: p.cosa, da: p.da, il: p.il }, p.lettore ? { lettore: p.lettore } : {}, p.arrotondamento ? { arrotondamento: p.arrotondamento } : {}, p.fattura === true ? { fattura: true } : {}));
  // Con la carta resta scritto su quale lettore è passata, e (se l'importo c'è arrivato da solo) l'identità della richiesta.
  const pagamenti = ultimo ? fatti.concat([Object.assign({ modo: ultimo.modo, importo: ultimo.importo, cosa: ultimo.cosa },
    ultimo.lettore ? { lettore: ultimo.lettore } : {}, ultimo.pagamento_id ? { pagamento_id: ultimo.pagamento_id } : {}, ultimo.arrotondamento ? { arrotondamento: soldi(ultimo.arrotondamento) } : {}, ultimo.fattura === true ? { fattura: true } : {})]) : fatti;
  if (!pagamenti.length) throw new Error("Non c'è nessun pagamento.");
  return Object.assign({ tavolo: conto.tavolo, piatti: c.piatti, coperti: c.coperti, coperto_prezzo: c.copertoPrezzo, coperto: c.coperto, totale: c.totale,
    quote: conto.divisione ? conto.divisione.quote : null, pagamenti: pagamenti }, scontoEOmaggi(conto, c), {
    non_fiscale: soldi(pagamenti.filter((p) => NON_FISCALI.indexOf(p.modo) >= 0).reduce((s, p) => s + p.importo, 0)),
    // pagato davvero (contanti o carta) ma con la fattura al posto dello scontrino
    con_fattura: soldi(pagamenti.filter((p) => p.fattura === true).reduce((s, p) => s + p.importo, 0)),
    // quanto è stato preso in più (o in meno) per l'arrotondamento dei contanti: totale + arrotondamento = soldi presi davvero
    arrotondamento: soldi(pagamenti.reduce((s, p) => s + (Number(p.arrotondamento) || 0), 0)) });
}
// Un pagamento in parole: «2 quote», «Margherita, 2 Birra, 1 coperto», «una parte».
export function cosaInParole(cosa) {
  if (!cosa || cosa.tipo === "tutto") return "tutto";
  if (cosa.tipo === "quote") return cosa.quante === 1 ? "1 quota" : cosa.quante + " quote";
  if (cosa.tipo === "righe") return (cosa.righe || []).map((x) => (x.qta > 1 ? x.qta + " " : "") + (x.nome || "piatto")).concat(cosa.coperti ? [cosa.coperti + (cosa.coperti === 1 ? " coperto" : " coperti")] : []).join(", ");
  return "una parte";
}

// ----- i turni: a che punto è un tavolo -----
// Le righe di una portata ancora sul tavolo (quelle tolte non contano), senza i piatti di fine pasto.
export function righeDelTurno(conto, portata) {
  return ((conto && conto.righe) || []).filter((r) => (r.uscita || 1) === portata && r.qta > r.tolte && r.fine !== true);
}
// La prossima portata da far partire: la più bassa, dalla seconda in su, che ha piatti e non è ancora stata chiamata.
// (La prima parte con la comanda: non si chiama.) null = niente da chiamare.
export function turnoDaChiamare(conto) {
  const fatte = new Set(((conto && conto.chiamate) || []).map((x) => x.portata));
  return PORTATE.find((n) => n > 1 && !fatte.has(n) && righeDelTurno(conto, n).length) || null;
}
// Lo stato che la sala mostra col colore:
//   "attesa-2" / "attesa-3" = ha quella portata ancora da far partire (viene prima di tutto: non si deve perdere);
//   "caffe"   = è stato ordinato un piatto di fine pasto: ha finito, sta per alzarsi;
//   "servito" = occupato, niente da chiamare.
export function statoTurno(conto) {
  const n = turnoDaChiamare(conto);
  if (n) return "attesa-" + n;
  if (((conto && conto.righe) || []).some((r) => r.fine === true && r.qta > r.tolte)) return "caffe";
  return "servito";
}
// Un tavolo con più conti (raro) mostra lo stato più urgente.
export function statoTurnoTavolo(contiDelTavolo) {
  const stati = (contiDelTavolo || []).map(statoTurno);
  return ["attesa-2", "attesa-3", "servito", "caffe"].find((s) => stati.indexOf(s) >= 0) || "servito";
}
export const NOME_TURNO = { 2: "2ª portata", 3: "3ª portata" };

// ----- i ritardi: ciò che in sala rischia di essere dimenticato (il tavolo lampeggia) -----
export const MINUTI_PORTATA = 30;   // tanto può aspettare una portata prima che il tavolo lampeggi giallo
export const MINUTI_INVIO = 5;      // tanto può restare un tavolo senza comanda inviata prima di lampeggiare arancione
const quando = (v) => { const t = Date.parse(v); return Number.isNaN(t) ? null : t; };
// «34 min»; oltre le due ore «3 h» (un tavolo dimenticato aperto da ieri non deve scrivere «1440 min»)
const tanto = (m) => (m < 120 ? m + " min" : Math.floor(m / 60) + " h");
const minutiDa = (da, adesso) => Math.max(0, Math.floor((adesso - da) / 60000));
// Da quanti minuti il tavolo aspetta la sua prossima portata. L'attesa parte dal primo invio (per la 2ª) o da quando
// è partita la portata prima (per la 3ª); se i piatti di quella portata sono stati ordinati dopo, da quel momento.
// null = non c'è niente da chiamare.
export function attesaPortata(conto, adesso) {
  const n = turnoDaChiamare(conto);
  if (!n) return null;
  const vive = (conto.righe || []).filter((r) => r.qta > r.tolte);
  const piuVecchia = (righe) => righe.map((r) => quando(r.inviata_il)).filter((t) => t != null).reduce((a, b) => (a == null || b < a ? b : a), null);
  const prima = (conto.chiamate || []).filter((x) => x.portata < n).map((x) => quando(x.il)).filter((t) => t != null).reduce((a, b) => (a == null || b > a ? b : a), null);
  const partenza = prima != null ? prima : piuVecchia(vive), sue = piuVecchia(righeDelTurno(conto, n));
  if (partenza == null && sue == null) return null;
  return { portata: n, minuti: minutiDa(Math.max(partenza == null ? 0 : partenza, sue == null ? 0 : sue), adesso) };
}
// Che cosa non va in un conto, adesso. bozza = ciò che su QUESTO dispositivo è scritto e non ancora inviato:
// { pezzi, dal } (dal = ultimo ritocco, in millisecondi), oppure null. Le bozze degli altri dispositivi non si vedono.
//   { tipo: "invio" }   = c'è una comanda scritta e non inviata, o il tavolo è aperto e non è mai partito niente;
//   { tipo: "portata" } = una portata aspetta da troppo. L'invio viene prima: si risolve con un tocco.
export function ritardoDelConto(conto, adesso, bozza) {
  if (!conto || conto.stato !== "aperto") return null;
  if (bozza && bozza.pezzi > 0) {
    const m = minutiDa(bozza.dal, adesso);
    if (m >= MINUTI_INVIO) return { tipo: "invio", minuti: m, testo: "non inviata da " + tanto(m) };
  } else if (!(conto.comande > 0)) {
    const da = quando(conto.aperto_il), m = da == null ? 0 : minutiDa(da, adesso);
    if (m >= MINUTI_INVIO) return { tipo: "invio", minuti: m, testo: "niente inviato da " + tanto(m) };
  }
  const a = attesaPortata(conto, adesso);
  if (a && a.minuti >= MINUTI_PORTATA) return { tipo: "portata", minuti: a.minuti, portata: a.portata, testo: a.portata + "ª da " + tanto(a.minuti) };
  return null;
}
// Un tavolo con più conti mostra il ritardo più urgente: prima l'invio, poi la portata; a parità, il più vecchio.
export function ritardoDelTavolo(ritardi) {
  return (ritardi || []).filter(Boolean).sort((a, b) => (a.tipo === b.tipo ? b.minuti - a.minuti : a.tipo === "invio" ? -1 : 1))[0] || null;
}

// La sala: per ogni tavolo acceso, i conti aperti che ha sopra (di norma uno; due se due dispositivi
// senza rete hanno aperto lo stesso tavolo: si vedono tutti e due, niente sparisce).
export function sala(tavoli, eventi) {
  const aperti = Array.from(conti(eventi).values()).filter((c) => c.stato === "aperto");
  const perTavolo = new Map();
  // un tavolo grande (più tavoli uniti) si vede occupato su ognuno dei suoi tavoli: è sempre lo stesso conto
  aperti.forEach((c) => { [c.tavolo_id].concat((c.uniti || []).map((x) => x.id)).forEach((id) => { if (!perTavolo.has(id)) perTavolo.set(id, []); if (perTavolo.get(id).indexOf(c) < 0) perTavolo.get(id).push(c); }); });
  const vivi = (tavoli || []).filter((t) => t.attivo !== false && t.attivo !== 0)
    .sort((a, b) => (Number(a.ordine) || 0) - (Number(b.ordine) || 0) || String(a.nome).localeCompare(String(b.nome), "it", { numeric: true }));
  const zone = [];
  vivi.forEach((t) => { const z = t.zona || "Sala"; if (zone.indexOf(z) < 0) zone.push(z); });
  const noti = new Set(vivi.map((t) => t.id));
  return {
    zone: zone,
    tavoli: vivi.map((t) => ({ tavolo: t, conti: perTavolo.get(t.id) || [] })),
    // conti aperti su un tavolo che non c'è più (spento dopo): non devono sparire dalla vista
    orfani: aperti.filter((c) => !noti.has(c.tavolo_id)),
    coperti: aperti.reduce((s, c) => s + c.coperti, 0), contiAperti: aperti.length,
  };
}

// ----- un tavolo aperto e lasciato vuoto -----
// Un tavolo aperto (per sbaglio, o per guardare) su cui non è stato ordinato niente: nessuna comanda partita, nessun
// pagamento, nessuna prenotazione o buono abbinato, nessuno sconto, nessun altro tavolo entrato dentro. Uscendo si
// libera da solo, senza dover annullare il conto e dire perché (deciso dal titolare l'1/1/2027). La comanda scritta e
// non ancora inviata la guarda chi chiama: sta sul dispositivo, non nel registro.
export function contoVuoto(conto) {
  return !!conto && conto.stato === "aperto" && !(conto.comande > 0) && !(conto.righe || []).length && !(conto.pagamenti || []).length
    && !conto.prenotazione && !(conto.buoni || []).length && !conto.sconto && !conto.abbuono && !(conto.unitiDa || []).length;
}
// La riga che lo libera: è un conto annullato come gli altri (niente si cancella), ma col segno «vuoto», così non
// conta fra le cancellazioni da guardare né fra i conti annullati della giornata e di chi l'ha fatto.
export const MOTIVO_VUOTO = "Aperto senza ordinare";
export function datiLiberaVuoto(conto) {
  if (!contoVuoto(conto)) throw new Error("Su questo tavolo c'è già qualcosa: non si libera da solo.");
  return { tavolo: conto.tavolo, motivo: MOTIVO_VUOTO, vuoto: true };
}

// ----- unire i tavoli -----
// «1+2+3»: il nome di un tavolo grande, col suo tavolo per primo.
const nomeGrande = (nomi) => nomi.filter(Boolean).filter((n, i, tutti) => tutti.indexOf(n) === i).join("+");
const tavoliDi = (conto) => [{ id: conto.tavolo_id, nome: conto.tavolo_solo || conto.tavolo }].concat(conto.uniti || []);
// Aggiungere tavoli LIBERI a un conto (tavolo grande). aggiunti = [{ id, nome }].
export function datiUnione(conto, aggiunti) {
  if (!conto || conto.stato !== "aperto") throw new Error("Questo tavolo non è aperto.");
  const nuovi = (aggiunti || []).filter((t) => t && t.id && t.id !== conto.tavolo_id && !(conto.uniti || []).some((x) => x.id === t.id));
  if (!nuovi.length) throw new Error("Scegli almeno un tavolo da unire.");
  const tutti = tavoliDi(conto).concat(nuovi.map((t) => ({ id: t.id, nome: t.nome })));
  return { tavolo: nomeGrande(tutti.map((t) => t.nome)), uniti: tutti.slice(1), da: conto.tavolo };
}
// Tornare a un tavolo solo: gli altri si liberano. Ciò che è sul conto resta tutto sul suo tavolo.
export function datiSeparazione(conto) {
  if (!conto || conto.stato !== "aperto") throw new Error("Questo tavolo non è aperto.");
  if (!(conto.uniti || []).length) throw new Error("Questo tavolo non è unito a nessun altro.");
  return { tavolo: conto.tavolo_solo || conto.tavolo, uniti: [], da: conto.tavolo };
}
// Perché un conto non può ENTRARE in un altro: ciò che ha (pagamenti, sconti, prenotazione) andrebbe perso. "" = può.
export function nonPuoEntrare(conto) {
  if (!conto || conto.stato !== "aperto") return "non è aperto";
  if ((conto.pagamenti || []).length) return "ha già dei pagamenti";
  if (conto.divisione) return "è diviso alla romana";
  if (conto.sconto || conto.abbuono) return "ha uno sconto o un abbuono";
  if (conto.prenotazione || (conto.buoni || []).length) return "ha una prenotazione o un buono abbinato";
  return "";
}
// Due tavoli che pagano insieme: tutto ciò che c'è su «entra» passa su «riceve», che ne occupa anche i tavoli.
// Non si torna indietro. Ciò che è su «riceve» (sconti, pagamenti già fatti) resta com'è.
export function datiFusione(riceve, entra) {
  if (!riceve || riceve.stato !== "aperto" || !entra || entra.stato !== "aperto") throw new Error("Tutti e due i tavoli devono essere aperti.");
  if (riceve.id === entra.id) throw new Error("È lo stesso tavolo.");
  const no = nonPuoEntrare(entra);
  if (no) throw new Error("Il tavolo " + entra.tavolo + " " + no + ": non può entrare in un altro conto.");
  const tutti = tavoliDi(riceve).concat(tavoliDi(entra)).filter((t, i, lista) => t.id && lista.findIndex((x) => x.id === t.id) === i);
  return { tavolo: nomeGrande(tutti.map((t) => t.nome)), uniti: tutti.slice(1), da: riceve.tavolo, da_conto: entra.id, da_tavolo: entra.tavolo,
    coperti: Number(entra.coperti) || 0, comande: Number(entra.comande) || 0, valeva: entra.totale || 0,
    righe: (entra.righe || []).map((r) => Object.assign({}, r)) };
}
// Fra due conti, quale riceve e quale entra. Di norma riceve il primo (il tavolo su cui si è premuto); se però è
// l'altro ad avere sconti o pagamenti da non perdere, si fa al contrario. Se li hanno tutti e due non si può.
export function versoFusione(primo, secondo) {
  if (!nonPuoEntrare(secondo)) return { riceve: primo, entra: secondo };
  if (!nonPuoEntrare(primo)) return { riceve: secondo, entra: primo };
  throw new Error("Non si possono unire: il tavolo " + primo.tavolo + " " + nonPuoEntrare(primo) + " e il tavolo " + secondo.tavolo + " " + nonPuoEntrare(secondo) + ". Togli sconto o prenotazione da uno dei due, poi riprova.");
}

// Una riga del registro in parole.
export function descrivi(e) {
  const d = datiDi(e);
  const tav = d.tavolo ? "tavolo " + d.tavolo : "tavolo";
  if (e.tipo === "conto_aperto") return "Aperto il " + tav + " con " + (Number(d.coperti) || 0) + " coperti";
  if (e.tipo === "conto_coperti") return "Coperti del " + tav + ": da " + (d.prima == null ? "?" : d.prima) + " a " + (Number(d.coperti) || 0);
  if (e.tipo === "conto_spostato") return "Conto spostato dal tavolo " + (d.da || "?") + " al tavolo " + (d.tavolo || "?");
  if (e.tipo === "tavoli_uniti") {
    if (d.da_conto) return "Unito il tavolo " + (d.da_tavolo || "?") + " al tavolo " + (d.da || "?") + ": un conto solo, tavolo " + (d.tavolo || "?")
      + " (" + (Array.isArray(d.righe) ? d.righe.length : 0) + " righe, " + (Number(d.coperti) || 0) + " coperti" + (d.valeva ? ", " + soldi(d.valeva).toFixed(2).replace(".", ",") + " €" : "") + ")";
    return (Array.isArray(d.uniti) && d.uniti.length) ? "Uniti i tavoli: " + (d.tavolo || "?") : "Separati i tavoli " + (d.da || "?") + ": resta il tavolo " + (d.tavolo || "?");
  }
  if (e.tipo === "conto_annullato" && d.vuoto === true) return "Liberato il " + tav + ": aperto senza ordinare niente";
  if (e.tipo === "conto_annullato") return "Annullato il conto del " + tav + (d.motivo ? ": " + d.motivo : "") + (d.valeva ? " (valeva " + soldi(d.valeva).toFixed(2).replace(".", ",") + " €)" : "");
  if (e.tipo === "comanda_inviata") {
    const righe = Array.isArray(d.righe) ? d.righe : [];
    return "Comanda " + (d.numero || "") + " del " + tav + ": " + righe.map((r) => r.qta + " " + r.nome + (variantiInParole(r) ? " (" + variantiInParole(r) + ")" : "")).join(", ");
  }
  if (e.tipo === "preconto_stampato") return "Preconto del " + tav + (d.totale ? ": " + soldi(d.totale).toFixed(2).replace(".", ",") + " €" : "");
  if (e.tipo === "sconto_messo") return "Sconto sul " + tav + ": " + (d.etichetta || "?") + (Number(d.persone) > 0 ? " per " + d.persone + " persone" : "");
  if (e.tipo === "prenotazione_abbinata") return "Prenotazione sul " + tav + ": " + [d.ora, d.nome, d.persone ? d.persone + " persone" : ""].filter(Boolean).join(" · ") + (d.tipo === "thefork" ? " (TheFork)" : "");
  const euroTesto = (n) => soldi(n).toFixed(2).replace(".", ",") + " €";
  if (e.tipo === "reparti_ordine") return Array.isArray(d.ordine) && d.ordine.length ? "Cambiato l'ordine dei reparti in cassa: " + d.ordine.join(", ") : "Reparti della cassa rimessi nell'ordine di serie";
  if (e.tipo === "cassa_aperta") return "Cassa aperta: nel cassetto " + euroTesto(d.fondo);
  if (e.tipo === "cassa_movimento") return (d.verso === "versamento" ? "Messi nel cassetto " : "Tolti dal cassetto ") + euroTesto(d.importo) + (d.motivo ? " — " + d.motivo : "");
  if (e.tipo === "cassa_chiusa") return "Chiusura di giornata" + (d.automatica ? " AUTOMATICA (contanti non verificati)" : "") + ": incasso " + euroTesto(d.totale)
    + (d.automatica ? "" : ", contanti contati " + euroTesto(d.contati) + (Math.abs(Number(d.differenza) || 0) >= 0.01 ? " (differenza " + (d.differenza > 0 ? "+" : "−") + euroTesto(Math.abs(d.differenza)) + ")" : " (tornano)"));
  if (e.tipo === "incasso_veloce") return "Incasso veloce senza tavolo: " + euroTesto(d.importo) + (d.lettore ? " sul lettore " + d.lettore : "") + " (fuori dal totale)";
  if (e.tipo === "incasso_annullato") return "ANNULLATO l'incasso del " + tav + (d.totale ? " (" + euroTesto(d.totale) + ")" : "") + ": tavolo riaperto" + (d.motivo ? " — " + d.motivo : "")
    + (d.carta && d.carta.importo ? " · ATTENZIONE: " + euroTesto(d.carta.importo) + " erano già stati presi con la carta" + (d.carta.lettore ? " (" + d.carta.lettore + ")" : "") : "");
  if (e.tipo === "fattura_cliente") return "Fattura del " + tav + ": intestata a " + ((d.cliente && d.cliente.nome) || "?");
  if (e.tipo === "fattura_fatta") return d.a_mano ? "Fattura del " + tav + " segnata come già fatta a mano" : "Fattura " + (d.numero || "") + " del " + tav + (d.importo ? " (" + euroTesto(d.importo) + ")" : "") + ": file preparato";
  if (e.tipo === "fattura_non_fatta") return "Fattura del " + tav + " rimessa fra quelle da fare";
  if (e.tipo === "fattura_caricata") return "Fattura " + (d.numero || "") + " del " + tav + (d.caricata === false ? " rimessa fra quelle da caricare su Aruba" : " segnata come caricata su Aruba");
  if (e.tipo === "prenotazione_tolta") return "Tolta la prenotazione dal " + tav + (d.nome ? ": " + d.nome : "") + " (abbinata per sbaglio)";
  if (e.tipo === "buono_usato") return "Usato sul " + tav + (d.tipo === "club" ? " il premio " : " il buono ") + (d.codice || "") + (d.testo ? ": " + d.testo : "");
  if (e.tipo === "abbuono_messo") return "Abbuono sul " + tav + ": − " + euroTesto(d.importo) + (d.dopo ? " (da " + euroTesto(d.prima) + " a " + euroTesto(d.dopo) + ")" : "");
  if (e.tipo === "abbuono_tolto") return "Tolto l'abbuono dal " + tav + (d.importo ? " (" + euroTesto(d.importo) + ")" : "");
  if (e.tipo === "sconto_tolto") return "Tolto lo sconto dal " + tav + (d.etichetta ? " (" + d.etichetta + ")" : "");
  if (e.tipo === "riga_sconto") return (d.scontata ? "Scontato a mano" : "Tolto dallo sconto a mano") + " sul " + tav + ": " + (d.nome || "?");
  if (e.tipo === "riga_offerta") return "Omaggio sul " + tav + ": " + (Number(d.qta) || 1) + " " + (d.nome || "?") + (d.valeva ? " (" + soldi(d.valeva).toFixed(2).replace(".", ",") + " €)" : "") + (d.motivo ? " — " + d.motivo : "");
  if (e.tipo === "riga_non_offerta") return "Tolto l'omaggio sul " + tav + ": " + (Number(d.qta) || 1) + " " + (d.nome || "?");
  if (e.tipo === "conto_diviso") return (Number(d.quote) >= 2 ? "Conto del " + tav + " diviso alla romana in " + d.quote : "Tolta la divisione alla romana del " + tav);
  if (e.tipo === "conto_pagamento") return "Pagata una parte del " + tav + ": " + soldi(d.importo).toFixed(2).replace(".", ",") + " € (" + (MODI[d.modo] || d.modo).toLowerCase() + ") — " + cosaInParole(d.cosa);
  if (e.tipo === "conto_incassato") return "Incassato il " + tav + ": " + soldi(d.totale).toFixed(2).replace(".", ",") + " € ("
    + (Array.isArray(d.pagamenti) ? d.pagamenti.map((x) => (MODI[x.modo] || x.modo).toLowerCase()).join(" + ") : "?") + ")";
  if (e.tipo === "turno_chiamato") return "Chiamata la " + (NOME_TURNO[Number(d.portata)] || "portata") + " del " + tav;
  if (e.tipo === "riga_tolta") return "Tolto dal " + tav + " dopo l'invio: " + (Number(d.qta) || 1) + " " + (d.nome || "?")
    + (d.valeva ? " (" + soldi(d.valeva).toFixed(2).replace(".", ",") + " €)" : "") + (d.motivo ? " — " + d.motivo : "");
  return EVENTI[e.tipo] || e.tipo;
}

// L'evento pronto da scrivere. chi = la persona entrata col codice; autorizza = chi ha messo il suo codice
// per permetterlo (se serviva).
// Una riga che non ha fatto nessuno (la chiusura automatica): resta scritto che è stata la cassa.
export function eventoAutomatico(tipo, dati, quando) {
  if (!EVENTI[tipo]) throw new Error("Tipo di evento sconosciuto: " + tipo);
  return { conto_id: null, tipo: tipo, dati: JSON.stringify(dati || {}), persona_id: null, persona_nome: "automatica", autorizza_id: null, avvenuto_il: quando || new Date().toISOString() };
}
export function evento(tipo, contoId, dati, chi, autorizza, quando) {
  if (!EVENTI[tipo]) throw new Error("Tipo di evento sconosciuto: " + tipo);
  if (!chi || !chi.id) throw new Error("Manca chi sta usando la cassa.");
  return { conto_id: contoId || null, tipo: tipo, dati: JSON.stringify(dati || {}), persona_id: chi.id, persona_nome: chi.nome || "",
    autorizza_id: autorizza && autorizza.id !== chi.id ? autorizza.id : null, avvenuto_il: quando || new Date().toISOString() };
}
