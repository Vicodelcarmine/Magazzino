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
