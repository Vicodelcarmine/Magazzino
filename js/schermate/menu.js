// Allinea col menu: i piatti del menu digitale a confronto con quelli del magazzino.
// Il menu si legge soltanto. Qui non parte niente da solo: ogni scrittura nel magazzino è un tasto.
import { h, vuoto, conConferma, modulo, campo } from "../dom.js";
import { euro } from "../numeri.js";
import { categorie } from "../codici.js";
import { filtra } from "../cerca.js";
import * as regole from "../menu.js";

// Il menu si rilegge al più ogni due minuti: i tocchi su questa pagina non lo riscaricano ogni volta.
let memoria = null; // { chi, quando, voci }
const DURA = 120000;

async function leggi(ctx, fresco) {
  const chi = ctx.ristorante.id + "|" + ctx.ristorante.menu_indirizzo;
  if (!fresco && memoria && memoria.chi === chi && Date.now() - memoria.quando < DURA) return memoria.voci;
  const voci = await regole.leggiMenu(ctx.ristorante.menu_indirizzo, null, (nome) => ctx.dati.menuPubblicato(nome));
  memoria = { chi: chi, quando: Date.now(), voci: voci };
  return voci;
}

async function confronto(ctx, fresco) {
  const voci = await leggi(ctx, fresco);
  const [piatti, collegamenti] = await Promise.all([ctx.dati.piatti(), ctx.dati.collegamentiMenu()]);
  return { voci: voci, piatti: piatti, esito: regole.confronta(voci, piatti, collegamenti) };
}

// Per la Home: quante cose del menu aspettano il titolare. Non deve mai rallentarla né romperla:
// se il menu non risponde entro poco, niente segno.
export async function novitaMenu(ctx, attesa) {
  if (!ctx.titolare || !ctx.ristorante.menu_indirizzo) return 0;
  const lento = new Promise((ok) => setTimeout(() => ok(null), attesa || 2000));
  try {
    const c = await Promise.race([confronto(ctx, false), lento]);
    return c ? regole.daFare(c.esito) : 0;
  } catch (e) { return 0; }
}

function moduloIndirizzo(ctx, ridisegna, testo) {
  return modulo([
    campo("Indirizzo del menu", h("input", { name: "menu_indirizzo", value: ctx.ristorante.menu_indirizzo || "", inputmode: "url",
      placeholder: "https://vicodelcarmine.github.io/menu/", autocomplete: "off" }),
      "È l'indirizzo che aprono i clienti col QR. Vuoto = nessun menu collegato."),
  ], testo, async (d) => {
    const scritto = String(d.menu_indirizzo || "").trim();
    const pulito = regole.indirizzoPulito(scritto);
    if (scritto && !pulito) throw new Error("L'indirizzo non è valido.");
    if (pulito) await regole.leggiMenu(pulito, null, (nome) => ctx.dati.menuPubblicato(nome)); // prima di salvarlo si prova che lì ci sia davvero un menu
    await ctx.dati.salvaIndirizzoMenu(pulito);
    ctx.ristorante.menu_indirizzo = pulito;
    memoria = null;
    ridisegna();
  });
}

const prezzo = (v) => (v.prezzo != null ? euro(v.prezzo) : "senza prezzo");
const segni = (v) => [
  v.speciale ? h("span", { class: "bollo attivo" }, "specialità") : null,
  v.congelato ? h("span", { class: "bollo" }, "congelato") : null,
  v.aggiunto ? h("span", { class: "bollo da_completare" }, "aggiunto dal telefono") : null,
];

