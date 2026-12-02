// Aggiunte dagli ingredienti: crea in un colpo le aggiunte di una categoria («tutti gli ingredienti di tutte
// le pizze»), ognuna con la dose che di solito se ne mette e un prezzo. Poi si ritoccano una per una.
import { h, vuoto, campo, scelta } from "../dom.js";
import { euro, parseNumero, qta } from "../numeri.js";
import { comoda } from "../unita.js";
import { categorie } from "../codici.js";
import { ingredientiDi } from "../varianti.js";

const vero = (x) => x === true || x === 1;
let categoriaScelta = "";
let fattoOra = "";

export async function pagina(ctx, ridisegna) {
  if (!ctx.titolare) return vuoto("Solo il titolare crea le aggiunte.");
  const [piatti, articoli, righe, righePrep] = await Promise.all([ctx.dati.piatti(), ctx.dati.articoli(), ctx.dati.righeRicette(), ctx.dati.righePreparazioni()]);
  const cat = categorie(piatti.filter((p) => p.stato !== "archiviato" && !vero(p.aggiunta)));
  if (!cat.length) return vuoto("Prima servono dei piatti con la loro distinta base.");
  if (cat.indexOf(categoriaScelta) < 0) categoriaScelta = cat.find((c) => /pizz/i.test(c)) || cat[0];
  const voci = ingredientiDi(categoriaScelta, piatti, righe, articoli, righePrep);
  const nuove = voci.filter((v) => !v.gia);
  const messaggio = fattoOra; fattoOra = "";
  const errore = h("p", { class: "errore", role: "alert" });
  const lavoro = h("p", { class: "nota avviso", role: "status" });
  const prezzoDiTutte = h("input", { type: "text", inputmode: "decimal", placeholder: "2", autocomplete: "off", "aria-label": "Prezzo di ogni aggiunta" });
  const quanto = (v) => { const c = comoda(v.dose, v.articolo.udm); return qta(c.valore) + " " + c.unita; };
  const sceltaCat = scelta("categoria", cat.map((c) => [c, c]), categoriaScelta);
  sceltaCat.addEventListener("change", () => { categoriaScelta = sceltaCat.value; ridisegna(); });
  const spunte = new Map();
  const riga = (v) => {
    const s = h("input", { type: "checkbox", checked: true, "aria-label": "Crea " + v.nome });
    const p = h("input", { type: "text", inputmode: "decimal", placeholder: "prezzo", autocomplete: "off", class: "corto", "aria-label": "Prezzo di " + v.nome });
    spunte.set(v, { s: s, p: p });
    return h("li", { class: "riga" }, h("label", { class: "spunta" }, s, " ", h("strong", {}, v.nome)),
      h("span", { class: "nota" }, quanto(v) + " · in " + v.piatti + (v.piatti === 1 ? " piatto" : " piatti")), h("span", { class: "dose" }, p, "€"));
  };
  let occupato = false;
  async function crea() {
    if (occupato) return;
    errore.textContent = "";
    const comune = parseNumero(prezzoDiTutte.value);
    const daFare = [];
    for (const v of nuove) {
      const x = spunte.get(v);
      if (!x.s.checked) continue;
      const suo = String(x.p.value).trim() ? parseNumero(x.p.value) : comune;
      if (!(suo > 0)) { errore.textContent = "Manca il prezzo di «" + v.nome + "»: scrivilo accanto, oppure scrivi in alto il prezzo che vale per tutte."; return; }
      daFare.push({ v: v, prezzo: suo });
    }
    if (!daFare.length) { errore.textContent = "Non hai spuntato niente."; return; }
    occupato = true;
    try {
      let n = 0;
      for (const d of daFare) {
        const p = await ctx.dati.salvaPiatto({ nome: d.v.nome, categoria: "Aggiunte", prezzo_listino: d.prezzo, aggiunta: true, aggiunta_per: [categoriaScelta] });
        const r = await ctx.dati.aggiungiRiga({ piatto_id: p.id }, { articolo_id: d.v.articolo.id, quantita: d.v.dose }, []);
        await ctx.dati.allineaStato(p, [r]);
        n += 1; lavoro.textContent = n + " di " + daFare.length + "…";
      }
      fattoOra = n + (n === 1 ? " aggiunta creata" : " aggiunte create") + " per «" + categoriaScelta + "». Le trovi in Menu, nel reparto Aggiunte.";
      ridisegna();
    } catch (e) { lavoro.textContent = ""; errore.textContent = e.message || "Non riuscito."; occupato = false; }
  }
  const lista = h("ul", { class: "lista" }, nuove.map(riga));
  return h("section", { class: "tipo-piatto" },
    h("div", { class: "testata" }, h("h2", {}, "Aggiunte dagli ingredienti")),
    h("p", { class: "nota" }, "Scegli una categoria: qui sotto compaiono tutti gli ingredienti usati nei suoi piatti. Ognuno diventa un'aggiunta che in cassa si può mettere sopra quei piatti, con la dose che di solito se ne usa. Prezzo e dose si cambiano poi dalla scheda di ogni aggiunta."),
    messaggio ? h("p", { class: "nota" }, "✓ " + messaggio) : null,
    campo("Categoria", sceltaCat),
    nuove.length ? [
      campo("Prezzo di ogni aggiunta (€)", prezzoDiTutte, "Vale per tutte quelle a cui non scrivi un prezzo suo qui sotto."),
      h("h3", {}, "Da creare (" + nuove.length + ")"), lista, lavoro, errore,
      h("div", { class: "azioni" }, h("button", { type: "button", class: "primario", onclick: crea }, "Crea le aggiunte spuntate"))]
      : h("p", { class: "nota" }, voci.length ? "✓ Ogni ingrediente di questa categoria ha già la sua aggiunta." : "I piatti di questa categoria non hanno ancora una distinta base."),
    voci.some((v) => v.gia) ? [h("h3", {}, "Ci sono già"), h("ul", { class: "lista" }, voci.filter((v) => v.gia).map((v) =>
      h("li", {}, h("a", { class: "riga tipo-piatto", href: "#/piatti/" + v.gia.id }, h("strong", {}, v.gia.nome),
        h("span", { class: "nota" }, v.gia.prezzo_listino != null ? "+" + euro(v.gia.prezzo_listino) : "senza prezzo")))))] : null);
}
