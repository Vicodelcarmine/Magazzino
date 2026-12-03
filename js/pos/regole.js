// Le regole della cassa nuova (POS). Solo logica: niente rete, niente pagina. Vedi PROGETTO-CASSA.md.
//
// Tutto ciò che succede in cassa è una riga del registro (cassa_eventi), che non si modifica e non si
// cancella. Lo stato dei tavoli e dei conti NON è scritto da nessuna parte: si ricava dal registro.
import { pulisci } from "../numeri.js";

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
  conto_annullato: "Conto annullato",
  comanda_inviata: "Comanda inviata",
  riga_tolta: "Riga tolta dopo l'invio",
  turno_chiamato: "Portata chiamata",
  preconto_stampato: "Preconto stampato",
  conto_incassato: "Conto incassato",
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
export function totaleRiga(riga) { return soldi(prezzoPorzione(riga) * Math.max(0, (Number(riga.qta) || 0) - (Number(riga.tolte) || 0))); }

// Una riga nuova per la bozza. babyPrezzo = quanto costa la baby rispetto al piatto intero (0,6 = il 40% in meno).
export function rigaDaPiatto(piatto, opz) {
  const o = opz || {};
  const baby = o.baby === true;
  const listino = Number(piatto.prezzo_listino) || 0;
  const quota = Number(o.babyPrezzo) > 0 && Number(o.babyPrezzo) <= 1 ? Number(o.babyPrezzo) : 0.6;
  return {
    piatto_id: piatto.id, nome: piatto.nome, categoria: piatto.categoria || "", listino: listino,
    prezzo: baby ? soldi(listino * quota) : soldi(listino), qta: Math.max(1, Math.round(Number(o.qta) || 1)),
    senza: (o.senza || []).map((x) => ({ id: x.id, nome: x.nome })),
    baby: baby,
    aggiunte: (o.aggiunte || []).map((a) => ({ piatto_id: a.piatto_id || a.id, nome: a.nome, prezzo: soldi(a.prezzo != null ? a.prezzo : a.prezzo_listino) })),
    nota: pulisci(o.nota), uscita: PORTATE.indexOf(Number(o.uscita)) >= 0 ? Number(o.uscita) : 1,
    // «di fine pasto» (caffè, amari): ordinarlo dice che il tavolo è alla fine. Lo decide la scheda del piatto.
    fine: acceso(piatto.fine_pasto),
  };
}
// Due righe «uguali» (stesso piatto fatto allo stesso modo) nella bozza diventano una sola con le quantità sommate.
export function chiaveRiga(r) {
  return [r.piatto_id, r.baby ? "b" : "", (r.senza || []).map((x) => x.id).sort().join(","),
    (r.aggiunte || []).map((a) => a.piatto_id).sort().join(","), r.nota || "", r.uscita || 1].join("|");
}
// Stacca UNA porzione da una riga che ne ha di più, per lavorarla da sola (due Margherite, la bufala solo su una;
// oppure una subito e una alla seconda portata). Restituisce la bozza senza quella porzione.
export function staccaUna(bozza, riga) {
  return (bozza || []).map((r) => (r === riga ? Object.assign({}, r, { qta: r.qta - 1 }) : r)).filter((r) => r.qta > 0);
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
  const righe = (bozza || []).filter((r) => r && r.piatto_id && Number(r.qta) > 0).map((r) => ({
    id: nuovoId(), piatto_id: r.piatto_id, nome: r.nome, categoria: r.categoria || "", prezzo: soldi(r.prezzo), qta: Math.round(Number(r.qta)),
    senza: (r.senza || []).map((x) => ({ id: x.id, nome: x.nome })), baby: r.baby === true,
    aggiunte: (r.aggiunte || []).map((a) => ({ piatto_id: a.piatto_id, nome: a.nome, prezzo: soldi(a.prezzo) })),
    nota: r.nota || "", uscita: r.uscita || 1, fine: r.fine === true,
  }));
  if (!righe.length) throw new Error("La comanda è vuota.");
  return { tavolo: conto.tavolo, numero: (conto.comande || 0) + 1, righe: righe };
}

function datiDi(e) {
  if (e && typeof e.dati === "object" && e.dati) return e.dati;
  try { return JSON.parse((e && e.dati) || "{}") || {}; } catch (x) { return {}; }
}
const tempo = (v) => { const t = Date.parse(v); return Number.isNaN(t) ? 0 : t; };
// L'ordine dei fatti: quando sono avvenuti (non quando sono arrivati all'archivio: senza rete arrivano dopo).
export function inOrdine(eventi) {
  // La stessa riga del registro arrivata due volte (non dovrebbe, ma costa poco) conta una volta sola.
  const visti = new Set();
  const una = (eventi || []).filter((e) => { if (e.id == null) return true; if (visti.has(e.id)) return false; visti.add(e.id); return true; });
  return una.sort((a, b) => tempo(a.avvenuto_il) - tempo(b.avvenuto_il)
    || (Number(a.seq) || Infinity) - (Number(b.seq) || Infinity) || String(a.id).localeCompare(String(b.id)));
}

