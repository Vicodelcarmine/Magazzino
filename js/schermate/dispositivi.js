// Dispositivi: i tablet e i telefoni del ristorante collegati alla cassa. Ognuno ha un accesso suo, che vale
// solo per la cassa; qui il titolare li collega, li rinomina e li spegne (vedi 0027_dispositivi.sql).
import { h, vuoto, modulo, campo, conConferma } from "../dom.js";
import { immagineQR } from "../qr.js";

const acceso = (x) => x !== false && x !== 0;
const quando = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "mai" : d.toLocaleString("it-IT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); };
const oraDi = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }); };
let fattoOra = "";
let appena = null;   // { nome, codice }: il codice si vede una volta sola, subito dopo averlo creato

// L'indirizzo che il QR fa aprire: la cassa, con il codice in coda dopo il «#». Quel pezzo il browser non lo
// spedisce a nessun server, e la cassa lo cancella dall'indirizzo appena l'ha letto.
export function indirizzoCollega(paginaDiAdesso, codice) {
  const u = new URL("pos.html", paginaDiAdesso);
  u.search = "";
  u.hash = "collega=" + codice;
  return u.href;
}

// Cosa dire di un dispositivo: [frase, classe del bollo].
export function statoDi(d, adesso) {
  if (!acceso(d.attivo)) return ["spento", ""];
  if (d.collegato_il) return ["collegato", "attivo"];
  if (d.codice_scade && Date.parse(d.codice_scade) > adesso) return ["in attesa del codice", "da_completare"];
  return ["mai collegato", ""];
}
// Un dispositivo preparato e mai collegato, col codice ormai scaduto, non serve a niente: non si mostra.
export const daMostrare = (d, adesso) => !!d.collegato_il || (acceso(d.attivo) && d.codice_scade && Date.parse(d.codice_scade) > adesso);

export async function pagina(ctx, ridisegna) {
  if (!ctx.titolare) return vuoto("Solo il titolare collega i dispositivi.");
  const adesso = Date.now();
  const tutti = (await ctx.dati.dispositivi()).filter((d) => daMostrare(d, adesso));
  const messaggio = fattoOra; fattoOra = "";
  const nuovo = appena; appena = null;
  const errore = h("p", { class: "errore", role: "alert" });
  const fai = async (azione, detto) => { errore.textContent = ""; try { await azione(); fattoOra = detto; ridisegna(); } catch (e) { errore.textContent = e.message || "Non riuscito."; } };

  const scheda = (d) => {
    const [frase, classe] = statoDi(d, adesso);
    return h("details", { class: "tendina" + (acceso(d.attivo) ? "" : " spento") },
      h("summary", {}, h("strong", {}, d.nome), h("span", { class: "bollo " + classe }, frase),
        d.collegato_il ? h("span", { class: "nota" }, "visto l'ultima volta: " + quando(d.ultimo_uso)) : null),
      h("ul", { class: "voci" },
        h("li", { class: "voce" }, h("span", {}, "Collegato"), h("strong", {}, d.collegato_il ? "il " + quando(d.collegato_il) : "non ancora")),
        !d.collegato_il && d.codice_scade ? h("li", { class: "voce" }, h("span", {}, "Il codice vale fino alle"), h("strong", {}, oraDi(d.codice_scade))) : null),
      modulo([campo("Nome", h("input", { name: "nome", value: d.nome, required: true, autocomplete: "off" }))], "Cambia il nome",
        (m) => fai(() => ctx.dati.cambiaDispositivo(d.id, { nome: m.nome }), "Nome cambiato.")),
      h("div", { class: "azioni", style: "padding: 0 .8rem .8rem" }, acceso(d.attivo)
        ? conConferma("Spegni questo dispositivo", "Sì, spegnilo: non entrerà più in cassa", () => fai(() => ctx.dati.cambiaDispositivo(d.id, { attivo: false }), d.nome + ": spento. Da adesso non entra più in cassa."), "pericolo")
        : conConferma("Riaccendi", "Sì, riaccendilo", () => fai(() => ctx.dati.cambiaDispositivo(d.id, { attivo: true }), d.nome + ": riacceso.")),
        // Eliminare toglie il dispositivo dall'elenco per sempre (spegnerlo lo lascia lì, pronto a essere riacceso).
        conConferma("🗑 Elimina definitivamente", "Sì, elimina «" + d.nome + "»: non si torna indietro",
          () => fai(async () => { if ((await ctx.dati.eliminaDispositivo(d.id)) === false) throw new Error("Questo dispositivo non c'è più: era già stato eliminato."); },
            d.nome + ": eliminato. Se serve ancora, va collegato di nuovo con un codice nuovo."), "pericolo")));
  };

  return h("section", {},
    h("div", { class: "testata" }, h("h2", {}, "Dispositivi")),
    h("p", { class: "nota" }, "I tablet e i telefoni del ristorante che fanno da cassa. Ognuno ha un accesso suo, che vale solo per la cassa: vede piatti, tavoli e comande, non il magazzino, i fornitori o i prezzi d'acquisto. Se uno si perde, lo spegni da qui."),
    messaggio ? h("p", { class: "nota" }, "✓ " + messaggio) : null, errore,
    nuovo ? h("div", { class: "scheda" },
      h("p", {}, h("strong", {}, "Codice per «" + nuovo.nome + "». Si vede solo adesso e vale dieci minuti.")),
      h("p", {}, "Inquadra questo riquadro con la fotocamera del dispositivo: la cassa si apre e si collega da sola."),
      h("img", { class: "qr", alt: "Codice QR per collegare " + nuovo.nome, src: immagineQR(indirizzoCollega(location.href, nuovo.codice)) }),
      h("p", { class: "nota" }, "Oppure, senza fotocamera: sul dispositivo apri la cassa e scrivi queste otto cifre."),
      h("span", { class: "codice-grande" }, nuovo.codice.slice(0, 4) + " " + nuovo.codice.slice(4)),
      h("p", { class: "nota" }, "Da quel momento il dispositivo resta collegato finché non lo spegni tu. Non fotografare e non mandare in giro questo riquadro: chi lo inquadra entro dieci minuti si collega al posto tuo.")) : null,
    tutti.length ? tutti.map(scheda) : vuoto("Ancora nessun dispositivo collegato."),
    h("details", Object.assign({ class: "tasto-scheda" }, tutti.length || nuovo ? {} : { open: "" }),
      h("summary", {}, "＋ Collega un dispositivo"),
      modulo([campo("Che dispositivo è", h("input", { name: "nome", required: true, placeholder: "Tablet sala", autocomplete: "off" }), "Un nome per riconoscerlo: comparirà nel registro della cassa.")],
        "Crea il codice", async (m) => { const codice = await ctx.dati.creaCodiceDispositivo(m.nome); appena = { nome: String(m.nome).trim(), codice: codice }; ridisegna(); })));
}
