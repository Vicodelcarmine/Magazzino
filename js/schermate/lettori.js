// Lettori di carte: quali ci sono nel locale e come ricevono l'importo. Si possono avere più lettori e usarli insieme.
import { h, vuoto, modulo, campo, spunta } from "../dom.js";
import { euro } from "../numeri.js";
import * as regole from "../pos/lettori.js";

const acceso = (x) => x !== false && x !== 0;
const quando = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("it-IT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); };
let fattoOra = "";

export async function pagina(ctx, ridisegna) {
  if (!ctx.titolare) return vuoto("Solo il titolare prepara i lettori di carte.");
  const [lettori, coda] = await Promise.all([ctx.dati.lettori(), ctx.dati.pagamenti()]);
  const messaggio = fattoOra; fattoOra = "";
  // Due scelte a pallino, non una tendina.
  const tipi = (scelto) => h("div", { class: "campo" }, Object.keys(regole.TIPI).map((t) => h("label", { class: "spunta" }, h("input", { type: "radio", name: "tipo", value: t, checked: t === scelto }), " ", regole.TIPI[t])));
  const campi = (l) => [
    campo("Nome", h("input", { name: "nome", value: l.nome || "", required: true, placeholder: "Solo banco", autocomplete: "off" }), "Com'è scritto qui deve essere scritto anche nel file della centralina."),
    h("p", { class: "nota" }, "Che lettore è:"), tipi(l.tipo || "manuale"),
    l.id ? spunta("attivo", "Lettore in uso (spento, in cassa non compare)", acceso(l.attivo)) : null];
  const salva = async (id, d) => { await ctx.dati.salvaLettore(Object.assign(id ? { id: id } : {}, { nome: d.nome, tipo: d.tipo, attivo: "attivo" in d ? d.attivo : true })); fattoOra = d.nome + ": salvato."; ridisegna(); };
  const ordinati = lettori.slice().sort((a, b) => (Number(a.ordine) || 0) - (Number(b.ordine) || 0));
  const ultimi = coda.slice().sort((a, b) => String(b.creato_il).localeCompare(String(a.creato_il))).slice(0, 15);
  const BOLLI = { da_inviare: ["in partenza", "da_completare"], sul_lettore: ["sul lettore", "da_completare"], pagato: ["pagato", "attivo"], rifiutato: ["non pagato", ""], errore: ["errore", "rifiutato"] };
  return h("section", {},
    h("div", { class: "testata" }, h("h2", {}, "Lettori di carte")),
    h("p", { class: "nota" }, "Quando in cassa si incassa con la carta si sceglie su quale lettore. Con più lettori (per esempio uno per le carte europee e uno per le altre) a fine giornata si vede quanto ha preso ognuno."),
    messaggio ? h("p", { class: "nota" }, "✓ " + messaggio) : null,
    ordinati.length ? ordinati.map((l) => h("details", { class: "tendina" + (acceso(l.attivo) ? "" : " spento") },
      h("summary", {}, h("strong", {}, l.nome), h("span", { class: "bollo " + (regole.automatico(l) ? "attivo" : "") }, regole.automatico(l) ? "importo automatico" : "importo a mano"),
        acceso(l.attivo) ? null : h("span", { class: "bollo" }, "spento")),
      modulo(campi(l), "Salva", (d) => salva(l.id, d)))) : vuoto("Ancora nessun lettore: in cassa «Carta» si segna e basta, senza dire quale."),
    h("details", Object.assign({ class: "tasto-scheda" }, ordinati.length ? {} : { open: "" }),
      h("summary", {}, "＋ Nuovo lettore"), modulo(campi({}), "Crea", (d) => salva(null, d))),
    h("h3", {}, "Per l'importo automatico (SumUp Solo)"),
    h("p", { class: "nota" }, "L'importo lo manda al lettore la centralina, il programma acceso nel locale che fa anche stampare. La chiave di SumUp sta solo nel suo file, mai qui e mai nei tablet: nel file va scritto un lettore con lo stesso nome dato qui sopra. Se la centralina è spenta, in cassa compare «il lettore non è stato raggiunto» e si incassa a mano."),
    ultimi.length ? [h("h3", {}, "Ultimi pagamenti mandati ai lettori"), h("ul", { class: "lista" }, ultimi.map((p) => h("li", { class: "riga" + (p.stato === "errore" ? " allarme" : "") },
      h("strong", {}, euro(p.importo)), h("span", {}, p.lettore + " · " + p.descrizione), h("span", { class: "bollo " + (BOLLI[p.stato] || ["", ""])[1] }, (BOLLI[p.stato] || [p.stato])[0]),
      h("span", { class: "numero" }, quando(p.creato_il)), p.esito ? h("span", { class: "nota" }, p.esito) : null)))] : null);
}
