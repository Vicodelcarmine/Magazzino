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

// ----- la base del piatto: ciò che non si toglie e non si aggiunge -----
// L'impasto (la preparazione che nella baby resta intera) e tutto ciò di cui è fatto: farina, sale, olio…
// Non si possono togliere da una pizza, quindi in cassa non si mostrano nemmeno, né fra gli ingredienti
// da togliere né fra le aggiunte. Vale anche se uno di loro compare da solo nella distinta di un piatto.
//  righePrep: le righe APERTE delle ricette delle preparazioni.
export function baseDelPiatto(articoli, righePrep) {
  const base = new Set((articoli || []).filter((a) => vero(a.baby_intero)).map((a) => a.id));
  let cresciuta = true;
  while (cresciuta) {                       // un impasto può contenere un'altra preparazione (il lievito madre…)
    cresciuta = false;
    (righePrep || []).forEach((r) => {
      if (r.valida_al != null || !r.preparazione_id || !base.has(r.preparazione_id) || base.has(r.articolo_id)) return;
      base.add(r.articolo_id); cresciuta = true;
    });
  }
  return base;
}

// ----- le aggiunte dagli ingredienti -----
// «MOZZARELLA FIORDILATTE» → «Mozzarella fiordilatte»: il nome di magazzino reso leggibile per la cassa.
export function nomeLeggibile(nome) {
  const t = String(nome || "").trim().toLocaleLowerCase("it").replace(/\s+/g, " ");
  return t ? t.charAt(0).toLocaleUpperCase("it") + t.slice(1) : "";
}
// La dose più usata (a parità, la più piccola): quanto se ne mette di solito in un piatto di quella categoria.
function doseTipica(dosi) {
  const conta = new Map();
  dosi.forEach((q) => conta.set(q, (conta.get(q) || 0) + 1));
  return Array.from(conta.entries()).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
}
// Gli ingredienti usati nei piatti di una categoria, ognuno con la sua dose tipica: sono le aggiunte possibili
// («la lista di tutti gli ingredienti di tutte le pizze»). Fuori la base (l'impasto e ciò di cui è fatto:
// non si aggiunge e non si toglie). gia = c'è già un'aggiunta fatta con quell'ingrediente per quella categoria.
//  righe: le righe APERTE delle distinte dei piatti; righePrep: quelle delle preparazioni.
export function ingredientiDi(categoria, piatti, righe, articoli, righePrep) {
  const base = baseDelPiatto(articoli, righePrep);
  const mia = chiave(categoria);
  const perId = new Map((articoli || []).map((a) => [a.id, a]));
  const dellaCategoria = new Set((piatti || []).filter((p) => p.stato !== "archiviato" && !vero(p.aggiunta) && chiave(p.categoria) === mia).map((p) => p.id));
  const aggiunte = new Map((piatti || []).filter((p) => vero(p.aggiunta) && p.stato !== "archiviato"
    && (!aggiuntaPer(p).length || aggiuntaPer(p).some((c) => chiave(c) === mia))).map((p) => [p.id, p]));
  const usi = new Map(), fatte = new Map();
  (righe || []).forEach((r) => {
    if (r.valida_al != null || !r.piatto_id) return;
    if (aggiunte.has(r.piatto_id)) { fatte.set(r.articolo_id, aggiunte.get(r.piatto_id)); return; }
    if (!dellaCategoria.has(r.piatto_id)) return;
    const a = perId.get(r.articolo_id);
    if (!a || base.has(a.id)) return;
    if (!usi.has(a.id)) usi.set(a.id, { articolo: a, dosi: [], piatti: 0 });
    const u = usi.get(a.id);
    u.dosi.push(Number(r.quantita) || 0); u.piatti += 1;
  });
  return Array.from(usi.values()).map((u) => ({ articolo: u.articolo, nome: nomeLeggibile(u.articolo.nome), dose: doseTipica(u.dosi), piatti: u.piatti,
    gia: fatte.get(u.articolo.id) || null })).sort((x, y) => x.nome.localeCompare(y.nome, "it"));
}