let fattoOra = "";
export async function pagina(ctx, ridisegna) {
  if (!ctx.titolare) return vuoto("Solo il titolare allinea il menu.");
  const testata = h("div", { class: "testata" }, h("h2", {}, "Allinea col menu"));
  if (!ctx.ristorante.menu_indirizzo) {
    return h("section", { class: "tipo-piatto" }, testata,
      h("p", { class: "nota" }, "Il magazzino può leggere il menu digitale del ristorante: i piatti nuovi arrivano qui già con nome, categoria e prezzo, e tu aggiungi solo la distinta base. Il menu viene soltanto letto, mai modificato."),
      moduloIndirizzo(ctx, ridisegna, "Collega il menu"));
  }
  const messaggio = fattoOra;
  fattoOra = "";
  let c;
  try { c = await confronto(ctx, false); } catch (e) {
    return h("section", { class: "tipo-piatto" }, testata,
      h("p", { class: "errore", role: "alert" }, e.message || "Il menu non si legge."),
      h("button", { type: "button", class: "primario", onclick: () => { memoria = null; ridisegna(); } }, "Riprova"),
      h("details", { class: "tasto-scheda" }, h("summary", {}, "Indirizzo del menu"), moduloIndirizzo(ctx, ridisegna, "Salva")));
  }
  const e = c.esito;
  const vivi = c.piatti.filter((p) => p.stato !== "archiviato");
  const legati = new Set(e.collegati.map((x) => x.piatto.id));
  const liberi = vivi.filter((p) => !legati.has(p.id));
  const esistenti = categorie(vivi);
  const diversi = e.collegati.filter((x) => Object.keys(x.differenze).length);
  const daRichiavare = e.collegati.filter((x) => x.chiaveVecchia);
  const errore = h("p", { class: "errore", role: "alert" });
  const lavoro = h("p", { class: "nota avviso", role: "status" });
  let occupato = false;

  // Un lavoro per volta; alla fine la pagina si ridisegna coi dati nuovi (il menu resta quello già letto).
  async function fai(cosa, azione, fatto) {
    if (occupato) return;
    occupato = true;
    errore.textContent = "";
    lavoro.textContent = cosa;
    try {
      const r = await azione();
      fattoOra = typeof fatto === "function" ? fatto(r) : fatto;
      ridisegna();
    } catch (err) {
      lavoro.textContent = "";
      errore.textContent = err.message || "Non riuscito.";
      occupato = false;
    }
  }
  const crea = (v) => ctx.dati.creaPiattoDaMenu(v, regole.categoriaPer(v, esistenti));
  async function inFila(lista, azione) {
    let n = 0;
    for (const x of lista) { await azione(x); n += 1; lavoro.textContent = n + " di " + lista.length + "…"; }
    return n;
  }

  // Le chiavi vecchie (categoria + nome) passano al codice fisso appena il menu lo dà: non è una scelta, si fa e basta.
  if (daRichiavare.length) {
    try { await inFila(daRichiavare, (x) => ctx.dati.richiavaMenu(x.collegamento.id, x.voce.chiave)); } catch (err) { /* si riprova alla prossima apertura */ }
  }

  const lega = (v, p) => fai("Collego «" + v.nome + "»…", () => ctx.dati.collegaMenu(v.chiave, p.id), "«" + v.nome + "» collegato a «" + p.nome + "».");
  // «È un altro piatto che ho già»: si cerca per nome fra i piatti del magazzino non ancora collegati.
  // azione = cosa fare col piatto scelto (di norma collegarlo); etichetta = la scritta del tasto.
  function cercaFraIMiei(v, azione, etichetta) {
    const scelto = azione || ((p) => lega(v, p));
    const guscio = h("div", { class: "scelta-in-riga" });
    guscio.append(h("button", { type: "button", onclick: () => {
      const cerca = h("input", { type: "search", placeholder: "Scrivi il nome del piatto", "aria-label": "Cerca il piatto", autocomplete: "off" });
      const lista = h("ul", { class: "lista risultati" });
      const disegna = () => {
        const trovati = filtra(liberi, cerca.value, "").slice(0, 8);
        lista.replaceChildren(...trovati.map((p) => h("li", {}, h("button", { type: "button", class: "riga tipo-piatto", onclick: () => scelto(p) },
          h("strong", {}, p.nome), h("span", { class: "nota" }, [p.categoria || "", p.prezzo_listino != null ? euro(p.prezzo_listino) : ""].filter(Boolean).join(" · "))))));
        if (!trovati.length) lista.append(h("li", { class: "nota" }, "Nessun piatto libero con questo nome."));
      };
      cerca.addEventListener("input", disegna);
      disegna();
      guscio.replaceChildren(cerca, lista);
      cerca.focus();
    } }, etichetta || "È un piatto che ho già, con un altro nome"));
    return guscio;
  }
  // Collegato per sbaglio al piatto sbagliato (successo con «Vino della casa 1/2 litro» finito su «Acqua Gassata»): la
  // voce del menu si sposta su un altro piatto. Si sceglie fra quelli non ancora collegati; l'altro resta com'è, slegato.
  const sposta = (x) => cercaFraIMiei(x.voce, (p) => fai("Sposto «" + x.voce.nome + "»…", () => ctx.dati.spostaMenu(x.collegamento.id, p.id),
    "«" + x.voce.nome + "» ora è collegato a «" + p.nome + "». «" + x.piatto.nome + "» non è più collegato al menu."), "Non è «" + x.piatto.nome + "»: è un altro piatto");

  function rigaNuovo(x) {
    const v = x.voce;
    return h("li", { class: "riga" },
      h("strong", {}, v.nome), h("span", { class: "numero" }, prezzo(v)), h("span", { class: "nota" }, v.categoria), segni(v),
      h("span", { class: "dose" },
        h("button", { type: "button", class: "primario", onclick: () => fai("Creo «" + v.nome + "»…", () => crea(v),
          (p) => { location.hash = "#/piatti/" + p.id; return ""; }) }, "＋ Crea e fai la distinta"),
        h("button", { type: "button", onclick: () => fai("Creo «" + v.nome + "»…", () => crea(v), "«" + v.nome + "» creato: manca la distinta base.") }, "＋ Crea, la distinta dopo")),
      cercaFraIMiei(v));
  }

  function rigaDubbio(x) {
    const v = x.voce;
    return h("li", { class: "riga allarme" },
      h("strong", {}, v.nome), h("span", { class: "numero" }, prezzo(v)), h("span", { class: "nota" }, v.categoria), segni(v),
      h("span", { class: "dose" }, x.candidati.map((p) => h("button", { type: "button", class: "primario", onclick: () => lega(v, p) }, "È «" + p.nome + "»"))),
      cercaFraIMiei(v),
      h("span", { class: "dose" }, h("button", { type: "button", onclick: () => fai("Creo «" + v.nome + "»…", () => crea(v), "«" + v.nome + "» creato come piatto nuovo.") }, "＋ No, è un piatto nuovo")));
  }

  function testoDifferenze(x) {
    const d = x.differenze, pezzi = [];
    if ("nome" in d) pezzi.push("nome: «" + x.piatto.nome + "» → «" + d.nome + "»");
    if ("prezzo_listino" in d) pezzi.push("prezzo: " + (x.piatto.prezzo_listino != null ? euro(x.piatto.prezzo_listino) : "nessuno") + " → " + euro(d.prezzo_listino));
    if ("speciale" in d) pezzi.push(d.speciale ? "diventa specialità" : "non è più specialità");
    return pezzi.join(" · ");
  }
  const aggiorna = (x) => ctx.dati.aggiornaDaMenu(x.piatto.id, x.differenze);

  const sezione = (titolo, n, corpo, aperta) => (n ? h("details", Object.assign({ class: "tendina" }, aperta ? { open: "" } : {}),
    h("summary", {}, h("strong", {}, titolo), h("span", { class: "nota" }, String(n))), corpo) : null);

  const tuttoAPosto = !e.nuovi.length && !e.dubbi.length && !e.sicuri.length && !diversi.length;
  return h("section", { class: "tipo-piatto" },
    testata,
    h("p", { class: "nota" }, "Nome, prezzo e specialità si decidono nel menu; ricetta e giacenze qui. Il menu viene soltanto letto: ",
      h("a", { href: ctx.ristorante.menu_indirizzo, target: "_blank", rel: "noopener" }, ctx.ristorante.menu_indirizzo)),
    h("ul", { class: "voci" },
      h("li", { class: "voce" }, h("span", {}, "Piatti nel menu"), h("strong", {}, String(c.voci.length))),
      h("li", { class: "voce" }, h("span", {}, "Già collegati al magazzino"), h("strong", {}, String(e.collegati.length))),
      h("li", { class: "voce" }, h("span", {}, "Da sistemare"), h("strong", { class: regole.daFare(e) ? "rosso" : "" }, String(regole.daFare(e)))),
      h("li", { class: "voce" }, h("span", {}, "Collegati ma diversi dal menu"), h("strong", { class: diversi.length ? "rosso" : "" }, String(diversi.length)))),
    messaggio ? h("p", { class: "nota" }, "✓ " + messaggio) : null,
    lavoro, errore,
    tuttoAPosto ? h("p", { class: "nota" }, "✓ Ogni piatto del menu ha il suo piatto nel magazzino, con lo stesso nome e lo stesso prezzo.") : null,

    sezione("Stesso nome: si collegano da soli", e.sicuri.length, [
      h("p", { class: "nota" }, "Nel magazzino c'è un solo piatto con lo stesso identico nome."),
      h("div", { class: "azioni" }, conConferma("Collega tutti (" + e.sicuri.length + ")", "Sì, collega " + e.sicuri.length + " piatti",
        () => fai("Collego…", () => inFila(e.sicuri, (x) => ctx.dati.collegaMenu(x.voce.chiave, x.piatto.id)), (n) => n + " piatti collegati."), "primario")),
      h("ul", { class: "lista" }, e.sicuri.map((x) => h("li", { class: "riga" }, h("strong", {}, x.voce.nome), h("span", { class: "nota" }, x.voce.categoria + " → " + (x.piatto.codice || "") + " " + x.piatto.nome)))),
    ], true),

    sezione("Da abbinare: nome simile, decidi tu", e.dubbi.length, h("ul", { class: "lista" }, e.dubbi.map(rigaDubbio)), true),

    sezione("Nuovi nel menu: nel magazzino non ci sono", e.nuovi.length, [
      e.nuovi.length > 1 ? h("div", { class: "azioni" }, conConferma("Crea tutti (" + e.nuovi.length + "), le distinte dopo", "Sì, crea " + e.nuovi.length + " piatti",
        () => fai("Creo…", () => inFila(e.nuovi, (x) => crea(x.voce)), (n) => n + " piatti creati: li trovi in Menu, segnati «manca la distinta»."), "")) : null,
      h("ul", { class: "lista" }, e.nuovi.map(rigaNuovo)),
    ], true),

    sezione("Collegati ma diversi dal menu", diversi.length, [
      h("p", { class: "nota" }, "Comanda il menu: «Aggiorna» porta qui nome, prezzo e specialità com'è là. Se invece il piatto collegato è proprio un altro (nomi che non c'entrano niente), non aggiornare: spostalo sul piatto giusto."),
      h("div", { class: "azioni" }, conConferma("Aggiorna tutti (" + diversi.length + ")", "Sì, aggiorna " + diversi.length + " piatti",
        () => fai("Aggiorno…", () => inFila(diversi, aggiorna), (n) => n + " piatti aggiornati dal menu."), "primario")),
      h("ul", { class: "lista" }, diversi.map((x) => h("li", { class: "riga" },
        h("a", { href: "#/piatti/" + x.piatto.id }, h("strong", {}, x.voce.nome)), h("span", { class: "nota" }, testoDifferenze(x)),
        h("span", { class: "dose" }, h("button", { type: "button", onclick: () => fai("Aggiorno «" + x.voce.nome + "»…", () => aggiorna(x), "«" + x.voce.nome + "» aggiornato dal menu.") }, "Aggiorna dal menu")),
        sposta(x)))),
    ], true),

    sezione("Non più nel menu", e.spariti.length, [
      h("p", { class: "nota" }, "Erano collegati a un piatto che nel menu non c'è più. Restano qui con la loro ricetta e la loro storia; se non servono più si archiviano dalla loro scheda."),
      h("ul", { class: "lista" }, e.spariti.map((x) => h("li", {}, h("a", { class: "riga tipo-piatto", href: "#/piatti/" + x.piatto.id }, h("strong", {}, x.piatto.nome), h("span", { class: "nota" }, x.piatto.categoria || ""))))),
    ], false),

    sezione("Collegati", e.collegati.length, h("ul", { class: "lista" }, e.collegati.map((x) => h("li", {}, h("a", { class: "riga tipo-piatto", href: "#/piatti/" + x.piatto.id },
      h("strong", {}, x.voce.nome), h("span", { class: "nota" }, x.voce.categoria + " · " + prezzo(x.voce)), segni(x.voce))))), false),

    h("div", { class: "azioni" }, h("button", { type: "button", class: "leggero", onclick: () => { memoria = null; ridisegna(); } }, "↻ Rileggi il menu adesso")),
    h("details", { class: "tasto-scheda" }, h("summary", {}, "Indirizzo del menu"), moduloIndirizzo(ctx, ridisegna, "Salva")));
}
