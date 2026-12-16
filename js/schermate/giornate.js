// Giornate: le chiusure della cassa nuova, e la giornata in corso. Solo da leggere: si aprono e si chiudono dalla cassa.
import { h, vuoto } from "../dom.js";
import { euro } from "../numeri.js";
import * as giornata from "../pos/giornata.js";

const quando = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("it-IT", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); };
const voce = (nome, valore, classe) => h("li", { class: "voce" }, h("span", {}, nome), h("strong", { class: classe || "" }, valore));

function cifre(r, k) {
  return [
    h("ul", { class: "voci" }, voce("Contanti", euro(r.incassi.contanti)),
      // l'offerto dal titolare sta dentro i contanti: qui si vede quanta parte è
      r.offerto ? h("li", { class: "voce offerto" }, h("span", {}, "   🤝 di cui offerto (senza scontrino)"), h("strong", {}, euro(r.offerto))) : null,
      voce("Carta", euro(r.incassi.carta)),
      Object.keys(r.perLettore || {}).filter((l) => l !== "non indicato").length ? Object.keys(r.perLettore).sort().map((l) => h("li", { class: "voce" }, h("span", { class: "nota" }, "   di cui sul lettore " + l), h("span", { class: "nota" }, euro(r.perLettore[l])))) : null,
      r.incassi.thefork ? voce("TheFork Pay", euro(r.incassi.thefork)) : null,
      r.incassi.delivery ? voce("Delivery (senza scontrino, fuori dal cassetto)", euro(r.incassi.delivery)) : null,
      r.incassi.amici ? voce("Offerto (allora fuori dai contanti)", euro(r.incassi.amici)) : null,
      r.arrotondamenti ? h("li", { class: "voce" }, h("span", { class: "nota" }, "   di cui arrotondamenti dei contanti"), h("span", { class: "nota" }, (r.arrotondamenti > 0 ? "+" : "−") + euro(Math.abs(r.arrotondamenti)))) : null,
      h("li", { class: "voce totale" }, h("span", {}, "Incasso · " + r.conti + (r.conti === 1 ? " conto" : " conti") + " · " + r.coperti + " coperti"), h("strong", {}, euro(r.totale))),
      r.veloci && r.veloci.quanti ? h("li", { class: "voce" }, h("span", { class: "nota" }, "Incassi veloci senza tavolo: " + r.veloci.quanti + " (carta, fuori dal totale)"), h("span", { class: "nota" }, euro(r.veloci.valore))) : null),
    h("ul", { class: "voci" }, voce("Sconti dati", euro(r.sconti)), voce("Omaggi", euro(r.omaggi)),
      voce("Righe tolte dopo l'invio: " + r.tolte.quante, euro(r.tolte.valore), r.tolte.quante ? "rosso" : ""),
      voce("Conti annullati: " + r.annullati.quanti, euro(r.annullati.valore), r.annullati.quanti ? "rosso" : "")),
    h("ul", { class: "voci" }, voce("Nel cassetto all'apertura", euro(k.fondo)), voce("+ incassi in contanti", euro(k.contanti)),
      k.versamenti ? voce("+ soldi messi nel cassetto", euro(k.versamenti)) : null, k.prelievi ? voce("− soldi tolti dal cassetto", euro(k.prelievi)) : null,
      h("li", { class: "voce totale" }, h("span", {}, "Contanti che dovevano esserci"), h("strong", {}, euro(k.attesi))))];
}
const movimenti = (lista) => (lista && lista.length ? h("ul", { class: "lista" }, lista.map((m) => h("li", { class: "riga" },
  h("strong", {}, (m.verso === "versamento" ? "+ " : "− ") + euro(m.importo)), h("span", {}, m.motivo), h("span", { class: "nota" }, quando(m.il) + " · " + (m.da || "?"))))) : null);

