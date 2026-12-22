// I lettori di carte e i pagamenti mandati al lettore (vedi archivio/migrazioni/0035_lettori.sql). Solo logica.
//
// In un locale possono esserci più lettori, usati insieme (uno per le carte europee, uno per le altre): quando
// si incassa con la carta si sceglie quale. Due tipi:
//   «sumup»   l'importo arriva al lettore da solo, tramite la centralina; la cassa aspetta l'esito;
//   «manuale» l'importo si digita sul lettore e in cassa si segna pagato. Serve lo stesso: nel registro resta
//             quale lettore ha preso i soldi, e a fine giornata si vede quanto ha incassato ognuno.
import { pulisci } from "../numeri.js";

export const TIPI = { sumup: "SumUp Solo: l'importo arriva al lettore da solo", manuale: "Altro lettore: l'importo si digita a mano" };
const vero = (x) => x !== false && x !== 0;

export function lettore(input, esistenti) {
  const nome = pulisci(input.nome);
  if (!nome) return { ok: false, errore: "Dai un nome al lettore (per esempio «Solo banco»)." };
  const k = nome.toLocaleLowerCase("it");
  if ((esistenti || []).some((l) => l.id !== input.id && String(l.nome || "").toLocaleLowerCase("it") === k)) return { ok: false, errore: "C'è già un lettore «" + nome + "»." };
  const tipo = TIPI[input.tipo] ? input.tipo : "manuale";
  return { ok: true, dati: { nome: nome, tipo: tipo, attivo: input.attivo !== false } };
}
// I lettori fra cui scegliere all'incasso, nell'ordine in cui sono stati creati.
export function attivi(lettori) {
  return (lettori || []).filter((l) => vero(l.attivo)).sort((a, b) => (Number(a.ordine) || 0) - (Number(b.ordine) || 0) || String(a.creato_il || "").localeCompare(String(b.creato_il || "")));
}
// Su questo lettore l'importo arriva da solo?
export const automatico = (l) => !!l && l.tipo === "sumup";

