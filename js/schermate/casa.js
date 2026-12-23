// La Home: da qui si va in ogni pagina con un tocco. È la prima cosa che si vede aprendo l'app,
// e ci si torna da ovunque col tasto della casina accanto a «Indietro».
import { h } from "../dom.js";
import * as motore from "../motore.js";
import { inRitardo } from "../ordini.js";
import { SFONDI, sfondoScelto, scegliSfondo } from "../sfondo.js";
import { novitaMenu } from "./menu.js";
import * as fattureClienti from "../pos/fatture.js";

const LAVORO = [
  ["magazzino", "📦", "Magazzino", "quanta merce c'è"],
  ["inventario", "📋", "Inventario", "conta tutto il magazzino"],
  ["fatture", "🧾", "Fatture", "la merce che arriva"],
  ["spesa", "🛒", "Spesa", "cosa ordinare"],
  ["ordini", "📝", "Ordini", "inviati, in attesa di fattura"],
  ["cassa", "🧮", "Cassa", "le vendite di ogni sera"],
  ["prenotazioni", "📅", "Prenotazioni", "telefono e TheFork"],
  ["costi", "💶", "Costi", "food cost e margini"],
  ["andamento", "📈", "Andamento", "grafici e sprechi"],
  ["dashboard", "🖥️", "Dashboard", "incassi, coperti, piatti venduti"],
];
// La cassa nuova: si prepara qui (tavoli, codici del personale) e si usa nella sua pagina a parte.
const CASSA_NUOVA = [
  ["pos", "🧾", "Apri la cassa", "tavoli e comande"],
  ["sala", "🪑", "Sala", "i tavoli del locale"],
  ["personale", "👥", "Personale", "codici e permessi"],
  ["stampanti", "🖨", "Stampanti", "cosa esce dove"],
  ["reparti", "🗂", "Reparti", "i gruppi di piatti in cassa"],
  ["lettori", "💳", "Lettori", "lettori di carte"],
  ["registratore", "🧾", "Registratore", "scontrino fiscale"],
  ["dispositivi", "📱", "Dispositivi", "tablet collegati alla cassa"],
  ["giornate", "💰", "Giornate", "aperture, chiusure, contanti"],
  ["fatture-clienti", "📄", "Fatture ai clienti", "i file da caricare su Aruba"],
  ["cruscotto", "📊", "Incasso al cruscotto", "la sera alla dashboard"],
];
const ANAGRAFICA = [
  ["piatti", "🍽️", "Menu", "i piatti che vendi"],
  ["preparazioni", "🍲", "Preparazioni", "impasti, sughi, salse"],
  ["articoli", "🏷️", "Articoli", "ciò che compri"],
  ["fornitori", "🚚", "Fornitori", "da chi compri, e i preventivi"],
];

// In fondo alla Home: gli sfondi fra cui scegliere. Si prova con un tocco, la scelta resta su questo dispositivo.
function sceltaSfondo() {
  const tasti = SFONDI.map((s) => h("button", { type: "button", class: "sfondo-prova", "aria-pressed": sfondoScelto() === s[0] ? "true" : "false",
    onclick: (ev) => {
      scegliSfondo(s[0]);
      ev.currentTarget.parentNode.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", b === ev.currentTarget ? "true" : "false"));
    } },
    h("span", { class: "campione", style: "background: linear-gradient(180deg, " + s[2] + ", " + s[3] + ")" }), h("span", {}, s[1])));
  return h("details", { class: "tendina" }, h("summary", {}, h("strong", {}, "Sfondo del programma"), h("span", { class: "nota" }, "tocca per provarli")),
    h("div", { class: "sfondi", style: "padding: 0 .8rem .8rem" }, tasti));
}

