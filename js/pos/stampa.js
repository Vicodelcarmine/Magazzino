// Ciò che la cassa manda alle stampanti. Solo logica: qui si decide QUALE stampante e COSA c'è scritto sul
// foglio; a spedirlo è la centralina del locale (centralina/), che legge la coda di stampa nell'archivio.
//
// Un foglio è un elenco di righe già impaginate: { t: testo, g: grande, a: alta (solo doppia altezza), n: neretto, c: al centro, i: bianco su nero,
// r: spazi di rientro che restano bianchi } oppure
// { linea: true } (una riga di trattini) oppure { vuote: N }. La centralina le traduce nei comandi della
// stampante e in fondo taglia la carta. Tenere l'impaginazione qui, e non nella centralina, vuol dire poterla
// provare senza stampante e cambiarla senza toccare il programma che gira nel locale.
import { pulisci } from "../numeri.js";
import { PORTATE } from "./regole.js";

const chiave = (t) => String(t || "").trim().toLocaleLowerCase("it");
const vero = (x) => x === true || x === 1;
function no(errore) { return { ok: false, errore: errore }; }

export function categorieDi(stampante) {
  let v = stampante && stampante.categorie;
  if (typeof v === "string") { try { v = JSON.parse(v || "[]"); } catch (e) { v = []; } }
  return Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim()) : [];
}

// Indirizzo sulla rete del locale: quattro numeri. La centralina rifiuta comunque tutto ciò che non è rete locale.
export function indirizzoValido(t) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(t || "").trim());
  return !!m && m.slice(1).every((n) => Number(n) <= 255);
}

export function stampante(input, esistenti) {
  const nome = pulisci(input.nome);
  if (!nome) return no("Scrivi il nome della stampante (Cucina, Bar…).");
  if ((esistenti || []).some((s) => s.id !== input.id && chiave(s.nome) === chiave(nome))) return no("C'è già una stampante «" + nome + "».");
  const indirizzo = String(input.indirizzo || "").trim();
  if (!indirizzoValido(indirizzo)) return no("L'indirizzo è fatto di quattro numeri, per esempio 192.168.1.42.");
  let porta = 9100;
  if (input.porta != null && String(input.porta).trim() !== "") {
    porta = Number(String(input.porta).trim());
    if (!Number.isInteger(porta) || porta < 1 || porta > 65535) return no("La porta è un numero (di solito 9100).");
  }
  const viste = new Map();
  (input.categorie || []).forEach((c) => { const t = String(c || "").trim(); if (t && !viste.has(chiave(t))) viste.set(chiave(t), t); });
  return { ok: true, dati: { nome: nome, indirizzo: indirizzo, porta: porta, categorie: JSON.stringify(Array.from(viste.values())),
    preconti: input.preconti === true, attiva: input.attiva !== false } };
}

// Su quale stampante esce una categoria di vendita (fra quelle accese). null = nessuna: la riga non si stampa,
// e la cassa lo dice.
export function stampantePer(categoria, stampanti) {
  const k = chiave(categoria);
  return (stampanti || []).find((s) => s.attiva !== false && s.attiva !== 0 && categorieDi(s).some((c) => chiave(c) === k)) || null;
}

// Le stampanti da cucina hanno pochi caratteri: niente accenti né simboli (il programma li scrive senza).
export function perStampante(testo) {
  return String(testo == null ? "" : testo).normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[«»“”]/g, '"').replace(/[’‘]/g, "'").replace(/€/g, "EUR").replace(/[–—]/g, "-").replace(/[^\x20-\x7e]/g, "").replace(/\s+/g, " ").trim();
}

const ora = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }); };

// Una riga in bianco su nero che prende tutta la larghezza del rotolo: 42 lettere normali, 21 in grande.
// Il testo si allarga con gli spazi (anche loro escono neri), così la banda è piena. Una centralina non ancora
// aggiornata ignora «i» e stampa la stessa riga in nero su bianco: si legge lo stesso, solo meno evidente.
function nera(testo, grande, centro) {
  const larga = grande ? 21 : 42, t = perStampante(testo).slice(0, larga), prima = centro ? (larga - t.length) >> 1 : 0;
  return { t: " ".repeat(prima) + t + " ".repeat(larga - t.length - prima), g: grande === true, n: true, i: true };
}

