// Le aggiunte: piatti che si vendono sopra un altro piatto («Bufala +2 €»). Vedi 0021_varianti.sql.
// (Il «senza» e la baby non stanno qui: sono proprietà della singola vendita, e li conta motore.js.)

const chiave = (nome) => String(nome || "").trim().toLocaleLowerCase("it");
const vero = (x) => x === true || x === 1;

// Le categorie di vendita su cui un'aggiunta si può mettere. Elenco vuoto = su qualsiasi piatto.
export function aggiuntaPer(piatto) {
  let v = piatto && piatto.aggiunta_per;
  if (typeof v === "string") { if (!v.trim()) return []; try { v = JSON.parse(v); } catch (e) { return []; } }
  return Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim()) : [];
}

// Da scrivere nell'archivio: le categorie senza doppioni («Pizze» e «pizze» sono la stessa).
export function scriviAggiuntaPer(categorie) {
  const viste = new Map();
  (categorie || []).forEach((c) => { const t = String(c || "").trim(); if (t && !viste.has(chiave(t))) viste.set(chiave(t), t); });
  return viste.size ? JSON.stringify(Array.from(viste.values())) : "";
}

// Le aggiunte che si possono mettere su questo piatto: quelle attive che valgono per la sua categoria
// (o per tutte). Un'aggiunta non si mette su un'altra aggiunta.
export function aggiuntePer(piatto, piatti) {
  if (!piatto || vero(piatto.aggiunta)) return [];
  const mia = chiave(piatto.categoria);
  return (piatti || []).filter((a) => {
    if (!vero(a.aggiunta) || a.stato === "archiviato" || a.id === piatto.id) return false;
    const per = aggiuntaPer(a);
    return !per.length || per.some((c) => chiave(c) === mia);
  }).sort((a, b) => String(a.nome).localeCompare(String(b.nome), "it"));
}
