// Registratore fiscale: l'interruttore «scontrino dalla cassa nuova» e le ultime richieste mandate al registratore.
// Il collegamento vero (indirizzo, nome utente, password) sta solo nel file della centralina, nel locale.
import { h, vuoto } from "../dom.js";
import { euro } from "../numeri.js";
import * as fiscale from "../pos/fiscale.js";

const quando = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("it-IT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); };
let fattoOra = "";

export async function pagina(ctx, ridisegna) {
  if (!ctx.titolare) return vuoto("Solo il titolare decide dove si fa lo scontrino.");
  let coda = [];
  try { coda = await ctx.dati.fiscale(); } catch (e) { coda = []; }
  const messaggio = fattoOra; fattoOra = "";
  const acceso = fiscale.acceso(ctx.ristorante);
  const errore = h("p", { class: "errore", role: "alert" });
  const cambia = async (ev, nuovo) => {
    ev.currentTarget.disabled = true;
    try { const r = await ctx.dati.salvaScontrinoCassa(nuovo); ctx.ristorante.scontrino_dal = r.scontrino_dal;
      fattoOra = nuovo ? "Acceso: da adesso la cassa nuova fa lo scontrino sul registratore." : "Spento: lo scontrino si fa di nuovo sulla cassa di prima."; ridisegna(); }
    catch (e) { errore.textContent = e.message || "Non salvato."; ev.currentTarget.disabled = false; }
  };
  const ultime = coda.slice().sort((a, b) => String(b.creato_il).localeCompare(String(a.creato_il))).slice(0, 25);
  const NOMI = { scontrino: "Scontrino", annullo: "Annullo", chiusura: "Chiusura fiscale" };
  const BOLLI = { da_inviare: ["in partenza", "da_completare"], in_corso: ["in corso", "da_completare"], emesso: ["fatto", "attivo"], rifiutato: ["rifiutato", "rifiutato"], errore: ["errore", "rifiutato"] };
  return h("section", {},
    h("div", { class: "testata" }, h("h2", {}, "Registratore fiscale")),
    messaggio ? h("p", { class: "nota" }, "✓ " + messaggio) : null,
    h("div", { class: "scheda" },
      h("h3", {}, "Scontrino dalla cassa nuova"),
      h("p", {}, acceso ? h("strong", {}, "Acceso dal " + quando(ctx.ristorante.scontrino_dal) + ".") : h("strong", {}, "Spento.")),
      h("p", { class: "nota" }, acceso
        ? "Chiuso un conto, la cassa nuova chiede di fare lo scontrino sul registratore. I conti incassati prima dell'accensione non c'entrano."
        : "La cassa nuova non chiede niente al registratore: lo scontrino si fa ancora sulla cassa di prima."),
      h("p", { class: "nota avviso" }, "Ogni scontrino che esce dal registratore è un corrispettivo vero. Accendi solo quando sei pronto a battere i conti da qui, e non battere lo stesso conto anche sulla cassa di prima."),
      errore,
      h("div", { class: "azioni" }, acceso
        ? h("button", { type: "button", class: "pericolo", onclick: (ev) => cambia(ev, false) }, "Spegni")
        : h("button", { type: "button", class: "primario", onclick: (ev) => cambia(ev, true) }, "Accendi da adesso"))),
    h("h3", {}, "Come arriva al registratore"),
    h("p", { class: "nota" }, "Lo scontrino lo manda la centralina, il programma acceso nel locale che fa anche stampare. Indirizzo, nome utente e password del registratore stanno solo nel suo file, mai qui e mai nei tablet. Nel file c'è anche una sicura («acceso»): finché non è accesa lì, dal registratore non esce niente e la cassa lo dice."),
    ultime.length ? [h("h3", {}, "Ultime richieste al registratore"), h("ul", { class: "lista" }, ultime.map((f) => h("li", { class: "riga" + (f.stato === "errore" || f.stato === "rifiutato" ? " allarme" : "") },
      h("strong", {}, (NOMI[f.tipo] || f.tipo) + (fiscale.numero(f) ? " n. " + fiscale.numero(f) : "")), Number(f.importo) > 0 ? h("span", {}, euro(f.importo)) : null,
      h("span", { class: "bollo " + (BOLLI[f.stato] || ["", ""])[1] }, (BOLLI[f.stato] || [f.stato])[0]),
      h("span", { class: "numero" }, quando(f.creato_il)), f.esito ? h("span", { class: "nota" }, f.esito) : null)))] : vuoto("Ancora nessuna richiesta al registratore."));
}