// Un piatto sul foglio: quantità e nome in grande, e sotto, ben staccate, le sue varianti, un po' più alte del
// testo normale («a»): «+» davanti a ciò che si aggiunge, «-» davanti a ciò che si toglie, in bianco su nero
// (è l'errore che costa di più) ma solo sulla scritta, come un'etichetta: il resto della riga resta bianco.
function righePiatto(r, quanti) {
  const out = [{ t: quanti + " x " + perStampante(r.nome), g: true }];
  if (vero(r.baby)) out.push({ t: "   >> BABY", n: true });
  (r.aggiunte || []).forEach((a) => out.push({ t: "+ " + perStampante(a.nome).toUpperCase(), a: true, n: true, r: 3 }));
  (r.senza || []).forEach((x) => out.push({ t: " - " + perStampante(x.nome).toUpperCase() + " ", a: true, n: true, i: true, r: 2 }));
  if (r.nota) out.push({ t: "   >> " + perStampante(r.nota), n: true });
  return out;
}

// «Via il turno 2»: quando il cameriere chiama un turno, ogni reparto che ha piatti di quel turno riceve un
// TALLONCINO: reparto, tavolo e «VIA TURNO 2» in bianco su nero. I piatti non si ristampano: sono sul foglio di
// quel turno, uscito all'invio e rimasto appeso. (Contano i piatti ancora sul tavolo: se sono stati tolti tutti,
// a quel reparto non esce niente.)
export function fogliTurno(conto, portata, chi, quando, stampanti) {
  const per = new Map(), senza = [];
  (conto.righe || []).filter((r) => (r.uscita || 1) === portata && r.qta > (r.tolte || 0) && r.fine !== true).forEach((r) => {
    const s = stampantePer(r.categoria, stampanti);
    if (!s) { senza.push(r); return; }
    if (!per.has(s.id)) per.set(s.id, { stampante: s, righe: [] });
    per.get(s.id).righe.push(r);
  });
  const fogli = Array.from(per.values()).map((rep) => {
    const out = [];
    out.push({ t: perStampante(rep.stampante.nome).toUpperCase(), c: true, n: true });
    out.push({ linea: true });
    out.push({ t: "TAVOLO " + perStampante(conto.tavolo), g: true, n: true, c: true });
    out.push(nera("VIA TURNO " + portata, true, true));
    out.push({ linea: true });
    out.push({ t: perStampante((conto.coperti || 0) + " coperti - " + (chi.nome || "") + " - " + ora(quando)), c: true });
    return { stampante: rep.stampante, titolo: "Via turno " + portata + " tavolo " + conto.tavolo + " - " + rep.stampante.nome, righe: out };
  });
  return { fogli: fogli, senza: senza };
}

// Una riga con il testo a sinistra e la cifra a destra, sulle 42 colonne del rotolo.
const COLONNE = 42;
export function dueColonne(sinistra, destra) {
  const d = perStampante(destra), posto = Math.max(1, COLONNE - d.length - 1);
  let sx = perStampante(sinistra);
  if (sx.length > posto) sx = sx.slice(0, posto - 1) + ".";
  return sx + " ".repeat(COLONNE - sx.length - d.length) + d;
}
const cifra = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2).replace(".", ",");

// Il preconto: esce sulla stampante segnata «preconti». righe = regole.righeDelConto(conto), cifre = regole.contoInCifre(…).
// null = non c'è una stampante dei preconti accesa.
// romana (facoltativo) = { quote, aTesta, pagato, resta }: in fondo si scrive quanto fa a testa e cosa è già pagato.
export function foglioPreconto(conto, righe, cifre, ristorante, chi, quando, stampanti, romana) {
  const s = (stampanti || []).find((x) => x.attiva !== false && x.attiva !== 0 && vero(x.preconti));
  if (!s) return null;
  const out = [];
  out.push({ t: perStampante((ristorante && ristorante.nome) || "").toUpperCase(), c: true, n: true });
  out.push({ t: "PRECONTO", g: true, n: true, c: true });
  out.push({ t: "TAVOLO " + perStampante(conto.tavolo), g: true, n: true, c: true });
  out.push({ t: perStampante(cifre.coperti + " coperti - " + (chi.nome || "") + " - " + ora(quando)), c: true });
  out.push({ linea: true });
  righe.forEach((r) => out.push({ t: dueColonne(r.qta + " x " + r.nome, cifra(r.totale)) }));
  if (cifre.sconto > 0) out.push({ t: dueColonne("Sconto " + (cifre.scontoTesto || ""), "-" + cifra(cifre.sconto)), n: true });
  if (cifre.coperto > 0) out.push({ t: dueColonne(cifre.coperti + " x Coperto", cifra(cifre.coperto)) });
  out.push({ linea: true });
  out.push({ t: "TOTALE EUR " + cifra(cifre.totale), g: true, n: true });
  if (romana && romana.pagato > 0) {
    out.push({ t: dueColonne("Gia' pagato", cifra(romana.pagato)) });
    out.push({ t: dueColonne("Resta da pagare", cifra(romana.resta)), n: true });
  }
  if (romana && romana.quote >= 2) out.push({ t: "ALLA ROMANA IN " + romana.quote + ": EUR " + cifra(romana.aTesta) + " A TESTA", n: true, c: true });
  out.push({ vuote: 1 });
  out.push({ t: "Non vale come scontrino fiscale.", c: true });
  return { stampante: s, titolo: "Preconto tavolo " + conto.tavolo, righe: out };
}