// I conti come sono adesso, ricavati dal registro. Un tipo di evento che questa versione non conosce
// si salta: una cassa aggiornata e una vecchia possono lavorare sullo stesso registro.
export function conti(eventi) {
  const per = new Map();
  inOrdine(eventi).forEach((e) => {
    const d = datiDi(e);
    if (e.tipo === "conto_aperto") {
      if (!e.conto_id || per.has(e.conto_id)) return;
      per.set(e.conto_id, { id: e.conto_id, tavolo_id: d.tavolo_id || null, tavolo: d.tavolo || "", coperti: Number(d.coperti) || 0,
        stato: "aperto", aperto_il: e.avvenuto_il, aperto_da: e.persona_nome || "", eventi: 1, righe: [], comande: 0, totale: 0, chiamate: [], preconti: 0 });
      return;
    }
    const c = per.get(e.conto_id);
    if (!c) return;
    c.eventi += 1;
    if (c.stato !== "aperto") return;                 // su un conto già finito non succede più niente
    if (e.tipo === "conto_coperti") c.coperti = Number(d.coperti) || 0;
    else if (e.tipo === "conto_spostato") { c.tavolo_id = d.tavolo_id || null; c.tavolo = d.tavolo || ""; }
    else if (e.tipo === "conto_annullato") { c.stato = "annullato"; c.chiuso_il = e.avvenuto_il; c.motivo = d.motivo || ""; }
    else if (e.tipo === "comanda_inviata") {
      c.comande += 1;
      (Array.isArray(d.righe) ? d.righe : []).forEach((r) => {
        if (!r || !r.id || c.righe.some((x) => x.id === r.id)) return;      // la stessa riga non entra due volte
        c.righe.push(Object.assign({ senza: [], aggiunte: [], nota: "", uscita: 1 }, r,
          { tolte: 0, comanda: c.comande, inviata_il: e.avvenuto_il, inviata_da: e.persona_nome || "", evento_id: e.id }));
      });
    }
    else if (e.tipo === "preconto_stampato") { c.preconti = (c.preconti || 0) + 1; c.preconto_il = e.avvenuto_il; }
    else if (e.tipo === "conto_incassato") { c.stato = "incassato"; c.chiuso_il = e.avvenuto_il; c.incasso = d; c.incassato_da = e.persona_nome || ""; }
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
export const MODI = { contanti: "Contanti", carta: "Carta" };
// Quanto costa un coperto in questo ristorante (0 = non si fa pagare).
export function prezzoCoperto(ristorante) { const n = Number(ristorante && ristorante.coperto_prezzo); return n > 0 ? soldi(n) : 0; }
// Il conto in cifre. Il coperto non è una riga ordinata: è prezzo × coperti del tavolo COM'È ADESSO, quindi
// segue da solo ogni cambio (una persona in più, una in meno, zero per chi beve soltanto).
export function contoInCifre(conto, copertoPrezzo) {
  const piatti = soldi((conto && conto.totale) || 0), prezzo = Number(copertoPrezzo) > 0 ? soldi(copertoPrezzo) : 0;
  const coperti = Math.max(0, Math.round(Number(conto && conto.coperti) || 0)), coperto = soldi(prezzo * coperti);
  return { piatti: piatti, coperti: coperti, copertoPrezzo: prezzo, coperto: coperto, totale: soldi(piatti + coperto) };
}
// Le righe del conto come si leggono su un preconto: i piatti uguali (stesso prezzo, stesse aggiunte) insieme,
// senza quelli tolti. «Senza» e note non contano: sono cose di cucina, non di prezzo.
export function righeDelConto(conto) {
  const per = new Map();
  ((conto && conto.righe) || []).forEach((r) => {
    const qta = (Number(r.qta) || 0) - (Number(r.tolte) || 0);
    if (qta <= 0) return;
    const prezzo = prezzoPorzione(r);
    const nome = r.nome + (r.baby ? " baby" : "") + (r.aggiunte || []).map((a) => " + " + a.nome).join("");
    const k = r.piatto_id + "|" + nome + "|" + prezzo;
    if (!per.has(k)) per.set(k, { nome: nome, qta: 0, prezzo: prezzo, totale: 0 });
    const g = per.get(k);
    g.qta += qta; g.totale = soldi(g.totale + prezzo * qta);
  });
  return Array.from(per.values());
}
// I dati dell'evento «conto incassato». Le cifre restano scritte com'erano in quel momento (anche il prezzo
// del coperto: se domani cambia, il conto di ieri no). Per ora un pagamento solo, per tutto il conto.
export function datiIncasso(conto, copertoPrezzo, modo) {
  if (!MODI[modo]) throw new Error("Scegli come hanno pagato.");
  const c = contoInCifre(conto, copertoPrezzo);
  if (!(c.totale > 0)) throw new Error("Questo conto è a zero: non c'è niente da incassare. Se è stato aperto per sbaglio, annullalo.");
  return { tavolo: conto.tavolo, piatti: c.piatti, coperti: c.coperti, coperto_prezzo: c.copertoPrezzo, coperto: c.coperto, totale: c.totale,
    pagamenti: [{ modo: modo, importo: c.totale }] };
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

// La sala: per ogni tavolo acceso, i conti aperti che ha sopra (di norma uno; due se due dispositivi
// senza rete hanno aperto lo stesso tavolo: si vedono tutti e due, niente sparisce).
export function sala(tavoli, eventi) {
  const aperti = Array.from(conti(eventi).values()).filter((c) => c.stato === "aperto");
  const perTavolo = new Map();
  aperti.forEach((c) => { if (!perTavolo.has(c.tavolo_id)) perTavolo.set(c.tavolo_id, []); perTavolo.get(c.tavolo_id).push(c); });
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

// Una riga del registro in parole.
export function descrivi(e) {
  const d = datiDi(e);
  const tav = d.tavolo ? "tavolo " + d.tavolo : "tavolo";
  if (e.tipo === "conto_aperto") return "Aperto il " + tav + " con " + (Number(d.coperti) || 0) + " coperti";
  if (e.tipo === "conto_coperti") return "Coperti del " + tav + ": da " + (d.prima == null ? "?" : d.prima) + " a " + (Number(d.coperti) || 0);
  if (e.tipo === "conto_spostato") return "Conto spostato dal tavolo " + (d.da || "?") + " al tavolo " + (d.tavolo || "?");
  if (e.tipo === "conto_annullato") return "Annullato il conto del " + tav + (d.motivo ? ": " + d.motivo : "") + (d.valeva ? " (valeva " + soldi(d.valeva).toFixed(2).replace(".", ",") + " €)" : "");
  if (e.tipo === "comanda_inviata") {
    const righe = Array.isArray(d.righe) ? d.righe : [];
    return "Comanda " + (d.numero || "") + " del " + tav + ": " + righe.map((r) => r.qta + " " + r.nome + (variantiInParole(r) ? " (" + variantiInParole(r) + ")" : "")).join(", ");
  }
  if (e.tipo === "preconto_stampato") return "Preconto del " + tav + (d.totale ? ": " + soldi(d.totale).toFixed(2).replace(".", ",") + " €" : "");
  if (e.tipo === "conto_incassato") return "Incassato il " + tav + ": " + soldi(d.totale).toFixed(2).replace(".", ",") + " € ("
    + (Array.isArray(d.pagamenti) ? d.pagamenti.map((x) => (MODI[x.modo] || x.modo).toLowerCase()).join(" + ") : "?") + ")";
  if (e.tipo === "turno_chiamato") return "Chiamata la " + (NOME_TURNO[Number(d.portata)] || "portata") + " del " + tav;
  if (e.tipo === "riga_tolta") return "Tolto dal " + tav + " dopo l'invio: " + (Number(d.qta) || 1) + " " + (d.nome || "?")
    + (d.valeva ? " (" + soldi(d.valeva).toFixed(2).replace(".", ",") + " €)" : "") + (d.motivo ? " — " + d.motivo : "");
  return EVENTI[e.tipo] || e.tipo;
}

// L'evento pronto da scrivere. chi = la persona entrata col codice; autorizza = chi ha messo il suo codice
// per permetterlo (se serviva).
export function evento(tipo, contoId, dati, chi, autorizza, quando) {
  if (!EVENTI[tipo]) throw new Error("Tipo di evento sconosciuto: " + tipo);
  if (!chi || !chi.id) throw new Error("Manca chi sta usando la cassa.");
  return { conto_id: contoId || null, tipo: tipo, dati: JSON.stringify(dati || {}), persona_id: chi.id, persona_nome: chi.nome || "",
    autorizza_id: autorizza && autorizza.id !== chi.id ? autorizza.id : null, avvenuto_il: quando || new Date().toISOString() };
}
