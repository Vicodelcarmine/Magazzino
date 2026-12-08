// Reparti della cassa: in quali gruppi si scelgono i piatti quando si prende una comanda. Vale solo per la cassa:
// categorie, costi, magazzino e menu non cambiano (vedi pos/reparti.js e 0037_reparto_cassa.sql). Non c'entra con schermate/reparti.js, che divide gli elenchi lunghi.
import { h, vuoto } from "../dom.js";
import { euro } from "../numeri.js";
import { filtra } from "../cerca.js";
import * as regole from "../pos/reparti.js";

const vero = (x) => x === true || x === 1;
let fattoOra = "";
let aperto = null;      // il reparto di cui si vedono i piatti
let cerca = "";
const AGGIUNTE = "➕ Aggiunte";

export async function pagina(ctx, ridisegna) {
  if (!ctx.titolare) return vuoto("Solo il titolare sistema i reparti della cassa.");
  const vivi = (await ctx.dati.piatti()).filter((p) => p.stato !== "archiviato");
  // Le aggiunte non hanno reparto (in cassa stanno nei loro quattro gruppi), ma il nome corto sì.
  const piatti = vivi.filter((p) => !vero(p.aggiunta)), aggiunte = vivi.filter((p) => vero(p.aggiunta));
  if (!piatti.length) return vuoto("Prima servono dei piatti.");
  const messaggio = fattoOra; fattoOra = "";
  const errore = h("p", { class: "errore", role: "alert" }), lavoro = h("p", { class: "nota avviso", role: "status" });
  const scelti = piatti.filter((p) => String(p.reparto_cassa || "").trim());
  const proposte = regole.daProporre(piatti, true);
  const altrove = regole.spostati(piatti);
  // ----- i nomi corti per la cassa e le comande di cucina -----
  const lunghi = regole.nomiLunghi(piatti);
  const conCorto = piatti.filter((p) => String(p.nome_cassa || "").trim()).sort((a, b) => String(a.nome).localeCompare(String(b.nome), "it"));
  const campiNome = new Map();
  const rigaNome = (p, valore) => {
    const c = h("input", { type: "text", value: valore, maxlength: "40", autocomplete: "off", "aria-label": "Nome in cassa di " + p.nome });
    campiNome.set(p.id, { piatto: p, campo: c, prima: String(p.nome_cassa || "").trim() });
    return h("li", { class: "riga", style: "flex-wrap: wrap" }, h("span", { class: "nota", style: "flex: 1 1 100%" }, regole.repartoDi(p) + " · " + p.nome), c);
  };
  async function salvaNomi(soloQuesti) {
    if (occupato) return;
    errore.textContent = "";
    const daFare = [];
    campiNome.forEach((x) => {
      if (soloQuesti && !soloQuesti.has(x.piatto.id)) return;
      const nuovo = regole.pulisciNome(x.campo.value), giusto = nuovo === String(x.piatto.nome || "").trim() ? "" : nuovo;   // uguale al nome vero = nessun nome corto
      if (giusto !== x.prima) daFare.push({ piatto: x.piatto, nome: giusto });
    });
    await salvaCambi(daFare);
  }
  // Il nome di UN piatto o di UN'aggiunta, scritto nella sua riga qui sotto.
  function salvaUnNome(p, testo) {
    const nuovo = regole.pulisciNome(testo), giusto = nuovo === String(p.nome || "").trim() ? "" : nuovo;
    return salvaCambi(giusto !== String(p.nome_cassa || "").trim() ? [{ piatto: p, nome: giusto }] : []);
  }
  async function salvaCambi(daFare) {
    if (occupato) return;
    errore.textContent = "";
    if (!daFare.length) { errore.textContent = "Non c'è niente di cambiato da salvare."; return; }
    // Due piatti con lo stesso nome corto in cucina non si distinguono: meglio accorgersene qui. I piatti si
    // confrontano fra loro e le aggiunte fra loro («Bufala» pizza e «Bufala» aggiunta possono convivere).
    const doppio = (lista, cosa) => {
      const usati = new Map();
      lista.forEach((p) => { const cambio = daFare.find((d) => d.piatto.id === p.id); const n = (cambio ? cambio.nome : String(p.nome_cassa || "").trim()) || p.nome; const k = n.toLocaleLowerCase("it"); usati.set(k, (usati.get(k) || []).concat(p.nome)); });
      const d = daFare.find((x) => x.nome && lista.indexOf(x.piatto) >= 0 && usati.get(x.nome.toLocaleLowerCase("it")).length > 1);
      return d ? "«" + d.nome + "» sarebbe il nome di più " + cosa + " (" + usati.get(d.nome.toLocaleLowerCase("it")).join(" / ") + "): in cucina non si distinguerebbero. Cambiane uno." : "";
    };
    const sbaglio = doppio(piatti, "piatti") || doppio(aggiunte, "aggiunte");
    if (sbaglio) { errore.textContent = sbaglio; return; }
    occupato = true;
    try {
      let n = 0;
      for (const d of daFare) { await ctx.dati.salvaNomeCassa(d.piatto.id, d.nome); n += 1; lavoro.textContent = n + " di " + daFare.length + "…"; }
      fattoOra = n + (n === 1 ? " nome salvato" : " nomi salvati") + ". In cassa e sulle comande si vede alla prossima apertura."; ridisegna();
    } catch (e) { lavoro.textContent = ""; errore.textContent = (e.message || "Non riuscito.") + " Quelli già fatti restano: riprova per gli altri."; occupato = false; }
  }
  // Tutti i reparti fra cui scegliere: quelli previsti, quelli già in uso, e «non in cassa».
  const tutti = Array.from(new Set(regole.REPARTI.concat(regole.elenco(piatti)))).concat(regole.NASCOSTO);
  let occupato = false;
  async function inBlocco(lista, fatto) {
    if (occupato || !lista.length) return;
    occupato = true; errore.textContent = "";
    try {
      let n = 0;
      for (const x of lista) { await ctx.dati.salvaReparto(x.piatto.id, x.reparto); n += 1; lavoro.textContent = n + " di " + lista.length + "…"; }
      fattoOra = fatto(n); ridisegna();
    } catch (e) { lavoro.textContent = ""; errore.textContent = (e.message || "Non riuscito.") + " Quelli già fatti restano: riprova per gli altri."; occupato = false; }
  }
  async function sposta(p, reparto) {
    try { await ctx.dati.salvaReparto(p.id, reparto); fattoOra = "«" + p.nome + "» ora sta in " + (reparto || "«" + (p.categoria || "Senza categoria") + "» (la sua categoria)") + "."; ridisegna(); }
    catch (e) { errore.textContent = e.message || "Non salvato."; }
  }
  // Un piatto: toccandolo si aprono i reparti fra cui scegliere, a tasti (niente tendina).
  // Il nome corto di quel piatto: vale per qualsiasi piatto, anche se il suo nome non è lungo.
  const campoNome = (p) => {
    const c = h("input", { type: "text", value: String(p.nome_cassa || "").trim(), placeholder: p.nome, maxlength: "40", autocomplete: "off", "aria-label": "Nome in cassa di " + p.nome });
    const salva = () => salvaUnNome(p, c.value);
    c.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); salva(); } });
    return [h("p", { class: "nota", style: "padding: 0 .8rem" }, "Nome in cassa e sulle comande (vuoto = il suo nome):"),
      h("div", { class: "azioni", style: "padding: 0 .8rem .8rem" }, h("span", { class: "dose" }, c, h("button", { type: "button", class: "primario", onclick: salva }, "Salva il nome")))];
  };
  const bolloCorto = (p) => (String(p.nome_cassa || "").trim() ? h("span", { class: "bollo" }, "in cassa: " + String(p.nome_cassa).trim()) : null);
  const rigaAggiunta = (p) => h("details", { class: "tendina" },
    h("summary", {}, h("strong", {}, p.nome), h("span", { class: "nota" }, p.prezzo_listino != null ? euro(p.prezzo_listino) : "senza prezzo"), h("span", { class: "bollo" }, "aggiunta"), bolloCorto(p)),
    campoNome(p));
  const rigaPiatto = (p) => {
    if (vero(p.aggiunta)) return rigaAggiunta(p);
    const suo = regole.repartoDi(p), aMano = String(p.reparto_cassa || "").trim();
    const nuovo = h("input", { type: "text", placeholder: "un reparto nuovo", "aria-label": "Reparto nuovo per " + p.nome, autocomplete: "off", maxlength: "40", class: "corto" });
    return h("details", { class: "tendina" },
      h("summary", {}, h("strong", {}, p.nome), h("span", { class: "nota" }, p.prezzo_listino != null ? euro(p.prezzo_listino) : "senza prezzo"),
        cerca ? h("span", { class: "bollo" }, suo) : null, bolloCorto(p), p.stato === "da_completare" ? h("span", { class: "bollo da_completare" }, "senza ricetta") : null),
      h("p", { class: "nota", style: "padding: 0 .8rem" }, "In magazzino è in «" + (p.categoria || "Senza categoria") + "». Sposta in:"),
      h("div", { class: "azioni", style: "padding: 0 .8rem .8rem" },
        tutti.map((r) => h("button", { type: "button", class: r === suo ? "primario" : "", disabled: r === suo, onclick: () => sposta(p, r) }, r)),
        aMano ? h("button", { type: "button", class: "leggero", onclick: () => sposta(p, "") }, "Togli il reparto (torna alla categoria)") : null,
        h("span", { class: "dose" }, nuovo, h("button", { type: "button", onclick: () => { const r = regole.pulisciReparto(nuovo.value); if (r) sposta(p, r); } }, "Crea e sposta"))),
      campoNome(p));
  };
  const reparti = regole.elenco(piatti);
  const nascosti = piatti.filter((p) => !regole.inCassa(p));
  if (aperto != null && reparti.indexOf(aperto) < 0 && aperto !== regole.NASCOSTO && aperto !== AGGIUNTE) aperto = null;
  const campoCerca = h("input", { type: "search", placeholder: "Cerca un piatto o un'aggiunta", "aria-label": "Cerca un piatto o un'aggiunta", autocomplete: "off", value: cerca });
  const zona = h("div", {});
  function disegnaZona() {
    const lista = cerca ? filtra(piatti.concat(aggiunte), cerca, "").slice(0, 40)
      : aperto == null ? [] : aperto === AGGIUNTE ? aggiunte.slice().sort((a, b) => String(a.nome).localeCompare(String(b.nome), "it")) : piatti.filter((p) => regole.repartoDi(p) === aperto).sort((a, b) => String(a.nome).localeCompare(String(b.nome), "it"));
    zona.replaceChildren(...(cerca || aperto != null ? [h("h3", {}, cerca ? "Trovati" : aperto + " (" + lista.length + ")"),
      lista.length ? h("div", {}, lista.map(rigaPiatto)) : h("p", { class: "nota" }, "Nessun piatto così.")] : [h("p", { class: "nota" }, "Tocca un reparto per vedere i suoi piatti, oppure cerca un piatto per nome. Aprendo un piatto puoi spostarlo di reparto e dargli il nome corto.")]));
  }
  campoCerca.addEventListener("input", () => { cerca = campoCerca.value.trim(); disegnaZona(); });
  disegnaZona();
  return h("section", {},
    h("div", { class: "testata" }, h("h2", {}, "Reparti della cassa")),
    h("p", { class: "nota" }, "Sono i gruppi in cui si scelgono i piatti quando si prende una comanda. Valgono solo per la cassa: categorie, costi, magazzino e menu restano come sono. Un piatto senza reparto resta nella sua categoria."),
    messaggio ? h("p", { class: "nota" }, "✓ " + messaggio) : null, errore, lavoro,
    proposte.length ? h("div", { class: "scheda" },
      h("p", {}, h("strong", {}, proposte.length + (proposte.length === 1 ? " piatto può" : " piatti possono") + " essere messi a posto da soli"), ", guardando nome e categoria: vini con i vini, birre con le birre, acqua negli analcolici, insalate con i contorni, coperto e arrotondamenti fuori dalla cassa."),
      h("p", { class: "nota" }, "Non tocca quelli che hai già spostato a mano. Dopo puoi correggere ogni piatto uno per uno."),
      h("div", { class: "azioni" }, h("button", { type: "button", class: "primario", onclick: () => inBlocco(proposte, (n) => n + " piatti messi nei reparti. In cassa si vede alla prossima apertura.") }, "Metti a posto i " + proposte.length + " piatti"))) : null,
    altrove.length ? h("details", { class: "tendina", open: "" },
      h("summary", {}, h("strong", {}, altrove.length + (altrove.length === 1 ? " piatto starebbe" : " piatti starebbero") + " meglio in un altro reparto")),
      h("p", { class: "nota", style: "padding: 0 .8rem" }, "Sono già in un reparto, ma secondo le regole di oggi andrebbero altrove (per esempio il vino sfuso con le bevande). Guarda l'elenco: se va bene li sposto tutti; quelli che vuoi lasciare dove sono li rimetti a mano dopo."),
      h("ul", { class: "lista", style: "padding: 0 .8rem" }, altrove.map((x) => h("li", { class: "riga" }, h("strong", {}, x.piatto.nome), h("span", { class: "nota" }, regole.repartoDi(x.piatto) + " → " + x.reparto)))),
      h("div", { class: "azioni", style: "padding: 0 .8rem .8rem" }, h("button", { type: "button", class: "primario", onclick: () => inBlocco(altrove, (n) => n + " piatti spostati nel reparto nuovo.") }, "Sposta questi " + altrove.length))) : null,
    h("h3", {}, "Nomi corti per la cassa"),
    h("p", { class: "nota" }, "In cassa e sulle comande di cucina un nome corto si legge prima e non va a capo sulla carta. Il nome vero non cambia: resta nel menu, nel magazzino e sul preconto del cliente. Per abbreviare un piatto qualsiasi o un'aggiunta, cercalo più sotto e aprilo."),
    lunghi.length ? h("details", { class: "tendina", open: "" },
      h("summary", {}, h("strong", {}, lunghi.length + (lunghi.length === 1 ? " piatto ha" : " piatti hanno") + " un nome lungo")),
      h("p", { class: "nota", style: "padding: 0 .8rem" }, "Accanto a ognuno c'è una proposta: correggila come vuoi. Se lasci il campo vuoto, quel piatto tiene il suo nome."),
      h("ul", { class: "lista", style: "padding: 0 .8rem" }, lunghi.map((x) => rigaNome(x.piatto, x.proposta))),
      h("div", { class: "azioni", style: "padding: 0 .8rem .8rem" }, h("button", { type: "button", class: "primario", onclick: () => salvaNomi(new Set(lunghi.map((x) => x.piatto.id))) }, "Salva questi nomi corti"))) : h("p", { class: "nota" }, "✓ Nessun piatto ha un nome lungo senza il suo nome corto."),
    conCorto.length ? h("details", { class: "tendina" },
      h("summary", {}, h("strong", {}, "Hanno già un nome corto"), h("span", { class: "nota" }, String(conCorto.length))),
      h("p", { class: "nota", style: "padding: 0 .8rem" }, "Per cambiarlo riscrivilo; per toglierlo svuota il campo."),
      h("ul", { class: "lista", style: "padding: 0 .8rem" }, conCorto.map((p) => rigaNome(p, String(p.nome_cassa || "").trim()))),
      h("div", { class: "azioni", style: "padding: 0 .8rem .8rem" }, h("button", { type: "button", onclick: () => salvaNomi(new Set(conCorto.map((p) => p.id))) }, "Salva le modifiche"))) : null,
    h("h3", {}, "In cassa oggi si vede così"),
    h("nav", { class: "secondario" }, aggiunte.length ? h("button", { type: "button", class: !cerca && aperto === AGGIUNTE ? "qui primario" : "", onclick: () => { aperto = AGGIUNTE; cerca = ""; campoCerca.value = ""; ridisegna(); } }, AGGIUNTE + " · " + aggiunte.length) : null,
      reparti.map((r) => h("button", { type: "button", class: !cerca && r === aperto ? "qui primario" : "", onclick: () => { aperto = r; cerca = ""; campoCerca.value = ""; ridisegna(); } },
      r + " · " + piatti.filter((p) => regole.repartoDi(p) === r).length)),
      nascosti.length ? h("button", { type: "button", class: "leggero" + (!cerca && aperto === regole.NASCOSTO ? " qui" : ""), onclick: () => { aperto = regole.NASCOSTO; cerca = ""; campoCerca.value = ""; ridisegna(); } }, regole.NASCOSTO + " · " + nascosti.length) : null),
    campoCerca, zona,
    scelti.length ? h("details", { class: "tendina" }, h("summary", {}, h("strong", {}, "Tornare com'era prima")),
      h("p", { class: "nota", style: "padding: 0 .8rem" }, "Toglie il reparto di cassa a tutti i " + scelti.length + " piatti che ce l'hanno: in cassa tornano le categorie del magazzino."),
      h("div", { class: "azioni", style: "padding: 0 .8rem .8rem" }, h("button", { type: "button", class: "pericolo", onclick: () => inBlocco(scelti.map((p) => ({ piatto: p, reparto: "" })), (n) => "Tolto il reparto a " + n + " piatti: in cassa tornano le categorie.") }, "Togli tutti i reparti"))) : null);
}