// Il promemoria di una fattura: il conto com'è, quanto è stato pagato con fattura e le righe da riempire coi dati del
// cliente. Esce sulla stampante dei preconti (in due copie, le chiede la cassa). NON è un documento fiscale.
// pagamenti = quelli «con fattura» ({ modo, importo }). null se non c'è una stampante dei preconti.
export function foglioPromemoriaFattura(conto, righe, cifre, ristorante, chi, quando, stampanti, pagamenti, cliente) {
  const s = (stampanti || []).find((x) => x.attiva !== false && x.attiva !== 0 && vero(x.preconti));
  if (!s) return null;
  const out = [], lista = pagamenti || [], somma = lista.reduce((n, p) => n + (Number(p.importo) || 0), 0);
  out.push({ t: perStampante((ristorante && ristorante.nome) || "").toUpperCase(), c: true, n: true });
  out.push({ t: "PROMEMORIA FATTURA", g: true, n: true, c: true });
  out.push({ t: "DOCUMENTO NON FISCALE", n: true, c: true });
  out.push({ t: "TAVOLO " + perStampante(conto.tavolo), g: true, n: true, c: true });
  out.push({ t: perStampante(cifre.coperti + " coperti - " + (chi.nome || "") + " - " + new Date(quando).toLocaleDateString("it-IT") + " " + ora(quando)), c: true });
  out.push({ linea: true });
  righe.forEach((r) => out.push({ t: dueColonne(r.qta + " x " + r.nome, cifra(r.totale)) }));
  if (cifre.sconto > 0) out.push({ t: dueColonne("Sconto " + (cifre.scontoTesto || ""), "-" + cifra(cifre.sconto)), n: true });
  if (cifre.coperto > 0) out.push({ t: dueColonne(cifre.coperti + " x Coperto", cifra(cifre.coperto)) });
  out.push({ linea: true });
  out.push({ t: "TOTALE CONTO EUR " + cifra(cifre.totale), n: true });
  out.push({ t: "DA FATTURARE EUR " + cifra(somma), g: true, n: true });
  lista.forEach((p) => out.push({ t: dueColonne("Pagato: " + (p.modo === "carta" ? "carta" : p.modo === "thefork" ? "TheFork Pay" : "contanti"), cifra(p.importo)) }));
  out.push({ linea: true });
  // I dati del cliente già scritti in cassa si stampano; quelli che mancano restano da riempire a penna.
  const k = cliente || {};
  [["Intestare a:", k.nome], ["P.IVA / C.F.:", k.piva || k.cf], ["Codice SDI / PEC:", k.sdi || k.pec], ["Indirizzo:", [k.indirizzo, [k.cap, k.comune, k.provincia].filter(Boolean).join(" ")].filter(Boolean).join(" - ")]].forEach((v) => {
    out.push({ t: v[0] });
    if (v[1]) out.push({ t: perStampante(v[1]), n: true });
    else { out.push({ vuote: 1 }); out.push({ t: "................................" }); }
  });
  out.push({ vuote: 1 });
  out.push({ t: "Niente scontrino: la fattura lo sostituisce.", c: true });
  out.push({ t: "Non vale come documento fiscale.", c: true });
  return { stampante: s, titolo: "Promemoria fattura tavolo " + conto.tavolo, righe: out };
}

// Alla romana, un foglietto per ogni quota ancora da pagare: «Pasto completo», quota 3 di 6, quanto.
// quote = regole.quoteRomana(…). Vuoto se non c'è una stampante dei preconti.
export function fogliQuote(conto, quote, ristorante, chi, quando, stampanti) {
  const s = (stampanti || []).find((x) => x.attiva !== false && x.attiva !== 0 && vero(x.preconti));
  if (!s) return [];
  return (quote || []).filter((q) => !q.pagata).map((q) => ({ stampante: s, titolo: "Preconto tavolo " + conto.tavolo + " quota " + q.numero, righe: [
    { t: perStampante((ristorante && ristorante.nome) || "").toUpperCase(), c: true, n: true },
    { t: "PRECONTO", g: true, n: true, c: true },
    { t: "TAVOLO " + perStampante(conto.tavolo), g: true, n: true, c: true },
    { t: perStampante("Quota " + q.numero + " di " + quote.length + " - " + (chi.nome || "") + " - " + ora(quando)), c: true },
    { linea: true },
    { t: dueColonne("1 x Pasto completo", cifra(q.importo)) },
    { linea: true },
    { t: "TOTALE EUR " + cifra(q.importo), g: true, n: true },
    { vuote: 1 },
    { t: "Non vale come scontrino fiscale.", c: true }] }));
}

