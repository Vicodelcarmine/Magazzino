// Fatture in PDF dei fornitori che non mandano l'XML (Biancalani, e chi verrà): una tabella con
// «Codice Descrizione U.M. Quantità Prezzo Un. Imp. Netto IVA», una riga per articolo.
// Il fornitore si riconosce dalla sua partita IVA scritta nel foglio (il nome spesso è solo un disegno).
// Funzioni pure: ricevono il testo già estratto dal PDF (vedi pdf.js) e restituiscono la stessa forma
// degli altri lettori (metro.js, xml.js), così rivedere, abbinare e caricare restano uguali.
import { toFloat } from "./metro.js";

// Chi sappiamo leggere. Per aggiungerne uno serve una sua fattura vera da guardare.
export const FORNITORI = [
  { nome: "Biancalani", partitaIva: "04004980480" },
];

const TOL = 0.05;
const soldi = (n) => Math.round(n * 100) / 100;
const NUM = "\\d{1,3}(?:\\.\\d{3})*,\\d+|\\d+,\\d+";
// «011105 FIORDILATTE … VASCHETTA kg.3 kg 15,000 5,57 83,55 04»
const RE_RIGA = new RegExp("^(\\d{4,8})\\s+(.+?)\\s+(kg|gr|g|lt|l|pz|nr|n|cf|ct|cr|bt|sc)\\.?\\s+(" + NUM + ")\\s+(" + NUM + ")\\s+(" + NUM + ")\\s+(\\d{1,2})$", "i");
const RE_INTESTAZIONE = /^Codice\s+Descrizione\s+U\.?M\.?\s+Quantit/i;
const RE_FINE = /^(Imponibile\s+Al\.?\s?IVA|TOTALE DOCUMENTO)/i;
const RE_DOCUMENTO = /(\d{1,3}\/\d{4,8})\s+(\d{2})\/(\d{2})\/(\d{4})/;

function misura(um) {
  const u = String(um || "").toUpperCase().replace(/\./g, "");
  if (u === "KG") return "kg";
  if (u === "LT" || u === "L") return "L";
  if (u === "PZ" || u === "NR" || u === "N") return "pz";
  return "";
}

// Di chi è questo PDF, fra i fornitori che sappiamo leggere? null se di nessuno.
export function fornitoreDi(testo) {
  const cifre = String(testo || "").replace(/[^0-9A-Za-z]+/g, " ");
  return FORNITORI.find((f) => new RegExp("(^|[^0-9])" + f.partitaIva + "([^0-9]|$)").test(cifre)) || null;
}

