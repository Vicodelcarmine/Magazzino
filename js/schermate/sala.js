// Sala e Personale: ciò che il titolare prepara perché la cassa nuova possa lavorare.
// I tavoli del locale, e chi usa la cassa col proprio codice e i propri permessi.
import { h, vuoto, modulo, campo, spunta, suggerimenti } from "../dom.js";
import { PERMESSI, PERMESSI_DI_SERIE, permessiDi, scontabiliDi, categoriaScontabile, categoriaMaiScontata } from "../pos/regole.js";
import { categorie } from "../codici.js";
import { trovaArchivioMenu, leggiPorta, creaPorta } from "../pos/porta-menu.js";
import { euro } from "../numeri.js";

const vero = (x) => x === true || x === 1;
const acceso = (x) => x !== false && x !== 0;

let fattoOra = "";

// Le 5 di stamattina (o di ieri, se adesso è notte fonda e il servizio è ancora quello di ieri sera).
function inizioDiOggi(adesso) {
  const d = new Date(adesso || Date.now());
  if (d.getHours() < 5) d.setDate(d.getDate() - 1);
  d.setHours(5, 0, 0, 0);
  return d;
}

export async function sala(ctx, ridisegna) {
  if (!ctx.titolare) return vuoto("Solo il titolare prepara la sala.");
  const tavoli = (await ctx.dati.tavoli()).slice().sort((a, b) => (Number(a.ordine) || 0) - (Number(b.ordine) || 0)
    || String(a.nome).localeCompare(String(b.nome), "it", { numeric: true }));
  const messaggio = fattoOra; fattoOra = "";
  const zone = Array.from(new Set(tavoli.map((t) => t.zona || "Sala")));
  // Le categorie di vendita, per scegliere su quali valgono gli sconti del tavolo.
  // Le categorie di ciò che è da bere non si propongono: per loro vale il divieto fisso, non si scontano mai.
  const tutteLeCategorie = categorie((await ctx.dati.piatti()).filter((p) => p.stato !== "archiviato" && !vero(p.aggiunta))).filter((c) => !categoriaMaiScontata(c));
  const scelte = scontabiliDi(ctx.ristorante);
  const scontate = tutteLeCategorie.filter((c) => categoriaScontabile(c, scelte));
  const elencoZone = suggerimenti("zone-sala", zone.length ? zone : ["Sala"]);

  const scheda = (t) => h("details", { class: "tendina" + (acceso(t.attivo) ? "" : " spento") },
    h("summary", {}, h("strong", {}, "Tavolo " + t.nome), h("span", { class: "nota" }, (t.posti ? t.posti + " posti" : "") + (acceso(t.attivo) ? "" : " · spento"))),
    modulo([
      campo("Nome o numero", h("input", { name: "nome", value: t.nome, required: true, autocomplete: "off" })),
      campo("Zona", h("input", { name: "zona", value: t.zona || "Sala", list: "zone-sala", autocomplete: "off" })),
      campo("Posti", h("input", { name: "posti", inputmode: "numeric", value: t.posti == null ? "" : String(t.posti), autocomplete: "off" })),
      spunta("attivo", "Tavolo in uso (se lo spegni sparisce dalla cassa, ma la sua storia resta)", acceso(t.attivo)),
    ], "Salva", async (d) => { await ctx.dati.salvaTavolo(Object.assign({ id: t.id, ordine: t.ordine }, d)); fattoOra = "Tavolo " + d.nome + " salvato."; ridisegna(); }));

  return h("section", {},
    h("div", { class: "testata" }, h("h2", {}, "Sala"), h("a", { class: "pulsante", href: "#/personale" }, "👥 Personale")),
    h("p", { class: "nota" }, "I tavoli che la cassa mostra. Un tavolo non si cancella: si spegne."),
    elencoZone,
    messaggio ? h("p", { class: "nota" }, "✓ " + messaggio) : null,
    h("details", { class: "tendina" },
      h("summary", {}, h("strong", {}, "Coperto"), h("span", { class: "nota" }, Number(ctx.ristorante.coperto_prezzo) > 0 ? euro(ctx.ristorante.coperto_prezzo) + " a persona" : "non si fa pagare")),
      modulo([campo("Prezzo del coperto a persona", h("input", { name: "prezzo", inputmode: "decimal", autocomplete: "off",
        value: Number(ctx.ristorante.coperto_prezzo) > 0 ? String(ctx.ristorante.coperto_prezzo).replace(".", ",") : "" }),
        "La cassa lo mette da sola sul conto: prezzo × coperti del tavolo. Vuoto o zero = niente coperto.")],
        "Salva", async (d) => { const r = await ctx.dati.salvaCoperto(d.prezzo); ctx.ristorante.coperto_prezzo = r.coperto_prezzo; fattoOra = "Coperto salvato."; ridisegna(); })),
    h("details", { class: "tendina" },
      h("summary", {}, h("strong", {}, "Sconti"), h("span", { class: "nota" }, scontate.length ? "valgono su: " + scontate.join(", ") : "nessuna categoria scontata"),
        scelte ? null : h("span", { class: "bollo da_completare" }, "da confermare")),
      h("p", { class: "nota", style: "padding: 0 .8rem" }, "Su quali categorie di piatti valgono gli sconti del tavolo (TheFork, regali, buoni). Bevande, coperto, aggiunte, specialità (la stellina) e menu del giorno non si scontano mai e qui non compaiono. Le pizze baby restano fuori da sole. In cassa gli altri piatti si possono poi scontare o no a mano."),
      modulo(tutteLeCategorie.map((c) => spunta("sc:" + c, c, scontate.indexOf(c) >= 0)), "Salva",
        async (d) => {
          const lista = Object.keys(d).filter((k) => k.startsWith("sc:") && d[k]).map((k) => k.slice(3));
          const r = await ctx.dati.salvaCategorieSconto(lista);
          ctx.ristorante.sconto_categorie = r.sconto_categorie; fattoOra = "Categorie degli sconti salvate."; ridisegna();
        })),
    h("details", { class: "tendina" },
      h("summary", {}, h("strong", {}, "Magazzino: chi scarica le vendite"), h("span", { class: "bollo " + (ctx.ristorante.cassa_nuova_dal ? "attivo" : "") }, ctx.ristorante.cassa_nuova_dal ? "la cassa nuova" : "la cassa vecchia")),
      h("p", { class: "nota", style: "padding: 0 .8rem" }, ctx.ristorante.cassa_nuova_dal
        ? "Dal " + new Date(ctx.ristorante.cassa_nuova_dal).toLocaleString("it-IT", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }) + " il magazzino scarica ciò che parte dalle comande della cassa nuova, varianti comprese. Le chiusure della cassa vecchia da quel momento non scaricano più (resta il loro incasso)."
        : "Oggi il magazzino scarica dalle chiusure della cassa vecchia, come sempre, e la cassa nuova non lo tocca. Accendi questo interruttore il giorno in cui la cassa nuova diventa quella vera: da quel momento scarica lei, a ogni comanda inviata, e le chiusure della vecchia non scaricano più, così niente viene contato due volte."),
      h("div", { class: "azioni", style: "padding: 0 .8rem .8rem" }, ctx.ristorante.cassa_nuova_dal
        ? h("button", { type: "button", class: "leggero", onclick: async () => { const r = await ctx.dati.salvaScaricoCassa(null); ctx.ristorante.cassa_nuova_dal = r.cassa_nuova_dal; fattoOra = "Spento: il magazzino torna a scaricare dalle chiusure della cassa vecchia."; ridisegna(); } }, "Spegni: torna alla cassa vecchia")
        : [h("button", { type: "button", class: "primario", onclick: async () => { const r = await ctx.dati.salvaScaricoCassa(new Date().toISOString()); ctx.ristorante.cassa_nuova_dal = r.cassa_nuova_dal; fattoOra = "Acceso: da adesso scarica la cassa nuova."; ridisegna(); } }, "Accendi da adesso: scarica la cassa nuova"),
          // Per chi oggi ha già battuto tutto anche sulla cassa nuova: partendo dalle 5 di stamattina contano anche i
          // tavoli già chiusi oggi, e la chiusura della vecchia di stanotte (che ha la data di stanotte) resta fuori.
          h("button", { type: "button", onclick: async () => { const r = await ctx.dati.salvaScaricoCassa(inizioDiOggi().toISOString()); ctx.ristorante.cassa_nuova_dal = r.cassa_nuova_dal; fattoOra = "Acceso dall'inizio di oggi: contano anche i tavoli già battuti oggi sulla cassa nuova."; ridisegna(); } }, "Accendi dall'inizio di oggi (ore 5:00)"),
          h("p", { class: "nota", style: "flex: 1 1 100%" }, "«Dall'inizio di oggi» va bene se oggi hai battuto tutto anche sulla cassa nuova: scarica anche i tavoli già chiusi. Prima annulla i conti di prova fatti oggi, perché contano anche quelli. Se oggi hai usato solo la vecchia, fai prima la sua chiusura e poi accendi «da adesso».")])),
    h("details", { class: "tendina" },
      h("summary", {}, h("strong", {}, "Prenotazioni e buoni dal menu"), h("span", { class: "bollo " + (leggiPorta(ctx.ristorante) ? "attivo" : "") }, leggiPorta(ctx.ristorante) ? "collegato" : "non collegato")),
      h("p", { class: "nota", style: "padding: 0 .8rem" }, "Con questo collegamento la cassa vede le prenotazioni di oggi (nostre e di TheFork), le segna «arrivati», legge e usa i buoni degli agenti e i premi del Club. Serve la «chiave della cassa», che si crea nell'archivio del menu. Sui tablet arrivano nome, ora e numero di persone: mai telefoni."),
      modulo([campo("Chiave della cassa", h("input", { name: "chiave", type: "password", autocomplete: "off", placeholder: leggiPorta(ctx.ristorante) ? "già scritta: riscrivila solo per cambiarla" : "incollala qui" }),
        "La chiave resta in questo archivio; qui non viene più mostrata.")], leggiPorta(ctx.ristorante) ? "Cambia la chiave" : "Collega",
        async (d) => {
          const chiave = String(d.chiave || "").trim();
          if (chiave.length < 32) throw new Error("Incolla la chiave della cassa per intero.");
          const arch = await trovaArchivioMenu(ctx.ristorante.menu_indirizzo);
          const conf = { url: arch.url, pubblica: arch.chiave, chiave: chiave };
          const oggi = await creaPorta(conf).giorno();   // prima di salvare si prova: una chiave sbagliata non si salva
          const r = await ctx.dati.salvaPortaMenu(conf);
          ctx.ristorante.menu_porta = r.menu_porta;
          fattoOra = "Collegato col menu: oggi " + oggi.lista.length + (oggi.lista.length === 1 ? " prenotazione." : " prenotazioni.");
          ridisegna();
        }),
      leggiPorta(ctx.ristorante) ? h("div", { class: "azioni", style: "padding: 0 .8rem .8rem" }, h("button", { type: "button", class: "leggero", onclick: async () => {
        const r = await ctx.dati.salvaPortaMenu(null); ctx.ristorante.menu_porta = r.menu_porta; fattoOra = "Collegamento col menu tolto."; ridisegna(); } }, "Scollega")) : null),
    h("details", Object.assign({ class: "tasto-scheda" }, tavoli.length ? {} : { open: "" }),
      h("summary", {}, "＋ Aggiungi tavoli"),
      modulo([
        campo("Dal tavolo numero", h("input", { name: "da", inputmode: "numeric", value: "1", autocomplete: "off" })),
        campo("Al tavolo numero", h("input", { name: "a", inputmode: "numeric", value: "", autocomplete: "off" }), "Per un tavolo solo scrivi lo stesso numero. Quelli che ci sono già vengono saltati."),
        campo("Zona", h("input", { name: "zona", value: zone[0] || "Sala", list: "zone-sala", autocomplete: "off" }), "Per esempio Sala, Fuori, Soppalco."),
        campo("Posti di ognuno", h("input", { name: "posti", inputmode: "numeric", value: "", autocomplete: "off" }), "Facoltativo."),
      ], "Crea i tavoli", async (d) => {
        const r = await ctx.dati.creaTavoli(Number(String(d.da).trim()), Number(String(d.a || d.da).trim()), d.zona, d.posti);
        fattoOra = r.creati + (r.creati === 1 ? " tavolo creato" : " tavoli creati") + (r.saltati ? " (" + r.saltati + " c'erano già)." : ".");
        ridisegna();
      }),
      modulo([
        campo("Oppure un tavolo con un nome", h("input", { name: "nome", value: "", placeholder: "Banco", autocomplete: "off" })),
        campo("Zona", h("input", { name: "zona", value: zone[0] || "Sala", list: "zone-sala", autocomplete: "off" })),
      ], "Crea questo tavolo", async (d) => { await ctx.dati.salvaTavolo({ nome: d.nome, zona: d.zona, ordine: 1000 + tavoli.length }); fattoOra = "Tavolo " + d.nome + " creato."; ridisegna(); })),
    tavoli.length ? zone.map((z) => [h("h3", {}, z, h("span", { class: "nota" }, " — " + tavoli.filter((t) => (t.zona || "Sala") === z && acceso(t.attivo)).length + " tavoli")),
      tavoli.filter((t) => (t.zona || "Sala") === z).map(scheda)]) : vuoto("Ancora nessun tavolo."));
}