// La comanda divisa per reparto E per turno: ogni turno esce su un foglio suo, tagliato a parte, così quello del
// primo turno può finire tra i fatti mentre quello del secondo resta appeso ad aspettare il talloncino. Restituisce:
//   fogli:  uno per ogni stampante e turno che ha qualcosa da fare { stampante, titolo, righe }
//   senza:  le righe della comanda che non hanno una stampante (categoria non assegnata)
// Su ogni foglio: reparto, tavolo in grande, coperti/chi/ora, il turno (dal secondo in su una riga in bianco su
// nero: «TURNO 2»; il primo, se la comanda ha più turni, un semplice «TURNO 1»), i piatti con le varianti e in
// fondo, in piccolo, i piatti che gli altri reparti hanno NELLO STESSO TURNO (aiuta a far uscire tutto insieme).
export function fogliComanda(dati, conto, chi, quando, stampanti) {
  const per = new Map(), senza = [];
  (dati.righe || []).forEach((r) => {
    const s = stampantePer(r.categoria, stampanti);
    if (!s) { senza.push(r); return; }
    if (!per.has(s.id)) per.set(s.id, { stampante: s, righe: [] });
    per.get(s.id).righe.push(r);
  });
  const reparti = Array.from(per.values()), turnoDi = (r) => r.uscita || 1;
  const tavolo = dati.tavolo || conto.tavolo;
  const piu = (dati.righe || []).some((r) => turnoDi(r) > 1);
  const fogli = [];
  reparti.forEach((rep) => PORTATE.forEach((n) => {
    const sue = rep.righe.filter((r) => turnoDi(r) === n);
    if (!sue.length) return;
    const out = [];
    out.push({ t: perStampante(rep.stampante.nome).toUpperCase(), c: true, n: true });
    out.push({ t: "TAVOLO " + perStampante(tavolo), g: true, n: true, c: true });
    out.push({ t: perStampante((conto.coperti || 0) + " coperti - " + (chi.nome || "") + " - " + ora(quando) + " - comanda " + (dati.numero || "")), c: true });
    out.push({ linea: true });
    if (n > 1) { out.push(nera("TURNO " + n, true, true)); out.push({ linea: true }); }
    else if (piu) { out.push({ t: "TURNO 1", n: true, c: true }); out.push({ linea: true }); }
    sue.forEach((r) => righePiatto(r, r.qta).forEach((x) => out.push(x)));
    out.push({ linea: true });
    reparti.filter((x) => x !== rep).forEach((x) => {
      const loro = x.righe.filter((r) => turnoDi(r) === n);
      if (!loro.length) return;
      out.push({ t: perStampante(x.stampante.nome).toUpperCase() + ":" });
      loro.forEach((r) => out.push({ t: " " + r.qta + " " + perStampante(r.nome) }));
    });
    const persi = senza.filter((r) => turnoDi(r) === n);
    if (persi.length) out.push({ t: "NON STAMPATI: " + persi.map((r) => r.qta + " " + perStampante(r.nome)).join(", "), n: true });
    fogli.push({ stampante: rep.stampante, titolo: "Comanda " + (dati.numero || "") + " tavolo " + tavolo + " - " + rep.stampante.nome + (piu ? " - turno " + n : ""), righe: out });
  }));
  return { fogli: fogli, senza: senza };
}

// Un foglio di prova: serve a vedere che la stampante giusta risponde.
export function foglioDiProva(s, quando) {
  return { stampante: s, titolo: "Prova - " + s.nome, righe: [
    { t: "PROVA DI STAMPA", c: true, n: true }, { t: perStampante(s.nome).toUpperCase(), g: true, n: true, c: true },
    { t: perStampante(s.indirizzo + ":" + s.porta + " - " + ora(quando)), c: true }, { linea: true },
    { t: "Qui escono: " + (categorieDi(s).map(perStampante).join(", ") || "nessuna categoria") }, s.preconti ? { t: "E i preconti." } : { vuote: 0 }] };
}

