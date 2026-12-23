// Il menu del giorno in cassa (Il Vicolo). Il titolare lo pubblica ogni mattina dal suo menu digitale: nell'archivio
// del menu finisce la scheda «giorno»: { giorni: [1..5], apre: "11:00", chiude: "15:00", data, nota,
// sezioni: [{ nome: "Primi", piatti: [{ nome, prezzo }] }] }  (giorni: 0 = domenica … 6 = sabato).
//
// In cassa quei piatti NON sono nel magazzino (cambiano ogni giorno e non hanno una ricetta): qui diventano piatti
// «di passaggio», con un codice che comincia per «giorno:». Si battono, escono in cucina, finiscono sul conto e sullo
// scontrino come gli altri, ma il magazzino non li scarica (vedi vendite.js). Si vedono SOLO nei giorni e nell'orario
// in cui il menu del giorno è acceso: la sera non compaiono.
import { indirizzoPulito, archivioDaFile, semplice, nomeSuPiattaforma } from "../menu.js";

export const REPARTO = "Menu del giorno";
export const PREFISSO = "giorno:";
export const delGiorno = (id) => String(id || "").indexOf(PREFISSO) === 0;

const minuti = (hm) => { const m = /^(\d{1,2})[:.](\d{2})$/.exec(String(hm || "").trim()); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

// Acceso adesso? Come fa il sito del menu: il giorno della settimana è fra quelli scelti e l'ora è fra «apre»
// (compresa) e «chiude» (esclusa). Senza piatti, o senza orari leggibili, è spento.
export function acceso(g, quando) {
  if (!g || !Array.isArray(g.sezioni) || !Array.isArray(g.giorni)) return false;
  if (g.attivo === false) return false;      // sulla piattaforma dei menu il menu del giorno si può spegnere del tutto
  const d = quando instanceof Date ? quando : new Date(quando || Date.now());
  const da = minuti(g.apre), a = minuti(g.chiude), ora = d.getHours() * 60 + d.getMinutes();
  if (da == null || a == null) return false;
  return g.giorni.map(Number).indexOf(d.getDay()) >= 0 && ora >= da && ora < a;
}

const prezzo = (v) => { const n = Number(String(v == null ? "" : v).replace(",", ".").replace(/[^0-9.]/g, "")); return Number.isFinite(n) && String(v == null ? "" : v).trim() !== "" ? n : null; };

// In quale categoria del ristorante va una sezione del menu del giorno: serve alla stampa (la comanda esce sulla
// stampante di quella categoria) e al reparto in cui il piatto compare, colorato, accanto a quelli di sempre.
// Prima il nome uguale («Primi» → «Primi»); le insalatone vanno coi contorni; se non c'è niente di simile resta
// il nome della sezione, e la cassa avvisa che quella riga non ha una stampante.
export function categoriaPer(sezione, categorie) {
  const tutte = (categorie || []).filter(Boolean), s = semplice(sezione);
  const uguale = tutte.find((c) => semplice(c) === s);
  if (uguale) return uguale;
  const radice = s.replace(/[aeiou]$/, "");
  const vicina = radice.length >= 4 ? tutte.find((c) => semplice(c).indexOf(radice) === 0 || s.indexOf(semplice(c).replace(/[aeiou]$/, "")) === 0) : null;
  if (vicina) return vicina;
  if (/insalat|contorn|verdur/.test(s)) { const c = tutte.find((x) => /contorn|insalat/.test(semplice(x))); if (c) return c; }
  if (/dolc|dessert/.test(s)) { const c = tutte.find((x) => /dolc|dessert/.test(semplice(x))); if (c) return c; }
  return String(sezione || "").trim() || REPARTO;
}

// I piatti del giorno come li vuole la cassa, nell'ordine in cui sono pubblicati. categorie = quelle dei piatti veri.
// Due piatti con lo stesso nome nella stessa sezione contano una volta; un piatto senza nome si salta.
export function piattiDelGiorno(g, categorie) {
  const out = [], visti = new Set();
  ((g && g.sezioni) || []).forEach((sez) => {
    const nomeSezione = String((sez && sez.nome) || "").replace(/\s+/g, " ").trim() || "Altro";
    const categoria = categoriaPer(nomeSezione, categorie);
    ((sez && sez.piatti) || []).forEach((p) => {
      const nome = String((p && p.nome) || "").replace(/\s+/g, " ").trim();
      const id = PREFISSO + semplice(nomeSezione) + "::" + semplice(nome);
      if (!nome || visti.has(id)) return;
      visti.add(id);
      out.push({ id: id, nome: nome, categoria: categoria, reparto_cassa: "", prezzo_listino: prezzo(p.prezzo), stato: "attivo",
        del_giorno: true, sezione: nomeSezione });
    });
  });
  return out;
}

// Le sezioni con i loro piatti, per il reparto «Menu del giorno»: un elenco solo, diviso come nel menu.
export function inSezioni(piatti) {
  const out = [];
  (piatti || []).forEach((p) => { let s = out.find((x) => x.nome === p.sezione); if (!s) { s = { nome: p.sezione, piatti: [] }; out.push(s); } s.piatti.push(p); });
  return out;
}

// ----- la lettura dall'archivio del menu -----
// La scheda pubblicata si rilegge al più ogni 3 minuti (il conto del tavolo deve restare svelto). Se il menu non
// risponde vale l'ultima letta oggi, anche da una copia sul dispositivo: senza rete il pranzo si batte lo stesso.
const OGNI = 3 * 60 * 1000;
let memo = { chi: "", quando: 0, dati: null };
const chiaveCopia = (chi) => "pos.giorno." + chi;

// leggiPiattaforma(nome) = dati.menuPubblicato: serve per i menu di menu.ai-io.it, che si leggono tramite l'archivio.
export async function leggiGiorno(indirizzo, prendi, adesso, leggiPiattaforma) {
  const base = indirizzoPulito(indirizzo), ora = adesso || Date.now();
  if (!base) return null;
  if (memo.chi === base && ora - memo.quando < OGNI) return memo.dati;
  const chiedi = prendi || ((u, o) => fetch(u, o));
  const suPiattaforma = nomeSuPiattaforma(indirizzo);
  try {
    if (suPiattaforma) {
      const r = typeof leggiPiattaforma === "function" ? await leggiPiattaforma(suPiattaforma) : null;
      if (!r || r.esito !== "ok" || !r.menu) throw new Error("menu " + ((r && r.esito) || "non letto"));
      const d = r.menu.giorno || null;
      memo = { chi: base, quando: ora, dati: d && Array.isArray(d.sezioni) ? d : null };
      try { localStorage.setItem(chiaveCopia(base), JSON.stringify({ quando: ora, dati: memo.dati })); } catch (e) { /* resta in memoria */ }
      return memo.dati;
    }
    const f = await chiedi(base + "assets/js/store.js", { cache: "no-store" });
    const arch = f.ok ? archivioDaFile(await f.text()) : null;
    if (!arch) throw new Error("archivio");
    const r = await chiedi(arch.url + "/rest/v1/menu_content?key=eq.giorno&select=data", { headers: { apikey: arch.chiave }, cache: "no-store" });
    if (!r.ok) throw new Error("http " + r.status);
    const righe = await r.json();
    const d = (righe[0] && righe[0].data) || null;
    memo = { chi: base, quando: ora, dati: d && Array.isArray(d.sezioni) ? d : null };
    try { localStorage.setItem(chiaveCopia(base), JSON.stringify({ quando: ora, dati: memo.dati })); } catch (e) { /* resta in memoria */ }
  } catch (e) {
    // Il menu non risponde: l'ultima scheda letta nelle ultime 18 ore. Si riprova fra un minuto, non a ogni tocco.
    let copia = null;
    try { copia = JSON.parse(localStorage.getItem(chiaveCopia(base)) || "null"); } catch (e2) { copia = null; }
    const buona = copia && ora - Number(copia.quando) < 18 * 3600 * 1000 ? copia.dati : (memo.chi === base ? memo.dati : null);
    memo = { chi: base, quando: ora - OGNI + 60000, dati: buona || null };
  }
  return memo.dati;
}
export function dimentica() { memo = { chi: "", quando: 0, dati: null }; }