function campiPersona(p) {
  const suoi = p.id ? permessiDi(p) : PERMESSI_DI_SERIE;
  return [
    campo("Nome", h("input", { name: "nome", value: p.nome || "", required: true, autocomplete: "off" })),
    campo(p.id ? "Codice nuovo (quattro cifre)" : "Codice (quattro cifre)", h("input", { name: "codice", inputmode: "numeric", maxlength: "4", value: "", autocomplete: "off", placeholder: p.id ? "lascia vuoto per non cambiarlo" : "" }),
      "È il codice con cui entra in cassa. Non si può rileggere: se lo dimentica, gliene dai uno nuovo."),
    spunta("titolare", "È il titolare: il suo codice può tutto e autorizza ciò che agli altri è spento", vero(p.titolare)),
    h("p", { class: "nota" }, "Cosa può fare (per il titolare non serve spuntare niente):"),
    PERMESSI.map((x) => spunta("puo:" + x[0], x[1], suoi.indexOf(x[0]) >= 0)),
    h("p", { class: "nota" }, "Annullare un conto incassato, i resi, il registro e questa pagina restano sempre e solo al titolare."),
    p.id ? spunta("attivo", "Persona attiva (se la spegni il suo codice non entra più)", acceso(p.attivo)) : null,
  ];
}
function dalModulo(d) {
  const out = { nome: d.nome, codice: d.codice, titolare: d.titolare === true, permessi: [] };
  Object.keys(d).forEach((k) => { if (k.startsWith("puo:") && d[k]) out.permessi.push(k.slice(4)); });
  if ("attivo" in d) out.attivo = d.attivo;
  return out;
}

