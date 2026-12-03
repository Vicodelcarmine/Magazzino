// Giornate: le chiusure della cassa nuova, e la giornata in corso. Solo da leggere: si aprono e si chiudono dalla cassa.
import { h, vuoto } from "../dom.js";
import { euro } from "../numeri.js";
import * as giornata from "../pos/giornata.js";

const quando = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("it-IT", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); };
const voce = (nome, valore, classe) => h("li", { class: "voce" }, h("span", {}, nome), h("strong", { class: classe || "" }, valore));

function cifre(r, k) {
  return [
    h("ul", { class: "voci" }, voce("Contanti", euro(r.incassi.contanti)), voce("Carta", euro(r.incassi.carta)),
      r.incassi.amici ? voce("Amici (offerto, non fiscale)", euro(r.incassi.amici)) : null,
      h("li", { class: "voce totale" }, h("span", {}, "Incasso · " + r.conti + (r.conti === 1 ? " conto" : " conti") + " · " + r.coperti + " coperti"), h("strong", {}, euro(r.totale)))),
    h("ul", { class: "voci" }, voce("Sconti dati", euro(r.sconti)), voce("Omaggi", euro(r.omaggi)),
      voce("Righe tolte dopo l'invio: " + r.tolte.quante, euro(r.tolte.valore), r.tolte.quante ? "rosso" : ""),
      voce("Conti annullati: " + r.annullati.quanti, euro(r.annullati.valore), r.annullati.quanti ? "rosso" : "")),
    h("ul", { class: "voci" }, voce("Nel cassetto all'apertura", euro(k.fondo)), voce("+ incassi in contanti", euro(k.contanti)),
      k.versamenti ? voce("+ soldi messi nel cassetto", euro(k.versamenti)) : null, k.prelievi ? voce("− soldi tolti dal cassetto", euro(k.prelievi)) : null,
      h("li", { class: "voce totale" }, h("span", {}, "Contanti che dovevano esserci"), h("strong", {}, euro(k.attesi))))];
}
const movimenti = (lista) => (lista && lista.length ? h("ul", { class: "lista" }, lista.map((m) => h("li", { class: "riga" },
  h("strong", {}, (m.verso === "versamento" ? "+ " : "− ") + euro(m.importo)), h("span", {}, m.motivo), h("span", { class: "nota" }, quando(m.il) + " · " + (m.da || "?"))))) : null);

export async function pagina(ctx) {
  if (!ctx.titolare) return vuoto("Le giornate di cassa le vede solo il titolare.");
  const eventi = await ctx.dati.eventiCassa();
  const g = giornata.inCorso(eventi), r = giornata.riepilogo(eventi, g.da, Date.now()), k = giornata.cassetto(g, r), aperti = giornata.tavoliAperti(eventi);
  const chiuse = giornata.chiuse(eventi);
  const scheda = (c) => {
    const torna = c.automatica ? null : Math.abs(Number(c.differenza) || 0) < 0.01;
    return h("details", { class: "tendina" },
      h("summary", {}, h("strong", {}, quando(c.il)), h("span", { class: "numero" }, euro(c.totale)),
        c.automatica ? h("span", { class: "bollo da_completare" }, "automatica: contanti non verificati")
          : h("span", { class: "bollo " + (torna ? "attivo" : "rifiutato") }, torna ? "contanti: tornano" : "contanti: " + (c.differenza > 0 ? "+" : "−") + euro(Math.abs(c.differenza)))),
      h("p", { class: "nota", style: "padding: 0 .8rem" }, (c.aperta_il ? "Aperta " + quando(c.aperta_il) + " da " + (c.aperta_da || "?") : "Mai aperta") + " · chiusa da " + (c.automatica ? "la cassa, da sola" : (c.da || "?"))
        + (c.automatica ? "" : " · contati " + euro(c.contati))),
      h("div", { style: "padding: 0 .8rem .8rem" }, cifre(c, c.cassetto || { fondo: 0, contanti: 0, versamenti: 0, prelievi: 0, attesi: 0 }), movimenti(c.movimenti)));
  };
  return h("section", {},
    h("div", { class: "testata" }, h("h2", {}, "Giornate di cassa")),
    h("p", { class: "nota" }, "Le aperture e le chiusure della cassa nuova. Qui si leggono soltanto: si aprono e si chiudono dalla cassa, col tasto «💰 Cassa»."),
    h("h3", {}, "In corso"),
    g.inizio ? h("div", { class: "scheda" },
      h("p", {}, h("strong", {}, g.apertura ? "Aperta " + quando(g.apertura.il) + " da " + (g.apertura.da || "?") : "Non aperta: la cassa sta lavorando senza apertura"),
        aperti.length ? h("span", { class: "nota" }, " · tavoli aperti: " + aperti.join(", ")) : null),
      cifre(r, k), movimenti(g.movimenti)) : vuoto("Dall'ultima chiusura non è successo niente."),
    h("h3", {}, "Chiuse"),
    chiuse.length ? chiuse.slice(0, 60).map(scheda) : vuoto("Ancora nessuna chiusura."));
}