// La riga da mettere in coda (vedi 0025_stampa.sql). riferimento = la riga del registro da cui nasce.
export function inCoda(foglio, contoId, riferimento) {
  const s = foglio.stampante;
  return { stampante_id: s.id || null, stampante: s.nome, indirizzo: s.indirizzo, porta: s.porta || 9100, titolo: foglio.titolo,
    contenuto: JSON.stringify(foglio.righe), conto_id: contoId || null, riferimento: riferimento || "" };
}

// Com'è andata la stampa di ogni cosa mandata: per ogni riferimento, stampante e foglio (il titolo: una comanda
// con due turni manda due fogli alla stessa stampante) vale l'ULTIMO (una ristampa riuscita, che ha lo stesso
// titolo, cancella l'allarme del foglio fallito prima).
export function statoStampe(coda) {
  const ultimi = new Map();
  (coda || []).slice().sort((a, b) => String(a.creato_il).localeCompare(String(b.creato_il))).forEach((f) => {
    ultimi.set((f.riferimento || f.id) + "|" + (f.stampante_id || f.stampante) + "|" + (f.titolo || ""), f);
  });
  return Array.from(ultimi.values());
}
// Le comande di un conto che dovevano andare in stampa e non ci sono MAI andate: nel registro la comanda c'è, ma nella
// coda di stampa non c'è nessun suo foglio. Succede se, salvata la comanda, la richiesta di stampa va storta: prima
// restava solo un messaggio rosso che spariva, e in cucina non arrivava niente senza che nessuno lo sapesse.
// tutta = la coda di stampa INTERA (non solo di questo conto: dopo un'unione di tavoli i fogli portano il conto di prima).
// Una comanda appena partita si lascia stare per mezzo minuto: i suoi fogli possono essere ancora in viaggio.
// Restituisce [{ riferimento, numero (comanda) oppure portata (turno chiamato), fogli }] con i fogli già pronti da mandare.
export const ATTESA_STAMPA = 30000;
export function maiStampate(conto, tutta, stampanti, adesso) {
  if (!(stampanti || []).some((s) => s.attiva !== false && s.attiva !== 0)) return [];
  const mandate = new Set((tutta || []).map((f) => f.riferimento));
  const per = new Map();
  ((conto && conto.righe) || []).forEach((r) => { if (!r.evento_id) return; if (!per.has(r.evento_id)) per.set(r.evento_id, []); per.get(r.evento_id).push(r); });
  const out = [], ora = adesso || Date.now();
  per.forEach((righe, riferimento) => {
    if (mandate.has(riferimento)) return;
    const quando = Date.parse(righe[0].inviata_il);
    if (Number.isNaN(quando) || ora - quando < ATTESA_STAMPA) return;
    const vive = righe.filter((r) => r.qta - (r.tolte || 0) > 0).map((r) => Object.assign({}, r, { qta: r.qta - (r.tolte || 0) }));
    if (!vive.length) return;
    const f = fogliComanda({ tavolo: conto.tavolo, numero: righe[0].comanda, righe: vive }, conto, { nome: righe[0].inviata_da || "" }, righe[0].inviata_il, stampanti);
    if (f.fogli.length) out.push({ riferimento: riferimento, numero: righe[0].comanda, fogli: f.fogli });
  });
  // Lo stesso per le portate chiamate («via turno 2»): il talloncino che non è mai entrato in coda. Si rifà coi piatti
  // di quella portata che sono sul tavolo adesso; se non ne resta nessuno da far partire, non c'è niente da segnalare.
  ((conto && conto.chiamate) || []).forEach((x) => {
    if (!x.evento_id || mandate.has(x.evento_id)) return;
    const quando = Date.parse(x.il);
    if (Number.isNaN(quando) || ora - quando < ATTESA_STAMPA) return;
    const f = fogliTurno(conto, x.portata, { nome: x.da || "" }, x.il, stampanti);
    if (f.fogli.length) out.push({ riferimento: x.evento_id, portata: x.portata, fogli: f.fogli });
  });
  return out;
}
// Per una comanda: tutto stampato / in coda / qualcosa non è uscito.
export function esitoDi(riferimento, coda) {
  const suoi = statoStampe(coda).filter((f) => f.riferimento === riferimento);
  if (!suoi.length) return { stato: "niente", fogli: [] };
  if (suoi.some((f) => f.stato === "errore")) return { stato: "errore", fogli: suoi };
  if (suoi.some((f) => f.stato === "da_stampare")) return { stato: "in_coda", fogli: suoi };
  return { stato: "stampata", fogli: suoi };
}