export function leggi(testo) {
  const chi = fornitoreDi(testo);
  const righeTesto = String(testo || "").split(/\r?\n/).map((r) => r.trim());
  const avvisi = [];
  const righe = [];
  let dentro = false, nonLette = 0;
  righeTesto.forEach((r) => {
    if (RE_INTESTAZIONE.test(r)) { dentro = true; return; }
    if (RE_FINE.test(r) || /^--- PAGINA/.test(r)) { dentro = false; return; }
    if (!dentro || !r) return;
    if (/^Lotto\b/i.test(r)) return; // lotto e scadenza della riga sopra
    const m = RE_RIGA.exec(r);
    if (!m) {
      // Una riga che comincia con un codice ma non si legge: meglio dirlo che perderla in silenzio.
      if (/^\d{4,8}\s+\S/.test(r)) {
        nonLette += 1;
        righe.push({ codice: r.split(/\s+/)[0], gtin: "", descrizione: r, udmFattura: "", iva: "", scontoFattura: 0, layout: "tabella",
          anomala: true, errore: "riga non letta: controllala sulla fattura", qtaFattura: null, prezzo: null, importo: null,
          importoNetto: null, udm: "", qta: null, pesoVariabile: false, valore: null });
      }
      return;
    }
    const q = toFloat(m[4]), prezzo = toFloat(m[5]), importo = toFloat(m[6]);
    const um = misura(m[3]);
    const base = { codice: m[1], gtin: "", descrizione: m[2].replace(/\s+/g, " "), udmFattura: m[3], iva: m[7], scontoFattura: 0, layout: "tabella" };
    if (!(q > 0) || importo == null) {
      righe.push(Object.assign(base, { anomala: true, errore: "riga senza quantità o senza importo", qtaFattura: null, prezzo: null,
        importo: null, importoNetto: null, udm: "", qta: null, pesoVariabile: false, valore: importo }));
      return;
    }
    // Quantità × prezzo deve dare l'importo (a meno di uno sconto in riga, che qui non si vede): altrimenti si avvisa.
    const torna = prezzo != null && Math.abs(soldi(q * prezzo) - importo) <= Math.max(TOL, importo * 0.005);
    if (!torna) avvisi.push("«" + base.descrizione + "»: quantità × prezzo non dà l'importo scritto (forse c'è uno sconto): vale l'importo.");
    righe.push(Object.assign(base, { anomala: false, errore: "", qtaFattura: q, prezzo: prezzo, importo: soldi(importo), importoNetto: soldi(importo),
      pesoVariabile: um === "kg", udm: um, qta: um ? q : null }));
  });

  // Numero e data: «00/0004878 02/12/2026».
  let numero = "", data = "";
  for (const r of righeTesto) {
    const m = RE_DOCUMENTO.exec(r);
    if (m) { numero = m[1]; data = m[4] + "-" + m[3] + "-" + m[2]; break; }
  }
  // Imponibile: la riga dei totali «129,53 Tot. 5,18»; se manca, la somma delle righe «imponibile aliquota imposta».
  let imponibile = null;
  for (const r of righeTesto) {
    const m = new RegExp("^(" + NUM + ")\\s+Tot\\.\\s+(" + NUM + ")").exec(r);
    if (m) imponibile = toFloat(m[1]);
  }
  if (imponibile == null) {
    let somma = 0, trovate = 0, sotto = false;
    righeTesto.forEach((r) => {
      if (/^Imponibile\s+Al\.?\s?IVA/i.test(r)) { sotto = true; return; }
      if (/^TOTALE DOCUMENTO/i.test(r)) { sotto = false; return; }
      const m = sotto ? new RegExp("^(" + NUM + ")\\s+(" + NUM + ")\\s+(" + NUM + ")$").exec(r) : null;
      if (m) { somma += toFloat(m[1]); trovate += 1; }
    });
    if (trovate) imponibile = soldi(somma);
  }

  const valide = righe.filter((r) => !r.anomala);
  const somma = soldi(valide.reduce((s, r) => s + r.importo, 0));
  const quadra = imponibile != null && valide.length > 0 && nonLette === 0 && Math.abs(somma - imponibile) <= TOL;
  if (!chi) avvisi.unshift("Non riconosco il fornitore di questo PDF.");
  if (!numero) avvisi.push("Non trovo numero e data del documento.");
  if (imponibile == null) avvisi.push("La fattura non riporta l'imponibile: non posso fare la riprova sulla somma delle righe.");
  if (!valide.length) avvisi.push("Non ho trovato righe di merce in questa fattura.");
  if (nonLette) avvisi.push(nonLette === 1 ? "Una riga non l'ho letta: controllala sulla fattura." : nonLette + " righe non le ho lette: controllale sulla fattura.");
  if (imponibile != null && valide.length && Math.abs(somma - imponibile) > TOL) {
    avvisi.push("La somma delle righe (" + somma + ") non torna con l'imponibile della fattura (" + imponibile + ").");
  }
  const ok = !!chi && valide.length > 0 && !!numero;
  return {
    ok: ok, errore: ok ? "" : avvisi[0], fornitore: chi ? chi.nome : "", partitaIva: chi ? chi.partitaIva : "",
    numero: numero, data: data, imponibile: imponibile, sommaRighe: somma, sconti: [], totaleSconti: 0, nettoRighe: somma,
    quadra: quadra, righe: righe, avvisi: avvisi,
  };
}
