// Stampanti: quali ci sono nel locale, cosa esce su ognuna, e il collegamento della centralina che le fa stampare.
import { h, vuoto, modulo, campo, spunta, conConferma } from "../dom.js";
import { categorie } from "../codici.js";
import * as regole from "../pos/stampa.js";

const vero = (x) => x === true || x === 1;
const accesa = (x) => x !== false && x !== 0;
let fattoOra = "";
let chiaveAppena = "";   // la chiave della centralina si vede una volta sola, subito dopo averla creata

const quando = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "mai" : d.toLocaleString("it-IT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); };

export async function pagina(ctx, ridisegna, nomeArchivio) {
  if (!ctx.titolare) return vuoto("Solo il titolare prepara le stampanti.");
  const [stampanti, piatti, coda, chiavi] = await Promise.all([ctx.dati.stampanti(), ctx.dati.piatti(), ctx.dati.stampe(), ctx.dati.chiaviCentralina()]);
  const messaggio = fattoOra; fattoOra = "";
  const chiave = chiaveAppena; chiaveAppena = "";
  const tutte = categorie(piatti.filter((p) => p.stato !== "archiviato" && !vero(p.aggiunta)));
  const diChi = new Map();
  stampanti.filter((s) => accesa(s.attiva)).forEach((s) => regole.categorieDi(s).forEach((c) => diChi.set(c.toLocaleLowerCase("it"), s)));
  const scoperte = tutte.filter((c) => !diChi.has(c.toLocaleLowerCase("it")));
  const errore = h("p", { class: "errore", role: "alert" });

  const campi = (s) => [
    campo("Nome", h("input", { name: "nome", value: s.nome || "", required: true, placeholder: "Cucina", autocomplete: "off" })),
    campo("Indirizzo sulla rete del locale", h("input", { name: "indirizzo", value: s.indirizzo || "", inputmode: "decimal", placeholder: "192.168.1.42", autocomplete: "off" })),
    campo("Porta", h("input", { name: "porta", value: String(s.porta || 9100), inputmode: "numeric", autocomplete: "off" }), "Di solito 9100."),
    h("p", { class: "nota" }, "Cosa esce qui (una categoria esce su una stampante sola):"),
    tutte.map((c) => {
      const altra = diChi.get(c.toLocaleLowerCase("it"));
      const mia = regole.categorieDi(s).some((x) => x.toLocaleLowerCase("it") === c.toLocaleLowerCase("it"));
      return spunta("cat:" + c, c + (altra && altra.id !== s.id ? " (ora esce su " + altra.nome + ")" : ""), mia);
    }),
    spunta("preconti", "È la stampante dei preconti", vero(s.preconti)),
    s.id ? spunta("attiva", "Stampante in uso", accesa(s.attiva)) : null,
  ];
  const dalModulo = (d) => {
    const out = { nome: d.nome, indirizzo: d.indirizzo, porta: d.porta, preconti: d.preconti === true, categorie: [] };
    Object.keys(d).forEach((k) => { if (k.startsWith("cat:") && d[k]) out.categorie.push(k.slice(4)); });
    if ("attiva" in d) out.attiva = d.attiva;
    return out;
  };
  // Una categoria esce su una stampante sola: darla a questa la toglie a quella che l'aveva.
  async function salva(id, d) {
    const nuova = dalModulo(d);
    const prese = new Set(nuova.categorie.map((c) => c.toLocaleLowerCase("it")));
    for (const altra of stampanti) {
      if (altra.id === id) continue;
      const sue = regole.categorieDi(altra), restano = sue.filter((c) => !prese.has(c.toLocaleLowerCase("it")));
      if (restano.length !== sue.length) await ctx.dati.salvaStampante(Object.assign({}, altra, { categorie: restano, preconti: vero(altra.preconti), attiva: accesa(altra.attiva) }));
    }
    await ctx.dati.salvaStampante(Object.assign(id ? { id: id } : {}, nuova));
    fattoOra = nuova.nome + ": salvata.";
    ridisegna();
  }
  async function prova(s) {
    errore.textContent = "";
    try {
      await ctx.dati.accodaStampe([regole.inCoda(regole.foglioDiProva(s, new Date().toISOString()), null, "")]);
      fattoOra = "Foglio di prova mandato a " + s.nome + ": se la centralina è accesa esce fra un paio di secondi.";
      ridisegna();
    } catch (e) { errore.textContent = e.message || "Non riuscito."; }
  }

  const scheda = (s) => h("details", { class: "tendina" + (accesa(s.attiva) ? "" : " spento") },
    h("summary", {}, h("strong", {}, s.nome), h("span", { class: "nota" }, s.indirizzo + ":" + s.porta),
      regole.categorieDi(s).map((c) => h("span", { class: "bollo" }, c)), vero(s.preconti) ? h("span", { class: "bollo attivo" }, "preconti") : null,
      accesa(s.attiva) ? null : h("span", { class: "bollo" }, "spenta")),
    h("div", { class: "azioni", style: "padding: 0 .8rem" }, accesa(s.attiva) ? h("button", { type: "button", onclick: () => prova(s) }, "🖨 Stampa un foglio di prova") : null),
    modulo(campi(s), "Salva", (d) => salva(s.id, d)));

  const attiva = chiavi.find((k) => accesa(k.attiva));
  const ultimi = coda.slice().sort((a, b) => String(b.creato_il).localeCompare(String(a.creato_il))).slice(0, 12);
  const inAttesa = coda.filter((f) => f.stato === "da_stampare").length;
  const NOMI = { da_stampare: ["in coda", "da_completare"], stampata: ["stampata", "attivo"], errore: ["NON stampata", "rifiutato"] };

  return h("section", {},
    h("div", { class: "testata" }, h("h2", {}, "Stampanti")),
    h("p", { class: "nota" }, "La cassa divide ogni comanda fra le stampanti secondo le categorie dei piatti. A stampare è la centralina: un piccolo programma acceso nel locale, che legge qui cosa c'è da stampare."),
    messaggio ? h("p", { class: "nota" }, "✓ " + messaggio) : null, errore,
    scoperte.length && stampanti.length ? h("p", { class: "nota avviso" }, "Categorie che non escono su nessuna stampante: " + scoperte.join(", ") + ".") : null,
    stampanti.length ? stampanti.map(scheda) : vuoto("Ancora nessuna stampante."),
    h("details", Object.assign({ class: "tasto-scheda" }, stampanti.length ? {} : { open: "" }),
      h("summary", {}, "＋ Nuova stampante"), modulo(campi({}), "Crea", (d) => salva(null, d))),

    h("h3", {}, "Centralina"),
    h("ul", { class: "voci" },
      h("li", { class: "voce" }, h("span", {}, "Chiave"), h("strong", {}, attiva ? "creata il " + quando(attiva.creato_il) : "non ancora creata")),
      h("li", { class: "voce" }, h("span", {}, "Ultima volta che si è fatta sentire"), h("strong", {}, attiva && attiva.ultimo_uso ? quando(attiva.ultimo_uso) : "mai")),
      h("li", { class: "voce" }, h("span", {}, "Fogli in coda adesso"), h("strong", { class: inAttesa ? "rosso" : "" }, String(inAttesa)))),
    chiave ? h("div", { class: "scheda" },
      h("p", {}, h("strong", {}, "Questa è la chiave della centralina. Si vede solo adesso: copiala nel file della centralina.")),
      h("textarea", { readonly: true, rows: "3", onclick: (ev) => ev.currentTarget.select() }, chiave),
      h("p", { class: "nota" }, "Archivio: " + (nomeArchivio || "") + ". Chi ha questa chiave può solo leggere i fogli da stampare di questo ristorante: non vede né cambia altro.")) : null,
    h("div", { class: "azioni" }, conConferma(attiva ? "Crea una chiave nuova (quella di adesso smette di valere)" : "Crea la chiave della centralina", "Sì, crea la chiave",
      async () => { try { chiaveAppena = await ctx.dati.creaChiaveCentralina(); ridisegna(); } catch (e) { errore.textContent = e.message || "Non riuscito."; } }, attiva ? "" : "primario")),

    ultimi.length ? [h("h3", {}, "Ultimi fogli"), h("ul", { class: "lista" }, ultimi.map((f) => h("li", { class: "riga" + (f.stato === "errore" ? " allarme" : "") },
      h("strong", {}, f.titolo || f.stampante), h("span", { class: "bollo " + NOMI[f.stato][1] }, NOMI[f.stato][0]),
      h("span", { class: "numero" }, quando(f.creato_il)), f.errore ? h("span", { class: "nota" }, f.errore) : null)))] : null);
}