export async function personale(ctx, ridisegna) {
  if (!ctx.titolare) return vuoto("Solo il titolare gestisce codici e permessi.");
  const persone = await ctx.dati.personale();
  const messaggio = fattoOra; fattoOra = "";
  const senzaTitolare = !persone.some((p) => vero(p.titolare) && acceso(p.attivo));
  const scheda = (p) => h("details", { class: "tendina" + (acceso(p.attivo) ? "" : " spento") },
    h("summary", {}, h("strong", {}, p.nome),
      vero(p.titolare) ? h("span", { class: "bollo attivo" }, "titolare") : h("span", { class: "nota" }, permessiDi(p).length + " permessi"),
      acceso(p.attivo) ? null : h("span", { class: "bollo" }, "spenta")),
    modulo(campiPersona(p), "Salva", async (d) => { await ctx.dati.salvaPersona(Object.assign({ id: p.id }, dalModulo(d))); fattoOra = p.nome + ": salvato."; ridisegna(); }));
  return h("section", {},
    h("div", { class: "testata" }, h("h2", {}, "Personale"), h("a", { class: "pulsante", href: "#/sala" }, "🪑 Sala")),
    h("p", { class: "nota" }, "Chi usa la cassa. Ognuno entra col suo codice: così di ogni cosa resta scritto chi l'ha fatta."),
    messaggio ? h("p", { class: "nota" }, "✓ " + messaggio) : null,
    senzaTitolare ? h("p", { class: "nota avviso" }, "Manca il codice del titolare: crealo per primo, con la spunta «È il titolare».") : null,
    h("details", Object.assign({ class: "tasto-scheda" }, persone.length ? {} : { open: "" }),
      h("summary", {}, "＋ Nuova persona"),
      modulo(campiPersona(senzaTitolare ? { titolare: true } : {}), "Crea", async (d) => { await ctx.dati.salvaPersona(dalModulo(d)); fattoOra = d.nome + ": creato."; ridisegna(); })),
    persone.length ? persone.map(scheda) : vuoto("Ancora nessuno."));
}