// La richiesta da mettere in coda: «incassa tanto su questo lettore». dati = ciò che la cassa scriverà nel registro
// quando il lettore dice «pagato» (il pagamento com'era al momento della richiesta).
export function richiesta(l, conto, pagamento) {
  if (!automatico(l)) throw new Error("Su questo lettore l'importo si digita a mano.");
  if (!(pagamento && pagamento.importo > 0)) throw new Error("Non c'è niente da incassare.");
  return { lettore_id: l.id, lettore: l.nome, tipo: l.tipo, importo: pagamento.importo, descrizione: "Tavolo " + conto.tavolo, conto_id: conto.id,
    dati: JSON.stringify({ pagamento: pagamento }) };
}
// Abbinare di nuovo un lettore: non è un pagamento, ma viaggia nella stessa coda (tipo «abbina», il codice nella
// descrizione) perché è la centralina, che ha la chiave del servizio, a farlo. L'importo di un centesimo è solo
// perché la coda non accetta zero: non viene mandato a nessun lettore.
export function richiestaAbbinamento(l, codice) {
  if (!automatico(l)) throw new Error("Questo lettore non si abbina: l'importo si digita a mano.");
  const pulito = String(codice || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (pulito.length < 6 || pulito.length > 12) throw new Error("Scrivi il codice che compare sul lettore (lettere e numeri, di solito 8 o 9).");
  return { lettore_id: l.id, lettore: l.nome, tipo: "abbina", importo: 0.01, descrizione: pulito, conto_id: null, dati: "{}" };
}
// L'incasso veloce: un importo battuto sul tastierino e mandato al lettore senza aprire un tavolo. Serve finché la
// cassa nuova non è quella vera (il conto si fa altrove): nel registro resta scritto, ma FUORI dal totale di giornata.
// centesimi = ciò che si è battuto (4750 = 47,50 €).
export const VELOCE_MASSIMO = 5000;
export function richiestaVeloce(l, centesimi) {
  if (!automatico(l)) throw new Error("Su questo lettore l'importo si digita a mano.");
  const n = Math.round(Number(centesimi) || 0);
  if (n < 1) throw new Error("Scrivi l'importo.");
  if (n > VELOCE_MASSIMO * 100) throw new Error("Importo troppo alto: al massimo " + VELOCE_MASSIMO + " € per volta.");
  return { lettore_id: l.id, lettore: l.nome, tipo: l.tipo, importo: n / 100, descrizione: "Incasso veloce", conto_id: null, dati: JSON.stringify({ veloce: true }) };
}
export const veloce = (riga) => !!riga && !riga.conto_id && riga.tipo !== "abbina" && datiDi(riga).veloce === true;
// Ciò che va scritto nel registro quando il lettore dice «pagato».
export const datiVeloce = (riga) => ({ importo: Math.round(Number(riga.importo) * 100) / 100, lettore: riga.lettore || "", pagamento_id: riga.id });
// Gli incassi veloci che il lettore ha preso ma che nel registro non ci sono (la finestra è stata chiusa prima, o il
// tablet si è spento): vanno scritti. scritti = le identità delle righe di registro che ci sono già. Solo le ultime
// 24 ore: più indietro non si va a cercare.
export function velociDaRegistrare(coda, scritti, adesso) {
  const gia = scritti instanceof Set ? scritti : new Set(scritti || []), limite = (adesso || Date.now()) - 24 * 3600 * 1000;
  return (coda || []).filter((p) => veloce(p) && p.stato === "pagato" && !gia.has(p.id) && !(Date.parse(p.creato_il) < limite));
}
export const abbinamento = (riga) => !!riga && riga.tipo === "abbina";
export function datiDi(riga) { try { return JSON.parse((riga && riga.dati) || "{}") || {}; } catch (e) { return {}; } }
export const FINITO = ["pagato", "rifiutato", "errore"];
export const IN_PAROLE = { da_inviare: "Mando l'importo al lettore…", sul_lettore: "L'importo è sul lettore: avvicina o inserisci la carta",
  pagato: "Pagato", rifiutato: "Non pagato", errore: "Il lettore non ha risposto" };

// Le richieste di un conto che la cassa deve ancora chiudere:
//   inCorso     = sul lettore o in partenza (si aspetta)
//   daRegistrare = il lettore ha detto «pagato» ma nel registro il pagamento non c'è ancora (la cassa era stata
//                  chiusa, o il tablet si è spento a metà): i soldi sono stati presi, va scritto.
// registrati = le identità dei pagamenti-lettore già scritti nel registro per quel conto (conto.pagamentiLettore).
export function sospesi(coda, conto) {
  const sue = (coda || []).filter((p) => p.conto_id === conto.id), gia = new Set(conto.pagamentiLettore || []);
  return { inCorso: sue.filter((p) => p.stato === "da_inviare" || p.stato === "sul_lettore"),
    daRegistrare: sue.filter((p) => p.stato === "pagato" && !gia.has(p.id)) };
}

// ----- la ricevuta della carta -----
// Comandato dalla cassa, il Solo non mostra più al cliente il QR della ricevuta. La centralina, quando il pagamento
// è «pagato», scrive nell'esito «ricevuta=<indirizzo>»: l'indirizzo pubblico della ricevuta su SumUp. La cassa ne fa
// un QR da far inquadrare al cliente. Si accetta SOLO un indirizzo di SumUp: qualunque altra cosa non diventa un QR.
const RICEVUTA = /^ricevuta=(https:\/\/receipts(?:-ng)?\.sumup\.com\/[^\s"'<>]{1,260})$/;
export function ricevutaDi(riga) {
  const m = riga && riga.stato === "pagato" ? RICEVUTA.exec(String(riga.esito || "").trim()) : null;
  return m ? m[1] : "";
}
// Le ricevute delle carte passate per un conto, nell'ordine in cui sono state pagate.
export function ricevuteDelConto(coda, contoId) {
  return (coda || []).filter((p) => p && p.conto_id === contoId && ricevutaDi(p)).sort((a, b) => String(a.creato_il || "").localeCompare(String(b.creato_il || "")))
    .map((p) => ({ id: p.id, importo: Number(p.importo) || 0, indirizzo: ricevutaDi(p), il: p.aggiornato_il || p.creato_il || "", descrizione: p.descrizione || "", lettore: p.lettore || "" }));
}
// Le ultime ricevute (per ritrovarne una dopo che il tavolo è stato chiuso): le più recenti in cima, non più vecchie di «ore».
export function ricevuteRecenti(coda, adesso, ore) {
  const da = (Number(adesso) || Date.now()) - (Number(ore) || 18) * 3600000;
  return (coda || []).filter((p) => p && ricevutaDi(p) && Date.parse(p.creato_il || "") >= da).sort((a, b) => String(b.creato_il || "").localeCompare(String(a.creato_il || "")))
    .map((p) => ({ id: p.id, importo: Number(p.importo) || 0, indirizzo: ricevutaDi(p), il: p.aggiornato_il || p.creato_il || "", descrizione: p.descrizione || "", lettore: p.lettore || "" }));
}