export async function pagina(ctx) {
  // Qualche numero sui riquadri, per sapere dove guardare prima. Se i conti non riescono, la Home si apre lo stesso.
  const segni = {};
  let collegaMenu = false; // con novità dal menu, il riquadro «Menu» porta dritto alla pagina che le sistema
  try {
    const c = motore.prepara(await ctx.dati.perIConti(ctx.ristorante));
    const sottoZero = motore.cruscotto(c).filter((p) => p.attivo && p.giacenzaNegativa).length;
    if (sottoZero) segni.magazzino = ["rifiutato", sottoZero + " sotto zero"];
    const daOrdinare = motore.spesa(c).righe.length;
    if (daOrdinare) segni.spesa = ["da_completare", daOrdinare + " da ordinare"];
    const daCaricare = (await ctx.dati.fatture()).filter((f) => f.stato === "da_caricare").length;
    if (daCaricare) segni.fatture = ["da_completare", daCaricare + " da caricare"];
    const ordini = (await ctx.dati.ordini()).filter((o) => o.stato === "aperto");
    const ritardi = ordini.filter((o) => inRitardo(o, Date.now())).length;
    if (ritardi) segni.ordini = ["rifiutato", ritardi === 1 ? "1 fattura in ritardo" : ritardi + " fatture in ritardo"];
    else if (ordini.length) segni.ordini = ["da_completare", ordini.length + " in attesa"];
    const arrivati = (await ctx.dati.preventivi()).filter((p) => p.stato === "inviato").length;
    if (arrivati) segni.fornitori = ["da_completare", arrivati === 1 ? "1 preventivo da controllare" : arrivati + " preventivi da controllare"];
    try { const b = JSON.parse(localStorage.getItem("erp.inventario." + ctx.ristorante.id) || "null");
      if (b && b.conteggi && Object.keys(b.conteggi).length) segni.inventario = ["da_completare", "in corso: " + Object.keys(b.conteggi).length + " contati"]; } catch (e) { /* niente segno */ }
    const senzaDistinta = Array.from(c.piatti.values()).filter((p) => p.stato === "da_completare" && !p.senza_merce).length;
    if (senzaDistinta) segni.piatti = ["da_completare", senzaDistinta + " senza distinta"];
    // Le novità del menu digitale passano davanti: prima si portano qui i piatti, poi si fanno le distinte.
    const dalMenu = await novitaMenu(ctx);
    if (dalMenu) { segni.piatti = ["da_completare", dalMenu + " novità dal menu"]; collegaMenu = true; }
  } catch (e) { /* i riquadri restano senza numeri */ }
  // Le fatture ai clienti da portare su Aruba: il venerdì a mezzogiorno diventa un richiamo in cima alla Home.
  let richiamo = null;
  if (ctx.titolare) {
    try {
      const eventi = await ctx.dati.eventiCassa();
      let collegata = false;
      try { collegata = !!((await ctx.dati.arubaStato()) || {}).collegato; } catch (e) { collegata = false; }
      const p = collegata ? null : fattureClienti.promemoriaCarico(fattureClienti.daFatturare(eventi), new Date());
      if (p) { segni["fatture-clienti"] = [p.dovuto ? "rifiutato" : "da_completare", p.quante + " da caricare"]; if (p.dovuto) richiamo = p.testo; }
    } catch (e) { /* niente richiamo */ }
  }

  const riquadro = (v) => h("a", { class: "reparto-icona pagina-" + v[0] + (segni[v[0]] && segni[v[0]][0] === "rifiutato" && v[0] === "ordini" ? " allarme" : ""), href: v[0] === "pos" ? "pos.html" : "#/" + (v[0] === "piatti" && collegaMenu ? "allinea-menu" : v[0]) },
    h("span", { class: "icona" }, v[1]), h("strong", {}, v[2]), h("span", { class: "nota" }, v[3]),
    segni[v[0]] ? h("span", { class: "bollo " + segni[v[0]][0] }, segni[v[0]][1]) : null);
  return h("section", { class: "casa" },
    richiamo ? h("a", { class: "nota avviso richiamo-fatture", role: "alert", href: "#/fatture-clienti" }, richiamo + ". Tocca qui per scaricarle tutte.") : null,
    // la dashboard mostra gli incassi: la vede solo il titolare
    h("div", { class: "griglia-reparti" }, LAVORO.filter((v) => v[0] !== "dashboard" || ctx.titolare).map(riquadro)),
    ctx.titolare ? [h("h3", {}, "Cassa nuova"), h("div", { class: "griglia-reparti" }, CASSA_NUOVA.map(riquadro))] : null,
    h("h3", {}, "Anagrafica"),
    h("div", { class: "griglia-reparti" }, ANAGRAFICA.map(riquadro)),
    sceltaSfondo());
}