// Chi ha fatto cosa in una giornata: una riga per persona, col dettaglio delle cose da guardare.
function persone(lista) {
  if (!lista.length) return null;
  const v = (nome, valore) => h("li", { class: "voce" }, h("span", {}, nome), h("strong", {}, valore));
  return [h("h4", { style: "margin: .8rem 0 .3rem" }, "Chi ha fatto cosa"), lista.map((p) => h("details", { class: "tendina" },
    h("summary", {}, h("strong", {}, p.nome), h("span", { class: "nota" }, p.incassi.quanti + (p.incassi.quanti === 1 ? " incasso · " : " incassi · ") + euro(p.incassi.valore)),
      p.fatti.length ? h("span", { class: "bollo rifiutato" }, p.fatti.length + (p.fatti.length === 1 ? " cosa da guardare" : " cose da guardare")) : h("span", { class: "bollo attivo" }, "niente da segnalare")),
    h("ul", { class: "voci" },
      p.tolte.quante ? v("Righe tolte dopo l'invio: " + p.tolte.quante, euro(p.tolte.valore)) : null,
      p.annullati.quanti ? v("Conti annullati: " + p.annullati.quanti, euro(p.annullati.valore)) : null,
      p.incassiAnnullati.quanti ? v("Incassi annullati: " + p.incassiAnnullati.quanti, euro(p.incassiAnnullati.valore)) : null,
      p.omaggi.quanti ? v("Omaggi: " + p.omaggi.quanti, euro(p.omaggi.valore)) : null,
      p.scontiAMano ? v("Sconti a mano", String(p.scontiAMano)) : null,
      p.piattiAMano ? v("Piatti scontati o no a mano", String(p.piattiAMano)) : null,
      p.copertiTolti ? v("Coperti tolti", String(p.copertiTolti)) : null,
      p.prenotazioniTolte ? v("Prenotazioni tolte dal tavolo", String(p.prenotazioniTolte)) : null,
      p.prelievi.quanti ? v("Soldi tolti dal cassetto: " + p.prelievi.quanti, euro(p.prelievi.valore)) : null,
      p.autorizzazioni ? v("Ha autorizzato altri col suo codice", p.autorizzazioni + (p.autorizzazioni === 1 ? " volta" : " volte")) : null),
    p.fatti.length ? h("ul", { class: "lista" }, p.fatti.map((x) => h("li", { class: "riga" }, h("span", {}, x.testo), h("span", { class: "nota" }, quando(x.il) + (x.autorizzato ? " · autorizzato da " + x.autorizzato : ""))))) : null))];
}

export async function pagina(ctx) {
  if (!ctx.titolare) return vuoto("Le giornate di cassa le vede solo il titolare.");
  const eventi = await ctx.dati.eventiCassa();
  const nomi = new Map((await ctx.dati.personale()).map((p) => [p.id, p.nome]));
  const periodi = new Map(giornata.periodi(eventi).map((p) => [p.id, p]));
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
      h("div", { style: "padding: 0 .8rem .8rem" }, cifre(c, c.cassetto || { fondo: 0, contanti: 0, versamenti: 0, prelievi: 0, attesi: 0 }), movimenti(c.movimenti),
        c.incassiAnnullati && c.incassiAnnullati.quanti ? h("p", { class: "nota avviso" }, "Incassi annullati: " + c.incassiAnnullati.quanti + " (" + euro(c.incassiAnnullati.valore) + ").") : null,
        periodi.has(c.id) ? persone(giornata.perPersona(eventi, periodi.get(c.id).da, periodi.get(c.id).a, nomi)) : null));
  };
  return h("section", {},
    h("div", { class: "testata" }, h("h2", {}, "Giornate di cassa")),
    h("p", { class: "nota" }, "Le aperture e le chiusure della cassa nuova. Qui si leggono soltanto: si aprono e si chiudono dalla cassa, col tasto «💰 Cassa»."),
    h("h3", {}, "In corso"),
    g.inizio ? h("div", { class: "scheda" },
      h("p", {}, h("strong", {}, g.apertura ? "Aperta " + quando(g.apertura.il) + " da " + (g.apertura.da || "?") : "Non aperta: la cassa sta lavorando senza apertura"),
        aperti.length ? h("span", { class: "nota" }, " · tavoli aperti: " + aperti.join(", ")) : null),
      cifre(r, k), movimenti(g.movimenti), persone(giornata.perPersona(eventi, g.da, Date.now(), nomi))) : vuoto("Dall'ultima chiusura non è successo niente."),
    h("h3", {}, "Chiuse"),
    chiuse.length ? chiuse.slice(0, 60).map(scheda) : vuoto("Ancora nessuna chiusura."));
}
