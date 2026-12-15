// Incasso al cruscotto: il titolare collega la cassa nuova alla «dashboard da computer» del menu, sceglie da che
// sera partire, e vede sera per sera cosa è stato mandato. I conti li fa pos/cruscotto.js; a mandare è l'archivio
// (0042), che tiene la chiave: da qui la chiave si scrive e basta, non si rilegge più.
import { h, vuoto } from "../dom.js";
import { euro } from "../numeri.js";
import * as cruscotto from "../pos/cruscotto.js";

const giorno = (sera) => { const d = new Date(sera + "T12:00:00"); return Number.isNaN(d.getTime()) ? sera : d.toLocaleDateString("it-IT", { weekday: "short", day: "2-digit", month: "2-digit" }); };
const quando = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("it-IT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); };
let fattoOra = "";

// Manda le sere pronte. Restituisce una frase su com'è andata.
export async function mandaTutto(ctx, eventi, dal) {
  const sere = cruscotto.daMandare(eventi, Date.now(), dal);
  let mandate = 0, guasto = "";
  for (const s of sere) {
    const r = await ctx.dati.mandaAlCruscotto(s);
    if (r && r.esito === "ok") mandate += 1;
    else if (r && r.esito !== "gia" && r.esito !== "prima") { guasto = giorno(s.sera) + ": " + cruscotto.esitoInParole(r); break; }
  }
  if (guasto) return "Non riuscito — " + guasto + ".";
  return mandate ? (mandate === 1 ? "Mandata una sera." : "Mandate " + mandate + " sere.") : "";
}

export async function pagina(ctx, ridisegna) {
  if (!ctx.titolare) return vuoto("Il collegamento al cruscotto lo vede solo il titolare.");
  let stato = null, guasto = "";
  try { stato = await ctx.dati.cruscottoStato(); } catch (e) { guasto = e.tipo === "rete" ? "Serve Internet per vedere il collegamento." : "L'archivio non ha ancora questa funzione (va eseguito il testo 0042 in Supabase). " + (e.message || ""); }
  if (!stato) return h("section", {}, h("div", { class: "testata" }, h("h2", {}, "Incasso al cruscotto")), h("p", { class: "nota avviso" }, guasto));
  const eventi = await ctx.dati.eventiCassa();
  let messaggio = fattoOra; fattoOra = "";
  // a pagina aperta le sere pronte partono da sole: così una sera saltata si recupera guardando qui
  if (stato.collegato && !messaggio) {
    try { const m = await mandaTutto(ctx, eventi, stato.dal); if (m) { messaggio = m; stato = await ctx.dati.cruscottoStato(); } } catch (e) { messaggio = "Non sono riuscito a mandare: " + (e.message || "errore") + "."; }
  }
  const mandate = new Map((stato.sere || []).map((s) => [String(s.sera).slice(0, 10), s]));
  const sere = cruscotto.sere(eventi, Date.now()).slice(0, 21);
  const errore = h("p", { class: "errore", role: "alert" });
  const chiave = h("input", { type: "password", autocomplete: "off", placeholder: stato.collegato ? "lascia vuoto per tenere quella che c'è" : "incolla qui la chiave" });
  const dal = h("input", { type: "date", value: stato.dal || cruscotto.seraDi(Date.now()) });
  const salva = async (ev) => {
    errore.textContent = "";
    if (!stato.collegato && !chiave.value.trim()) { errore.textContent = "Incolla la chiave creata dal cruscotto."; return; }
    if (!dal.value) { errore.textContent = "Scegli la prima sera da mandare."; return; }
    ev.currentTarget.disabled = true;
    try { await ctx.dati.cruscottoCollega(chiave.value.trim(), dal.value); fattoOra = ""; ridisegna(); }
    catch (e) { errore.textContent = e.message || "Non salvato."; ev.currentTarget.disabled = false; }
  };
  const stacca = async (ev) => {
    ev.currentTarget.disabled = true;
    try { await ctx.dati.cruscottoStacca(); fattoOra = "Staccato: la cassa nuova non manda più l'incasso al cruscotto."; ridisegna(); }
    catch (e) { errore.textContent = e.message || "Non salvato."; ev.currentTarget.disabled = false; }
  };
  const bollo = (s) => {
    const m = mandate.get(s.sera);
    if (stato.dal && s.sera < stato.dal) return h("span", { class: "bollo" }, "prima della partenza");
    if (!s.pronta) return h("span", { class: "bollo da_completare" }, "sera non finita");
    if (m && m.esito === "ok" && Math.abs(Number(m.incasso) - s.incasso) < 0.005) return h("span", { class: "bollo attivo" }, "mandata " + quando(m.provata_il));
    if (m && m.esito !== "ok") return h("span", { class: "bollo rifiutato" }, m.esito);
    return h("span", { class: "bollo da_completare" }, stato.collegato ? "da mandare" : "non collegato");
  };
  return h("section", {},
    h("div", { class: "testata" }, h("h2", {}, "Incasso al cruscotto")),
    h("p", { class: "nota" }, "L'incasso di ogni sera va da solo alla dashboard del menu, al posto del foglio su Drive della cassa di prima. Una sera va fino alle 6 del mattino; parte quando la giornata è chiusa. I conti offerti contano nell'incasso (come contanti) e restano in evidenza."),
    messaggio ? h("p", { class: "nota" }, (/^Non/.test(messaggio) ? "⚠ " : "✓ ") + messaggio) : null,
    h("div", { class: "scheda" },
      h("h3", {}, "Collegamento"),
      h("p", {}, h("strong", {}, stato.collegato ? "Collegato: si mandano le sere dal " + giorno(stato.dal) + " in poi." : "Non collegato.")),
      stato.collegato ? null : h("p", { class: "nota" }, "La chiave si crea dalla dashboard da computer: Incassi → Collega il gestionale → Crea la chiave. Si vede una volta sola: copiala e incollala qui sotto. Da quel momento la chiave di prima (quella del programma di Google) smette di valere."),
      h("label", {}, "Chiave del cruscotto", chiave),
      h("label", {}, "Prima sera da mandare", dal),
      h("p", { class: "nota" }, "Le sere prima di questa data restano come le ha mandate la cassa di prima: la cassa nuova non le tocca."),
      errore,
      h("div", { class: "azioni" },
        h("button", { type: "button", class: "primario", onclick: salva }, stato.collegato ? "Salva" : "Collega"),
        stato.collegato ? h("button", { type: "button", class: "pericolo", onclick: stacca }, "Stacca") : null)),
    h("h3", {}, "Le ultime sere della cassa nuova"),
    sere.length ? h("ul", { class: "lista" }, sere.map((s) => h("li", { class: "riga" },
      h("strong", {}, giorno(s.sera)), h("span", { class: "numero" }, euro(s.incasso)),
      h("span", { class: "nota" }, s.conti + (s.conti === 1 ? " conto · " : " conti · ") + s.coperti + " coperti"),
      s.dettaglio.offerto > 0 ? h("span", { class: "bollo offerto" }, "🤝 di cui offerto " + euro(s.dettaglio.offerto)) : null, bollo(s))))
      : vuoto("La cassa nuova non ha ancora incassi."));
}
