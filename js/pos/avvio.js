// La cassa nuova (POS): pagina a parte, stesso archivio del magazzino. Vedi PROGETTO-CASSA.md.
// Tappa 3: si entra col proprio codice, si vedono i tavoli, si apre/sposta/annulla un conto, e ogni cosa
// finisce nel registro. Comande, stampe e incassi arrivano con le tappe successive.
import { CONFIG } from "../config.js";
import { VERSIONE } from "../versione.js";
import { creaArchivio } from "../archivio.js";
import { creaDati } from "../dati.js";
import { apriCopia } from "../copia.js";
import { TABELLE_CASSA } from "../allinea.js";
import { creaDispositivo } from "./dispositivo.js";
import { h, vuoto } from "../dom.js";
import { nuovoId } from "../numeri.js";
import { schermataAccesso, schermataScegliRistorante } from "../schermate/accesso.js";
import { applicaSfondo, sfondoScelto } from "../sfondo.js";
import * as regole from "./regole.js";
import { vistaConto, leggiBozza, bozzaFerma } from "./comanda.js";
import { euro, centesimi } from "../numeri.js";
import * as portaMenu from "./porta-menu.js";
import * as prenotazioni from "../prenotazioni.js";
import * as giornata from "./giornata.js";
import * as regoleLettori from "./lettori.js";
import * as stampa from "./stampa.js";
import * as fiscale from "./fiscale.js";
import * as fatture from "./fatture.js";
import * as cruscotto from "./cruscotto.js";
import * as registro from "./registro.js";
import * as tastiNumeri from "./tastierino.js";   // «tastierino» qui è già il tastierino del codice personale
import { immagineQR } from "../qr.js";

const radice = document.getElementById("app");
try { applicaSfondo(sfondoScelto()); } catch (e) { /* resta lo sfondo di serie */ }

function archivioScelto() {
  let nome = null;
  try { nome = localStorage.getItem("erp.archivio"); } catch (e) { nome = null; }
  return CONFIG.archivi[nome] ? nome : CONFIG.predefinito;
}
const nomeArchivio = archivioScelto();
const archivio = creaArchivio({ nome: nomeArchivio, deposito: localStorage,
  url: CONFIG.archivi[nomeArchivio].url, chiave: CONFIG.archivi[nomeArchivio].chiave });

// Il collegamento di questo dispositivo alla cassa (tablet e telefoni del ristorante): vedi dispositivo.js.
// Chi è entrato con email e password (il titolare, dal suo computer) usa la cassa anche senza collegamento.
const collegato = creaDispositivo({ nome: nomeArchivio, deposito: localStorage,
  url: CONFIG.archivi[nomeArchivio].url, chiave: CONFIG.archivi[nomeArchivio].chiave });

// Il nome di questo dispositivo nel registro: quello dato dal titolare se è collegato, altrimenti nasce una volta e resta.
function dispositivo() {
  if (ctx && ctx.dispositivo) return ctx.dispositivo.nome;
  try {
    let d = localStorage.getItem("pos.dispositivo");
    if (!d) { d = "cassa-" + Math.random().toString(36).slice(2, 6); localStorage.setItem("pos.dispositivo", d); }
    return d;
  } catch (e) { return "cassa"; }
}

// Niente blocco automatico: la cassa resta aperta sulla persona che ha messo il codice finché qualcuno non preme
// «Cambia persona» (scelta del titolare, 05/12: richiedere il codice ogni minuto rallentava il servizio).
const RINFRESCO = 15000;  // ogni quanto la sala si ridisegna da sola (per vedere ciò che fanno gli altri dispositivi)
let ctx = null;           // { ristorante, dati }
let chi = null;           // la persona entrata col suo codice
let vista = "sala";
let contoAperto = null;   // il conto che si sta guardando (vista «conto»)
let zona = null;
let ultimoTocco = Date.now();
let foglioAperto = null;
let avviso = "";
let giro = 0;

["pointerdown", "keydown"].forEach((e) => document.addEventListener(e, () => { ultimoTocco = Date.now(); }, true));
setInterval(() => {
  if (!ctx) return;
  // La sala si ridisegna da sola; il conto solo finché ha fogli in stampa (per vedere «stampata» o «NON stampata»).
  // Mai due ridisegni automatici accavallati: se uno è ancora in corso (rete lenta) il successivo lo scarterebbe,
  // e lo schermo non si aggiornerebbe mai.
  if (chi && !disegnando && (vista === "sala" || (vista === "conto" && inStampa)) && !foglioAperto && Date.now() - ultimoTocco > 3000) disegna();
  controllaChiusura();
  controllaCruscotto();
  diCopertiAlMenu();
}, 5000);
// Una volta al minuto: i coperti dei conti TheFork incassati vanno al programma del menu, che li fa scrivere
// su TheFork quando sono meno dei prenotati. Se manca la rete si riprova al giro dopo; ogni conto si dice una volta.
let copertiDetti = 0, copertiInCorso = false;
async function diCopertiAlMenu() {
  if (!ctx || copertiInCorso || Date.now() - copertiDetti < 60000) return;
  const porta = portaMenu.portaPer(ctx.ristorante, ctx.dati);
  if (!porta) return;
  copertiInCorso = true; copertiDetti = Date.now();
  try {
    const chiave = "pos.thefork.coperti";
    let detti = {};
    try { detti = JSON.parse(localStorage.getItem(chiave) || "{}") || {}; } catch (e) { detti = {}; }
    const conti = Array.from(regole.conti(await ctx.dati.eventiCassa()).values());
    const lista = portaMenu.copertiDaDire(conti, detti);
    if (!lista.length) return;
    for (const x of lista) {
      try { await porta.coperti(x.id, x.coperti); detti[x.conto] = x.segno; } catch (e) { /* si riprova tra un minuto */ }
    }
    // si tengono solo i conti ancora recenti, così l'elenco non cresce
    const vivi = {};
    conti.forEach((k) => { if (detti[k.id] && Date.now() - Date.parse(k.chiuso_il || "") < 48 * 3600e3) vivi[k.id] = detti[k.id]; });
    try { localStorage.setItem(chiave, JSON.stringify(vivi)); } catch (e) { /* pazienza: si ridice */ }
  } catch (e) { /* niente: riprova al prossimo giro */ }
  finally { copertiInCorso = false; }
}
let ultimoRinfresco = 0;

// Quando si sta prendendo una comanda la pagina deve stare ferma: scorrono solo l'elenco dei piatti e la comanda
// (vedi «in-comanda» in stile.css). Il segno sul body si mette e si toglie qui, a ogni schermata.
// Un dispositivo collegato col codice (non entrato con email e password) è un tablet per prendere le comande ai tavoli:
// lì si vede solo ciò che serve a chi serve — piatti, turni, prenotazione, preconto. Incassi, sconti, omaggi, cassa di
// giornata e registro restano sulla cassa vera, dove si entra come titolare (deciso dal titolare il 27/12/2026).
const soloComande = () => !!(ctx && ctx.dispositivo);
function mostra(nodo) { radice.replaceChildren(nodo); document.body.classList.toggle("in-comanda", !!radice.querySelector(".comanda-corpo")); }
// Un campo dove si scrivono soldi: solo cifre, la virgola si mette da sola («3550» → «35,50», vedi numeri.centesimi).
// La regola è la prima cosa che succede a ogni tasto: chi ascolta il campo dopo trova già il valore con la virgola.
function campoSoldi(attributi) {
  return h("input", Object.assign({ type: "text", inputmode: "numeric", autocomplete: "off", oninput: (ev) => { ev.target.value = centesimi(ev.target.value); } }, attributi));
}
function chiudiFoglio() { if (foglioAperto) { foglioAperto.remove(); foglioAperto = null; } }
function foglio(titolo, ...contenuto) {
  chiudiFoglio();
  const velo = h("div", { class: "velo", onclick: (ev) => { if (ev.target === velo) chiudiFoglio(); } },
    h("div", { class: "foglio", role: "dialog", "aria-label": titolo },
      h("div", { class: "testata" }, h("h3", {}, titolo), h("button", { type: "button", onclick: chiudiFoglio }, "Chiudi")), contenuto));
  foglioAperto = velo;
  document.body.append(velo);
  return velo;
}

function guasto(e) {
  if (e && e.tipo === "sessione") {
    // Un dispositivo spento dal titolare: si scollega e si cancella dal dispositivo ciò che aveva in copia.
    const era = !!(ctx && ctx.dispositivo);
    ctx = null; chi = null; chiudiFoglio();
    if (era || collegato.collegato()) {
      collegato.scollega();
      apriCopia().then((c) => c.svuota(nomeArchivio + "|disp:")).catch(() => { /* resta sul dispositivo, ma senza chiave non si aggiorna più */ });
      return mostra(schermataCollega("Questo dispositivo non è più collegato alla cassa: l'ha spento il titolare, oppure va collegato di nuovo."));
    }
    return parti();
  }
  mostra(h("main", { class: "centro" }, h("p", { class: "errore", role: "alert" }, (e && e.message) || "Qualcosa non ha funzionato."),
    h("button", { onclick: parti }, "Riprova")));
}

// Un dispositivo non ancora collegato: si scrive il codice di otto cifre creato dal magazzino.
function schermataCollega(detto) {
  const codice = h("input", { type: "text", inputmode: "numeric", autocomplete: "off", maxlength: "9", class: "codice-collega",
    placeholder: "0000 0000", "aria-label": "Codice di collegamento" });
  const errore = h("p", { class: "errore", role: "alert" });
  const tasto = h("button", { type: "submit", class: "primario" }, "Collega");
  const piu = Object.keys(CONFIG.archivi).length > 1;
  const cambia = (n) => { try { localStorage.setItem("erp.archivio", n); } catch (e) { /* resta */ } location.reload(); };
  return h("main", { class: "centro" },
    h("h1", {}, "Cassa"),
    detto ? h("p", { class: "nota avviso" }, detto) : null,
    detto ? null : h("p", { class: "sotto" }, "Questo dispositivo non è ancora collegato."),
    h("form", { class: "scheda", onsubmit: async (ev) => {
      ev.preventDefault();
      errore.textContent = ""; tasto.disabled = true;
      try { await collegato.collega(codice.value); parti(); }
      catch (e) { errore.textContent = e.message || "Non riuscito."; tasto.disabled = false; }
    } },
      h("label", {}, h("span", { class: "etichetta" }, "Codice di collegamento (otto cifre)"), codice),
      errore, h("div", { class: "azioni" }, tasto)),
    h("p", { class: "nota" }, "Il codice lo crea il titolare dal magazzino, alla pagina Dispositivi: si può inquadrare il QR con la fotocamera oppure scrivere qui le otto cifre. Vale dieci minuti e una volta sola."),
    piu ? h("p", { class: "nota" }, "Archivio: " + CONFIG.archivi[nomeArchivio].nome + ". ",
      Object.keys(CONFIG.archivi).filter((k) => k !== nomeArchivio).map((k) => h("button", { type: "button", class: "leggero", onclick: () => cambia(k) }, "Passa a " + CONFIG.archivi[k].nome))) : null,
    h("div", { class: "azioni" }, h("button", { type: "button", class: "leggero", onclick: () =>
      mostra(schermataAccesso(archivio, parti, piu ? { archivi: CONFIG.archivi, scelto: nomeArchivio, cambia: cambia } : null)) }, "Sono il titolare: entro con email e password")),
    h("footer", {}, "Versione " + VERSIONE));
}

// La cassa su un dispositivo collegato: il ristorante è quello del collegamento, e si tengono solo le tabelle della cassa.
async function partiDispositivo() {
  const c = collegato.collegamento();
  let ristorante = c.ristorante;
  try {
    const fresco = (await collegato.leggi("ristoranti"))[0];
    if (fresco) { ristorante = fresco; collegato.ricordaRistorante(fresco); }
  } catch (e) { if (e.tipo !== "rete") throw e; } // senza rete si parte con ciò che si sapeva
  const spazio = nomeArchivio + "|disp:" + c.dispositivo.id + "|" + ristorante.id;
  ctx = { ristorante: ristorante, dispositivo: c.dispositivo, spazio: spazio,
    dati: creaDati(collegato, ristorante.id, await apriCopia(), spazio, { tabelle: TABELLE_CASSA }) };
  blocca();
}

// Il codice arrivato inquadrando il QR del magazzino (pos.html#collega=12345678). Si legge una volta sola e si
// toglie subito dall'indirizzo, così non resta nella cronologia e non si riusa ricaricando la pagina.
function codiceDalQR() {
  const m = /^#collega=(\d{8})$/.exec(location.hash || "");
  if (!m) return null;
  try { history.replaceState(null, "", location.pathname + location.search); } catch (e) { location.hash = ""; }
  return m[1];
}
let codiceInArrivo = codiceDalQR();

async function parti() {
  try {
    if (codiceInArrivo) {
      const codice = codiceInArrivo; codiceInArrivo = null;
      // Un dispositivo già collegato resta com'è: per cambiarlo va prima spento dal magazzino.
      if (!collegato.collegato()) {
        mostra(h("main", { class: "centro" }, h("h1", {}, "Cassa"), h("p", { class: "sotto" }, "Collego questo dispositivo…")));
        try { await collegato.collega(codice); }
        catch (e) { return mostra(schermataCollega(e.tipo === "rete" ? "Non riesco a raggiungere l'archivio: controlla la connessione e inquadra di nuovo il QR, oppure scrivi le otto cifre." : "Il QR non vale più (dura dieci minuti e una volta sola). Creane uno nuovo dal magazzino, pagina Dispositivi.")); }
      }
    }
    if (collegato.collegato()) return await partiDispositivo();
    if (!archivio.utente()) return mostra(schermataCollega());
    // Stessi ricordi del magazzino: ristoranti visti l'ultima volta (per aprirsi senza rete) e ristorante preferito.
    const uid = archivio.utente().id;
    const chiaveInizio = "erp.inizio." + nomeArchivio + "." + uid, chiavePreferito = "erp.ristorante." + uid;
    let ricordo = null;
    try { ricordo = JSON.parse(localStorage.getItem(chiaveInizio) || "null"); } catch (e) { ricordo = null; }
    let ristoranti;
    try { ristoranti = await archivio.leggi("ristoranti", {}, "nome.asc"); }
    catch (e) { if (e.tipo !== "rete" || !ricordo) throw e; ristoranti = ricordo.ristoranti; }
    if (!ristoranti.length) return mostra(h("main", { class: "centro" }, vuoto("Prima crea il ristorante dal magazzino."), h("a", { class: "pulsante", href: "index.html" }, "Vai al magazzino")));
    let preferito = null;
    try { preferito = localStorage.getItem(chiavePreferito); } catch (e) { preferito = null; }
    const scelto = ristoranti.find((r) => r.id === preferito) || (ristoranti.length === 1 ? ristoranti[0] : null);
    if (!scelto) {
      return mostra(schermataScegliRistorante(ristoranti, (r) => { try { localStorage.setItem(chiavePreferito, r.id); } catch (e) { /* si richiede */ } parti(); }, () => { location.href = "index.html"; }));
    }
    ctx = { ristorante: scelto, dati: creaDati(archivio, scelto.id, await apriCopia(), nomeArchivio + "|" + uid + "|" + scelto.id, { tabelle: TABELLE_CASSA }) };
    blocca();
  } catch (e) { guasto(e); }
}

// ----- il tastierino del codice -----
// alCodice(persona) → una frase d'errore se non va bene, niente se va bene.
function tastierino(titolo, sotto, alCodice, annulla) {
  let cifre = "";
  let occupato = false;
  const punti = h("div", { class: "punti", "aria-hidden": "true" });
  const errore = h("p", { class: "errore", role: "alert" });
  const segna = () => punti.replaceChildren(...[0, 1, 2, 3].map((i) => h("span", { class: i < cifre.length ? "pieno" : "" })));
  async function premi(c) {
    if (occupato) return;
    if (c === "⌫") { cifre = cifre.slice(0, -1); errore.textContent = ""; return segna(); }
    if (cifre.length >= 4) return;
    cifre += c; segna();
    if (cifre.length < 4) return;
    occupato = true;
    let detto = "";
    try {
      const persone = await ctx.dati.personale();
      const impronta = await regole.improntaCodice(ctx.ristorante.id, cifre);
      const p = regole.personaDaImpronta(persone, impronta);
      detto = p ? (await alCodice(p)) || "" : "Codice sbagliato.";
    } catch (e) { detto = e.message || "Non riesco a controllare il codice."; }
    occupato = false;
    if (detto) { cifre = ""; segna(); errore.textContent = detto; }
  }
  segna();
  const nodo = h("div", { class: "tastierino-scheda" },
    h("h2", {}, titolo), sotto ? h("p", { class: "nota" }, sotto) : null, punti, errore,
    h("div", { class: "tastierino" }, ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"].map((c) =>
      (c ? h("button", { type: "button", class: "tasto-cifra", onclick: () => premi(c) }, c) : h("span", {})))),
    annulla ? h("div", { class: "azioni" }, h("button", { type: "button", class: "leggero", onclick: annulla }, "Annulla")) : null);
  nodo.tabIndex = -1;
  nodo.addEventListener("keydown", (ev) => { if (/^\d$/.test(ev.key)) premi(ev.key); else if (ev.key === "Backspace") premi("⌫"); });
  setTimeout(() => nodo.focus(), 0);
  return nodo;
}

// Le impostazioni del ristorante (per esempio il prezzo del coperto) si rileggono ogni volta che la cassa torna
// al tastierino: così un prezzo cambiato dal magazzino arriva senza dover chiudere e riaprire la cassa.
async function rinfrescaRistorante() {
  if (!ctx) return;
  const mio = ctx;
  try {
    const letti = mio.dispositivo ? await collegato.leggi("ristoranti") : await archivio.leggi("ristoranti", { id: mio.ristorante.id });
    const fresco = (letti || []).find((r) => r.id === mio.ristorante.id);
    if (fresco && ctx === mio) { Object.assign(mio.ristorante, fresco); if (mio.dispositivo) collegato.ricordaRistorante(mio.ristorante); }
  } catch (e) { if (e && e.tipo === "sessione") guasto(e); }   // senza rete resta ciò che si sapeva
}

async function blocca() {
  chi = null; chiudiFoglio(); vista = "sala";
  rinfrescaRistorante();
  let persone = [];
  try { persone = await ctx.dati.personale(); } catch (e) { return guasto(e); }
  const vivi = persone.filter((p) => p.attivo !== false && p.attivo !== 0);
  if (!vivi.length) {
    return mostra(h("main", { class: "centro" }, h("h1", {}, "Cassa"), h("p", { class: "nota" }, ctx.ristorante.nome),
      vuoto("Nessuno ha ancora un codice. Li crea il titolare dal magazzino, alla pagina Personale."),
      ctx.dispositivo ? h("button", { type: "button", onclick: parti }, "Riprova") : h("a", { class: "pulsante primario", href: "index.html#/personale" }, "Vai a Personale")));
  }
  mostra(h("main", { class: "centro" },
    tastierino("Cassa", ctx.ristorante.nome + " — scrivi il tuo codice", (p) => { chi = p; ultimoTocco = Date.now(); disegna(); }),
    h("footer", {}, "Versione " + VERSIONE + (ctx.dispositivo ? " · " + ctx.dispositivo.nome : ""))));
}

// Fa una cosa che richiede un permesso. Se chi è entrato non ce l'ha, può metterci il codice qualcuno che ce l'ha
// (di norma il titolare): la cosa si fa, e nel registro restano tutti e due i nomi.
function conPermesso(permesso, cosa, azione) {
  if (regole.puo(chi, permesso)) return azione(null);
  foglio("Serve un'autorizzazione",
    tastierino(cosa, chi.nome + " non può farlo. Può metterci il codice chi ha il permesso.", (p) => {
      if (!regole.puo(p, permesso)) return p.nome + " non ha questo permesso.";
      chiudiFoglio(); azione(p);
    }, chiudiFoglio));
}

// Scrive una riga nel registro e ridisegna. Restituisce vero se è stata salvata (anche in coda, senza rete).
// poi(): qualcosa da fare subito dopo, se la riga è stata salvata (per esempio mandare la comanda in stampa);
// se fallisce la riga resta salvata e l'errore si mostra.
async function scrivi(ev, poi) {
  let ok = true;
  try { await ctx.dati.registraEvento(ev, dispositivo()); avviso = ""; }
  catch (e) { avviso = e.message || "Non salvato."; ok = false; }
  if (ok && poi) { try { await poi(); } catch (e) { avviso = e.message || "La comanda è salvata, ma non è andata in stampa."; } }
  chiudiFoglio();
  await disegna();
  return ok;
}

const ora = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }); };
const giornoOra = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("it-IT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); };
function daQuanto(iso) {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return m < 60 ? m + " min" : Math.floor(m / 60) + " h " + (m % 60) + " min";
}

function sceltaCoperti(alNumero, adesso) {
  const altro = h("input", { type: "text", inputmode: "numeric", placeholder: "altro numero", "aria-label": "Altro numero di coperti" });
  const prezzo = regole.prezzoCoperto(ctx.ristorante);
  return [
    prezzo ? h("p", { class: "nota" }, "Il coperto (" + euro(prezzo) + " a persona) va sul conto da solo. Un bambino che non lo paga non si conta; si può cambiare quando si vuole.") : null,
    h("div", { class: "tastierino coperti" }, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) =>
      h("button", { type: "button", class: "tasto-cifra" + (n === adesso ? " scelto" : ""), onclick: () => alNumero(n) }, String(n)))),
    h("div", { class: "dose" }, altro, h("button", { type: "button", onclick: () => {
      const n = Number(String(altro.value).trim());
      if (String(altro.value).trim() !== "" && Number.isInteger(n) && n >= 0 && n < 500) alNumero(n);
    } }, "Va bene")),
    // Chi si siede solo per bere non paga il coperto: zero. Se poi mangia, si cambia.
    h("div", { class: "azioni" }, h("button", { type: "button", class: adesso === 0 ? "primario" : "", onclick: () => alNumero(0) }, "0 · senza coperto (solo da bere)")),
  ];
}

function apriTavolo(t) {
  // Aperto il tavolo si va dritti al suo conto, pronti a prendere la comanda.
  foglio("Tavolo " + t.nome + " — quanti coperti?", sceltaCoperti((n) => {
    const id = nuovoId();
    contoAperto = id; vista = "conto";
    scrivi(regole.evento("conto_aperto", id, { tavolo_id: t.id, tavolo: t.nome, coperti: n }, chi));
  }));
}

// Chiama una portata: lo scrive nel registro e manda ai reparti il talloncino «via turno 2» (senza i piatti).
function chiamaTurno(c, portata) {
  const id = nuovoId(), adesso = new Date().toISOString();
  const ev = Object.assign(regole.evento("turno_chiamato", c.id, { tavolo: c.tavolo, portata: portata }, chi, null, adesso), { id: id });
  return scrivi(ev, async () => {
    const stampanti = await ctx.dati.stampanti();
    if (!stampanti.some((x) => x.attiva !== false && x.attiva !== 0)) return;
    const f = stampa.fogliTurno(c, portata, chi, adesso, stampanti);
    await ctx.dati.accodaStampe(f.fogli.map((x) => stampa.inCoda(x, c.id, id)));
  });
}
// ----- il conto: cifre, preconto, incasso -----
const cifre = (c) => regole.contoInCifre(c, regole.impostazioniConto(ctx.ristorante));
// La finestra dei coperti di un tavolo già aperto: la stessa da «Tavolo…» e dalla riga del coperto nel conto.
function cambiaCoperti(c) {
  foglio("Tavolo " + c.tavolo + " — quanti coperti?",
    sceltaCoperti((n) => (n === c.coperti ? chiudiFoglio() : n < (c.copertiPagati || 0) ? (chiudiFoglio(), avviso = "Su questo tavolo " + c.copertiPagati + " coperti sono già stati pagati: non si può scendere sotto.", disegna()) : scrivi(regole.evento("conto_coperti", c.id, { tavolo: c.tavolo, coperti: n, prima: c.coperti }, chi))), c.coperti));
}
// toccabile: la riga del coperto diventa un tasto che apre la finestra dei coperti.
function vociConto(c, toccabile) {
  const k = cifre(c);
  const coperto = [h("span", {}, "Coperto: " + k.coperti + " × " + euro(k.copertoPrezzo), toccabile ? h("span", { class: "nota" }, " · tocca per cambiare") : null), h("strong", {}, euro(k.coperto))];
  return h("ul", { class: "voci" },
    h("li", { class: "voce" }, h("span", {}, "Piatti e bevande"), h("strong", {}, euro(k.piatti))),
    !(c.sconto || k.abbuono > 0) ? null : (toccabile
      ? h("li", {}, h("button", { type: "button", class: "voce voce-tasto", onclick: () => foglioSconto(c) },
        h("span", {}, "Sconto: " + regole.scontoInParole(c), h("span", { class: "nota" }, " · tocca per cambiare")), h("strong", {}, "− " + euro(k.sconto))))
      : h("li", { class: "voce" }, h("span", {}, "Sconto: " + regole.scontoInParole(c)), h("strong", {}, "− " + euro(k.sconto)))),
    k.omaggi > 0 ? h("li", { class: "voce" }, h("span", {}, "Omaggi (non si pagano)"), h("strong", { class: "nota" }, euro(k.omaggi))) : null,
    // Senza un prezzo il coperto non può andare sul conto: lo si dice, invece di tacere (i coperti si contano lo stesso).
    !k.copertoPrezzo ? (toccabile ? h("li", {}, h("button", { type: "button", class: "voce voce-tasto", onclick: () => cambiaCoperti(c) },
      h("span", {}, "Coperti: " + k.coperti, h("span", { class: "nota" }, " · tocca per cambiare")), h("strong", { class: "nota" }, "coperto senza prezzo"))) : null) : (toccabile
      ? h("li", {}, h("button", { type: "button", class: "voce voce-tasto", "aria-label": "Cambia i coperti: ora " + k.coperti, onclick: () => cambiaCoperti(c) }, coperto))
      : h("li", { class: "voce" }, coperto)),
    h("li", { class: "voce totale" }, h("span", {}, "Totale"), h("strong", {}, euro(k.totale))));
}
// Il preconto esce sulla stampante dei preconti, e nel registro resta che è stato chiesto (da chi e per quanto).
function stampaPreconto(c) {
  conPermesso("comande", "Stampare il preconto del tavolo " + c.tavolo, async (autorizza) => {
    const adesso = new Date().toISOString(), k = cifre(c), prezzo = prezzoC();
    const quote = regole.quoteRomana(c, prezzo), libere = quote.filter((q) => !q.pagata);
    const romana = { quote: c.divisione ? c.divisione.quote : 0, aTesta: libere.length ? libere[0].importo : 0, pagato: c.pagato, resta: regole.restaDaPagare(c, prezzo) };
    let stampanti = [];
    try { stampanti = await ctx.dati.stampanti(); } catch (e) { stampanti = []; }
    const unico = stampa.foglioPreconto(c, regole.righeDelConto(c), Object.assign({}, k, { scontoTesto: regole.scontoInParole(c) }), ctx.ristorante, chi, adesso, stampanti, romana);
    if (!unico) { chiudiFoglio(); avviso = "Non c'è una stampante dei preconti: si sceglie dal magazzino, pagina Stampanti."; return disegna(); }
    const manda = (fogli) => {
      const id = nuovoId();
      const ev = Object.assign(regole.evento("preconto_stampato", c.id, { tavolo: c.tavolo, totale: k.totale, fogli: fogli.length }, chi, autorizza, adesso), { id: id });
      scrivi(ev, () => ctx.dati.accodaStampe(fogli.map((f) => stampa.inCoda(f, c.id, id))));
    };
    if (!libere.length) return manda([unico]);
    // Alla romana si può scegliere: un preconto solo con scritto quanto fa a testa, oppure un foglietto per quota.
    foglio("Preconto del tavolo " + c.tavolo,
      h("p", { class: "nota" }, "Il conto è diviso alla romana in " + romana.quote + ": " + euro(romana.aTesta) + " a testa."),
      h("div", { class: "azioni colonna" },
        h("button", { type: "button", class: "primario", onclick: () => manda([unico]) }, "Un preconto solo (con scritto quanto fa a testa)"),
        h("button", { type: "button", onclick: () => manda(stampa.fogliQuote(c, quote, ctx.ristorante, chi, adesso, stampanti)) },
          libere.length === 1 ? "Il foglietto della quota che resta" : "Un foglietto per quota (" + libere.length + ")")));
  });
}

// Ciò che serve per fare i conti di un tavolo: prezzo del coperto e categorie che si scontano.
const prezzoC = () => regole.impostazioniConto(ctx.ristorante);
async function contoFresco(id) { return regole.conti(await ctx.dati.eventiCassa()).get(id); }
// Chi ha già pagato resta in vista, barrato: «chi è andato via ha pagato 13,10 € in contanti».
function elencoPagamenti(c) {
  if (!c.pagamenti.length) return null;
  return [
    h("ul", { class: "lista" }, c.pagamenti.map((p) => h("li", { class: "riga pagato" },
      h("s", {}, euro(regole.incassato(p)) + (p.arrotondamento ? " (arrotondato da " + euro(p.importo) + ")" : "") + " · " + (regole.MODI[p.modo] || p.modo) + " · " + regole.cosaInParole(p.cosa)),
      h("span", { class: "nota" }, "alle " + ora(p.il) + " · " + (p.da || "?"))))),
    h("ul", { class: "voci" },
      h("li", { class: "voce" }, h("span", {}, "Già pagati"), h("strong", {}, euro(c.pagato))),
      h("li", { class: "voce totale" }, h("span", {}, "Restano"), h("strong", {}, euro(regole.restaDaPagare(c, prezzoC())))))];
}

// ----- sconto del tavolo -----
// Lo sconto si sceglie da un elenco di motivi e percentuali; i conti (quali piatti, in che proporzione) li fa la cassa.
const SCONTI_PRONTI = [["thefork", [50, 30]], ["regalo", [50, 30, 20, 10]], ["buono", [20, 15, 10]], ["club", [20, 15, 10]]];
function foglioSconto(c, opz) {
  const apri = (autorizza) => {
    // proposta: lo sconto letto da un buono o da un regalo ({ motivo, percento, persone, testo }): arriva già scelto, si conferma.
    const proposta = opz && opz.proposta;
    let motivo = proposta ? proposta.motivo : (c.sconto ? c.sconto.motivo : null), percento = proposta ? proposta.percento : (c.sconto ? c.sconto.percento : null),
      persone = proposta ? proposta.persone || 0 : (c.sconto ? c.sconto.persone : 0);
    const altra = h("input", { type: "text", inputmode: "decimal", placeholder: "altra %", class: "corto", "aria-label": "Altra percentuale" });
    const errore = h("p", { class: "errore", role: "alert" });
    // L'abbuono in euro: quanto togliere, oppure il prezzo tondo che il cliente paga. Serve il permesso degli sconti a mano.
    const togli = campoSoldi({ placeholder: "togli €", class: "corto", "aria-label": "Quanti euro togliere" });
    const tondo = campoSoldi({ placeholder: "paga €", class: "corto", "aria-label": "Prezzo tondo che paga" });
    const erroreAbbuono = h("p", { class: "errore", role: "alert" });
    function mettiAbbuono() {
      erroreAbbuono.textContent = "";
      let dati;
      try { dati = regole.datiAbbuono(c, imp, togli.value, tondo.value); } catch (e) { erroreAbbuono.textContent = e.message; return; }
      conPermesso("sconti", "Abbuono di " + euro(dati.importo) + " sul tavolo " + c.tavolo + ": paga " + euro(dati.dopo), (a) =>
        salva(regole.evento("abbuono_messo", c.id, dati, chi, a || autorizza)));
    }
    const corpo = h("div", {});
    // dopo(): da dove si è arrivati. Dalla finestra dell'incasso si passa «dopo», e messo (o tolto) lo sconto ci si
    // torna da soli, col conto aggiornato: non serve più chiudere, rientrare nel tavolo e riaprire l'incasso.
    const dopo = opz && typeof opz.dopo === "function" ? opz.dopo : null;
    const salva = (ev) => scrivi(ev).then(async (ok) => { if (ok && dopo) await dopo(); return ok; });
    const riapri = async (detto) => { const f = await contoFresco(c.id); if (f && f.stato === "aperto") foglioSconto(f, { autorizzato: true, autorizza: autorizza, detto: detto, dopo: dopo }); };
    const imp = prezzoC();
    function conferma() {
      errore.textContent = "";
      const libera = String(altra.value).trim() !== "";
      let dati;
      try { dati = regole.datiSconto(c, libera ? "altro" : motivo, libera ? Number(String(altra.value).trim().replace(",", ".")) : percento, persone); }
      catch (e) { errore.textContent = e.message; return; }
      // Messo lo sconto la finestra si chiude: nel conto c'è la riga dello sconto, e toccandola si torna qui per scegliere i piatti.
      const fai = (a) => salva(regole.evento("sconto_messo", c.id, dati, chi, a || autorizza));
      // Una percentuale scritta a mano è uno sconto a mano: serve il suo permesso.
      if (libera) return conPermesso("sconti", "Sconto a mano del " + dati.percento + "% sul tavolo " + c.tavolo, fai);
      fai(null);
    }
    function piatto(r) {
      // Bevande, aggiunte, specialità e menu del giorno: divieto fisso, la riga si vede ma non si tocca.
      if (regole.rigaMaiScontata(r)) return h("div", { class: "riga-scelta", "aria-disabled": "true", style: "opacity: .6" },
        h("span", { class: "nome-riga" }, h("strong", {}, regole.paganti(r) + " × " + r.nome), h("span", { class: "nota" }, "prezzo pieno · " + regole.motivoMaiScontata(r) + ": non si sconta mai")),
        h("span", { class: "numero" }, euro(regole.totaleRiga(r))));
      const si = regole.rigaScontata(r, imp.scontabili), aMano = r.scontata === true || r.scontata === false;
      return h("button", { type: "button", class: "riga-scelta" + (si ? " scelta-tutta" : ""), "aria-pressed": si ? "true" : "false",
        onclick: () => conPermesso("sconti", (si ? "Togliere dallo sconto " : "Scontare ") + r.nome, (a) =>
          scrivi(regole.evento("riga_sconto", c.id, { tavolo: c.tavolo, riga_id: r.id, nome: r.nome, scontata: !si }, chi, a || autorizza)).then((ok) => { if (ok) riapri(r.nome + (si ? ": a prezzo pieno." : ": scontato.")); })) },
        h("span", { class: "nome-riga" }, h("strong", {}, regole.paganti(r) + " × " + r.nome), h("span", { class: "nota" }, (si ? "scontato" : "prezzo pieno") + (aMano ? " · deciso a mano" : ""))),
        h("span", { class: "numero" }, euro(regole.totaleRiga(r))));
    }
    function ridisegna() {
      const k = cifre(c);
      corpo.replaceChildren(h("div", {},
        dopo ? h("div", { class: "azioni" }, h("button", { type: "button", onclick: () => { chiudiFoglio(); dopo(); } }, "‹ Torna all'incasso")) : null,
        opz && opz.detto ? h("p", { class: "nota" }, "✓ " + opz.detto) : null,
        c.sconto || k.abbuono > 0 ? h("ul", { class: "voci" }, h("li", { class: "voce" }, h("span", {}, "Adesso: " + regole.scontoInParole(c)), h("strong", {}, "− " + euro(k.sconto))),
          h("li", { class: "voce totale" }, h("span", {}, "Totale del conto"), h("strong", {}, euro(k.totale)))) : null,
        h("h4", {}, "Abbuono in euro (prezzo tondo)"),
        h("p", { class: "nota" }, "Scrivi quanti euro togliere, oppure il prezzo tondo che paga: " + (k.abbuono > 0 ? "ora c'è un abbuono di " + euro(k.abbuono) + ", uno nuovo lo sostituisce." : "restano da pagare " + euro(regole.restaDaPagare(c, imp)) + ".")),
        h("div", { class: "dose" }, h("span", { class: "etichetta-sconto" }, "Togli"), togli, h("span", { class: "etichetta-sconto" }, "oppure paga"), tondo),
        erroreAbbuono,
        h("div", { class: "azioni" }, h("button", { type: "button", class: "primario", onclick: mettiAbbuono }, k.abbuono > 0 ? "Cambia l'abbuono" : "Metti l'abbuono"),
          k.abbuono > 0 ? h("button", { type: "button", class: "pericolo", onclick: () =>
            salva(regole.evento("abbuono_tolto", c.id, { tavolo: c.tavolo, importo: c.abbuono.importo }, chi, autorizza)) }, "Togli l'abbuono") : null),
        h("h4", {}, "Sconto in percentuale"),
        proposta ? h("div", { class: "scheda" }, h("p", {}, h("strong", {}, "Sconto proposto: " + regole.MOTIVI_SCONTO[proposta.motivo] + " " + proposta.percento + "%")),
          h("p", { class: "nota" }, "Dal premio: «" + proposta.testo + "». Leggi le condizioni (fino a quante persone, cosa è escluso) e correggi qui sotto se serve, poi conferma.")) : null,
        h("p", { class: "nota" }, "Che sconto è?"),
        motivo && percento && !SCONTI_PRONTI.some(([m, pp]) => m === motivo && pp.indexOf(percento) >= 0) ? h("p", { class: "nota" }, "Scelto: " + regole.MOTIVI_SCONTO[motivo] + " " + percento + "%") : null,
        SCONTI_PRONTI.map(([m, percentuali]) => h("div", { class: "dose" }, h("span", { class: "etichetta-sconto" }, regole.MOTIVI_SCONTO[m]),
          percentuali.map((p) => h("button", { type: "button", class: "spia" + (motivo === m && percento === p && !altra.value ? " accesa" : ""), onclick: () => { motivo = m; percento = p; altra.value = ""; ridisegna(); } }, p + "%")))),
        h("div", { class: "dose" }, h("span", { class: "etichetta-sconto" }, "Altro"), altra),
        h("h4", {}, "Per quante persone vale?"),
        h("p", { class: "nota" }, "Se vale per meno persone di quante sono a tavola (prenotati 4, a tavola 6), lo sconto si applica in proporzione."),
        h("div", { class: "dose" }, h("button", { type: "button", class: "spia" + (!persone ? " accesa" : ""), onclick: () => { persone = 0; ridisegna(); } }, "Tutto il tavolo"),
          Array.from({ length: Math.max(0, Math.min(c.coperti, 12) - 1) }, (_, i) => i + 1).map((n) => h("button", { type: "button", class: "spia" + (persone === n ? " accesa" : ""), onclick: () => { persone = n; ridisegna(); } }, String(n)))),
        errore,
        h("button", { type: "button", class: "primario grande", onclick: conferma }, c.sconto ? "Cambia lo sconto" : "Metti lo sconto"),
        c.sconto ? [
          h("div", { class: "azioni" }, h("button", { type: "button", class: "pericolo", onclick: () =>
            salva(regole.evento("sconto_tolto", c.id, { tavolo: c.tavolo, etichetta: c.sconto.etichetta }, chi, autorizza)) }, "Togli lo sconto")),
          h("h4", {}, "Su quali piatti"),
          h("p", { class: "nota" }, "In verde i piatti scontati. Bevande, coperto, aggiunte, specialità e menu del giorno non si scontano mai. Gli altri piatti (anche le baby, che restano fuori da sole) si cambiano a mano toccandoli."),
          h("div", { class: "scelte" }, c.righe.filter((r) => regole.paganti(r) > 0).map(piatto))] : null));
    }
    ridisegna();
    foglio("Sconto sul tavolo " + c.tavolo, corpo);
  };
  if (opz && opz.autorizzato) return apri(opz.autorizza || null);
  conPermesso("abbina", "Mettere uno sconto sul tavolo " + c.tavolo, apri);
}

// ----- prenotazione e buono sul tavolo (collegamento col programma del menu: vedi porta-menu.js) -----
// Mette uno sconto senza passare dalla finestra: serve quando lo sconto è un numero certo (TheFork).
function eventoSconto(c, motivo, percento, persone, autorizza) {
  try { return regole.evento("sconto_messo", c.id, regole.datiSconto(c, motivo, percento, persone), chi, autorizza); } catch (e) { return null; }
}
// Il modulo per scrivere una prenotazione nostra (chi telefona): solo dove le prenotazioni stanno nel magazzino.
function moduloPrenotazione(oggi, fatto) {
  const errore = h("p", { class: "errore", role: "alert" });
  const nome = h("input", { type: "text", autocomplete: "off", autocapitalize: "words", style: "flex: 2 1 10rem;", placeholder: "Nome", "aria-label": "Nome di chi prenota" });
  const persone = h("input", { type: "text", inputmode: "numeric", autocomplete: "off", style: "flex: 1 1 6rem; max-width: 9rem;", placeholder: "Persone", "aria-label": "Per quante persone" });
  const ora = h("input", { type: "text", inputmode: "numeric", autocomplete: "off", style: "flex: 1 1 6rem; max-width: 9rem;", placeholder: "Ora 20:30", "aria-label": "A che ora" });
  const giorno = h("input", { type: "date", value: oggi, min: oggi, "aria-label": "Per quale giorno" });
  const telefono = h("input", { type: "tel", autocomplete: "off", placeholder: "Telefono (facoltativo)", "aria-label": "Telefono" });
  const nota = h("input", { type: "text", autocomplete: "off", placeholder: "Nota (facoltativa): seggiolone, torta…", "aria-label": "Nota" });
  const tasto = h("button", { type: "submit", class: "primario" }, "Salva la prenotazione");
  return h("form", { class: "scheda", novalidate: true, onsubmit: async (ev) => {
    ev.preventDefault();
    if (tasto.disabled) return;
    errore.textContent = "";
    const e = prenotazioni.daModulo({ nome: nome.value, persone: persone.value, ora: ora.value, sera: giorno.value, telefono: telefono.value, nota: nota.value, fonte: "telefono" }, oggi);
    if (!e.ok) { errore.textContent = e.errore; return; }
    tasto.disabled = true;
    try { await ctx.dati.prenotazioneScrivi(Object.assign({ id: nuovoId() }, e.dati)); fatto(e.dati); }
    catch (x) { errore.textContent = x && x.tipo === "rete" ? "Senza rete la prenotazione non si può salvare: riprova fra poco." : (x.message || "Non salvata."); tasto.disabled = false; }
  } },
    h("div", { class: "dose" }, nome, persone, ora), h("div", { class: "dose" }, giorno, telefono), nota, errore, h("div", { class: "azioni" }, tasto));
}
// Dalla sala: le prenotazioni di oggi, e il modulo per scriverne una (solo con le prenotazioni tenute nel magazzino).
async function foglioPrenotazioniSala(detto) {
  const porta = portaMenu.portaPer(ctx.ristorante, ctx.dati);
  if (!porta || !porta.interna) return;
  const corpo = h("div", {}, h("p", { class: "nota" }, "Leggo le prenotazioni di oggi…"));
  foglio("Prenotazioni di oggi", corpo);
  let giorno = null, guasto2 = "";
  try { giorno = await porta.giorno(); } catch (e) { guasto2 = e.message || "Non riesco a leggere le prenotazioni."; }
  if (foglioAperto == null || !corpo.isConnected) return;
  const usate = regole.prenotazioniUsate(Array.from(regole.conti(await ctx.dati.eventiCassa()).values()), null);
  const oggi = (giorno && giorno.sera) || cruscotto.seraDi(Date.now());
  const conto = prenotazioni.riassunto((giorno ? giorno.lista : []).map((v) => ({ persone: v.persone, fonte: v.fonte, stato: v.stato === "arrivati" ? "arrivati" : "attesa" })));
  corpo.replaceChildren(h("div", {},
    detto ? h("p", { class: "nota" }, "✓ " + detto) : null,
    guasto2 ? h("p", { class: "errore", role: "alert" }, guasto2) : null,
    giorno && !giorno.lista.length ? h("p", { class: "nota" }, "Oggi non risultano prenotazioni.") : null,
    giorno && giorno.lista.length ? h("p", { class: "nota" }, conto.prenotazioni + (conto.prenotazioni === 1 ? " prenotazione, " : " prenotazioni, ") + conto.persone + " persone"
      + (conto.thefork ? " · di cui TheFork " + conto.personeThefork : "") + " · arrivate " + conto.personeArrivate) : null,
    giorno ? h("ul", { class: "lista" }, giorno.lista.map((v) => {
      const dove = usate.get(v.tipo + "|" + v.id);
      return h("li", { class: "riga" }, h("strong", {}, portaMenu.rigaPrenotazione(v)),
        h("span", { class: "nota" }, portaMenu.segniDi(v).concat(dove ? ["tavolo " + dove.tavolo + (dove.pagato ? ", ha pagato" : "")] : []).join(" · ")));
    })) : null,
    h("p", { class: "nota" }, "Per abbinare una prenotazione a un tavolo: apri il tavolo e tocca «📅 Prenotazione»."),
    h("h4", {}, "Scrivi una prenotazione"),
    moduloPrenotazione(oggi, (d) => foglioPrenotazioniSala("Scritta: " + d.nome + ", " + d.persone + (d.persone === 1 ? " persona" : " persone") + (d.sera !== oggi ? ", per " + prenotazioni.giornoInParole(d.sera) : "") + "."))));
}
function foglioPrenotazione(c, opz) {
  const porta = portaMenu.portaPer(ctx.ristorante, ctx.dati);
  if (!porta) return;
  const apri = async (autorizza) => {
    const corpo = h("div", {}, h("p", { class: "nota" }, "Leggo le prenotazioni di oggi…"));
    foglio((porta.interna ? "Prenotazione · tavolo " : "Prenotazione o buono · tavolo ") + c.tavolo, corpo);
    const codice = h("input", { type: "text", autocomplete: "off", autocapitalize: "characters", maxlength: "9", class: "codice-collega", placeholder: "CODICE", "aria-label": "Codice del buono o del premio" });
    const errore = h("p", { class: "errore", role: "alert" });
    const cerca = () => { errore.textContent = ""; if (!portaMenu.tipoDiCodice(codice.value)) { errore.textContent = "Il codice è di 6 caratteri (buono di un agente) o di 7 (premio del Club)."; return; } foglioBuono(c, codice.value, autorizza); };
    // Buoni e premi esistono solo nel programma del menu. Con le prenotazioni del magazzino, al loro posto c'è
    // il modulo per scrivere al volo la prenotazione di chi è arrivato e non era in elenco.
    const parteBuono = porta.interna
      ? [h("details", { class: "tasto-scheda" }, h("summary", {}, "＋ Non è in elenco: scrivi la prenotazione"),
          moduloPrenotazione(cruscotto.seraDi(Date.now()), async (d) => {
            const f = await contoFresco(c.id);
            if (f && f.stato === "aperto") foglioPrenotazione(f, { autorizzato: true, autorizza: autorizza, detto: "Scritta: " + d.nome + ". Ora toccala per abbinarla al tavolo." });
          }))]
      : [h("h4", {}, "Ha un buono o un premio?"),
        h("form", { class: "dose", onsubmit: (ev) => { ev.preventDefault(); cerca(); } }, codice, h("button", { type: "submit" }, "Cerca")), errore];
    let giorno = null, guasto2 = "";
    try { giorno = await porta.giorno(); } catch (e) { guasto2 = e.message || "Non riesco a leggere le prenotazioni."; }
    if (foglioAperto == null || !corpo.isConnected) return;   // nel frattempo la finestra è stata chiusa
    // Le prenotazioni già usate su un altro tavolo (ancora aperto, o che ha già pagato): si vedono, con scritto dove,
    // ma non si possono riusare. Solo chi ha il permesso degli sconti può forzarlo (per rimediare a un errore).
    const altrove = regole.prenotazioniUsate(Array.from(regole.conti(await ctx.dati.eventiCassa()).values()), c.id);
    // Rimette a posto ciò che l'abbinamento di prima aveva fatto fuori dalla cassa: l'«arrivati» nel pannello.
    const annullaArrivo = (p) => { if (p && p.segnato) porta.nonArrivato(p.tipo, p.id).catch(() => { avviso = "Prenotazione tolta dal tavolo, ma nel pannello risulta ancora «arrivati»: va corretta da lì."; disegna(); }); };
    // Abbinata per sbaglio: si toglie dal tavolo. Se era TheFork se ne va anche il suo sconto.
    async function togli() {
      const p = c.prenotazione, eventi = [];
      if (c.sconto && c.sconto.motivo === "thefork" && p.tipo === "thefork") eventi.push(regole.evento("sconto_tolto", c.id, { tavolo: c.tavolo, etichetta: c.sconto.etichetta }, chi, autorizza));
      eventi.push(regole.evento("prenotazione_tolta", c.id, { tavolo: c.tavolo, tipo: p.tipo, id: p.id, nome: p.nome || "" }, chi, autorizza));
      for (const ev of eventi.slice(0, -1)) { try { await ctx.dati.registraEvento(ev, dispositivo()); } catch (e) { avviso = e.message || "Non salvato."; } }
      const ok = await scrivi(eventi[eventi.length - 1]);
      if (!ok) return;
      annullaArrivo(p);
      const f = await contoFresco(c.id);
      if (f && f.stato === "aperto") foglioPrenotazione(f, { autorizzato: true, autorizza: autorizza, detto: "Tolta: " + (p.nome || "la prenotazione") + ". Scegli quella giusta." });
    }
    async function abbina(v) {
      const prima = c.prenotazione;
      const eventi = [];
      // Si sta cambiando prenotazione: lo sconto TheFork di quella di prima non deve restare sul conto.
      if (prima && prima.tipo === "thefork" && c.sconto && c.sconto.motivo === "thefork" && !(v.tipo === "thefork" && v.sconto > 0)) {
        eventi.push(regole.evento("sconto_tolto", c.id, { tavolo: c.tavolo, etichetta: c.sconto.etichetta }, chi, autorizza));
      }
      eventi.push(regole.evento("prenotazione_abbinata", c.id, portaMenu.datiAbbinamento(c, v), chi, autorizza));
      // TheFork è uno sconto certo, a numero: va sul conto da solo, per le persone prenotate.
      const sc = v.tipo === "thefork" && v.sconto > 0 ? eventoSconto(c, "thefork", v.sconto, v.persone, autorizza) : null;
      if (sc) eventi.push(sc);
      for (const ev of eventi.slice(0, -1)) { try { await ctx.dati.registraEvento(ev, dispositivo()); } catch (e) { avviso = e.message || "Non salvato."; } }
      const ok = await scrivi(eventi[eventi.length - 1]);
      if (!ok) return;
      if (prima && (prima.tipo !== v.tipo || String(prima.id) !== String(v.id))) annullaArrivo(prima);
      // «Arrivati» nel pannello delle prenotazioni: se non riesce (rete), il tavolo resta abbinato lo stesso.
      if (v.stato !== "arrivati") porta.arrivo(v.tipo, v.id).catch(() => { avviso = "Tavolo abbinato, ma non sono riuscito a segnare «arrivati» nel pannello delle prenotazioni."; disegna(); });
      // Se la prenotazione porta un regalo, si passa subito a quello.
      if (v.regalo && !v.regalo.usato) { const f = await contoFresco(c.id); if (f && f.stato === "aperto") foglioBuono(f, v.regalo.codice, autorizza); }
    }
    const mio = c.prenotazione ? c.prenotazione.tipo + "|" + c.prenotazione.id : null;
    corpo.replaceChildren(h("div", {},
      opz && opz.detto ? h("p", { class: "nota" }, "✓ " + opz.detto) : null,
      regole.promemoria(c).map((riga) => h("p", { class: "nota promemoria" }, riga)),
      h("h4", {}, "Prenotazioni di oggi"),
      guasto2 ? h("p", { class: "errore", role: "alert" }, guasto2 + " Lo sconto si può sempre mettere a mano dal tasto Sconto.") : null,
      giorno && !giorno.lista.length ? h("p", { class: "nota" }, "Oggi non risultano prenotazioni.") : null,
      giorno ? h("div", { class: "scelte" }, giorno.lista.map((v) => {
        const chiave = v.tipo + "|" + v.id, dove = altrove.get(chiave), questa = chiave === mio;
        const usata = dove ? (dove.pagato ? "già usata: tavolo " + dove.tavolo + ", ha pagato" : "già al tavolo " + dove.tavolo) : "";
        // Quella abbinata a questo tavolo ha accanto il tasto per toglierla, se è stata scelta per sbaglio.
        if (questa) return h("div", { class: "riga-scelta scelta-tutta" },
          h("span", { class: "nome-riga" }, h("strong", {}, portaMenu.rigaPrenotazione(v)), h("span", { class: "nota" }, ["è su questo tavolo"].concat(portaMenu.segniDi(v)).join(" · "))),
          h("button", { type: "button", class: "pericolo", onclick: togli }, "✕ Togli"));
        return h("button", { type: "button", class: "riga-scelta" + (dove ? " pagato" : ""), "aria-disabled": dove ? "true" : "false",
          onclick: () => {
            if (questa) return chiudiFoglio();
            if (!dove) return abbina(v);
            conPermesso("sconti", "Riusare la prenotazione di " + (v.nome || "?") + " (" + usata + ")", () => abbina(v));
          } },
          h("span", { class: "nome-riga" }, h("strong", {}, dove ? h("s", {}, portaMenu.rigaPrenotazione(v)) : portaMenu.rigaPrenotazione(v)),
            h("span", { class: "nota" }, (usata ? [usata] : []).concat(portaMenu.segniDi(v), questa ? ["è questo tavolo"] : []).join(" · "))));
      })) : null,
      parteBuono));
  };
  if (opz && opz.autorizzato) return apri(opz.autorizza || null);
  conPermesso("abbina", (porta.interna ? "Abbinare una prenotazione al tavolo " : "Abbinare una prenotazione o un buono al tavolo ") + c.tavolo, apri);
}
// Un buono di un agente o un premio del Club: lo si legge, e se vale lo si usa SUBITO (come dal pannello di sempre).
async function foglioBuono(c, codice, autorizza) {
  const conf = portaMenu.leggiPorta(ctx.ristorante);
  if (!conf) return;
  const porta = portaMenu.creaPorta(conf), cod = portaMenu.pulisciCodice(codice);
  const corpo = h("div", {}, h("p", { class: "nota" }, "Cerco " + cod + "…"));
  foglio("Buono " + cod + " · tavolo " + c.tavolo, corpo);
  let b = null;
  try { b = await porta.buono(cod); } catch (e) { corpo.replaceChildren(h("p", { class: "errore", role: "alert" }, e.message || "Non trovato."),
    h("div", { class: "azioni" }, h("button", { type: "button", onclick: () => foglioPrenotazione(c, { autorizzato: true, autorizza: autorizza }) }, "‹ Indietro"))); return; }
  const testo = portaMenu.testoPremio(b.premio), percento = portaMenu.percentoDa(testo);
  const vale = b.tipo === "buono" ? b.stato === "attivo" : b.stato === "valido";
  const STATI = { attivo: "valido", valido: "valido", riscattato: "già usato", usato: "già usato", scaduto: "scaduto", presto: "non vale ancora", oggi_no: "oggi non vale" };
  const errore = h("p", { class: "errore", role: "alert" });
  const giaQui = c.buoni.some((x) => x.codice === b.codice);
  async function usa(tasto) {
    tasto.disabled = true; errore.textContent = "";
    try { await porta.usa(cod, Math.max(1, c.coperti)); }
    catch (e) { errore.textContent = e.message || "Non riuscito."; tasto.disabled = false; return; }
    const ok = await scrivi(regole.evento("buono_usato", c.id, { tavolo: c.tavolo, tipo: b.tipo, codice: b.codice, testo: testo, agente: b.agente || "" }, chi, autorizza));
    if (!ok) return;
    // Se il premio è uno sconto, lo si propone già compilato; se è un omaggio resta il promemoria sul conto.
    if (percento) {
      const f = await contoFresco(c.id);
      if (f && f.stato === "aperto") foglioSconto(f, { autorizzato: true, autorizza: autorizza,
        proposta: { motivo: b.tipo === "buono" ? "buono" : (b.genere === "regalo" ? "regalo" : "club"), percento: percento, persone: f.prenotazione ? f.prenotazione.persone : 0, testo: testo } });
    }
  }
  corpo.replaceChildren(h("div", {},
    h("ul", { class: "voci" },
      h("li", { class: "voce" }, h("span", {}, b.tipo === "buono" ? "Buono di un agente" : "Premio del Club"), h("strong", {}, STATI[b.stato] || b.stato)),
      b.agente ? h("li", { class: "voce" }, h("span", {}, "Agente"), h("strong", {}, b.agente)) : null,
      b.cliente ? h("li", { class: "voce" }, h("span", {}, "Cliente"), h("strong", {}, b.cliente)) : null,
      Number(b.persone) > 0 ? h("li", { class: "voce" }, h("span", {}, "Vale per"), h("strong", {}, b.persone + (Number(b.persone) === 1 ? " persona" : " persone"))) : null),
    h("div", { class: "scheda" }, h("p", {}, h("strong", {}, testo || "Premio senza descrizione")),
      percento ? h("p", { class: "nota" }, "È uno sconto del " + percento + "%: dopo «Usa» ti propongo di metterlo sul conto.") : h("p", { class: "nota" }, "È un omaggio: resta scritto sul conto come promemoria, e lo offri con «Offri».")),
    percento && c.sconto && c.sconto.motivo === "thefork" ? h("p", { class: "nota avviso" }, "Attenzione: su questo tavolo c'è già lo sconto di TheFork, che prevale. Se lo usi, il buono risulta usato ma il suo sconto non si potrà mettere.") : null,
    b.soloPrenotati && !b.prenotato ? h("p", { class: "nota avviso" }, "Questo regalo vale solo con una prenotazione dal sito per stasera, che non risulta.") : null,
    giaQui ? h("p", { class: "nota" }, "Già usato su questo tavolo.") : null,
    errore,
    vale && !giaQui ? h("button", { type: "button", class: "primario grande", onclick: (ev) => usa(ev.currentTarget) }, "Usa su questo tavolo (" + Math.max(1, c.coperti) + (Math.max(1, c.coperti) === 1 ? " persona)" : " persone)")) : null,
    vale ? h("p", { class: "nota" }, "Viene segnato come usato nel programma del menu, subito. Per annullarlo si usa il pannello di sempre.") : h("p", { class: "nota" }, "Non si può usare: " + (STATI[b.stato] || b.stato) + "."),
    h("div", { class: "azioni" }, h("button", { type: "button", onclick: () => foglioPrenotazione(c, { autorizzato: true, autorizza: autorizza }) }, "‹ Indietro"))));
}

// ----- omaggi: si decide al conto cosa offrire, fra ciò che è stato ordinato -----
function foglioOmaggi(c, opz) {
  const apri = (autorizza) => {
    const scelte = new Map();
    let motivo = regole.MOTIVI_OMAGGIO[0];
    const corpo = h("div", {});
    async function offri(tasto) {
      const da = Array.from(scelte.entries()).filter((x) => x[1] > 0);
      if (!da.length) return;
      tasto.disabled = true;
      const eventi = da.map(([id, n]) => { const r = c.righe.find((x) => x.id === id); return regole.evento("riga_offerta", c.id,
        { tavolo: c.tavolo, riga_id: id, nome: r.nome, qta: n, valeva: Math.round(regole.prezzoPorzione(r) * n * 100) / 100, motivo: motivo }, chi, autorizza); });
      // Tutte le righe meno l'ultima si scrivono in silenzio; l'ultima ridisegna.
      for (const ev of eventi.slice(0, -1)) { try { await ctx.dati.registraEvento(ev, dispositivo()); } catch (e) { avviso = e.message || "Non salvato."; } }
      // Fatto: la finestra si chiude e si torna al conto, dove l'omaggio si vede già.
      scrivi(eventi[eventi.length - 1]);
    }
    function ridisegna() {
      const offribili = c.righe.filter((r) => regole.offribili(r) > 0), gia = c.righe.filter((r) => regole.offerteDi(r) > 0);
      const valore = Array.from(scelte.entries()).reduce((t, [id, n]) => t + regole.prezzoPorzione(c.righe.find((x) => x.id === id)) * n, 0);
      const quante = Array.from(scelte.values()).reduce((t, n) => t + n, 0);
      corpo.replaceChildren(h("div", {},
        opz && opz.detto ? h("p", { class: "nota" }, "✓ " + opz.detto) : null,
        gia.length ? [h("h4", {}, "Già offerti"), h("div", { class: "scelte" }, gia.map((r) => h("div", { class: "riga-scelta" },
          h("span", { class: "nome-riga" }, h("strong", {}, regole.offerteDi(r) + " × " + r.nome), h("span", { class: "nota" }, r.omaggio || "omaggio")),
          h("button", { type: "button", class: "leggero", onclick: () => scrivi(regole.evento("riga_non_offerta", c.id, { tavolo: c.tavolo, riga_id: r.id, nome: r.nome, qta: regole.offerteDi(r) }, chi, autorizza)) }, "Torna a pagamento"))))] : null,
        h("h4", {}, "Cosa offri?"),
        offribili.length ? [
          h("p", { class: "nota" }, "Tocca ciò che offri: ogni tocco ne aggiunge uno, dopo l'ultimo si torna a zero. Va a prezzo zero ma resta ordinato: il magazzino lo scarica lo stesso."),
          h("div", { class: "scelte" }, offribili.map((r) => {
            const n = scelte.get(r.id) || 0, max = regole.offribili(r);
            return h("button", { type: "button", class: "riga-scelta" + (n <= 0 ? "" : (n < max ? " scelta-parte" : " scelta-tutta")), onclick: () => { scelte.set(r.id, regole.toccoRiga(n, max)); ridisegna(); } },
              h("span", { class: "conta" }, n + " / " + max), h("span", { class: "nome-riga" }, h("strong", {}, r.nome), regole.variantiInParole(r) ? h("span", { class: "varianti" }, regole.variantiInParole(r)) : null),
              h("span", { class: "numero" }, euro(regole.prezzoPorzione(r) * (n || max))));
          })),
          h("h4", {}, "Perché?"),
          h("div", { class: "dose" }, regole.MOTIVI_OMAGGIO.map((m) => h("button", { type: "button", class: "spia" + (motivo === m ? " accesa" : ""), onclick: () => { motivo = m; ridisegna(); } }, m))),
          h("button", { type: "button", class: "primario grande", disabled: !quante, onclick: (ev) => offri(ev.currentTarget) }, quante ? "Offri " + quante + (quante === 1 ? " cosa" : " cose") + " (" + euro(valore) + ")" : "Tocca cosa offri")]
          : h("p", { class: "nota" }, "Su questo tavolo non c'è niente che si possa ancora offrire. Per offrire qualcosa di nuovo, ordinalo come una comanda e poi torna qui.")));
    }
    ridisegna();
    foglio("Offri sul tavolo " + c.tavolo, corpo);
  };
  if (opz && opz.autorizzato) return apri(opz.autorizza || null);
  conPermesso("sconti", "Offrire qualcosa al tavolo " + c.tavolo, apri);
}

// opz: { autorizzato, autorizza, scheda, detto } quando si riapre dopo un pagamento parziale (il permesso è già stato dato).
async function foglioIncasso(c, opz) {
  // I lettori di carte fra cui scegliere (se non si leggono, si incassa come senza lettori).
  let lettoriAttivi = [];
  try { lettoriAttivi = regoleLettori.attivi(await ctx.dati.lettori()); } catch (e) { lettoriAttivi = []; }
  // Una carta già mandata al lettore per questo conto (da questa finestra prima di chiuderla, o da un altro tablet) va
  // vista anche riaprendo: altrimenti si incasserebbe una seconda volta in un altro modo mentre la carta sta passando
  // (successo il 09/12 al tavolo 8: carta in attesa, finestra chiusa e riaperta, incassato in contanti, poi la carta è passata).
  let inAttesa = [];
  try { const sosp = regoleLettori.sospesi(await ctx.dati.pagamenti(true), c); // Una richiesta ferma da più di cinque minuti non blocca (centralina spenta: non è mai arrivata al lettore).
    inAttesa = sosp.inCorso.filter((p) => Date.now() - Date.parse(p.creato_il) < 5 * 60000).concat(sosp.daRegistrare); } catch (e) { inAttesa = []; }
  opz = Object.assign({}, opz, { lettori: lettoriAttivi, inAttesa: inAttesa });
  if (leggiBozza(c.id).length) { avviso = "Su questo tavolo ci sono piatti scelti ma non ancora inviati: inviali o toglili prima di incassare."; return disegna(); }
  if (!(cifre(c).totale > 0) && !c.pagamenti.length) { avviso = "Questo conto è a zero: non c'è niente da incassare. Se è stato aperto per sbaglio, annullalo dal tasto Tavolo."; return disegna(); }
  if (opz && opz.autorizzato) return disegnaIncasso(c, opz.autorizza || null, opz);
  conPermesso("incassa", "Incassare il tavolo " + c.tavolo + " (" + euro(regole.restaDaPagare(c, prezzoC())) + ")", (autorizza) => disegnaIncasso(c, autorizza, opz || {}));
}

// ----- la schermata di pagamento -----
// Una finestra sola, a tutto schermo, da cui non si esce finché il tavolo non è chiuso (chiesto dal titolare il
// 09/12): a sinistra chi paga, a destra come paga, in fondo il tasto sempre fermo. Ciò che prima apriva un'altra
// finestra (l'attesa del lettore, lo scontrino, «va bene», «continua a incassare») qui è una riga che si aggiorna da
// sola. Le regole non cambiano: stanno in regole.js, lettori.js e fiscale.js.
// opz.sessione = lo stato della schermata, per riaprirla com'era dopo una finestra d'autorizzazione.
const chiaveUnico = (id) => "pos.scontrino-unico." + id;
// Aruba è collegata? Lo si chiede all'archivio (0043) una volta ogni dieci minuti. null = non lo so ancora.
// Finché non è «sì» la cassa si comporta come prima: la fattura la fa il titolare dal magazzino.
let arubaAccesa = null, arubaVistaIl = 0;
async function guardaAruba() {
  if (Date.now() - arubaVistaIl < 600000) return arubaAccesa;
  arubaVistaIl = Date.now();
  try { arubaAccesa = await ctx.dati.arubaAccesa(); } catch (e) { arubaAccesa = false; }
  return arubaAccesa;
}
const giornoLocale = (iso) => { let d = new Date(iso || Date.now()); if (Number.isNaN(d.getTime())) d = new Date(); const p = (n) => String(n).padStart(2, "0"); return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); };
const TAGLI = [5, 10, 20, 50, 100, 200];
function disegnaIncasso(c0, autorizza, opz) {
  const prezzo = prezzoC(), contoId = c0.id, lettori = opz.lettori || [], conFiscale = fiscale.acceso(ctx.ristorante);
  let scontrinoUnico = false;
  try { scontrinoUnico = localStorage.getItem(chiaveUnico(contoId)) === "1"; } catch (e) { scontrinoUnico = false; }
  const S = opz.sessione || { scheda: opz.scheda || (c0.divisione ? "romana" : "tutto"), modo: null, lettore: lettori[0] || null, quote: new Set(), righe: new Map(), coperti: 0,
    ricevuti: null, libero: "", cambiaQuote: false, attese: new Map(), falliti: [], tentati: new Set(), prima: c0.pagamenti.length, detto: opz.detto || "", errore: "", lavoro: false,
    unico: scontrinoUnico, guardaFiscale: conFiscale, fattura: false };
  if (!opz.sessione) (opz.inAttesa || []).forEach((r) => { const d = regoleLettori.datiDi(r).pagamento || {};
    S.attese.set(r.id, { importo: Math.round(Number(r.importo) * 100) / 100, quante: d.cosa && d.cosa.tipo === "quote" ? Number(d.cosa.quante) || 0 : 0, lettore: r.lettore || "", stato: r.stato }); });
  let c = c0, codaF = [], impronta = "", uscita = null;
  const libero = campoSoldi({ placeholder: "importo", "aria-label": "Importo da incassare", value: S.libero });
  const altro = campoSoldi({ placeholder: "0,00", "aria-label": "Soldi ricevuti dal cliente", class: "corto", enterkeyhint: "done" });
  // Alla romana in più di 12: il numero si scrive. Il campo nasce una volta sola, così non perde ciò che si sta
  // scrivendo quando la finestra si ridisegna da sola.
  const altreQuote = h("input", { type: "text", inputmode: "numeric", maxlength: "2", autocomplete: "off", placeholder: "altro numero", "aria-label": "In quante quote, se più di 12", class: "corto", enterkeyhint: "done" });
  altreQuote.addEventListener("input", () => { altreQuote.value = altreQuote.value.replace(/[^0-9]/g, ""); });
  const restoVivo = h("p", { class: "resto", role: "status" });   // si aggiorna mentre si scrive, senza ridisegnare
  const numero = (campo) => { const n = Number(String(campo.value).trim().replace(",", ".")); return String(campo.value).trim() === "" || Number.isNaN(n) ? null : n; };
  libero.addEventListener("input", () => { S.libero = libero.value; piede(); });
  altro.addEventListener("input", () => { S.ricevuti = numero(altro); piede(); });
  // Invio chiude solo la tastiera: l'incasso si fa sempre e soltanto col suo tasto.
  altro.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); altro.blur(); } });

  // replaceChildren scriverebbe «null» e non apre gli elenchi: qui si tolgono i vuoti e si aprono.
  const metti = (nodo, ...figli) => nodo.replaceChildren(...figli.flat(Infinity).filter((x) => x != null && x !== false));
  const testa = h("div", { class: "paga-testa" }), corpo = h("div", { class: "paga-corpo" }), fondo = h("div", { class: "paga-piede" });
  chiudiFoglio();
  const velo = h("div", { class: "velo pieno" }, h("div", { class: "foglio paga", role: "dialog", "aria-label": "Pagamento del tavolo " + c0.tavolo }, testa, corpo, fondo));
  foglioAperto = velo;
  document.body.append(velo);
  const mio = velo;
  // Un avviso («scegli come pagano», «aspetta la carta») sparisce appena si tocca qualcosa per rimediare.
  corpo.addEventListener("click", () => { if (S.errore) { S.errore = ""; sbaglio.textContent = ""; } }, true);
  const esci = () => { clearInterval(orologio); clearTimeout(uscita); if (foglioAperto === mio) chiudiFoglio(); disegna(); };

  const aperto = () => c.stato === "aperto";
  const resta = () => (aperto() ? regole.restaDaPagare(c, prezzo) : 0);
  const impegnate = () => Array.from(S.attese.values()).reduce((n, a) => n + (a.quante || 0), 0);
  function cosa() {
    if (S.scheda === "romana") return { tipo: "quote", quante: S.quote.size };
    if (S.scheda === "righe") return { tipo: "righe", coperti: S.coperti, righe: Array.from(S.righe.entries()).filter((x) => x[1] > 0).map((x) => ({ riga_id: x[0], qta: x[1] })) };
    if (S.scheda === "libero") return { tipo: "libero", importo: numero(libero) || 0 };
    return { tipo: "tutto" };
  }
  // Quanto si incassa adesso, e se con questo il conto si chiude. null = ancora niente di scelto.
  function adesso() { if (!aperto()) return null; try { return regole.datiPagamento(c, prezzo, S.modo || "contanti", cosa()); } catch (e) { return null; } }
  // Dopo ogni pagamento si riparte da capo, anche dal modo: chi paga dopo non eredita «contanti» da chi ha pagato prima.
  const pulisciScelte = () => { S.modo = null; S.fattura = false; S.quote.clear(); S.righe.clear(); S.coperti = 0; S.ricevuti = null; S.libero = ""; libero.value = ""; altro.value = ""; };

  // Scrive nel registro SENZA chiudere questa finestra (scrivi() la chiuderebbe) e rilegge il conto.
  async function scriviQui(ev) {
    await ctx.dati.registraEvento(ev, dispositivo());
    avviso = "";
    const f = await contoFresco(contoId);
    if (f) c = f;
    if (!aperto() && contoAperto === contoId) { vista = "sala"; contoAperto = null; }
    disegna();
  }
  // Mette in coda lo scontrino che tocca al pagamento appena fatto. Mai quelli dei pagamenti di prima: per quelli
  // c'è il tasto sulla riga. Uno per parte e per sessione: se va male non si riprova da soli.
  async function scontrinoDaSolo() {
    if (!conFiscale) return;
    try {
      codaF = await codaFiscale(true);
      S.guardaFiscale = true;
      const q = fiscale.quadro(c, ctx.ristorante, codaF);
      const chiedi = async (scontrino, parte) => { if (S.tentati.has(parte)) return; S.tentati.add(parte); await chiediScontrino(c, scontrino, parte); codaF = await codaFiscale(true); };
      if (!c.divisione) { const s = fiscale.daSolo(c, ctx.ristorante, codaF); if (s) await chiedi(s, ""); return; }
      if (S.unico) { if (!aperto() && q.unico && !q.stato.validi.length && !q.stato.inCorso.length && !q.stato.daGuardare.length) await chiedi(q.unico, ""); return; }
      if (q.haUnico) return;
      for (let i = S.prima; i < q.perUno.length; i += 1) { const x = q.perUno[i]; if (x.scontrino && !x.fatto && !x.inCorso) await chiedi(x.scontrino, x.parte); }
    } catch (e) { S.errore = "Lo scontrino non è partito da solo: " + (e && e.tipo === "rete" ? "manca la rete" : ((e && e.message) || "riprova")) + "."; }
  }
  // Il promemoria della fattura: due copie sulla stampante dei preconti (una al cliente, una per chi fa la fattura).
  // Se non esce (niente stampante dei preconti, rete) l'incasso resta fatto: lo si dice e basta.
  async function promemoriaFattura(pagamenti) {
    try {
      const quando = new Date().toISOString(), k = cifre(c);
      const foglio = stampa.foglioPromemoriaFattura(c, regole.righeDelConto(c), Object.assign({}, k, { scontoTesto: regole.scontoInParole(c) }), ctx.ristorante, chi, quando, await ctx.dati.stampanti(),
        pagamenti.map((p) => ({ modo: p.modo, importo: regole.incassato(p) })), c.fatturaCliente || null);
      if (!foglio) { S.errore = "Il promemoria della fattura non è uscito: non c'è una stampante dei preconti."; return; }
      const rif = nuovoId();
      await ctx.dati.accodaStampe([foglio, foglio].map((f) => stampa.inCoda(f, contoId, rif)));
      S.detto += " Promemoria fattura in stampa (2 copie).";
    } catch (e) { S.errore = "Il promemoria della fattura non è andato in stampa: " + ((e && e.message) || "riprova") + "."; }
  }
  async function rifaiScontrino(scontrino, parte) {
    if (S.lavoro) return;
    S.lavoro = true; S.errore = "";
    try { await chiediScontrino(c, scontrino, parte); S.guardaFiscale = true; codaF = await codaFiscale(true); }
    catch (e) { S.errore = e && e.tipo === "rete" ? "Senza rete la richiesta non arriva al registratore: riprova quando torna." : ((e && e.message) || "Non partita") + "."; }
    S.lavoro = false; ridisegna();
  }

  async function paga() {
    if (S.lavoro) return;   // due tocchi veloci non incassano due volte
    S.errore = "";
    let p;
    try { p = regole.datiPagamento(c, prezzo, S.modo, cosa()); } catch (e) { S.errore = e.message; return ridisegna(); }
    // Con una carta in attesa sul lettore il conto non sa ancora di quei soldi. Alla romana gli altri possono pagare
    // intanto, ma non l'ultima quota libera (i centesimi si sistemano lì); negli altri casi si aspetta.
    if (S.attese.size) {
      const libere = c.divisione ? regole.quoteRomana(c, prezzo).filter((q) => !q.pagata).length - impegnate() : 0;
      if (S.scheda !== "romana" || !c.divisione) { S.errore = "C'è una carta in attesa sul lettore: aspetta che finisca."; return ridisegna(); }
      if (S.quote.size >= libere) { S.errore = "L'ultima quota si paga quando la carta in attesa ha finito."; return ridisegna(); }
    }
    const sulLettore = S.modo === "carta" && S.lettore && regoleLettori.automatico(S.lettore);
    // Tavolo riaperto dopo un incasso annullato che era già passato sulla carta: mandare di nuovo l'importo al lettore
    // addebiterebbe il cliente una seconda volta. Non si vieta (magari la prima è stata rimborsata), ma ci vuole un tocco in più.
    const presa = sulLettore ? giornata.cartaGiaPresa(c) : null;
    if (presa && S.cartaVista !== true) {
      S.cartaVista = true;
      S.errore = "⚠ Attenzione: " + giornata.cartaInParole(presa) + " erano già stati presi con l'incasso annullato. Se non sono stati rimborsati, scegli un lettore «a mano» invece di questo. Tocca di nuovo per mandare lo stesso l'importo al lettore.";
      return ridisegna();
    }
    if (S.modo === "carta" && S.lettore) p.dati.lettore = S.lettore.nome;
    // «Con fattura»: il pagamento resta nel suo modo vero (contanti, carta) ma non va sullo scontrino. Un offerto no.
    const conFattura = S.fattura && regole.NON_FISCALI.indexOf(S.modo) < 0;
    if (conFattura) p.dati.fattura = true;
    // Il resto si legge DOPO aver incassato, quando si apre il cassetto: resta in vista finché non si va avanti.
    const ricevuti = S.ricevuti, resto = S.modo === "contanti" ? regole.restoDaDare(ricevuti, regole.incassato(p.dati)) : null;
    S.resto = null;
    const fai = async (chiAutorizza) => {
      S.lavoro = true; ridisegna();
      try {
        if (sulLettore) {
          const riga = await ctx.dati.chiediPagamento(regoleLettori.richiesta(S.lettore, c, p.dati));
          S.attese.set(riga.id, { importo: p.dati.importo, quante: p.dati.cosa && p.dati.cosa.tipo === "quote" ? p.dati.cosa.quante : 0, lettore: S.lettore.nome, stato: riga.stato || "da_inviare" });
        } else {
          await scriviQui(p.chiude ? regole.evento("conto_incassato", contoId, regole.datiChiusura(c, prezzo, p.dati), chi, chiAutorizza) : regole.evento("conto_pagamento", contoId, p.dati, chi, chiAutorizza));
          S.detto = "Segnati " + euro(regole.incassato(p.dati)) + " · " + regole.MODI[S.modo] + (conFattura ? " · con fattura." : ".");
          if (conFattura) await promemoriaFattura([p.dati]);
          await scontrinoDaSolo();
        }
        pulisciScelte();
        if (resto > 0) S.resto = { da: resto, ricevuti: ricevuti };
      } catch (e) {
        S.errore = sulLettore ? (e && e.tipo === "rete" ? "Senza rete l'importo non può arrivare al lettore. " : ((e && e.message) || "Non partito") + ". ") + "Puoi digitarlo sul lettore e scegliere un lettore «a mano»."
          : (e && e.message) || "Non salvato.";
      }
      S.lavoro = false;
      if (foglioAperto !== mio) return disegnaIncasso(c, autorizza, { lettori: lettori, sessione: S });   // c'è stata di mezzo una finestra d'autorizzazione
      ridisegna();
    };
    // Offrire un conto è come un omaggio: lo può fare chi ha il permesso degli sconti, o chi ci mette il codice.
    if (S.modo === "amici") return conPermesso("sconti", "Offrire " + euro(p.dati.importo) + " al tavolo " + c.tavolo + " (amici)", (a) => fai(a || autorizza));
    // Il delivery non fa scontrino e non sta nel cassetto: stesso permesso dell'offerto, o basterebbe per far sparire dei contanti.
    if (S.modo === "delivery") return conPermesso("sconti", "Segnare " + euro(p.dati.importo) + " del tavolo " + c.tavolo + " come delivery (niente scontrino, niente contanti)", (a) => fai(a || autorizza));
    // Il pasto del personale è come un conto offerto: stesso permesso.
    if (S.modo === "personale") return conPermesso("sconti", "Segnare il tavolo " + c.tavolo + " come pasto del personale (" + euro(p.dati.importo) + " non incassati)", (a) => fai(a || autorizza));
    fai(autorizza);
  }
  async function dividi(n) {
    if (S.lavoro) return;
    S.lavoro = true; S.errore = "";
    try { await scriviQui(regole.evento("conto_diviso", contoId, { tavolo: c.tavolo, quote: n }, chi, autorizza)); S.detto = n >= 2 ? "Conto diviso in " + n + "." : "Divisione tolta."; S.cambiaQuote = false; pulisciScelte(); if (n < 2) S.scheda = "tutto"; }
    catch (e) { S.errore = (e && e.message) || "Non salvato."; }
    S.lavoro = false; ridisegna();
  }
  async function liberaTavolo() {
    if (S.lavoro) return;
    S.lavoro = true;
    try { await scriviQui(regole.evento("conto_incassato", contoId, regole.datiChiusura(c, prezzo, null), chi, autorizza)); await scontrinoDaSolo(); }
    catch (e) { S.errore = (e && e.message) || "Non salvato."; }
    S.lavoro = false; ridisegna();
  }

  // ----- il cliente della fattura: si cerca fra quelli già usati o si scrive; resta scritto sul conto -----
  const CAMPI_CLIENTE = [["piva", "Partita IVA o codice fiscale", "text"], ["nome", "Intestare a", "text"], ["indirizzo", "Indirizzo", "text"], ["cap", "CAP", "numeric"], ["comune", "Comune", "text"], ["provincia", "Prov.", "text"], ["recapito", "Codice SDI o PEC", "email"]];
  let moduloCliente = null, campiCliente = {}, noti = [];
  const riempiCliente = (k) => { const x = k || {}; CAMPI_CLIENTE.forEach((f) => { campiCliente[f[0]].value = f[0] === "recapito" ? fatture.recapito(x) : (f[0] === "piva" ? (x.piva || x.cf || "") : (x[f[0]] || "")); }); };
  async function apriCliente() {
    try { noti = fatture.clienti(await ctx.dati.eventiCassa()); } catch (e) { noti = []; }
    campiCliente = {};
    const trovati = h("div", { class: "cliente-trovati" });
    const cerca = h("input", { type: "search", placeholder: "🔎 Cerca un cliente già usato (nome o partita IVA)", "aria-label": "Cerca un cliente già usato", autocomplete: "off" });
    const mostra = () => metti(trovati, fatture.cercaClienti(noti, cerca.value).slice(0, 6).map((k) => h("button", { type: "button", class: "spia", onclick: () => { riempiCliente(k); cerca.value = ""; mostra(); } }, fatture.clienteInBreve(k))));
    cerca.addEventListener("input", mostra);
    CAMPI_CLIENTE.forEach((f) => { campiCliente[f[0]] = h("input", { type: "text", inputmode: f[2], autocomplete: "off", autocapitalize: f[0] === "recapito" ? "off" : "characters", "aria-label": f[1] }); });
    riempiCliente(c.fatturaCliente);
    // «Cerca»: dalla partita IVA arrivano nome e indirizzo (archivio europeo). Se non arriva niente si scrive a mano.
    const trovata = h("p", { class: "nota", role: "status" });
    const cercaIva = h("button", { type: "button", class: "spia fattura", onclick: async () => {
      cercaIva.disabled = true; trovata.textContent = "Cerco…";
      let r = null, guasto = null;
      try { r = await ctx.dati.cercaPartitaIva(campiCliente.piva.value); } catch (e) { guasto = e; }
      cercaIva.disabled = false;
      if (r && r.esito === "trovata") { const d = fatture.daVies(r); ["nome", "indirizzo", "cap", "comune", "provincia"].forEach((n) => { if (d[n]) campiCliente[n].value = d[n]; }); trovata.textContent = "✓ Trovata: " + d.nome + ". Controlla e chiedi il codice SDI o la PEC."; }
      else trovata.textContent = fatture.esitoRicerca(r, guasto);
    } }, "🔎 Cerca i dati");
    moduloCliente = h("div", { class: "paga-cliente" },
      h("h4", {}, "📄 A chi va la fattura"),
      noti.length ? [cerca, trovati] : null,
      h("div", { class: "cliente-campi" }, CAMPI_CLIENTE.map((f) => h("label", { class: "cliente-" + f[0] }, h("span", {}, f[1]), f[0] === "piva" ? h("div", { class: "con-tasto" }, campiCliente[f[0]], cercaIva) : campiCliente[f[0]]))),
      trovata,
      h("p", { class: "nota" }, "Quello che non sai adesso lo completi dopo dal magazzino, pagina «Fatture ai clienti». Senza codice SDI né PEC la fattura parte lo stesso."));
    mostra();
    S.vistaCliente = true; S.errore = ""; ridisegna();
  }
  async function salvaCliente() {
    if (S.lavoro) return;
    const k = {}; CAMPI_CLIENTE.forEach((f) => { k[f[0]] = campiCliente[f[0]].value; });
    const pulito = fatture.pulisciCliente(k);
    if (fatture.clienteVuoto(pulito)) { S.errore = "Scrivi almeno il nome o la partita IVA."; sbaglio.textContent = S.errore; return; }
    S.lavoro = true;
    try { await scriviQui(regole.evento("fattura_cliente", contoId, { tavolo: c.tavolo, cliente: pulito }, chi, autorizza)); S.vistaCliente = false; S.errore = ""; }
    catch (e) { S.errore = (e && e.message) || "Non salvato."; }
    S.lavoro = false; ridisegna();
  }
  // ----- la fattura mandata ad Aruba dal cassiere (solo a conto chiuso, solo se Aruba è collegata) -----
  // Una fattura mandata non si ritira: prima di partire il cassiere rilegge a chi va e conferma.
  const conFatturaNelConto = () => fiscale.pagamentiDi(c).some((x) => x.pagamento.fattura === true);
  const fatturaDaMandare = () => arubaAccesa === true && !aperto() && conFatturaNelConto() && !c.fattura;
  async function mandaFattura() {
    if (S.lavoro) return;
    S.lavoro = true; S.fatturaEsito = ""; ridisegna();
    try {
      const eventi = await ctx.dati.eventiCassa();
      const intest = fatture.intestazione(eventi), f = fatture.daFatturare(eventi).find((x) => x.conto_id === contoId);
      if (!intest) S.fatturaEsito = "⚠ Mancano i dati di chi emette la fattura: li scrive il titolare nel magazzino, «Fatture ai clienti». Non è partito niente.";
      else if (!f) S.fatturaEsito = "⚠ Su questo conto non trovo pagamenti con fattura. Non è partito niente.";
      else {
        const data = giornoLocale(f.il), quantita = f.coperti > 0 ? f.coperti : 1, cli = c.fatturaCliente;
        const file = fatture.fattura(intest, cli, { numeroDallArchivio: true, data: data, importo: f.importo, quantita: quantita, pagamenti: f.pagamenti, progressivo: fatture.progressivo() });
        if (file.errori) S.fatturaEsito = "⚠ " + file.errori.join(" ") + " Non è partito niente.";
        else {
          let r = null, guasto = null;
          try { r = await ctx.dati.mandaAdAruba({ conto: contoId, xml: file.xml, data: data, importo: f.importo, cliente: fatture.clienteInBreve(cli) }); } catch (e) { guasto = e; }
          const esito = fatture.esitoInvio(r, guasto);
          if (r && r.esito === "spento") { arubaAccesa = false; arubaVistaIl = Date.now(); }
          S.fatturaEsito = (esito.ok ? "✓ " : "⚠ ") + esito.testo;
          // nel registro si scrive solo se Aruba l'ha presa (o se non si sa: il numero è speso e va guardata)
          if (esito.ok || esito.incerta) await scriviQui(regole.evento("fattura_fatta", contoId, fatture.datiFatta(f, cli, r, { data: data, quantita: quantita }), chi, autorizza));
        }
      }
    } catch (e) { S.fatturaEsito = "⚠ " + (S.fatturaEsito ? S.fatturaEsito.replace(/^[✓⚠] /, "") + " ATTENZIONE: non è rimasto scritto nel registro (" : "Non riuscito (") + ((e && e.message) || "errore") + "): avvisa il titolare."; }
    S.fatturaChiedi = false; S.lavoro = false; ridisegna();
  }
  function rigaFattura() {
    if (aperto() || !conFatturaNelConto()) return null;
    const messaggio = S.fatturaEsito ? h("p", { class: /^✓/.test(S.fatturaEsito) ? "esito-fattura bene" : "esito-fattura male", role: "status" }, S.fatturaEsito) : null;
    if (c.fattura) return h("div", { class: "paga-fattura" }, h("h4", {}, "📄 Fattura"), messaggio || h("p", { class: "esito-fattura bene" }, c.fattura.a_mano ? "✓ Già fatta a mano." : "✓ Fattura n. " + c.fattura.numero + " fatta."));
    if (arubaAccesa !== true) return messaggio ? h("div", { class: "paga-fattura" }, h("h4", {}, "📄 Fattura"), messaggio) : null;
    const k = c.fatturaCliente, manca = k ? fatture.mancaAlCliente(k) : ["i dati del cliente"];
    const p = k ? fatture.pulisciCliente(k) : null, importo = fiscale.pagamentiDi(c).filter((x) => x.pagamento.fattura === true).reduce((t, x) => t + regole.incassato(x.pagamento), 0);
    return h("div", { class: "paga-fattura" },
      h("h4", {}, "📄 Fattura"),
      messaggio,
      k ? h("p", {}, h("strong", {}, "👤 " + fatture.clienteInBreve(k)), manca.length ? h("span", { class: "nota" }, " · manca: " + manca.join(", ")) : null) : h("p", { class: "nota" }, "Mancano i dati del cliente."),
      S.fatturaChiedi && !manca.length ? h("div", { class: "fattura-conferma", role: "alertdialog", "aria-label": "Conferma la fattura" },
        h("p", {}, h("strong", {}, "Rileggi prima di mandare: una fattura mandata non si ritira.")),
        h("ul", { class: "lista" },
          h("li", {}, "Intestata a: ", h("strong", {}, p.nome)),
          h("li", {}, p.piva ? "Partita IVA: " : "Codice fiscale: ", h("strong", {}, p.piva || p.cf)),
          h("li", {}, "Indirizzo: ", h("strong", {}, [p.indirizzo, [p.cap, p.comune, p.provincia].filter(Boolean).join(" ")].filter(Boolean).join(" · "))),
          h("li", {}, "Codice SDI / PEC: ", h("strong", {}, fatture.recapito(p) || "non dato (la trova nel cassetto fiscale)")),
          h("li", {}, "Importo: ", h("strong", {}, euro(importo)))),
        h("div", { class: "paga-riga" },
          h("button", { type: "button", class: "primario grande", disabled: S.lavoro, onclick: mandaFattura }, S.lavoro ? "Mando ad Aruba…" : "Sì, manda la fattura"),
          h("button", { type: "button", disabled: S.lavoro, onclick: () => { S.fatturaChiedi = false; apriCliente(); } }, "Correggi i dati"),
          h("button", { type: "button", class: "leggero", disabled: S.lavoro, onclick: () => { S.fatturaChiedi = false; ridisegna(); } }, "Non adesso")))
        : h("div", { class: "paga-riga" },
          manca.length ? h("button", { type: "button", class: "spia fattura", onclick: apriCliente }, k ? "👤 Completa i dati del cliente" : "👤 Scrivi i dati del cliente")
            : [h("button", { type: "button", class: "primario", disabled: S.lavoro, onclick: () => { clearTimeout(uscita); S.fatturaChiedi = true; S.fatturaEsito = ""; ridisegna(); } }, "📨 Manda la fattura ad Aruba"),
              h("button", { type: "button", class: "leggero", onclick: apriCliente }, "Cambia cliente")]),
      h("p", { class: "nota" }, "Se non la mandi adesso resta fra quelle da fare: il titolare la trova nel magazzino, «Fatture ai clienti»."));
  }
  function rigaCliente() {
    const k = c.fatturaCliente, manca = k ? fatture.mancaAlCliente(k) : [];
    return h("div", { class: "cliente-scelto" },
      k ? h("p", {}, h("strong", {}, "👤 " + fatture.clienteInBreve(k)), manca.length ? h("span", { class: "nota" }, " · da completare: " + manca.join(", ")) : h("span", { class: "nota" }, " · dati completi")) : null,
      h("button", { type: "button", class: k ? "leggero" : "spia fattura", onclick: apriCliente }, k ? "Cambia cliente" : "👤 Scrivi i dati del cliente"));
  }

  // ----- ciò che si vede -----
  const spia = (acceso, testo, alTocco, spento, classe) => h("button", { type: "button", class: "spia" + (classe ? " " + classe : "") + (acceso ? " accesa" : ""), disabled: !!spento, "aria-pressed": acceso ? "true" : "false", onclick: alTocco }, testo);
  function sceltaQuote() {
    return [
      h("p", { class: "nota" }, "In quante quote uguali? Ogni quota è un «Pasto completo»."),
      h("div", { class: "tastierino coperti" }, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => h("button", { type: "button", class: "tasto-cifra" + (c.divisione && c.divisione.quote === n ? " scelto" : ""), onclick: () => dividi(n) }, String(n)))),
      // oltre le 12 (una tavolata): si scrive il numero, da 2 a 99
      h("div", { class: "dose" }, altreQuote, h("button", { type: "button", onclick: () => {
        const n = Number(String(altreQuote.value).trim());
        if (!Number.isInteger(n) || n < 2 || n > 99) { S.errore = "Scrivi in quante quote dividere: un numero da 2 a 99."; return ridisegna(); }
        altreQuote.value = ""; dividi(n);
      } }, "Dividi"), c.divisione && c.divisione.quote > 12 ? h("span", { class: "nota" }, "ora è diviso in " + c.divisione.quote) : null),
      c.divisione ? h("div", { class: "azioni" }, h("button", { type: "button", class: "leggero", onclick: () => dividi(0) }, "Non dividere più")) : null];
  }
  function chiPaga() {
    const k = cifre(c);
    if (S.scheda === "romana") {
      if (!c.divisione || S.cambiaQuote) return sceltaQuote();
      const quote = regole.quoteRomana(c, prezzo);
      // Le quote che una carta sta pagando adesso sul lettore sono «impegnate»: le ultime libere, così non si toccano.
      let daImpegnare = impegnate();
      const stato = new Map();
      quote.slice().reverse().forEach((q) => { if (!q.pagata && daImpegnare > 0) { stato.set(q.numero, "attesa"); daImpegnare -= 1; } });
      Array.from(S.quote).forEach((n) => { const q = quote.find((x) => x.numero === n); if (!q || q.pagata || stato.has(n)) S.quote.delete(n); });
      return [
        h("p", { class: "nota" }, "Tocca le quote che paga questa persona: una, oppure più d'una se paga anche per altri."),
        h("div", { class: "quote" }, quote.map((q) => {
          if (q.pagata) return h("div", { class: "quota pagata" }, h("strong", {}, "✓ Quota " + q.numero), h("span", {}, (regole.MODI[q.modo] || q.modo) + " · " + euro(q.importo)));
          if (stato.has(q.numero)) return h("div", { class: "quota attesa" }, h("strong", {}, "⏳ Quota " + q.numero), h("span", {}, "carta sul lettore…"));
          const scelta = S.quote.has(q.numero);
          return h("button", { type: "button", class: "quota" + (scelta ? " scelta" : ""), "aria-pressed": scelta ? "true" : "false",
            onclick: () => { if (scelta) S.quote.delete(q.numero); else S.quote.add(q.numero); S.ricevuti = null; altro.value = ""; ridisegna(); } },
            h("strong", {}, (scelta ? "✓ " : "") + "Quota " + q.numero), h("span", {}, euro(q.importo)));
        })),
        c.quotePagate || S.attese.size ? null : h("div", { class: "azioni" }, h("button", { type: "button", class: "leggero", onclick: () => { S.cambiaQuote = true; ridisegna(); } }, "Cambia il numero di quote"))];
    }
    if (S.scheda === "righe") {
      const righe = regole.righeDaPagare(c, prezzo), copertiLiberi = k.copertoPrezzo ? Math.max(0, k.coperti - c.copertiPagati) : 0;
      // Un tocco = una in più; passato il massimo torna a zero. Giallo = una parte della riga, verde = tutta.
      const classe = (n, max) => (n <= 0 ? "" : (n < max ? " scelta-parte" : " scelta-tutta"));
      return [
        h("p", { class: "nota" }, "Tocca i piatti che paga questa persona: ogni tocco ne aggiunge uno, dopo l'ultimo si torna a zero. Giallo = una parte, verde = tutta la riga."),
        h("div", { class: "scelte" },
          righe.map((x) => {
            const r = x.riga, n = S.righe.get(r.id) || 0, varianti = regole.variantiInParole(r);
            if (x.residuo <= 0) return h("div", { class: "riga-scelta pagato" }, h("s", {}, x.pagate + " × " + r.nome), h("span", { class: "nota" }, "pagato"), h("s", { class: "numero" }, euro(x.prezzo * x.pagate)));
            return h("button", { type: "button", class: "riga-scelta" + classe(n, x.residuo), onclick: () => { S.righe.set(r.id, regole.toccoRiga(n, x.residuo)); ridisegna(); } },
              h("span", { class: "conta" }, n + " / " + x.residuo),
              h("span", { class: "nome-riga" }, h("strong", {}, r.nome), varianti ? h("span", { class: "varianti" }, varianti) : null, x.pagate ? h("span", { class: "nota" }, x.pagate + " già pagat" + (x.pagate === 1 ? "o" : "i")) : null),
              h("span", { class: "numero" }, euro(x.prezzo * (n || x.residuo))));
          }),
          k.copertoPrezzo && c.copertiPagati ? h("div", { class: "riga-scelta pagato" }, h("s", {}, c.copertiPagati + " × Coperto"), h("span", { class: "nota" }, "pagato"), h("s", { class: "numero" }, euro(k.copertoPrezzo * c.copertiPagati))) : null,
          copertiLiberi ? h("button", { type: "button", class: "riga-scelta" + classe(S.coperti, copertiLiberi), onclick: () => { S.coperti = regole.toccoRiga(S.coperti, copertiLiberi); ridisegna(); } },
            h("span", { class: "conta" }, S.coperti + " / " + copertiLiberi), h("span", { class: "nome-riga" }, h("strong", {}, "Coperto")),
            h("span", { class: "numero" }, euro(k.copertoPrezzo * (S.coperti || copertiLiberi)))) : null)];
    }
    if (S.scheda === "libero") return [h("p", { class: "nota" }, "Un importo a scelta, fino a " + euro(resta()) + ": per chi paga una parte in contanti e una con la carta."), h("div", { class: "dose" }, libero)];
    return [h("div", { class: "quota scelta tutta" }, h("strong", {}, c.pagato ? "Tutto quello che resta" : "Tutto il conto"), h("span", {}, euro(resta())))];
  }
  // Lo scontrino di una «parte» (un pagamento alla romana, oppure "" = quello unico del conto): com'è messo adesso.
  function statoScontrino(q, parte, scontrino) {
    const sue = codaF.filter((f) => f.conto_id === contoId && f.tipo === "scontrino" && fiscale.parteDi(f) === parte);
    const fatto = q.stato.validi.find((f) => fiscale.parteDi(f) === parte);
    if (fatto) return h("span", { class: "esito bene" }, "🧾 ✓ scontrino n. " + fiscale.numero(fatto));
    const inCorso = sue.find((f) => fiscale.FINITO.indexOf(f.stato) < 0);
    if (inCorso) return h("span", { class: "esito attesa" }, "🧾 " + (fiscale.IN_PAROLE[inCorso.stato] || "in corso…"));
    const ultimo = sue[sue.length - 1];
    if (ultimo && fiscale.dubbio(ultimo)) return h("span", { class: "esito male" }, "🧾 non si sa se è uscito: guarda sul registratore ", h("button", { type: "button", onclick: () => foglioScontrino(contoId) }, "Apri gli scontrini"));
    if (!scontrino) return null;
    if (ultimo && (ultimo.stato === "rifiutato" || ultimo.stato === "errore")) return h("span", { class: "esito male" }, "🧾 NON uscito" + (ultimo.esito ? ": " + ultimo.esito : "") + " ",
      h("button", { type: "button", disabled: S.lavoro, onclick: () => rifaiScontrino(scontrino, parte) }, "Riprova"));
    return h("span", { class: "esito" }, h("button", { type: "button", disabled: S.lavoro, onclick: () => rifaiScontrino(scontrino, parte) }, "🧾 Fai lo scontrino"));
  }
  // Le ricevute delle carte passate sul lettore per questo conto: un tasto ciascuna, che apre il QR qui dentro.
  let ricevute = [], qrAperto = null;
  const leggiRicevute = async (coda) => {
    try { const nuove = regoleLettori.ricevuteDelConto(coda || await ctx.dati.pagamenti(true), contoId);
      if (nuove.length !== ricevute.length) { ricevute = nuove; return true; } } catch (e) { /* senza ricevute */ }
    return false;
  };
  function rigaRicevute() {
    if (!ricevute.length) return null;
    if (qrAperto) return riquadroQR(qrAperto, () => { qrAperto = null; ridisegna(); });
    return h("div", { class: "esito-fattura" }, ricevute.map((r) => h("button", { type: "button", onclick: () => { qrAperto = r; if (uscita) { clearTimeout(uscita); uscita = null; } ridisegna(); } },
      "📱 Ricevuta carta" + (ricevute.length > 1 ? " " + euro(r.importo) : ""))));
  }
  function pagamentiFatti() {
    const fatti = fiscale.pagamentiDi(c);
    if (!fatti.length && !S.attese.size && !S.falliti.length) return null;
    let q = null;
    if (conFiscale && fatti.length) { try { q = fiscale.quadro(c, ctx.ristorante, codaF); } catch (e) { q = null; } }
    const perUno = q && c.divisione && !S.unico && !q.haUnico;
    return h("div", { class: "paga-fatti" },
      h("h4", {}, "Pagamenti"),
      h("ul", { class: "lista" },
        fatti.map((x, i) => { const p = x.pagamento, uno = q && q.perUno[i];
          return h("li", { class: "riga fatto" }, h("strong", {}, "✓ " + (regole.MODI[p.modo] || p.modo) + " " + euro(regole.incassato(p))), h("span", { class: "nota" }, regole.cosaInParole(p.cosa) + (p.da ? " · " + p.da : "")),
            p.fattura === true ? h("span", { class: "esito fattura" }, "📄 con fattura: niente scontrino") : !q ? null : (regole.NON_FISCALI.indexOf(p.modo) >= 0 ? h("span", { class: "esito" }, regole.senzaScontrino(p.modo) + ": niente scontrino") : (perUno && uno ? statoScontrino(q, uno.parte, uno.scontrino) : null))); }),
        Array.from(S.attese.entries()).map((x) => h("li", { class: "riga attesa" }, h("strong", {}, "⏳ Carta " + euro(x[1].importo)), h("span", { class: "nota" }, x[1].lettore + " · " + (regoleLettori.IN_PAROLE[x[1].stato] || x[1].stato)),
          h("span", { class: "nota" }, "Se il cliente ci ripensa, annulla dal lettore (tasto rosso): qui compare «non passata»."))),
        S.falliti.map((f, i) => h("li", { class: "riga male" }, h("strong", {}, "✗ Carta " + euro(f.importo) + " NON passata"), h("span", { class: "nota" }, f.esito || "Il pagamento non è andato a buon fine."),
          h("button", { type: "button", class: "leggero", onclick: () => { S.falliti.splice(i, 1); ridisegna(); } }, "Ho capito")))),
      // Lo scontrino unico del conto (sempre così se il conto non è alla romana): si fa quando è tutto pagato.
      q && !perUno ? h("p", { class: "paga-unico" }, aperto() ? h("span", { class: "nota" }, "🧾 Lo scontrino " + (c.divisione ? "unico " : "") + "parte da solo quando il conto è tutto pagato.")
        : (q.tuttoOfferto ? h("span", { class: "nota" }, fatti.some((x) => x.pagamento.fattura === true) ? "Con fattura: non si fa scontrino." : "Conto " + regole.senzaScontrino((fatti[0] || { pagamento: {} }).pagamento.modo) + ": non si fa scontrino.") : (statoScontrino(q, "", q.unico) || (q.motivoUnico ? h("span", { class: "esito male" }, q.motivoUnico) : null)))) : null);
  }
  function comePaga() {
    const p = adesso();
    const contanti = S.modo === "contanti" && p ? regole.incassato(p.dati) : 0;
    // I modi sono riquadri su una fila sola (chiesto dal titolare): disegno sopra, nome sotto. Uno per ogni lettore:
    // chi ne ha uno solo non deve scegliere niente.
    const modi = [];
    const riquadro = (acceso, alTocco, disegno, nome, sotto, classe) => h("button", { type: "button", class: "modo" + (classe ? " " + classe : "") + (acceso ? " scelto" : ""), "aria-pressed": acceso ? "true" : "false", onclick: alTocco },
      h("span", { class: "disegno", "aria-hidden": "true" }, disegno), h("strong", {}, nome), sotto ? h("span", { class: "nota" }, sotto) : null);
    modi.push(riquadro(S.modo === "contanti", () => {
      S.modo = "contanti"; ridisegna();
      // La casella dei soldi ricevuti è già pronta per scrivere. Va fatto qui, dentro il tocco: altrimenti l'iPad non apre la tastiera.
      if (corpo.contains(altro)) altro.focus();
    }, "💶", "Contanti"));
    if (lettori.length) lettori.forEach((l) => modi.push(riquadro(S.modo === "carta" && S.lettore && S.lettore.id === l.id, () => { S.modo = "carta"; S.lettore = l; ridisegna(); },
      "💳", lettori.length > 1 ? l.nome : "Carta", regoleLettori.automatico(l) ? "arriva da solo" : "importo a mano")));
    else modi.push(riquadro(S.modo === "carta", () => { S.modo = "carta"; ridisegna(); }, "💳", "Carta"));
    modi.push(riquadro(S.modo === "thefork", () => { S.modo = "thefork"; ridisegna(); }, "🍴", "TheFork Pay", "già pagato nell'app"));
    modi.push(riquadro(S.modo === "delivery", () => { S.modo = "delivery"; ridisegna(); }, "🛵", "Delivery", "niente scontrino", "offerto"));
    modi.push(riquadro(S.modo === "amici", () => { S.modo = "amici"; ridisegna(); }, "🤝", "Offerto", "niente scontrino", "offerto"));
    modi.push(riquadro(S.modo === "personale", () => { S.modo = "personale"; ridisegna(); }, "🍽️", "Personale", "non si incassa", "offerto"));
    const tagli = contanti > 0 ? TAGLI.filter((v) => v > contanti - 0.004).slice(0, 4) : [];
    return [
      // fino a cinque modi stanno su una fila sola, anche sul telefono; oltre, su due file pari
      h("div", Object.assign({ class: "modi" }, { style: "grid-template-columns: repeat(" + (modi.length <= 5 ? modi.length : Math.ceil(modi.length / 2)) + ", minmax(0, 1fr))" }), modi),
      S.modo === "contanti" && contanti > 0 ? h("div", { class: "contanti" },
        h("label", { class: "ricevuti" }, h("span", {}, h("strong", {}, "Soldi ricevuti"), h("span", { class: "nota" }, "facoltativo: serve per sapere il resto")), altro),
        h("div", { class: "dose" }, spia(S.ricevuti != null && Math.abs(S.ricevuti - contanti) < 0.005, "Giusti", () => { S.ricevuti = contanti; altro.value = ""; ridisegna(); }),
          tagli.map((v) => spia(S.ricevuti === v, v + " €", () => { S.ricevuti = v; altro.value = ""; ridisegna(); }))),
        restoVivo,
        p.dati.quota_tonda ? h("p", { class: "nota" }, p.dati.quota_tonda === 1 ? "Alla romana in contanti: ogni quota è arrotondata all'euro" + (p.dati.arrotondamento ? ", da " + euro(p.dati.importo) + "." : ".")
          : "Alla romana in contanti con lo sconto: ogni quota sale ai 50 centesimi, mai giù" + (p.dati.arrotondamento ? " (da " + euro(p.dati.importo) + ")." : "."))
          : p.dati.arrotondamento ? h("p", { class: "nota" }, "Contanti arrotondati ai 5 centesimi, da " + euro(p.dati.importo) + ".") : null) : null,
      S.modo === "thefork" ? h("p", { class: "nota" }, "TheFork Pay: controlla prima che il pagamento risulti su TheFork. Non passa dal lettore e non conta nei contanti del cassetto; lo scontrino si fa, come pagamento elettronico.") : null,
      S.modo === "delivery" ? h("p", { class: "nota" }, "Delivery: conta nell'incasso della giornata, ma non nei contanti del cassetto. Non va sullo scontrino.") : null,
      S.modo === "amici" ? h("p", { class: "nota" }, "Offerto: conta nei contanti del cassetto e nell'incasso della giornata (resta in evidenza come offerto). Non va sullo scontrino.") : null,
      // Chi vuole la fattura (fatta a parte) non deve avere anche lo scontrino: si accende PRIMA di incassare.
      S.modo === "personale" ? h("p", { class: "nota" }, "Pasto del personale: scarica il magazzino, ma non è un incasso. Niente scontrino, e nella chiusura di giornata non compare.") : null,
      regole.NON_FISCALI.indexOf(S.modo) >= 0 ? null : h("div", { class: "paga-fattura" },
        h("button", { type: "button", class: "spia fattura" + (S.fattura ? " accesa" : ""), "aria-pressed": S.fattura ? "true" : "false", onclick: () => { S.fattura = !S.fattura; ridisegna(); } },
          (S.fattura ? "✓ " : "") + "📄 Con fattura: niente scontrino"),
        S.fattura ? h("p", { class: "nota" }, "Questo pagamento resta " + (S.modo === "carta" ? "sulla carta" : S.modo === "contanti" ? "nei contanti" : S.modo === "thefork" ? "su TheFork Pay" : "nel suo modo") + ", ma lo scontrino non parte. Esce un promemoria in 2 copie sulla stampante dei preconti. Il file della fattura lo trovi nel magazzino, pagina «Fatture ai clienti».") : null,
        S.fattura ? rigaCliente() : null)];
  }
  const somma = h("p", { class: "somma-incasso" }), tasto = h("button", { type: "button", class: "primario grande" }), sbaglio = h("p", { class: "errore", role: "alert" });
  function piede() {
    if (!aperto()) return;
    const p = adesso();
    if (!(resta() > 0)) {
      metti(somma, h("span", {}, "È tutto pagato"), h("strong", {}, euro(0)));
      tasto.textContent = "Libera il tavolo"; tasto.disabled = S.lavoro || S.attese.size > 0; tasto.onclick = liberaTavolo;
      return;
    }
    tasto.onclick = paga;
    // Coi contanti si incassa l'importo arrotondato ai 5 centesimi, e si dice da quanto.
    const presi = p ? regole.incassato(p.dati) : 0, sulLettore = S.modo === "carta" && regoleLettori.automatico(S.lettore);
    metti(somma, h("span", {}, "Da incassare adesso"), h("strong", {}, p ? euro(presi) : "—"));
    tasto.disabled = S.lavoro || !S.modo || !p;
    tasto.textContent = S.lavoro ? "Un momento…" : (!p ? "Scegli cosa pagano" : (!S.modo ? "Scegli come pagano" : (sulLettore ? "Manda " + euro(p.dati.importo) + " al lettore" : (S.modo === "personale" ? "Segna come pasto del personale" : "Incassa " + euro(presi)) + (p.chiude && !S.attese.size ? " e libera il tavolo" : "")) + (S.fattura && regole.NON_FISCALI.indexOf(S.modo) < 0 ? " · con fattura" : "")));
    const r = fondo.querySelector(".resto-piede");
    const resto = S.modo === "contanti" && p ? regole.restoDaDare(S.ricevuti, presi) : null;
    if (r) r.textContent = resto == null ? "" : resto < 0 ? "Mancano " + euro(-resto) : "Resto " + euro(resto);
    restoVivo.textContent = resto == null ? "" : resto < 0 ? "Mancano " + euro(-resto) : "Resto da dare: " + euro(resto);
    restoVivo.className = "resto" + (resto < 0 ? " manca" : "");
  }
  const rigaResto = () => (S.resto ? h("p", { class: "resto-da-dare", role: "status" }, h("span", {}, "Resto da dare", h("span", { class: "nota" }, "ricevuti " + euro(S.resto.ricevuti))), h("strong", {}, euro(S.resto.da))) : null);
  function ridisegna() {
    if (foglioAperto !== mio) return;
    const k = cifre(c), aRighe = aperto() && regole.puoPagareARighe(c);
    if (S.scheda === "righe" && !aRighe) S.scheda = "tutto";
    let q = null;
    if (conFiscale && !aperto()) { try { q = fiscale.quadro(c, ctx.ristorante, codaF); } catch (e) { q = null; } }
    const scontriniAPosto = !conFiscale || (q && q.completo);
    metti(testa, 
      h("div", {}, h("h3", {}, "Pagamento · tavolo " + c.tavolo),
        h("p", { class: "nota" }, "Totale " + euro(k.totale) + (aperto() ? (c.pagato ? " · pagati " + euro(c.pagato) : "") + " · restano " + euro(resta()) : " · tutto pagato")),
        aperto() && giornata.cartaGiaPresa(c) ? h("p", { class: "avviso-carta", role: "alert" }, "⚠ L'incasso annullato di questo tavolo era già passato: " + giornata.cartaInParole(giornata.cartaGiaPresa(c))
          + ". Se quei soldi non sono stati rimborsati, non rimandare l'importo al lettore: scegli un lettore «a mano».") : null),
      // Lo sconto o l'abbuono si decidono spesso QUI, guardando il totale: il tasto apre la finestra dello sconto e,
      // messo lo sconto, si torna a questa schermata com'era (stessa scheda, stesso modo di pagare) col totale nuovo.
      aperto() ? h("button", { type: "button", class: "leggero", disabled: S.lavoro || S.attese.size > 0, onclick: () => { clearInterval(orologio);
        foglioSconto(c, { dopo: async () => { const f = await contoFresco(contoId);
          // il totale può essere cambiato: i soldi ricevuti e il resto scritti prima non valgono più
          S.ricevuti = null; S.resto = null; S.errore = ""; S.cartaVista = false;
          if (f && f.stato === "aperto") foglioIncasso(f, { autorizzato: true, autorizza: autorizza, sessione: S }); } }); } },
        c.sconto || c.abbuono ? "％ Cambia sconto o abbuono" : "％ Sconto o abbuono") : null,
      conFiscale && fiscale.pagamentiDi(c).length ? h("button", { type: "button", class: "leggero", onclick: () => { clearInterval(orologio); foglioScontrino(contoId); } }, "🧾 Scontrini…") : null,
      h("button", { type: "button", onclick: esci }, aperto() ? "Chiudi" : "Torna in sala"));
    // Si stanno scrivendo i dati del cliente: il modulo resta fermo dov'è (ridisegnarlo toglierebbe la tastiera).
    if (S.vistaCliente && (aperto() || fatturaDaMandare()) && moduloCliente) {
      if (!corpo.contains(moduloCliente)) metti(corpo, moduloCliente);
      sbaglio.textContent = S.errore;
      metti(fondo, sbaglio, h("div", { class: "paga-riga" }, h("button", { type: "button", onclick: () => { S.vistaCliente = false; S.errore = ""; ridisegna(); } }, "Indietro"),
        h("button", { type: "button", class: "primario grande", disabled: S.lavoro, onclick: salvaCliente }, S.lavoro ? "Un momento…" : "Usa questo cliente")));
      return;
    }
    S.vistaCliente = false;
    if (!aperto()) {
      // Il tavolo è chiuso: resta in vista ciò che è stato pagato e a che punto sono gli scontrini.
      metti(corpo, h("div", { class: "paga-finito" },
        h("p", { class: "tutto-pagato" }, "✓ Tutto pagato", h("span", {}, euro(k.totale))),
        rigaResto(),
        S.errore ? h("p", { class: "errore", role: "alert" }, S.errore) : null,
        pagamentiFatti(), rigaRicevute(),
        rigaFattura(),
        scontriniAPosto ? null : h("p", { class: "nota" }, "Il tavolo è chiuso: puoi tornare in sala anche adesso. Lo scontrino che manca lo ritrovi in sala, in alto.")));
      metti(fondo, h("button", { type: "button", class: "primario grande", onclick: esci }, "Torna in sala"));
      // Tutto a posto: si torna in sala da soli. Se c'è un resto da dare no: deve restare scritto finché serve.
      // …e nemmeno se c'è una fattura da mandare (o appena mandata: l'esito deve restare da leggere).
      if (scontriniAPosto && !S.resto && !S.errore && !S.attese.size && !S.falliti.length && !fatturaDaMandare() && !S.fatturaEsito && !qrAperto && !uscita) uscita = setTimeout(() => { if (foglioAperto === mio) esci(); }, 2500);
      return;
    }
    metti(corpo, 
      S.detto ? h("p", { class: "nota detto" }, "✓ " + S.detto) : null,
      rigaResto(),
      regole.turnoDaChiamare(c) ? h("p", { class: "nota avviso" }, "Attenzione: questo tavolo ha ancora la " + regole.NOME_TURNO[regole.turnoDaChiamare(c)] + " da far partire.") : null,
      !(resta() > 0) ? [h("p", { class: "nota" }, "Su questo conto non resta niente da pagare."), pagamentiFatti(), rigaRicevute()] : [
        h("div", { class: "dose paga-schede" }, spia(S.scheda === "tutto", c.pagato ? "Tutto il resto" : "Tutto insieme", () => { S.scheda = "tutto"; ridisegna(); }),
          spia(S.scheda === "romana", "Alla romana" + (c.divisione ? " · " + c.divisione.quote : ""), () => { S.scheda = "romana"; ridisegna(); }),
          spia(S.scheda === "righe", "Ognuno il suo", () => { S.scheda = "righe"; ridisegna(); }, !aRighe), spia(S.scheda === "libero", "Un importo", () => { S.scheda = "libero"; ridisegna(); })),
        h("div", { class: "paga-griglia" },
          h("div", { class: "paga-chi" }, h("h4", {}, "1 · Chi paga adesso"), chiPaga(), pagamentiFatti(), rigaRicevute()),
          h("div", { class: "paga-come" }, h("h4", {}, "2 · Come paga"), comePaga(),
            // Alla romana, con lo scontrino acceso: uno per ogni pagamento (parte da solo) oppure uno solo alla fine.
            conFiscale && c.divisione ? h("div", { class: "paga-scontrino" }, h("p", { class: "nota" }, "🧾 Scontrino"),
              h("div", { class: "dose" }, spia(!S.unico, "Uno per pagamento", () => { S.unico = false; try { localStorage.removeItem(chiaveUnico(contoId)); } catch (e) { /* pazienza */ } ridisegna(); }),
                spia(S.unico, "Unico alla fine", () => { S.unico = true; try { localStorage.setItem(chiaveUnico(contoId), "1"); } catch (e) { /* pazienza */ } ridisegna(); },
                  codaF.some((f) => f.conto_id === contoId && f.tipo === "scontrino" && fiscale.parteDi(f) && f.stato !== "rifiutato" && f.stato !== "errore")))) : null))]);
    sbaglio.textContent = S.errore;
    metti(fondo, sbaglio, h("div", { class: "paga-riga" }, h("div", {}, somma, h("p", { class: "resto-piede" })), tasto));
    piede();
  }

  // ----- ciò che cambia da solo: la carta sul lettore e lo scontrino sul registratore -----
  let occupato = false;
  async function giro() {
    if (foglioAperto !== mio) return clearInterval(orologio);
    if (occupato || S.lavoro) return;
    occupato = true;
    try {
      if (S.attese.size) {
        const coda = await ctx.dati.pagamenti(true);
        for (const x of Array.from(S.attese.entries())) {
          const riga = coda.find((p) => p.id === x[0]);
          if (!riga) continue;
          x[1].stato = riga.stato;
          if (riga.stato === "pagato") {
            // Il lettore ha incassato: si scrive sul conto (l'identità è quella della richiesta: una riga sola anche da due casse).
            const f = await contoFresco(contoId);
            if (f && f.stato === "aperto" && f.pagamentiLettore.indexOf(riga.id) < 0) {
              const dl = regoleLettori.datiDi(riga).pagamento || {};
              await scriviQui(eventoDaLettore(f, riga, autorizza).ev); S.detto = "Segnati " + euro(riga.importo) + " · Carta" + (dl.fattura === true ? " · con fattura." : ".");
              if (dl.fattura === true) await promemoriaFattura([{ modo: "carta", importo: Number(riga.importo) }]);
              await scontrinoDaSolo(); }
            else if (f) c = f;
            S.attese.delete(x[0]);
            await leggiRicevute(coda);
            if (!S.attese.size && /carta in attesa|ultima quota/.test(S.errore)) S.errore = "";   // l'avviso «aspetta la carta» non serve più
          } else if (riga.stato === "rifiutato" || riga.stato === "errore") { S.falliti.push({ importo: x[1].importo, esito: riga.esito || "" }); S.attese.delete(x[0]); }
        }
      }
      if (conFiscale && S.guardaFiscale) { codaF = await codaFiscale(true); S.guardaFiscale = fiscale.delConto(codaF, contoId).inCorso.length > 0; }
    } catch (e) { /* un giro a vuoto: si riprova */ } finally { occupato = false; }
    // Si ridisegna solo se qualcosa è cambiato: altrimenti chi sta scrivendo un importo perderebbe il cursore.
    const ora2 = JSON.stringify([c.stato, c.pagamenti.length, Array.from(S.attese.entries()), S.falliti.length, codaF.filter((f) => f.conto_id === contoId).map((f) => f.id + f.stato)]);
    if (ora2 !== impronta) {
      impronta = ora2;
      const scriveva = document.activeElement === altro;
      ridisegna();
      if (scriveva && corpo.contains(altro)) altro.focus();   // chi stava scrivendo i soldi ricevuti continua da lì
    }
  }
  ridisegna();
  const orologio = setInterval(giro, 1500);
  giro();
  // le ricevute delle carte già passate per questo conto (riaprendo la finestra, o da un altro tablet)
  leggiRicevute().then((cambiate) => { if (cambiate && foglioAperto === mio) ridisegna(); });
  // se Aruba è collegata, a conto chiuso compare il tasto per mandare la fattura
  guardaAruba().then((si) => { if (si && foglioAperto === mio) ridisegna(); });
}
// ----- pagamenti mandati al lettore di carte (vedi lettori.js) -----
// Mette la richiesta in coda per la centralina e apre la finestra d'attesa. Se non parte (manca la rete), lo dice.
async function mandaAlLettore(c, l, pagamento, autorizza, nonPartito) {
  let riga;
  try { riga = await ctx.dati.chiediPagamento(regoleLettori.richiesta(l, c, pagamento)); }
  catch (e) { return nonPartito((e && e.tipo === "rete" ? "Senza rete l'importo non può arrivare al lettore. " : ((e && e.message) || "Non partito") + ". ") + "Puoi digitarlo sul lettore e scegliere un lettore «a mano»."); }
  attendiLettore(c.id, riga.id, autorizza);
}
// Scrive nel registro un pagamento che il lettore ha già incassato. L'identità della riga è quella della richiesta:
// se due casse lo scrivono insieme, nel registro ne resta una sola.
async function registraPagamentoLettore(contoId, riga, autorizza) {
  const c = await contoFresco(contoId);
  if (!c || c.stato !== "aperto" || c.pagamentiLettore.indexOf(riga.id) >= 0) return true;
  const x = eventoDaLettore(c, riga, autorizza);
  if (x.chiude && contoAperto === c.id) { vista = "sala"; contoAperto = null; }
  return x.chiude ? chiudiConto(x.ev, c.id, true) : scrivi(x.ev);
}
// L'evento con cui si scrive sul conto un pagamento che il lettore ha incassato. chiude = con questo il conto è pagato.
function eventoDaLettore(c, riga, autorizza) {
  const imp = prezzoC(), d = regoleLettori.datiDi(riga).pagamento || {};
  const pagamento = Object.assign({ modo: "carta", cosa: { tipo: "libero" } }, d, { importo: Math.round(Number(riga.importo) * 100) / 100, lettore: riga.lettore, pagamento_id: riga.id });
  const chiude = pagamento.importo >= regole.restaDaPagare(c, imp) - 0.004;
  return { chiude: chiude, ev: Object.assign(chiude ? regole.evento("conto_incassato", c.id, regole.datiChiusura(c, imp, pagamento), chi, autorizza)
    : regole.evento("conto_pagamento", c.id, pagamento, chi, autorizza), { id: riga.id }) };
}
let attesaLettore = null;
function attendiLettore(contoId, pagamentoId, autorizza) {
  clearInterval(attesaLettore);
  const stato = h("p", { class: "somma-incasso" }), sotto = h("div", {});
  foglio("Lettore di carte", stato, sotto);
  const mioFoglio = foglioAperto;
  const ferma = () => { clearInterval(attesaLettore); attesaLettore = null; };
  let occupato = false;
  async function guarda() {
    if (foglioAperto !== mioFoglio) return ferma();
    if (occupato) return;
    occupato = true;
    try {
      const riga = (await ctx.dati.pagamenti(true)).find((p) => p.id === pagamentoId);
      if (!riga || foglioAperto !== mioFoglio) return;
      stato.replaceChildren(h("span", {}, riga.lettore + " · " + (regoleLettori.IN_PAROLE[riga.stato] || riga.stato)), h("strong", {}, euro(riga.importo)));
      if (riga.stato === "pagato") { ferma(); await registraPagamentoLettore(contoId, riga, autorizza); avviso = ""; return; }
      if (riga.stato === "rifiutato" || riga.stato === "errore") {
        ferma();
        const c = await contoFresco(contoId);
        sotto.replaceChildren(h("p", { class: "errore", role: "alert" }, riga.esito || "Il pagamento non è andato a buon fine."),
          h("div", { class: "azioni colonna" },
            c && c.stato === "aperto" ? h("button", { type: "button", class: "primario", onclick: () => foglioIncasso(c, { autorizzato: true, autorizza: autorizza }) }, "Torna all'incasso (riprova, o un altro modo)") : null,
            h("button", { type: "button", onclick: chiudiFoglio }, "Chiudi")));
        return;
      }
      sotto.replaceChildren(h("p", { class: "nota" }, "Se il cliente ci ripensa, annulla dal lettore (tasto rosso): qui compare «non pagato»."),
        h("div", { class: "azioni" }, h("button", { type: "button", class: "leggero", onclick: () => { ferma(); chiudiFoglio(); disegna(); } }, "Chiudi questa finestra e continua a lavorare")),
        h("p", { class: "nota" }, "Il pagamento va avanti lo stesso: lo ritrovi nel conto del tavolo."));
    } catch (e) { /* un giro a vuoto: si riprova */ } finally { occupato = false; }
  }
  guarda();
  attesaLettore = setInterval(guarda, 2000);
}
// ----- scontrino fiscale (vedi fiscale.js e 0039_fiscale.sql) -----
// La cassa non parla col registratore: mette la richiesta in coda, la centralina la manda e scrive com'è andata.
// Tutto questo esiste solo se il titolare ha acceso «scontrino dalla cassa nuova» (magazzino → Registratore).
async function codaFiscale(fresche) { try { return await ctx.dati.fiscale(fresche); } catch (e) { return []; } }
// Chiude un conto e, se lo scontrino è acceso, passa allo scontrino.
// daSolo = il conto si è chiuso con la CARTA: lo scontrino parte da solo, senza aspettare una conferma (chiesto dal
// titolare l'08/12: col pagamento già passato sul lettore non c'è niente da decidere). Negli altri casi, o se da solo
// non si può (conto alla romana, dove va scelto unico o uno per uno; qualcosa che non torna), si apre la finestra.
async function chiudiConto(ev, contoId, daSolo) {
  const ok = await scrivi(ev);
  if (!ok || !fiscale.acceso(ctx.ristorante)) return ok;
  if (daSolo) {
    try {
      const c = regole.conti(await ctx.dati.eventiCassa()).get(contoId);
      const pronto = c ? fiscale.daSolo(c, ctx.ristorante, await codaFiscale(true)) : null;
      if (pronto) { await mandaScontrino(c, pronto, "", () => foglioScontrino(contoId)); return ok; }
    } catch (e) { return foglioScontrino(contoId, "Lo scontrino non è partito da solo: " + ((e && e.tipo === "rete") ? "manca la rete" : ((e && e.message) || "riprova")) + "."), ok; }
  }
  foglioScontrino(contoId, "", true);
  return ok;
}
// Mette in coda la richiesta di uno scontrino e apre la finestra d'attesa. Lancia se non può partire.
async function mandaScontrino(c, scontrino, parte, tornaA) {
  const riga = await chiediScontrino(c, scontrino, parte);
  attendiFiscale(riga.id, tornaA);
}
// Solo la richiesta, senza finestra d'attesa: la usa la schermata di pagamento, che mostra l'esito nella riga.
async function chiediScontrino(c, scontrino, parte) {
  const fresca = await codaFiscale(true), no = fiscale.motivoDelNo(fresca, c.id, parte);
  if (no) throw new Error(no);
  const id = await fiscale.idRichiesta(c.id, parte, fiscale.tentativo(fresca, c.id, parte));
  return ctx.dati.chiediFiscale(Object.assign({ id: id }, fiscale.richiesta(c, scontrino, parte)));
}
const LOTTERIA_E_CF = false;
const comePagato = (p) => (regole.MODI[p.modo] || p.modo) + " " + euro(regole.incassato(p));
// La finestra dello scontrino di un conto: cosa c'è già, cosa manca, e i tasti per farlo o annullarlo.
// subito = aperta da sola dopo la chiusura del conto: se non c'è niente da battere (tutto offerto) non compare.
async function foglioScontrino(contoId, detto, subito) {
  const c = regole.conti(await ctx.dati.eventiCassa()).get(contoId);
  if (!c || (c.stato !== "incassato" && !(c.stato === "aperto" && c.divisione && c.pagamenti.length))) {
    if (subito) return;
    return foglio("Scontrino", h("p", { class: "nota" }, "Lo scontrino si fa quando il conto è incassato."));
  }
  const coda = await codaFiscale(true), q = fiscale.quadro(c, ctx.ristorante, coda), aperto = c.stato === "aperto";
  if (subito && q.tuttoOfferto) return;
  if (fiscale.primaDellAccensione(c, ctx.ristorante) && !q.stato.validi.length && !q.stato.inCorso.length) {
    return foglio("Scontrino · tavolo " + c.tavolo, h("p", { class: "nota" }, "Questo tavolo è stato incassato prima che lo scontrino dalla cassa nuova venisse acceso: il suo scontrino è stato fatto sulla cassa di prima. Da qui non si rifà."));
  }
  const lotteria = h("input", { type: "text", maxlength: "8", autocapitalize: "characters", autocomplete: "off", spellcheck: false, placeholder: "8 lettere e numeri", "aria-label": "Codice della lotteria" });
  const cf = h("input", { type: "text", maxlength: "16", autocapitalize: "characters", autocomplete: "off", spellcheck: false, placeholder: "codice fiscale o partita IVA", "aria-label": "Codice fiscale del cliente" });
  const errore = h("p", { class: "errore", role: "alert" });
  async function chiedi(tasto, scontrino, parte) {
    errore.textContent = "";
    let s;
    try { s = Object.assign({}, scontrino); const l = fiscale.lotteria(lotteria.value), f = fiscale.codiceFiscale(cf.value); if (l) s.lotteria = l; if (f) s.codice_fiscale = f; }
    catch (e) { errore.textContent = e.message; return; }
    tasto.disabled = true;   // due tocchi veloci non fanno due scontrini
    try { await mandaScontrino(c, s, parte, () => foglioScontrino(contoId)); }
    catch (e) { errore.textContent = e && e.tipo === "rete" ? "Senza rete la richiesta non arriva al registratore: riprova quando torna." : ((e && e.message) || "Non partita") + "."; tasto.disabled = false; }
  }
  const annulla = (riga) => conPermesso("annulla_incassato", "Annullare lo scontrino n. " + fiscale.numero(riga) + " (" + euro(riga.importo) + ")", () => {
    foglio("Annulla lo scontrino n. " + fiscale.numero(riga),
      h("p", { class: "nota" }, "Il registratore stampa il documento di annullo. Lo scontrino non vale più e se ne può fare uno nuovo. Resta tutto scritto."),
      h("button", { type: "button", class: "pericolo grande", onclick: async (ev) => {
        ev.currentTarget.disabled = true;
        try { const fatta = await ctx.dati.chiediFiscale(fiscale.richiestaAnnullo(riga)); attendiFiscale(fatta.id, () => foglioScontrino(contoId)); }
        catch (e) { avviso = e && e.tipo === "rete" ? "Senza rete la richiesta non arriva al registratore." : (e.message || "Annullo non partito"); chiudiFoglio(); disegna(); }
      } }, "Annulla lo scontrino di " + euro(riga.importo)));
  });
  const daFare = !q.completo;
  const romana = !!c.divisione, perUnoIniziato = q.stato.validi.some((f) => fiscale.parteDi(f));
  foglio("Scontrino · tavolo " + c.tavolo,
    detto ? h("p", { class: "nota" }, "✓ " + detto) : null,
    q.tuttoOfferto ? h("p", { class: "nota" }, "Conto " + regole.senzaScontrino((fiscale.pagamentiDi(c)[0] || { pagamento: {} }).pagamento.modo) + ": non si fa scontrino.") : null,
    q.stato.validi.length ? h("ul", { class: "lista" }, q.stato.validi.map((f) => h("li", { class: "riga" },
      h("strong", {}, "✓ Scontrino n. " + fiscale.numero(f)), h("span", { class: "numero" }, euro(f.importo)),
      h("button", { type: "button", class: "leggero", onclick: () => annulla(f) }, "Annulla")))) : null,
    q.stato.annullati.length ? h("p", { class: "nota" }, "Annullati: " + q.stato.annullati.map((f) => "n. " + fiscale.numero(f)).join(", ") + ".") : null,
    q.stato.inCorso.map((f) => h("p", { class: "nota avviso riga-avviso" }, "Richiesta al registratore in corso (" + euro(f.importo) + ").",
      h("button", { type: "button", onclick: () => attendiFiscale(f.id, () => foglioScontrino(contoId)) }, "Guarda"))),
    daFare ? q.stato.daGuardare.map((f) => h("p", { class: "errore", role: "alert" }, "Attenzione: di una richiesta da " + euro(f.importo) + " non si sa com'è andata. Guarda sul registratore se lo scontrino è uscito PRIMA di rifarlo.")) : null,
    daFare && !q.stato.inCorso.length ? [
      // Lotteria e codice fiscale: nascosti finché non sono provati sul registratore vero (un comando rifiutato lascia
      // lo scontrino aperto e blocca la cassa). Per riaccenderli: LOTTERIA_E_CF = true.
      LOTTERIA_E_CF ? h("details", { class: "tendina" }, h("summary", {}, "Lotteria degli scontrini o codice fiscale del cliente"),
        h("label", {}, h("span", { class: "etichetta" }, "Codice lotteria"), lotteria), h("label", {}, h("span", { class: "etichetta" }, "Codice fiscale / partita IVA"), cf)) : null,
      romana ? h("p", { class: "nota" }, "Conto alla romana: sullo scontrino c'è «Pasto completo». Uno scontrino unico per il tavolo, oppure uno per ogni pagamento.") : null,
      q.unico && !perUnoIniziato ? h("button", { type: "button", class: "primario grande", onclick: (ev) => chiedi(ev.currentTarget, q.unico, "") },
        "🧾 " + (romana ? "Scontrino unico · " : "Fai lo scontrino · ") + euro(fiscale.totale(q.unico))) : null,
      !q.unico && !romana && q.motivoUnico ? h("p", { class: "errore", role: "alert" }, q.motivoUnico) : null,
      romana && !q.haUnico ? h("div", { class: "scelte" }, q.perUno.map((x) => {
        const quote = x.pagamento.cosa && x.pagamento.cosa.tipo === "quote" ? (x.pagamento.cosa.quante === 1 ? "1 quota" : x.pagamento.cosa.quante + " quote") : "una parte";
        const testo = h("span", { class: "nome-riga" }, h("strong", {}, "Pasto completo · " + quote), h("span", { class: "nota" }, comePagato(x.pagamento)));
        if (!x.scontrino) return h("div", { class: "riga-scelta pagato" }, testo, h("span", { class: "nota" }, regole.senzaScontrino(x.pagamento.modo) + ": niente scontrino"));
        if (x.fatto) return h("div", { class: "riga-scelta pagato" }, testo, h("span", { class: "nota" }, "✓ n. " + fiscale.numero(x.fatto)));
        return h("button", { type: "button", class: "riga-scelta", disabled: x.inCorso, onclick: (ev) => chiedi(ev.currentTarget, x.scontrino, x.parte) }, testo, h("span", { class: "numero" }, "🧾 " + euro(fiscale.totale(x.scontrino))));
      })) : null,
      aperto && romana ? h("p", { class: "nota" }, "Lo scontrino unico si può fare quando il conto è tutto pagato.") : null,
      errore] : null,
    q.completo && !q.tuttoOfferto ? h("p", { class: "nota" }, "✓ Lo scontrino di questo tavolo è a posto.") : null,
    h("div", { class: "azioni colonna" },
      aperto ? h("button", { type: "button", class: "primario", onclick: () => foglioIncasso(c) }, "💶 Continua a incassare") : null,
      h("button", { type: "button", onclick: () => { chiudiFoglio(); disegna(); } }, daFare ? "Non adesso" : "Chiudi")));
}
// Aspetta che la centralina dica com'è andata una richiesta al registratore. poi() = dove tornare alla fine.
let attesaFiscale = null;
function attendiFiscale(richiestaId, poi) {
  clearInterval(attesaFiscale);
  const stato = h("p", { class: "somma-incasso" }), sotto = h("div", {});
  foglio("Registratore fiscale", stato, sotto);
  const mioFoglio = foglioAperto, cominciato = Date.now();
  const ferma = () => { clearInterval(attesaFiscale); attesaFiscale = null; };
  let occupato = false;
  const COSA = { scontrino: "Scontrino", annullo: "Annullo", chiusura: "Chiusura fiscale" };
  async function guarda() {
    if (foglioAperto !== mioFoglio) return ferma();
    if (occupato) return;
    occupato = true;
    try {
      const riga = (await ctx.dati.fiscale(true)).find((f) => f.id === richiestaId);
      if (!riga || foglioAperto !== mioFoglio) return;
      const nome = COSA[riga.tipo] || "Richiesta";
      stato.replaceChildren(h("span", {}, nome + " · " + (riga.stato === "emesso" ? (riga.tipo === "chiusura" ? "fatta" : "fatto") + (fiscale.numero(riga) ? ", n. " + fiscale.numero(riga) : "") : (fiscale.IN_PAROLE[riga.stato] || riga.stato))),
        Number(riga.importo) > 0 ? h("strong", {}, euro(riga.importo)) : "");
      if (riga.stato === "emesso") {
        ferma();
        sotto.replaceChildren(h("p", { class: "nota" }, riga.tipo === "chiusura" ? "✓ Il registratore ha fatto la chiusura e manda i corrispettivi." : (riga.tipo === "annullo" ? "✓ Il registratore ha stampato l'annullo." : "✓ Lo scontrino è uscito dal registratore: dallo al cliente.")),
          h("div", { class: "azioni colonna" }, h("button", { type: "button", class: "primario", onclick: () => { chiudiFoglio(); if (poi) poi(); else disegna(); } }, "Va bene")));
        return;
      }
      if (riga.stato === "rifiutato" || riga.stato === "errore") {
        ferma();
        const incerto = fiscale.dubbio(riga);
        sotto.replaceChildren(h("p", { class: "errore", role: "alert" }, riga.esito || "La richiesta non è andata a buon fine."),
          incerto ? h("p", { class: "nota avviso" }, "Guarda sul registratore: se il documento è uscito NON rifarlo.") : null,
          h("div", { class: "azioni colonna" }, h("button", { type: "button", class: "primario", onclick: () => { chiudiFoglio(); if (poi) poi(); else disegna(); } }, incerto ? "Ho guardato: torna indietro" : "Torna indietro (per riprovare)")));
        return;
      }
      sotto.replaceChildren(...[
        Date.now() - cominciato > 20000 ? h("p", { class: "nota avviso" }, "Ci sta mettendo molto: controlla che il computer della centralina nel locale sia acceso.") : null,
        h("div", { class: "azioni" }, h("button", { type: "button", class: "leggero", onclick: () => { ferma(); chiudiFoglio(); disegna(); } }, "Chiudi questa finestra e continua a lavorare")),
        h("p", { class: "nota" }, "La richiesta va avanti lo stesso: la ritrovi in sala, in alto.")].filter(Boolean));
    } catch (e) { /* un giro a vuoto: si riprova */ } finally { occupato = false; }
  }
  guarda();
  attesaFiscale = setInterval(guarda, 1500);
}
// In sala: i tavoli incassati che non hanno ancora lo scontrino, e le richieste al registratore ancora in corso.
function avvisiFiscali(eventi, giorno, coda) {
  const adesso = Date.now(), incassati = giornata.incassati(eventi, giorno.da, adesso);
  const inCorso = (coda || []).filter((f) => fiscale.FINITO.indexOf(f.stato) < 0 && adesso - Date.parse(f.creato_il) < 10 * 60000);
  return [
    inCorso.map((f) => h("p", { class: "nota avviso riga-avviso" }, "Richiesta al registratore in corso" + (Number(f.importo) > 0 ? ": " + euro(f.importo) : "") + ".",
      h("button", { type: "button", onclick: () => attendiFiscale(f.id, null) }, "Guarda"))),
    fiscale.senzaScontrino(incassati, ctx.ristorante, coda).map((c) => {
      // Uno scontrino annullato (una prova, un errore) lascia il tavolo «incassato senza scontrino»: o lo si rifà, o
      // l'incasso era sbagliato e va annullato anche quello. Si dicono tutte e due le strade, per non rifarlo per sbaglio.
      const annullato = fiscale.delConto(coda, c.id).annullati.length > 0;
      return h("p", { class: "nota avviso riga-avviso" }, "Tavolo " + c.tavolo + " incassato alle " + ora(c.chiuso_il) + " (" + euro(c.incasso.totale) + "): "
          + (annullato ? "lo scontrino è stato annullato. Se l'incasso è giusto rifallo; se era una prova o un errore annulla l'incasso." : "manca lo scontrino."),
        h("button", { type: "button", class: annullato ? "" : "primario", onclick: () => foglioScontrino(c.id) }, annullato ? "🧾 Rifai lo scontrino" : "🧾 Fai lo scontrino"),
        annullato ? h("button", { type: "button", class: "pericolo", onclick: () => annullaIncasso(c) }, "↩︎ Annulla l'incasso") : null);
    })];
}
async function foglioScontriniDiOggi() {
  const eventi = await ctx.dati.eventiCassa(), g = giornata.inCorso(eventi), coda = await codaFiscale(true);
  const lista = giornata.incassati(eventi, g.da, Date.now());
  foglio("Scontrini di oggi",
    h("p", { class: "nota" }, "Tocca un tavolo per fare, vedere o annullare il suo scontrino."),
    lista.length ? h("div", { class: "scelte" }, lista.map((c) => {
      const q = fiscale.quadro(c, ctx.ristorante, coda);
      const come = fiscale.primaDellAccensione(c, ctx.ristorante) && !q.stato.validi.length ? "prima dell'accensione: fatto sulla cassa di prima" : q.tuttoOfferto ? regole.senzaScontrino((fiscale.pagamentiDi(c)[0] || { pagamento: {} }).pagamento.modo) + ": niente scontrino" : (q.stato.validi.length ? "✓ n. " + q.stato.validi.map((f) => fiscale.numero(f)).join(", ") + (q.completo ? "" : " (ne mancano)") : (q.stato.inCorso.length ? "in corso…" : "manca lo scontrino"));
      return h("button", { type: "button", class: "riga-scelta", onclick: () => foglioScontrino(c.id) },
        h("span", { class: "nome-riga" }, h("strong", {}, "Tavolo " + c.tavolo + " · alle " + ora(c.chiuso_il)), h("span", { class: "nota" }, come)), h("span", { class: "numero" }, euro(c.incasso.totale)));
    })) : vuoto("Oggi nessun incasso."));
}
// La chiusura fiscale del registratore (il «giornaliero»): chiude la giornata fiscale e manda i corrispettivi.
// dopoLaGiornata = chiesta subito dopo «Chiudi la giornata»; altrimenti dal tasto in «Cassa di oggi».
function chiusuraFiscale(dopoLaGiornata) {
  conPermesso("chiusura", "Fare la chiusura fiscale del registratore", () => {
    foglio("Chiusura fiscale del registratore",
      dopoLaGiornata ? h("p", { class: "nota" }, "✓ " + avviso) : null,
      h("p", { class: "nota" }, "Il registratore stampa la chiusura di giornata e manda i corrispettivi all'Agenzia delle Entrate. Si fa una volta sola, a fine servizio, dopo l'ultimo scontrino."),
      h("button", { type: "button", class: "primario grande", onclick: async (ev) => {
        ev.currentTarget.disabled = true;
        try { const fatta = await ctx.dati.chiediFiscale(fiscale.richiestaChiusura()); attendiFiscale(fatta.id, null); }
        catch (e) { avviso = e && e.tipo === "rete" ? "Senza rete la richiesta non arriva al registratore: la chiusura fiscale va rifatta (Cassa di oggi)." : (e.message || "Chiusura fiscale non partita"); chiudiFoglio(); disegna(); }
      } }, "🧾 Fai la chiusura fiscale"),
      h("div", { class: "azioni colonna" }, h("button", { type: "button", onclick: () => { chiudiFoglio(); disegna(); } }, "Non adesso")));
  });
}
// ----- incasso veloce: un importo sul tastierino, mandato al lettore senza aprire un tavolo (vedi lettori.js) -----
// Resta nel registro («incasso_veloce») ma fuori dal totale di giornata: serve finché il conto si fa ancora altrove.
async function foglioVeloce(autorizza, partenza) {
  let lettori = [];
  try { lettori = regoleLettori.attivi(await ctx.dati.lettori()).filter(regoleLettori.automatico); } catch (e) { lettori = []; }
  if (!lettori.length) {
    return foglio("Incasso veloce", h("p", { class: "nota avviso" }, "Non c'è un lettore che riceve l'importo da solo. Si prepara dal magazzino, alla pagina Lettori."),
      h("div", { class: "azioni" }, h("button", { type: "button", onclick: chiudiFoglio }, "Chiudi")));
  }
  let cent = Math.max(0, Math.round(Number(partenza) || 0)), scelto = lettori[0], occupato = false;
  const cifra = h("p", { class: "somma-veloce", "aria-live": "polite" }), errore = h("p", { class: "errore", role: "alert" });
  const manda = h("button", { type: "button", class: "primario grande" });
  const quali = h("div", { class: "azioni" });
  const segna = () => {
    cifra.textContent = euro(cent / 100);
    manda.textContent = cent ? "Manda " + euro(cent / 100) + " al lettore" + (lettori.length > 1 ? " " + scelto.nome : "") : "Scrivi l'importo";
    manda.disabled = !cent || occupato;
    quali.replaceChildren(...(lettori.length > 1 ? lettori.map((l) => h("button", { type: "button", class: l.id === scelto.id ? "primario" : "", onclick: () => { scelto = l; segna(); } }, l.nome)) : []));
  };
  const premi = (c) => {
    if (occupato) return;
    errore.textContent = "";
    const nuovo = c === "⌫" ? Math.floor(cent / 10) : c === "00" ? cent * 100 : cent * 10 + Number(c);
    if (nuovo <= regoleLettori.VELOCE_MASSIMO * 100) cent = nuovo;
    segna();
  };
  manda.onclick = async () => {
    if (occupato || !cent) return;
    occupato = true; segna();
    try {
      const riga = await ctx.dati.chiediPagamento(regoleLettori.richiestaVeloce(scelto, cent));
      attendiVeloce(riga.id, autorizza);
    } catch (e) {
      occupato = false; segna();
      errore.textContent = e && e.tipo === "rete" ? "Senza rete l'importo non può arrivare al lettore." : (e && e.message) || "Non partito.";
    }
  };
  const nodo = h("div", { class: "tastierino-scheda" },
    h("p", { class: "nota" }, "Senza aprire un tavolo: l'importo va al lettore e basta. Resta scritto nel registro, fuori dal totale della giornata."),
    cifra, errore,
    h("div", { class: "tastierino" }, ["1", "2", "3", "4", "5", "6", "7", "8", "9", "00", "0", "⌫"].map((c) => h("button", { type: "button", class: "tasto-cifra", onclick: () => premi(c) }, c))),
    quali, h("div", { class: "azioni colonna" }, manda));
  nodo.tabIndex = -1;
  nodo.addEventListener("keydown", (ev) => { if (/^\d$/.test(ev.key)) premi(ev.key); else if (ev.key === "Backspace") premi("⌫"); else if (ev.key === "Enter") manda.onclick(); });
  segna();
  foglio("Incasso veloce", nodo);
  setTimeout(() => nodo.focus(), 0);
}
// Scrive nel registro un incasso veloce che il lettore ha già preso. L'identità è quella della richiesta: scritto due
// volte (da due tablet, o dalla finestra e poi dall'avviso) resta una riga sola.
async function registraVeloce(riga, autorizza) {
  const ev = Object.assign(regole.evento("incasso_veloce", null, regoleLettori.datiVeloce(riga), chi, autorizza), { id: riga.id });
  try { await ctx.dati.registraEvento(ev, dispositivo()); } catch (e) { if (!(e && e.tipo === "doppione")) throw e; }
}
function attendiVeloce(pagamentoId, autorizza) {
  clearInterval(attesaLettore);
  const stato = h("p", { class: "somma-incasso" }), sotto = h("div", {});
  foglio("Incasso veloce", stato, sotto);
  const mioFoglio = foglioAperto;
  const ferma = () => { clearInterval(attesaLettore); attesaLettore = null; };
  let occupato = false;
  async function guarda() {
    if (foglioAperto !== mioFoglio) return ferma();
    if (occupato) return;
    occupato = true;
    try {
      const riga = (await ctx.dati.pagamenti(true)).find((p) => p.id === pagamentoId);
      if (!riga || foglioAperto !== mioFoglio) return;
      stato.replaceChildren(h("span", {}, riga.lettore + " · " + (regoleLettori.IN_PAROLE[riga.stato] || riga.stato)), h("strong", {}, euro(riga.importo)));
      const tasti = (...primi) => h("div", { class: "azioni colonna" }, primi, h("button", { type: "button", onclick: () => { chiudiFoglio(); disegna(); } }, "Chiudi"));
      if (riga.stato === "pagato") {
        ferma();
        let scritto = true;
        try { await registraVeloce(riga, autorizza); } catch (e) { scritto = false; }
        sotto.replaceChildren(...[h("p", { class: "esito-buono" }, "✓ Pagato " + euro(riga.importo)),
          scritto ? null : h("p", { class: "nota avviso" }, "I soldi sono stati presi, ma non sono riuscito a scriverlo nel registro: lo ritrovi in sala, con il tasto per scriverlo."),
          tasti(h("button", { type: "button", class: "primario", onclick: () => foglioVeloce(autorizza) }, "Un altro incasso"))].filter(Boolean));
        return;
      }
      if (riga.stato === "rifiutato" || riga.stato === "errore") {
        ferma();
        sotto.replaceChildren(h("p", { class: "errore", role: "alert" }, riga.esito || "Il pagamento non è andato a buon fine."),
          tasti(h("button", { type: "button", class: "primario", onclick: () => foglioVeloce(autorizza, Math.round(Number(riga.importo) * 100)) }, "Riprova con " + euro(riga.importo))));
        return;
      }
      sotto.replaceChildren(h("p", { class: "nota" }, "Se il cliente ci ripensa, annulla dal lettore (tasto rosso): qui compare «non pagato»."),
        h("div", { class: "azioni" }, h("button", { type: "button", class: "leggero", onclick: () => { ferma(); chiudiFoglio(); disegna(); } }, "Chiudi questa finestra e continua a lavorare")),
        h("p", { class: "nota" }, "Il pagamento va avanti lo stesso: lo ritrovi in sala, in alto."));
    } catch (e) { /* un giro a vuoto: si riprova */ } finally { occupato = false; }
  }
  guarda();
  attesaLettore = setInterval(guarda, 2000);
}
// In sala: gli incassi veloci ancora sul lettore, e quelli presi dal lettore ma non ancora scritti nel registro.
function avvisiVeloci(coda, eventi) {
  const veloci = (coda || []).filter(regoleLettori.veloce);
  if (!veloci.length) return null;
  const scritti = new Set((eventi || []).map((e) => e.id));
  return [
    regoleLettori.velociDaRegistrare(veloci, scritti).map((p) => h("p", { class: "nota avviso riga-avviso" }, "Il lettore " + p.lettore + " ha incassato " + euro(p.importo) + " con l'incasso veloce, ma non è ancora scritto nel registro.",
      h("button", { type: "button", class: "primario", onclick: () => conPermesso("incassa", "Scrivere nel registro l'incasso veloce (" + euro(p.importo) + ")", async (a) => { try { await registraVeloce(p, a); avviso = ""; } catch (e) { avviso = e.message || "Non salvato."; } chiudiFoglio(); disegna(); }) }, "Scrivilo"))),
    veloci.filter((p) => p.stato === "da_inviare" || p.stato === "sul_lettore").map((p) => h("p", { class: "nota avviso riga-avviso" }, "Incasso veloce in corso sul lettore " + p.lettore + ": " + euro(p.importo) + ".",
      h("button", { type: "button", onclick: () => attendiVeloce(p.id, null) }, "Guarda")))];
}
// Nel conto: i pagamenti al lettore ancora in corso, e quelli che il lettore ha incassato ma la cassa non ha ancora scritto.
function avvisiLettore(c, coda) {
  const s = regoleLettori.sospesi(coda, c);
  return [
    s.daRegistrare.map((p) => h("p", { class: "nota avviso riga-avviso" }, "Il lettore " + p.lettore + " ha incassato " + euro(p.importo) + ", ma non è ancora scritto sul conto.",
      h("button", { type: "button", class: "primario", onclick: () => conPermesso("incassa", "Scrivere sul conto l'incasso del lettore (" + euro(p.importo) + ")", (a) => registraPagamentoLettore(c.id, p, a)) }, "Scrivilo sul conto"))),
    s.inCorso.map((p) => h("p", { class: "nota avviso riga-avviso" }, "Pagamento in corso sul lettore " + p.lettore + ": " + euro(p.importo) + ".",
      h("button", { type: "button", onclick: () => attendiLettore(c.id, p.id, null) }, "Guarda")))];
}

// Ciò che sta in fondo al conto aperto: le cifre, chi ha già pagato, e i due tasti.
function azioniConto(c, coda) {
  const tastoPrenotazione = portaMenu.portaPer(ctx.ristorante, ctx.dati) ? h("button", { type: "button", onclick: () => foglioPrenotazione(c) },
    (portaMenu.leggiPorta(ctx.ristorante) ? "📅 Prenotazione / buono" : "📅 Prenotazione") + (c.prenotazione ? " ✓" : "")) : null;
  // Tablet delle comande: niente cifre, sconti, omaggi né incasso. Restano chi ha prenotato e il preconto, se lo chiedono.
  if (soloComande()) return h("div", { class: "scheda conto-cifre" },
    regole.promemoria(c).map((riga) => h("p", { class: "nota promemoria" }, riga)),
    c.preconti ? h("p", { class: "nota" }, "Preconto già stampato" + (c.preconti > 1 ? " " + c.preconti + " volte" : "") + " (l'ultimo alle " + ora(c.preconto_il) + ").") : null,
    h("div", { class: "azioni" }, tastoPrenotazione, h("button", { type: "button", onclick: () => stampaPreconto(c) }, "🧾 Preconto")));
  return h("div", { class: "scheda conto-cifre" },
    h("h3", {}, "Conto"),
    avvisiLettore(c, coda),
    vociConto(c, true),
    regole.prezzoCoperto(ctx.ristorante) ? null : h("p", { class: "nota avviso" }, "Il coperto non ha ancora un prezzo, quindi non va sul conto. Lo scrive il titolare dal magazzino: Sala → Coperto."),
    c.divisione ? h("p", { class: "nota" }, "Diviso alla romana in " + c.divisione.quote + ".") : null,
    regole.promemoria(c).map((riga) => h("p", { class: "nota promemoria" }, riga)),
    elencoPagamenti(c),
    c.preconti ? h("p", { class: "nota" }, "Preconto già stampato" + (c.preconti > 1 ? " " + c.preconti + " volte" : "") + " (l'ultimo alle " + ora(c.preconto_il) + ").") : null,
    h("div", { class: "azioni" },
      h("button", { type: "button", onclick: () => foglioSconto(c) }, c.sconto || c.abbuono ? "％ Cambia sconto o abbuono" : "％ Sconto o abbuono"),
      h("button", { type: "button", onclick: () => foglioOmaggi(c) }, "🎁 Offri"),
      tastoPrenotazione),
    h("div", { class: "azioni" },
      h("button", { type: "button", onclick: () => stampaPreconto(c) }, "🧾 Preconto"),
      fiscale.acceso(ctx.ristorante) && c.divisione && c.pagamenti.length ? h("button", { type: "button", onclick: () => foglioScontrino(c.id) }, "🧾 Scontrini dei pagamenti") : null,
      h("button", { type: "button", class: "primario", onclick: () => foglioIncasso(c) }, c.pagamenti.length ? "💶 Incassa il resto" : "💶 Incassa e chiudi")));
}

const NOME_STATO = { "attesa-2": "2ª da chiamare", "attesa-3": "3ª da chiamare", caffe: "☕ al caffè" };
// Il tasto «Invia il 2º turno» con sotto i piatti che partono. Niente se non c'è niente da chiamare.
function tastoTurno(c) {
  const n = regole.turnoDaChiamare(c);
  if (!n) return null;
  const righe = regole.righeDelTurno(c, n);
  return [
    h("button", { type: "button", class: "primario grande turno-" + n, onclick: () => chiamaTurno(c, n) }, "▶ Invia il " + n + "º turno"),
    h("p", { class: "nota" }, righe.map((r) => (r.qta - r.tolte) + " " + r.nome).join(", "))];
}
// Tocco lungo su un tavolo occupato: il turno da inviare e ciò che si fa «al tavolo» senza entrare nel conto —
// spostarlo, farne un tavolo grande, unirlo a un altro che paga insieme. s = la sala, coda = le carte in attesa sui lettori.
function foglioTurno(t, c, s, coda) {
  const stato = regole.statoTurno(c);
  foglio("Tavolo " + c.tavolo,
    tastoTurno(c) || h("p", { class: "nota" }, stato === "caffe" ? "È al caffè: non c'è niente da far partire." : "Non c'è nessuna portata da far partire."),
    c.chiamate.length ? h("p", { class: "nota" }, c.chiamate.map((x) => regole.NOME_TURNO[x.portata] + " chiamata alle " + ora(x.il)).join(" · ")) : null,
    h("div", { class: "azioni colonna" },
      h("button", { type: "button", class: "primario", onclick: () => { chiudiFoglio(); contoAperto = c.id; vista = "conto"; disegna(); } }, "Apri il conto"),
      h("button", { type: "button", onclick: () => spostaConto(c, s) }, "↔︎ Sposta tutto su un altro tavolo"),
      h("button", { type: "button", onclick: () => tavoloGrande(c, s) }, "➕ Unisci tavoli liberi (tavolo grande)"),
      h("button", { type: "button", onclick: () => unisciConti(c, s, coda) }, "🔗 Unisci a un altro tavolo occupato (un conto solo)"),
      (c.uniti || []).length ? h("button", { type: "button", onclick: () => separaTavoli(c) }, "✂︎ Libera i tavoli uniti (resta il " + (c.tavolo_solo || c.tavolo) + ")") : null));
}
// Tutto ciò che c'è sul tavolo passa su un tavolo libero (per esempio: comanda presa sul numero sbagliato).
function spostaConto(c, s) {
  const liberi = s.tavoli.filter((x) => !x.conti.length);
  conPermesso("sposta", "Spostare il tavolo " + c.tavolo, (autorizza) => {
    foglio("Sposta il tavolo " + c.tavolo + " su…",
      h("p", { class: "nota" }, "Piatti, coperti e sconti passano tutti sul tavolo che scegli. Per metterlo insieme a un tavolo già occupato usa «Unisci a un altro tavolo»."),
      liberi.length ? h("div", { class: "griglia-tavoli" }, liberi.map((x) =>
        h("button", { type: "button", class: "tavolo libero", onclick: () =>
          scrivi(regole.evento("conto_spostato", c.id, { tavolo_id: x.tavolo.id, tavolo: x.tavolo.nome, da_id: c.tavolo_id, da: c.tavolo }, chi, autorizza)) },
        h("strong", {}, x.tavolo.nome), h("span", { class: "nota" }, x.tavolo.zona || "")))) : vuoto("Non ci sono tavoli liberi."));
  });
}
// Tavolo grande: lo stesso conto occupa anche altri tavoli, che in sala risultano presi. Si toccano quelli da aggiungere.
function tavoloGrande(c, s) {
  const liberi = s.tavoli.filter((x) => !x.conti.length), scelti = new Set();
  conPermesso("sposta", "Unire altri tavoli al tavolo " + c.tavolo, (autorizza) => {
    const corpo = h("div", {}), errore = h("p", { class: "errore", role: "alert" });
    const ridisegna = () => {
      const nomi = liberi.filter((x) => scelti.has(x.tavolo.id)).map((x) => x.tavolo.nome);
      corpo.replaceChildren(
        h("div", { class: "griglia-tavoli" }, liberi.map((x) => h("button", { type: "button", class: "tavolo " + (scelti.has(x.tavolo.id) ? "scelto" : "libero"), "aria-pressed": scelti.has(x.tavolo.id) ? "true" : "false",
          onclick: () => { if (scelti.has(x.tavolo.id)) scelti.delete(x.tavolo.id); else scelti.add(x.tavolo.id); errore.textContent = ""; ridisegna(); } },
          h("strong", {}, x.tavolo.nome), h("span", { class: "nota" }, scelti.has(x.tavolo.id) ? "✓ unito" : (x.tavolo.zona || ""))))),
        errore,
        h("button", { type: "button", class: "primario grande", disabled: !nomi.length, onclick: () => {
          let dati; try { dati = regole.datiUnione(c, liberi.filter((x) => scelti.has(x.tavolo.id)).map((x) => ({ id: x.tavolo.id, nome: x.tavolo.nome }))); } catch (e) { errore.textContent = e.message; return; }
          scrivi(regole.evento("tavoli_uniti", c.id, dati, chi, autorizza)); } },
          nomi.length ? "Unisci: diventa il tavolo " + [c.tavolo].concat(nomi).join("+") : "Tocca i tavoli da unire"));
    };
    ridisegna();
    foglio("Tavolo grande · " + c.tavolo,
      h("p", { class: "nota" }, "Tocca i tavoli liberi da unire a questo: resta un conto solo e in sala risultano tutti occupati. Poi sistema i coperti dal conto."),
      liberi.length ? corpo : vuoto("Non ci sono tavoli liberi."));
  });
}
function separaTavoli(c) {
  conPermesso("sposta", "Liberare i tavoli uniti al tavolo " + c.tavolo, (autorizza) => {
    let dati; try { dati = regole.datiSeparazione(c); } catch (e) { chiudiFoglio(); avviso = e.message; return disegna(); }
    foglio("Libera i tavoli uniti",
      h("p", { class: "nota" }, "Il conto resta tutto sul tavolo " + dati.tavolo + ": gli altri (" + c.uniti.map((x) => x.nome).join(", ") + ") tornano liberi. I piatti non si dividono."),
      h("button", { type: "button", class: "primario grande", onclick: () => scrivi(regole.evento("tavoli_uniti", c.id, dati, chi, autorizza)) }, "Libera " + c.uniti.map((x) => x.nome).join(", ")));
  });
}
// Due tavoli che pagano insieme: ciò che c'è su uno entra nel conto dell'altro. Si sceglie l'altro tavolo, poi si conferma.
function unisciConti(c, s, coda) {
  const altri = [];
  s.tavoli.forEach((x) => x.conti.forEach((k) => { if (k.id !== c.id && altri.indexOf(k) < 0) altri.push(k); }));
  s.orfani.forEach((k) => { if (k.id !== c.id && altri.indexOf(k) < 0) altri.push(k); });
  conPermesso("sposta", "Unire il tavolo " + c.tavolo + " a un altro", (autorizza) => {
    const conferma = (altro) => {
      let verso, dati;
      const impedito = (k) => { if (leggiBozza(k.id).length) return "ha una comanda scritta ma non inviata: inviala o toglila"; const q = regoleLettori.sospesi(coda || [], k); return q.inCorso.length || q.daRegistrare.length ? "ha una carta in attesa sul lettore" : ""; };
      try {
        verso = regole.versoFusione(c, altro);
        const fermo = impedito(verso.entra);
        if (fermo) throw new Error("Il tavolo " + verso.entra.tavolo + " " + fermo + ".");
        dati = regole.datiFusione(verso.riceve, verso.entra);
      } catch (e) { return foglio("Unisci i tavoli", h("p", { class: "errore", role: "alert" }, e.message)); }
      const somma = cifre(verso.riceve).totale + cifre(verso.entra).totale;
      foglio("Unisci " + verso.entra.tavolo + " e " + verso.riceve.tavolo,
        h("ul", { class: "voci" },
          h("li", { class: "voce" }, h("span", {}, "Tavolo " + verso.riceve.tavolo), h("strong", {}, verso.riceve.coperti + " coperti · " + euro(cifre(verso.riceve).totale))),
          h("li", { class: "voce" }, h("span", {}, "Tavolo " + verso.entra.tavolo), h("strong", {}, verso.entra.coperti + " coperti · " + euro(cifre(verso.entra).totale))),
          h("li", { class: "voce totale" }, h("span", {}, "Diventa il tavolo " + dati.tavolo), h("strong", {}, (verso.riceve.coperti + verso.entra.coperti) + " coperti · " + euro(somma)))),
        h("p", { class: "nota avviso" }, "Resta un conto solo, con tutti i piatti dei due tavoli, da incassare insieme. Non si torna indietro: per dividere il pagamento si usa «Ognuno il suo» o «Alla romana» all'incasso."),
        h("button", { type: "button", class: "primario grande", onclick: async () => {
          // i due conti si rileggono adesso: se nel frattempo uno è stato incassato o è cambiato, non si unisce alla cieca
          const eventi = await ctx.dati.eventiCassa(), ora2 = regole.conti(eventi);
          let freschi; try { freschi = regole.datiFusione(ora2.get(verso.riceve.id), ora2.get(verso.entra.id)); } catch (e) { chiudiFoglio(); avviso = e.message; return disegna(); }
          scrivi(regole.evento("tavoli_uniti", verso.riceve.id, freschi, chi, autorizza)); } }, "Unisci in un conto solo"));
    };
    foglio("Unisci il tavolo " + c.tavolo + " a…",
      h("p", { class: "nota" }, "Scegli l'altro tavolo: i due diventano un conto solo, con tutto quello che c'è dentro."),
      altri.length ? h("div", { class: "scelte" }, altri.map((k) => h("button", { type: "button", class: "riga-scelta", onclick: () => conferma(k) },
        h("span", { class: "nome-riga" }, h("strong", {}, "Tavolo " + k.tavolo), h("span", { class: "nota" }, k.coperti + " coperti · aperto alle " + ora(k.aperto_il) + " da " + (k.aperto_da || "?"))),
        h("span", { class: "numero" }, euro(cifre(k).totale))))) : vuoto("Non ci sono altri tavoli occupati."));
  });
}
// Il QR della ricevuta di una carta (vedi lettori.js: ricevutaDi): grande, bianco, da far inquadrare al cliente.
function riquadroQR(r, chiudi) {
  let figura;
  try { figura = h("img", { class: "qr-ricevuta", src: immagineQR(r.indirizzo), alt: "QR della ricevuta", width: "260", height: "260" }); }
  catch (e) { figura = h("p", { class: "errore" }, "Non riesco a disegnare il QR di questa ricevuta."); }
  return h("div", { class: "ricevuta-qr" },
    h("p", {}, h("strong", {}, "📱 Ricevuta della carta · " + euro(r.importo)), h("span", { class: "nota" }, (r.descrizione ? " · " + r.descrizione : "") + (r.il ? " · " + ora(r.il) : ""))),
    figura,
    h("p", { class: "nota" }, "Fai inquadrare il QR al cliente con la fotocamera del telefono: gli si apre la ricevuta del pagamento."),
    chiudi ? h("button", { type: "button", onclick: chiudi }, "Chiudi il QR") : null);
}
// Le ricevute delle carte delle ultime ore: per darne una a un cliente dopo che il tavolo è stato chiuso.
async function foglioRicevute() {
  let lista = [];
  try { lista = regoleLettori.ricevuteRecenti(await ctx.dati.pagamenti(true), Date.now(), 18); } catch (e) { lista = []; }
  const corpo = h("div", {});
  const mostra = (scelta) => corpo.replaceChildren(...(scelta ? [riquadroQR(scelta, () => mostra(null))]
    : lista.length ? [h("ul", { class: "lista" }, lista.slice(0, 40).map((r) => h("li", { class: "riga" },
        h("strong", {}, euro(r.importo)), h("span", {}, r.descrizione || "Carta"), h("span", { class: "nota" }, ora(r.il) + (r.lettore ? " · " + r.lettore : "")),
        h("button", { type: "button", class: "primario", onclick: () => mostra(r) }, "📱 Mostra il QR"))))]
      : [vuoto("Nessuna ricevuta nelle ultime ore. Compaiono qui le carte passate sul lettore che prende l'importo dalla cassa.")]));
  mostra(null);
  foglio("Ricevute delle carte", corpo);
}

// Un tocco apre, un tocco lungo (o il tasto destro) fa un'altra cosa. Il tocco che segue un tocco lungo non conta.
function conToccoLungo(nodo, breve, lungo) {
  let timer = null, fatto = false;
  const via = () => { clearTimeout(timer); timer = null; };
  nodo.addEventListener("pointerdown", () => { fatto = false; via(); timer = setTimeout(() => { fatto = true; timer = null; lungo(); }, 550); });
  ["pointerup", "pointerleave", "pointercancel"].forEach((e) => nodo.addEventListener(e, via));
  nodo.addEventListener("contextmenu", (ev) => { ev.preventDefault(); if (!fatto) { via(); fatto = true; lungo(); } });
  nodo.addEventListener("click", (ev) => { if (fatto) { fatto = false; ev.preventDefault(); return; } breve(); });
  return nodo;
}

function foglioConto(t, c, s) {
  const sposta = () => spostaConto(c, s);
  const annulla = () => {
    if (c.pagamenti.length) { chiudiFoglio(); avviso = "Questo conto ha già dei pagamenti: non si può annullare. Va incassato il resto."; return disegna(); }
    const altro = h("input", { type: "text", placeholder: "oppure scrivi il motivo", "aria-label": "Motivo" });
    const pieno = (c.righe || []).some((r) => r.qta > r.tolte);
    // Un conto con righe già partite vale dei soldi: annullarlo è come togliere tutte le righe, e chiede lo stesso permesso.
    if (pieno && !annulla.autorizzato) {
      return conPermesso("togli_dopo", "Annullare il conto del tavolo " + c.tavolo + " (" + c.totale.toFixed(2).replace(".", ",") + " €)", (p) => { annulla.autorizzato = true; annulla.da = p; annulla(); });
    }
    const autorizza = annulla.da || null;
    annulla.autorizzato = false; annulla.da = null;
    const fai = (motivo) => { if (String(motivo || "").trim()) scrivi(regole.evento("conto_annullato", c.id,
      Object.assign({ tavolo: c.tavolo, motivo: String(motivo).trim() }, pieno ? { valeva: c.totale } : {}), chi, autorizza)); };
    foglio("Annulla il conto del tavolo " + c.tavolo,
      h("p", { class: "nota" }, "Il conto si chiude senza incasso. Resta nel registro, con il tuo nome e il motivo."),
      h("div", { class: "azioni colonna" }, ["Aperto per sbaglio", "I clienti sono andati via"].map((m) => h("button", { type: "button", class: "pericolo", onclick: () => fai(m) }, m))),
      h("div", { class: "dose" }, altro, h("button", { type: "button", class: "pericolo", onclick: () => fai(altro.value) }, "Annulla il conto")));
  };
  foglio("Tavolo " + c.tavolo,
    h("ul", { class: "voci" },
      h("li", { class: "voce" }, h("span", {}, "Coperti"), h("strong", {}, String(c.coperti))),
      h("li", { class: "voce" }, h("span", {}, "Aperto"), h("strong", {}, "alle " + ora(c.aperto_il) + " da " + (c.aperto_da || "?") + " · " + daQuanto(c.aperto_il))),
      h("li", { class: "voce" }, h("span", {}, "Conto"), h("strong", {}, cifre(c).totale.toFixed(2).replace(".", ",") + " € · " + (c.comande || 0) + ((c.comande || 0) === 1 ? " comanda" : " comande")))),
    h("div", { class: "azioni colonna" },
      h("button", { type: "button", onclick: () => cambiaCoperti(c) }, "👥 Cambia i coperti"),
      h("button", { type: "button", onclick: sposta }, "↔︎ Sposta tutto su un altro tavolo"),
      h("button", { type: "button", onclick: () => tavoloGrande(c, s) }, "➕ Unisci tavoli liberi (tavolo grande)"),
      h("button", { type: "button", onclick: () => unisciConti(c, s) }, "🔗 Unisci a un altro tavolo occupato (un conto solo)"),
      (c.uniti || []).length ? h("button", { type: "button", onclick: () => separaTavoli(c) }, "✂︎ Libera i tavoli uniti (resta il " + (c.tavolo_solo || c.tavolo) + ")") : null,
      h("button", { type: "button", class: "pericolo", onclick: annulla }, "✕ Annulla il conto")));
}

function testata() {
  const st = ctx.dati.stato();
  // Dentro un tavolo la riga dei tasti non serve e ruba spazio ai piatti: resta solo in sala. Se però c'è qualcosa
  // che non va (senza rete, fogli non stampati), quello si vede anche dentro il tavolo.
  if (vista === "conto") {
    const segni = [st.fuoriLinea ? h("span", { class: "bollo da_completare" }, "senza rete") : null,
      st.inAttesa ? h("span", { class: "bollo da_completare" }, st.inAttesa + " da spedire") : null,
      st.rifiutate ? h("span", { class: "bollo rifiutato" }, st.rifiutate + " rifiutate") : null,
      nonStampate ? h("span", { class: "bollo rifiutato" }, "🖨 " + nonStampate + (nonStampate === 1 ? " foglio non stampato" : " fogli non stampati")) : null].filter(Boolean);
    return segni.length ? h("header", { class: "pos-testata solo-segni" }, segni) : null;
  }
  return h("header", { class: "pos-testata" },
    h("strong", { class: "nome-locale" }, ctx.ristorante.nome),
    st.fuoriLinea ? h("span", { class: "bollo da_completare" }, "senza rete") : null,
    st.inAttesa ? h("span", { class: "bollo da_completare" }, st.inAttesa + " da spedire") : null,
    st.rifiutate ? h("span", { class: "bollo rifiutato" }, st.rifiutate + " rifiutate") : null,
    nonStampate ? h("span", { class: "bollo rifiutato" }, "🖨 " + nonStampate + (nonStampate === 1 ? " foglio non stampato" : " fogli non stampati")) : null,
    // Sul tablet delle comande il nome di chi è entrato È il tasto per cambiare persona: piccolo, ma c'è, perché ogni
    // comanda deve restare a nome di chi l'ha presa.
    soloComande() ? h("button", { type: "button", class: "leggero chi cambia-persona", "aria-label": "Cambia persona: ora è " + chi.nome, onclick: blocca }, "👤 " + chi.nome + " ⇄") : h("span", { class: "chi" }, "👤 " + chi.nome),
    soloComande() ? null : h("button", { type: "button", onclick: () => conPermesso("incassa", "Incasso veloce senza tavolo", (a) => foglioVeloce(a)) }, "⚡ Incasso veloce"),
    // Dove le prenotazioni stanno nel magazzino (non nel programma del menu): l'elenco di oggi e «scrivine una».
    !portaMenu.leggiPorta(ctx.ristorante) ? h("button", { type: "button", onclick: () => foglioPrenotazioniSala() }, "📅 Prenotazioni") : null,
    soloComande() ? null : h("button", { type: "button", onclick: foglioCassa }, "💰 Cassa"),
    !soloComande() && regole.puo(chi, "registro") ? h("button", { type: "button", class: vista === "registro" ? "primario" : "", onclick: () => { vista = vista === "registro" ? "sala" : "registro"; disegna(); } }, vista === "registro" ? "Sala" : "Registro") : null,
    soloComande() ? null : h("button", { type: "button", class: "leggero", onclick: blocca }, "Cambia persona"));
}

// ----- la giornata di cassa: apertura, cassetto, chiusura (vedi giornata.js) -----
const oraGiorno = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("it-IT", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); };
// Le cifre di una giornata (in corso o chiusa), sempre scritte allo stesso modo.
function vociGiornata(r, k) {
  return [
    h("ul", { class: "voci" },
      h("li", { class: "voce" }, h("span", {}, "Contanti"), h("strong", {}, euro(r.incassi.contanti))),
      // l'offerto dal titolare sta dentro i contanti (li mette lui): qui si vede quanta parte è
      r.offerto ? h("li", { class: "voce offerto" }, h("span", {}, "   🤝 di cui offerto (senza scontrino)"), h("strong", {}, euro(r.offerto))) : null,
      r.arrotondamenti ? h("li", { class: "voce" }, h("span", { class: "nota" }, "   di cui arrotondamenti ai 5 centesimi"), h("span", { class: "nota" }, (r.arrotondamenti > 0 ? "+" : "−") + euro(Math.abs(r.arrotondamenti)))) : null,
      h("li", { class: "voce" }, h("span", {}, "Carta"), h("strong", {}, euro(r.incassi.carta))),
      Object.keys(r.perLettore || {}).length > 1 || (Object.keys(r.perLettore || {})[0] || "non indicato") !== "non indicato"
        ? Object.keys(r.perLettore).sort().map((l) => h("li", { class: "voce" }, h("span", { class: "nota" }, "   di cui sul lettore " + l), h("span", { class: "nota" }, euro(r.perLettore[l])))) : null,
      r.incassi.thefork ? h("li", { class: "voce" }, h("span", {}, "TheFork Pay"), h("strong", {}, euro(r.incassi.thefork))) : null,
      r.incassi.delivery ? h("li", { class: "voce" }, h("span", {}, "Delivery"), h("strong", {}, euro(r.incassi.delivery))) : null,
      r.incassi.amici ? h("li", { class: "voce" }, h("span", {}, "Offerto (allora fuori dai contanti)"), h("strong", {}, euro(r.incassi.amici))) : null,
      r.conFattura ? h("li", { class: "voce" }, h("span", { class: "nota" }, "   di cui con fattura (senza scontrino, già dentro le voci qui sopra)"), h("span", { class: "nota" }, euro(r.conFattura))) : null,
      h("li", { class: "voce totale" }, h("span", {}, "Incasso · " + r.conti + (r.conti === 1 ? " conto" : " conti") + " · " + r.coperti + " coperti"), h("strong", {}, euro(r.totale))),
      r.veloci && r.veloci.quanti ? h("li", { class: "voce" }, h("span", { class: "nota" }, "Incassi veloci senza tavolo: " + r.veloci.quanti + " (carta, fuori dal totale)"), h("span", { class: "nota" }, euro(r.veloci.valore))) : null),
    h("ul", { class: "voci" },
      h("li", { class: "voce" }, h("span", {}, "Sconti dati"), h("strong", {}, euro(r.sconti))),
      h("li", { class: "voce" }, h("span", {}, "Omaggi"), h("strong", {}, euro(r.omaggi))),
      h("li", { class: "voce" }, h("span", {}, "Righe tolte dopo l'invio: " + r.tolte.quante), h("strong", { class: r.tolte.quante ? "rosso" : "" }, euro(r.tolte.valore))),
      h("li", { class: "voce" }, h("span", {}, "Conti annullati: " + r.annullati.quanti), h("strong", { class: r.annullati.quanti ? "rosso" : "" }, euro(r.annullati.valore)))),
    h("ul", { class: "voci" },
      h("li", { class: "voce" }, h("span", {}, "Nel cassetto all'apertura"), h("strong", {}, euro(k.fondo))),
      h("li", { class: "voce" }, h("span", {}, "+ incassi in contanti"), h("strong", {}, euro(k.contanti))),
      k.versamenti ? h("li", { class: "voce" }, h("span", {}, "+ soldi messi nel cassetto"), h("strong", {}, euro(k.versamenti))) : null,
      k.prelievi ? h("li", { class: "voce" }, h("span", {}, "− soldi tolti dal cassetto"), h("strong", {}, euro(k.prelievi))) : null,
      h("li", { class: "voce totale" }, h("span", {}, "Contanti che devono esserci"), h("strong", {}, euro(k.attesi))))];
}
async function foglioCassa() {
  const eventi = await ctx.dati.eventiCassa(), g = giornata.inCorso(eventi), adesso = Date.now();
  const vede = regole.puo(chi, "chiusura");
  const r = giornata.riepilogo(eventi, g.da, adesso), k = giornata.cassetto(g, r), aperti = giornata.tavoliAperti(eventi);
  const voci = vede ? vociGiornata(r, k) : null;
  // Su uno schermo largo le cifre e i tasti stanno affiancati in tre colonne, così non si scorre (vedi .cassa-colonne).
  foglio("Cassa di oggi",
    h("p", {}, g.apertura ? h("strong", {}, "Aperta " + oraGiorno(g.apertura.il) + " da " + (g.apertura.da || "?") + ".") : h("strong", {}, "Non ancora aperta.")),
    g.apertura ? null : h("p", { class: "nota" }, "Per ora la cassa lavora lo stesso. Aprendola si scrive quanto c'è nel cassetto, e alla chiusura i contanti si possono controllare."),
    g.ultima && g.ultima.automatica && !g.apertura ? h("p", { class: "nota avviso" }, "L'ultima chiusura è stata automatica (" + oraGiorno(g.ultima.il) + "): i contanti non sono stati verificati. Aprendo la cassa conta il cassetto.") : null,
    // Le cifre le vede solo chi può fare la chiusura; gli altri vedono soltanto se la cassa è aperta.
    vede ? null : h("p", { class: "nota" }, "Incassi e contanti li vede chi ha il permesso di aprire e chiudere la cassa."),
    aperti.length ? h("p", { class: "nota" }, "Tavoli ancora aperti: " + aperti.join(", ") + ". La giornata si chiude quando sono tutti incassati o annullati.") : null,
    r.incassiAnnullati.quanti && vede ? h("p", { class: "nota avviso" }, "Incassi annullati oggi: " + r.incassiAnnullati.quanti + " (" + euro(r.incassiAnnullati.valore) + ").") : null,
    h("div", { class: "cassa-colonne" + (vede ? "" : " sola") },
      vede ? h("div", {}, voci[0]) : null,
      vede ? h("div", {}, voci[1], voci[2],
        g.movimenti.length ? h("ul", { class: "lista" }, g.movimenti.map((m) => h("li", { class: "riga" }, h("strong", {}, (m.verso === "versamento" ? "+ " : "− ") + euro(m.importo)), h("span", {}, m.motivo), h("span", { class: "nota" }, ora(m.il) + " · " + m.da)))) : null) : null,
     h("div", { class: "azioni colonna" },
      vede ? h("button", { type: "button", onclick: foglioChiHaFatto }, "👥 Chi ha fatto cosa") : null,
      // Anche un pasto del personale si deve poter annullare: non è un incasso (r.conti non lo conta), ma il tavolo è chiuso lo stesso.
      vede && giornata.incassati(eventi, g.da, adesso).length ? h("button", { type: "button", onclick: foglioIncassati }, "↩︎ Annulla un incasso sbagliato") : null,
      fiscale.acceso(ctx.ristorante) && r.conti ? h("button", { type: "button", onclick: foglioScontriniDiOggi }, "🧾 Scontrini di oggi") : null,
      h("button", { type: "button", onclick: foglioRicevute }, "📱 Ricevute delle carte"),
      fiscale.acceso(ctx.ristorante) && vede ? h("button", { type: "button", onclick: () => chiusuraFiscale() }, "🧾 Chiusura fiscale del registratore") : null,
      g.apertura ? null : h("button", { type: "button", class: "primario", onclick: apriCassa }, "🔓 Apri la cassa"),
      h("button", { type: "button", onclick: movimentoCassetto }, "↕︎ Soldi tolti o messi nel cassetto"),
      h("button", { type: "button", class: g.inizio && !aperti.length ? "primario" : "", disabled: !g.inizio, onclick: chiudiGiornata }, "🔒 Chiudi la giornata")))).classList.add("largo");
}
// Gli incassi di oggi, per annullarne uno fatto per sbaglio. Lo può fare solo il titolare (o chi ci mette il suo codice):
// il tavolo torna aperto com'era, e nel registro resta chi l'ha annullato, quando e perché.
async function foglioIncassati() {
  const eventi = await ctx.dati.eventiCassa(), g = giornata.inCorso(eventi);
  const lista = giornata.incassati(eventi, g.da, Date.now());
  foglio("Incassi di oggi",
    h("p", { class: "nota" }, "Tocca l'incasso sbagliato: il tavolo si riapre com'era e lo si incassa di nuovo, giusto. Si può fare solo finché la giornata non è chiusa."),
    lista.length ? h("div", { class: "scelte" }, lista.map((c) => h("button", { type: "button", class: "riga-scelta", onclick: () => annullaIncasso(c) },
      h("span", { class: "nome-riga" }, h("strong", {}, "Tavolo " + c.tavolo + " · alle " + ora(c.chiuso_il)),
        h("span", { class: "nota" }, ((c.incasso.pagamenti || []).map((p) => (regole.MODI[p.modo] || p.modo) + " " + euro(regole.incassato(p))).join(" + ")) + " · " + (c.incassato_da || "?"))),
      h("span", { class: "numero" }, euro(c.incasso.totale))))) : vuoto("Oggi nessun incasso."));
}
async function annullaIncasso(c) {
  // Con lo scontrino già fatto, prima si annulla quello sul registratore: poi il tavolo si riapre e se ne fa uno nuovo.
  if (fiscale.acceso(ctx.ristorante)) {
    const s = fiscale.delConto(await codaFiscale(true), c.id);
    if (s.validi.length || s.inCorso.length) return foglio("Annulla l'incasso del tavolo " + c.tavolo,
      h("p", { class: "errore", role: "alert" }, s.inCorso.length ? "C'è una richiesta al registratore ancora in corso per questo tavolo: aspetta che finisca."
        : "Questo tavolo ha già lo scontrino: prima va annullato sul registratore, poi si annulla l'incasso e lo si rifà giusto."),
      h("div", { class: "azioni colonna" }, h("button", { type: "button", class: "primario", onclick: () => foglioScontrino(c.id) }, "🧾 Vai allo scontrino del tavolo " + c.tavolo)));
  }
  conPermesso("annulla_incassato", "Annullare l'incasso del tavolo " + c.tavolo + " (" + euro(c.incasso.totale) + ")", (autorizza) => {
    const altro = h("input", { type: "text", placeholder: "oppure scrivi il motivo", "aria-label": "Motivo", maxlength: "120" });
    const errore = h("p", { class: "errore", role: "alert" });
    const fai = (motivo) => { let dati; try { dati = giornata.datiAnnulloIncasso(c, motivo); } catch (e) { errore.textContent = e.message; return; }
      contoAperto = c.id; vista = "conto";
      scrivi(regole.evento("incasso_annullato", c.id, dati, chi, autorizza)); };
    // La carta è già stata addebitata: annullare l'incasso in cassa non restituisce niente al cliente. Va detto PRIMA.
    const carta = giornata.cartaDi(c.incasso);
    foglio("Annulla l'incasso del tavolo " + c.tavolo,
      carta ? h("div", { class: "avviso-carta", role: "alert" },
        h("strong", {}, "⚠ " + (carta.automatico ? "Al cliente sono già stati presi " : "Questo incasso è segnato come ") + giornata.cartaInParole(carta) + "."),
        h("p", {}, "Annullare l'incasso qui NON gli restituisce i soldi: il rimborso, se serve, si fa a parte dal lettore o dalla sua app."),
        h("p", {}, "Se i soldi presi sono giusti, quando incassi di nuovo NON rimandare l'importo al lettore, o la carta viene addebitata due volte: scegli un lettore «a mano».")) : null,
      h("p", { class: "nota" }, "Il tavolo torna aperto con tutti i suoi piatti e va incassato di nuovo. Resta nel registro col tuo nome e il motivo."),
      h("div", { class: "azioni colonna" }, giornata.MOTIVI_ANNULLO_INCASSO.map((m) => h("button", { type: "button", class: "pericolo", onclick: () => fai(m) }, m))),
      h("div", { class: "dose" }, altro, h("button", { type: "button", class: "pericolo", onclick: () => fai(altro.value) }, "Annulla l'incasso")), errore);
  });
}
// Chi ha fatto cosa oggi: per ogni persona gli incassi e le cose da tenere d'occhio.
function schedaPersona(p) {
  const voce = (nome, valore) => h("li", { class: "voce" }, h("span", {}, nome), h("strong", {}, valore));
  return h("details", { class: "tendina" },
    h("summary", {}, h("strong", {}, p.nome), h("span", { class: "nota" }, p.incassi.quanti + (p.incassi.quanti === 1 ? " incasso · " : " incassi · ") + euro(p.incassi.valore)),
      p.fatti.length ? h("span", { class: "bollo rifiutato" }, p.fatti.length + (p.fatti.length === 1 ? " cosa da guardare" : " cose da guardare")) : h("span", { class: "bollo attivo" }, "niente da segnalare")),
    h("ul", { class: "voci" },
      p.tolte.quante ? voce("Righe tolte dopo l'invio: " + p.tolte.quante, euro(p.tolte.valore)) : null,
      p.annullati.quanti ? voce("Conti annullati: " + p.annullati.quanti, euro(p.annullati.valore)) : null,
      p.incassiAnnullati.quanti ? voce("Incassi annullati: " + p.incassiAnnullati.quanti, euro(p.incassiAnnullati.valore)) : null,
      p.omaggi.quanti ? voce("Omaggi: " + p.omaggi.quanti, euro(p.omaggi.valore)) : null,
      p.scontiAMano ? voce("Sconti a mano", String(p.scontiAMano)) : null,
      p.piattiAMano ? voce("Piatti scontati o no a mano", String(p.piattiAMano)) : null,
      p.copertiTolti ? voce("Coperti tolti", String(p.copertiTolti)) : null,
      p.prenotazioniTolte ? voce("Prenotazioni tolte dal tavolo", String(p.prenotazioniTolte)) : null,
      p.prelievi.quanti ? voce("Soldi tolti dal cassetto: " + p.prelievi.quanti, euro(p.prelievi.valore)) : null,
      p.autorizzazioni ? voce("Ha autorizzato altri col suo codice", p.autorizzazioni + (p.autorizzazioni === 1 ? " volta" : " volte")) : null),
    p.fatti.length ? h("ul", { class: "lista" }, p.fatti.map((x) => h("li", { class: "riga" }, h("span", {}, x.testo), h("span", { class: "nota" }, ora(x.il) + (x.autorizzato ? " · autorizzato da " + x.autorizzato : ""))))) : null);
}
async function foglioChiHaFatto() {
  const [eventi, persone] = await Promise.all([ctx.dati.eventiCassa(), ctx.dati.personale()]);
  const g = giornata.inCorso(eventi), lista = giornata.perPersona(eventi, g.da, Date.now(), new Map(persone.map((p) => [p.id, p.nome])));
  foglio("Chi ha fatto cosa, oggi",
    h("p", { class: "nota" }, "Per ogni persona: quanto ha incassato e le cose da tenere d'occhio. Tocca un nome per vedere il dettaglio."),
    lista.length ? lista.map(schedaPersona) : vuoto("Dall'ultima chiusura non è successo niente."));
}

// Il cassetto contato per tagli: si scrive quanti pezzi ci sono di ogni taglio e il conto lo fa la cassa (vedi giornata.js).
// alCambio() viene chiamata a ogni tocco. leggi() dà { totale, pezzi, scritto } oppure lancia l'errore da mostrare.
function contatoreTagli(alCambio) {
  const campi = new Map(), parziali = new Map(), totale = h("strong", {}, euro(0));
  const leggi = () => { const pezzi = {}; campi.forEach((c, t) => { pezzi[t] = c.value; }); return giornata.contaTagli(pezzi); };
  const aggiorna = () => {
    campi.forEach((c, t) => { const n = /^\d{1,4}$/.test(c.value.trim()) ? Number(c.value.trim()) : 0; parziali.get(t).textContent = n ? euro(n * t) : ""; });
    let conto = null; try { conto = leggi(); } catch (e) { conto = null; }
    totale.textContent = conto ? euro(conto.totale) : "—";
    if (alCambio) alCambio();
  };
  const righe = giornata.TAGLI.map((t, i) => {
    const campo = h("input", { type: "text", inputmode: "numeric", autocomplete: "off", maxlength: "4", placeholder: "0", enterkeyhint: i < giornata.TAGLI.length - 1 ? "next" : "done",
      "aria-label": "Quanti pezzi da " + giornata.nomeTaglio(t) });
    campo.addEventListener("input", () => { campo.value = campo.value.replace(/[^0-9]/g, ""); aggiorna(); });
    // «Invio» passa al taglio dopo, così si conta senza staccare le mani dalla tastiera
    campo.addEventListener("keydown", (ev) => { if (ev.key !== "Enter") return; ev.preventDefault(); const dopo = campi.get(giornata.TAGLI[i + 1]); if (dopo) dopo.focus(); else campo.blur(); });
    const parziale = h("span", { class: "numero" });
    campi.set(t, campo); parziali.set(t, parziale);
    return h("label", { class: "taglio" }, h("span", { class: "taglio-nome" }, giornata.nomeTaglio(t)), h("span", { class: "nota" }, "×"), campo, parziale);
  });
  return { nodo: h("div", { class: "tagli" }, righe, h("p", { class: "somma-incasso" }, h("span", {}, "Totale contato"), totale)), leggi: leggi, primo: campi.get(giornata.TAGLI[0]) };
}
function apriCassa() {
  conPermesso("chiusura", "Aprire la cassa", (autorizza) => {
    const errore = h("p", { class: "errore", role: "alert" });
    const tagli = contatoreTagli(() => { errore.textContent = ""; });
    foglio("Apri la cassa",
      h("p", { class: "nota" }, "Conta il fondo cassa: scrivi quanti pezzi hai di ogni taglio, il conto lo faccio io. Un biglietto da 100 vale due da 50. È da qui che a fine serata si controlla se i conti tornano."),
      h("form", { onsubmit: (ev) => { ev.preventDefault(); let dati;
        try { const conto = tagli.leggi(); if (!conto.scritto) throw new Error("Scrivi quanti pezzi ci sono (se il cassetto è vuoto, metti 0 in un taglio).");
          dati = giornata.datiApertura(conto.totale, conto.pezzi); } catch (e) { errore.textContent = e.message; return; }
        scrivi(regole.evento("cassa_aperta", null, dati, chi, autorizza)); } },
        tagli.nodo, errore,
        h("button", { type: "submit", class: "primario grande" }, "Apri la cassa")));
    setTimeout(() => tagli.primo.focus(), 0);
  });
}
function movimentoCassetto() {
  conPermesso("chiusura", "Togliere o mettere soldi nel cassetto", (autorizza) => {
    let verso = "prelievo", motivo = "";
    const quanto = campoSoldi({ placeholder: "0,00", "aria-label": "Importo" });
    const altro = h("input", { type: "text", placeholder: "oppure scrivi il motivo", "aria-label": "Motivo", maxlength: "80" });
    const errore = h("p", { class: "errore", role: "alert" });
    const corpo = h("div", {});
    const ridisegna = () => corpo.replaceChildren(h("div", {},
      h("div", { class: "dose" }, [["prelievo", "− Tolgo soldi"], ["versamento", "+ Metto soldi"]].map(([v, t]) => h("button", { type: "button", class: "spia" + (verso === v ? " accesa" : ""), onclick: () => { verso = v; motivo = ""; ridisegna(); } }, t))),
      h("label", {}, h("span", { class: "etichetta" }, "Quanto"), quanto),
      h("h4", {}, "Perché?"),
      h("div", { class: "dose" }, giornata.MOTIVI_CASSETTO[verso].map((m) => h("button", { type: "button", class: "spia" + (motivo === m ? " accesa" : ""), onclick: () => { motivo = m; altro.value = ""; ridisegna(); } }, m))),
      altro, errore,
      h("button", { type: "button", class: "primario grande", onclick: () => { let dati; try { dati = giornata.datiMovimento(verso, quanto.value, String(altro.value).trim() || motivo); } catch (e) { errore.textContent = e.message; return; }
        scrivi(regole.evento("cassa_movimento", null, dati, chi, autorizza)); } }, "Segna")));
    ridisegna();
    foglio("Soldi nel cassetto", corpo);
  });
}
function chiudiGiornata() {
  conPermesso("chiusura", "Chiudere la giornata", async (autorizza) => {
    const eventi = await ctx.dati.eventiCassa(), aperti = giornata.tavoliAperti(eventi);
    if (aperti.length) return foglio("Chiudi la giornata", h("p", { class: "errore", role: "alert" }, "Ci sono ancora tavoli aperti: " + aperti.join(", ") + "."),
      h("p", { class: "nota" }, "La giornata si chiude quando sono tutti incassati o annullati. Se serve, la chiusura si fa domani."));
    const g = giornata.inCorso(eventi), adesso = Date.now(), r = giornata.riepilogo(eventi, g.da, adesso), k = giornata.cassetto(g, r);
    const senzaScontrino = fiscale.senzaScontrino(giornata.incassati(eventi, g.da, adesso), ctx.ristorante, await codaFiscale(true));
    const esito = h("p", { class: "somma-incasso" }), errore = h("p", { class: "errore", role: "alert" }), spiccioli = h("p", { class: "nota" });
    const confronta = () => {
      errore.textContent = ""; spiccioli.textContent = "";
      let conto; try { conto = tagli.leggi(); } catch (e) { return esito.replaceChildren(); }
      if (!conto.scritto) return esito.replaceChildren();
      const d = Math.round((conto.totale - k.attesi) * 100) / 100;
      esito.replaceChildren(h("span", {}, Math.abs(d) < 0.01 ? "I contanti tornano" : (d > 0 ? "Ci sono soldi in più" : "Mancano soldi")), h("strong", { class: Math.abs(d) < 0.01 ? "" : "rosso" }, Math.abs(d) < 0.01 ? "✓" : euro(Math.abs(d))));
      // Le monetine sotto i 50 centesimi non si contano: una differenza così piccola sono loro, non un ammanco.
      if (Math.abs(d) >= 0.01 && Math.abs(d) < 0.5) spiccioli.textContent = "Meno di 50 centesimi: sono le monetine che non si contano.";
    };
    const tagli = contatoreTagli(confronta);
    foglio("Chiudi la giornata",
      g.apertura ? null : h("p", { class: "nota avviso" }, "La cassa oggi non era stata aperta: il cassetto di partenza vale zero, quindi il controllo dei contanti conta solo gli incassi."),
      vociGiornata(r, k),
      h("h4", {}, "Contanti contati nel cassetto"),
      h("p", { class: "nota" }, "Scrivi quanti pezzi hai di ogni taglio: il conto lo faccio io. Un biglietto da 100 vale due da 50."),
      tagli.nodo, esito, spiccioli, errore,
      h("button", { type: "button", class: "primario grande", onclick: async (ev) => {
        const tasto = ev.currentTarget; tasto.disabled = true;
        let dati; try { const conto = tagli.leggi(); if (!conto.scritto) throw new Error("Conta il cassetto: scrivi quanti pezzi ci sono (se è vuoto, metti 0 in un taglio).");
          dati = giornata.datiChiusura(await ctx.dati.eventiCassa(), Date.now(), conto.totale, conto.pezzi); } catch (e) { errore.textContent = e.message; tasto.disabled = false; return; }
        const ok = await scrivi(regole.evento("cassa_chiusa", null, dati, chi, autorizza));
        if (ok) { cruscottoGuardatoIl = 0; controllaCruscotto(); }
        if (ok) { avviso = "Giornata chiusa: incasso " + euro(dati.totale) + (Math.abs(dati.differenza) < 0.01 ? ", i contanti tornano." : ", differenza di contanti " + euro(Math.abs(dati.differenza)) + (dati.differenza > 0 ? " in più." : " in meno.")); disegna();
          if (fiscale.acceso(ctx.ristorante)) chiusuraFiscale(true); }
      } }, "Chiudi la giornata"),
      senzaScontrino.length ? h("p", { class: "nota avviso" }, "Attenzione: " + (senzaScontrino.length === 1 ? "un tavolo incassato non ha" : senzaScontrino.length + " tavoli incassati non hanno") + " ancora lo scontrino (" + senzaScontrino.map((x) => x.tavolo).join(", ") + "). Falli prima della chiusura fiscale: li trovi in sala, in alto.") : null,
      h("p", { class: "nota" }, "Resta nel registro col tuo nome. " + (fiscale.acceso(ctx.ristorante) ? "Subito dopo la cassa ti chiede di fare la chiusura fiscale sul registratore." : "La chiusura fiscale, per ora, si fa ancora sulla cassa di adesso.")));
    setTimeout(() => tagli.primo.focus(), 0);
  });
}
// L'incasso delle sere finite va al cruscotto del menu (vedi cruscotto.js). Lo fa qualunque cassa accesa, ogni dieci
// minuti e subito dopo una chiusura; ciò che ha già proposto non lo ripropone, e l'archivio salta le sere già
// mandate uguali. In silenzio: se non riesce si riprova al giro dopo, e il titolare lo vede dal magazzino.
let cruscottoGuardatoIl = 0, cruscottoInCorso = false;
const cruscottoProposte = new Map();   // sera → ciò che è stato proposto l'ultima volta
async function controllaCruscotto() {
  if (!ctx || cruscottoInCorso || Date.now() - cruscottoGuardatoIl < 10 * 60000) return;
  cruscottoGuardatoIl = Date.now(); cruscottoInCorso = true;
  try {
    const sere = cruscotto.daMandare(await ctx.dati.eventiCassa(), Date.now());
    for (const s of sere) {
      const segno = JSON.stringify(s);
      if (cruscottoProposte.get(s.sera) === segno) continue;
      const r = await ctx.dati.mandaAlCruscotto(s);
      if (r && r.esito === "spento") { cruscottoGuardatoIl = Date.now() + 50 * 60000; break; }   // non collegato: si richiede fra un'ora
      if (r && (r.esito === "ok" || r.esito === "gia" || r.esito === "prima")) cruscottoProposte.set(s.sera, segno);
    }
  } catch (e) { /* senza rete o archivio non aggiornato: al prossimo giro */ }
  cruscottoInCorso = false;
}

// Dopo le 02:00 la giornata si chiude da sola: prima un avviso di un minuto, poi la chiusura «automatica, contanti
// non verificati». Con tavoli ancora aperti non parte. Vale anche su una cassa ferma al tastierino.
let chiusuraGuardataIl = 0, chiusuraRimandataA = 0, contoAllaRovescia = null;
async function controllaChiusura() {
  if (!ctx || contoAllaRovescia || Date.now() - chiusuraGuardataIl < 30000 || Date.now() < chiusuraRimandataA) return;
  chiusuraGuardataIl = Date.now();
  let eventi;
  try { eventi = await ctx.dati.eventiCassa(); } catch (e) { return; }
  if (!ctx || contoAllaRovescia || !giornata.daChiudereDaSola(eventi, Date.now())) return;
  let restano = 60;
  const quanto = h("strong", { class: "codice-grande" }, "60");
  const ferma = () => { clearInterval(contoAllaRovescia); contoAllaRovescia = null; };
  foglio("Sono passate le 02:00",
    h("p", {}, "La giornata di cassa non è stata chiusa. Fra un minuto la chiudo io, segnata «automatica, contanti non verificati»."),
    quanto,
    h("div", { class: "azioni colonna" },
      chi ? h("button", { type: "button", class: "primario", onclick: () => { ferma(); chiusuraRimandataA = Date.now() + 5 * 60000; chiudiGiornata(); } }, "Faccio io la chiusura, contando i contanti") : null,
      h("button", { type: "button", onclick: () => { ferma(); chiusuraRimandataA = Date.now() + 30 * 60000; chiudiFoglio(); } }, "Non ancora: richiedimelo fra mezz'ora")));
  const mioFoglio = foglioAperto;
  contoAllaRovescia = setInterval(async () => {
    if (foglioAperto !== mioFoglio) { ferma(); chiusuraRimandataA = Date.now() + 5 * 60000; return; }   // finestra chiusa a mano: si riprova fra poco
    restano -= 1; quanto.textContent = String(Math.max(0, restano));
    if (restano > 0) return;
    ferma();
    try {
      const freschi = await ctx.dati.eventiCassa();
      if (giornata.daChiudereDaSola(freschi, Date.now())) {
        const g = giornata.inCorso(freschi);
        const ev = Object.assign(regole.eventoAutomatico("cassa_chiusa", giornata.datiChiusura(freschi, Date.now(), null)), { id: await giornata.idChiusuraAutomatica(ctx.ristorante.id, g.inizio) });
        await ctx.dati.registraEvento(ev, dispositivo());
        cruscottoGuardatoIl = 0;
        avviso = "Giornata chiusa in automatico: i contanti non sono stati verificati. Alla prossima apertura conta il cassetto.";
      }
    } catch (e) { if (!(e && e.tipo === "doppione")) avviso = "Non sono riuscito a chiudere la giornata in automatico: " + ((e && e.message) || "errore") + "."; }
    chiudiFoglio(); disegna();
  }, 1000);
}

// La legenda dei colori dei tavoli è una riga sola (i pallini e «Legenda dei colori») che si apre toccandola: lo spazio
// serve ai tavoli. Prima sui tablet, dall'1/1/2027 anche sulla cassa: sul PC del locale, aperta, si accavallava.
// Resta com'era lasciata finché non si ricarica la cassa.
let legendaAperta = false;
function legendaSala() {
  const P = (classe) => h("span", { class: "pallino " + classe });
  const voci = [P("ritardo-invio"), "lampeggia: comanda non inviata", P("ritardo-portata"), "lampeggia: portata in attesa da " + regole.MINUTI_PORTATA + " min",
    P("attesa-2"), "2ª da chiamare", P("attesa-3"), "3ª da chiamare", P("caffe"), "al caffè",
    P("thefork"), "TheFork", P("nostro"), "prenotazione o buono nostro",
    h("span", { class: "nota" }, " · tocco lungo sul tavolo: invia il turno, sposta, unisci")];
  return h("details", Object.assign({ class: "legenda-chiusa", ontoggle: (ev) => { legendaAperta = ev.currentTarget.open; } }, legendaAperta ? { open: "" } : {}),
    h("summary", {}, ["ritardo-invio", "ritardo-portata", "attesa-2", "attesa-3", "caffe", "thefork", "nostro"].map(P), h("span", {}, "Legenda dei colori")),
    h("p", { class: "legenda" }, voci));
}
async function vistaSala() {
  const [tavoli, eventi] = await Promise.all([ctx.dati.tavoli(), ctx.dati.eventiCassa()]);
  const s = regole.sala(tavoli, eventi);
  const giorno = giornata.inCorso(eventi);
  let codaLettori = [];
  try { codaLettori = await ctx.dati.pagamenti(); } catch (e) { codaLettori = []; }
  if (!s.tavoli.length) return [vuoto("Ancora nessun tavolo. Si creano dal magazzino, alla pagina Sala.")];
  if (zona == null || s.zone.indexOf(zona) < 0) zona = s.zone[0];
  const adesso = Date.now();
  const ritardoDi = (x) => regole.ritardoDelTavolo(x.conti.map((k) => regole.ritardoDelConto(k, adesso, bozzaFerma(k.id))));
  // In cima, quanti tavoli vanno guardati: si vede anche quando lampeggiano nell'altra zona.
  const daGuardare = s.tavoli.map((x) => ({ x: x, rit: ritardoDi(x) })).filter((y) => y.rit);
  const tessera = (x) => {
    const t = x.tavolo, occupato = x.conti.length > 0, c = x.conti[0];
    // Il colore dice a che punto è il tavolo: una portata da far partire, al caffè, oppure occupato e basta.
    const stato = occupato ? regole.statoTurnoTavolo(x.conti) : "";
    const daChiamare = occupato ? x.conti.find((k) => regole.turnoDaChiamare(k)) || c : null;
    const soldi = x.conti.reduce((n, k) => n + cifre(k).totale, 0);
    const segni = occupato ? regole.segniDelTavolo(x.conti) : null;
    // Ciò che rischia di essere dimenticato fa lampeggiare il tavolo: arancione una comanda non inviata, giallo una
    // portata che aspetta da troppo. Il ritardo dell'animazione la tiene a tempo anche se la sala si ridisegna.
    const rit = ritardoDi(x);
    const tasto = h("button", Object.assign({ type: "button", class: "tavolo " + (occupato ? "occupato " + stato : "libero") + (x.conti.length > 1 ? " doppio" : "") + (rit ? " ritardo-" + rit.tipo : "") },
      rit ? { style: "animation-delay: -" + (Date.now() % 1600) + "ms" } : {}),
      h("strong", {}, t.nome),
      occupato ? h("span", {}, "👥 " + x.conti.reduce((n, k) => n + k.coperti, 0)) : h("span", { class: "nota" }, "libero"),
      occupato ? h("span", { class: "nota" }, daQuanto(c.aperto_il) + (soldi ? " · " + soldi.toFixed(2).replace(".", ",") + " €" : "")) : (t.posti ? h("span", { class: "nota" }, t.posti + " posti") : null),
      // un tavolo grande: su ognuno dei suoi tavoli c'è scritto con quali è unito
      occupato && (c.uniti || []).length ? h("span", { class: "nota unito-a" }, "🔗 " + c.tavolo) : null,
      rit ? h("span", { class: "stato-turno" }, rit.testo) : NOME_STATO[stato] ? h("span", { class: "stato-turno" }, NOME_STATO[stato]) : null,
      // Chi ha uno sconto o un omaggio si vede senza aprire il tavolo: pallino nell'angolo (verde TheFork, giallo nostri),
      // lo sconto scritto (rosso dal 50% in su, giallo sotto) e i disegnini degli omaggi.
      segni && segni.pallino ? h("span", { class: "pallino-tavolo " + segni.pallino, role: "img", "aria-label": segni.pallino === "thefork" ? "TheFork" : "Prenotazione o buono nostro" }) : null,
      segni && (segni.sconto || segni.omaggi.length) ? h("span", { class: "segni-tavolo" },
        segni.sconto ? h("span", { class: "segno-sconto" + (segni.sconto.forte ? " forte" : "") }, segni.sconto.testo) : null,
        segni.omaggi.map((o) => h("span", { class: "segno-omaggio" }, o))) : null);
    return conToccoLungo(tasto, () => {
      if (!occupato) return apriTavolo(t);
      if (x.conti.length === 1) { contoAperto = c.id; vista = "conto"; return disegna(); }
      foglio("Tavolo " + t.nome + ": " + x.conti.length + " conti", h("p", { class: "nota" }, "Questo tavolo è stato aperto due volte (da due dispositivi). Scegli il conto."),
        h("div", { class: "azioni colonna" }, x.conti.map((k) => h("button", { type: "button", onclick: () => foglioConto(t, k, s) }, k.coperti + " coperti, aperto alle " + ora(k.aperto_il) + " da " + (k.aperto_da || "?")))));
    }, () => { if (occupato) foglioTurno(t, daChiamare, s, codaLettori); });
  };
  return [
    // incassi veloci da scrivere, scontrini che mancano, cassa da aprire: sono cose della cassa, non di chi prende le comande
    soloComande() ? null : avvisiVeloci(codaLettori, eventi),
    !soloComande() && fiscale.acceso(ctx.ristorante) ? avvisiFiscali(eventi, giorno, await codaFiscale()) : null,
    // In prova l'apertura non è obbligatoria: la cassa lo ricorda e basta.
    giorno.apertura || soloComande() ? null : h("p", { class: "nota avviso riga-avviso" }, "La cassa di oggi non è stata aperta.", h("button", { type: "button", class: "leggero", onclick: apriCassa }, "Apri la cassa")),
    h("ul", { class: "voci in-riga" },
      h("li", { class: "voce" }, h("span", {}, "Tavoli occupati"), h("strong", {}, s.tavoli.filter((x) => x.conti.length).length + " su " + s.tavoli.length)),
      h("li", { class: "voce" }, h("span", {}, "Coperti in sala"), h("strong", {}, String(s.coperti)))),
    daGuardare.length ? h("p", { class: "da-guardare", role: "status" }, h("strong", {}, "⚠ " + daGuardare.length + (daGuardare.length === 1 ? " tavolo da guardare" : " tavoli da guardare")),
      daGuardare.map((y) => { const z = y.x.tavolo.zona || "Sala";
        return h("button", { type: "button", class: "ritardo-" + y.rit.tipo, onclick: () => { zona = z; disegna(); } }, y.x.tavolo.nome + (z !== zona ? " (" + z + ")" : "") + " · " + y.rit.testo); })) : null,
    legendaSala(),
    // Una sala che NON si sta guardando e ha tavoli aperti lampeggia e dice quanti sono: così un tavolo aperto altrove
    // (per esempio in «Asporto») non resta dimenticato. Il ritardo tiene il lampeggio a tempo quando la sala si ridisegna.
    s.zone.length > 1 ? h("nav", { class: "secondario" }, s.zone.map((z) => {
      const aperti = z === zona ? 0 : s.tavoli.filter((x) => (x.tavolo.zona || "Sala") === z && x.conti.length > 0).length;
      return h("button", Object.assign({ type: "button", class: z === zona ? "qui primario" : aperti ? "lampeggia" : "", onclick: () => { zona = z; disegna(); } },
        aperti ? { style: "animation-delay: -" + (Date.now() % 1000) + "ms", "aria-label": z + ": " + aperti + (aperti === 1 ? " tavolo aperto" : " tavoli aperti") } : {}),
        z, aperti ? h("span", { class: "contatore" }, String(aperti)) : null); })) : null,
    h("div", { class: "griglia-tavoli" }, s.tavoli.filter((x) => (x.tavolo.zona || "Sala") === zona).map(tessera)),
    s.orfani.length ? [h("h3", {}, "Conti aperti su tavoli spenti"), h("div", { class: "griglia-tavoli" }, s.orfani.map((c) =>
      h("button", { type: "button", class: "tavolo occupato", onclick: () => foglioConto(null, c, s) }, h("strong", {}, c.tavolo || "?"), h("span", {}, "👥 " + c.coperti))))] : null,
  ];
}

// Il registro: mesi, dentro i giorni, dentro i tavoli, e dentro un tavolo ciò che è successo, in ordine (vedi registro.js).
// Ciò che è stato cancellato (o regalato) si vede già da fuori, sul mese, sul giorno e sul tavolo, senza aprire niente.
let regMese = null, regSera = null, regTavolo = null, regSolo = false;
function bolliRegistro(x) {
  return [
    x.cancellazioni ? h("span", { class: "bollo rifiutato" }, "✕ " + x.cancellazioni + (x.cancellazioni === 1 ? " cancellazione" : " cancellazioni") + (x.valoreCancellato ? " · " + euro(x.valoreCancellato) : "")) : null,
    x.regali ? h("span", { class: "bollo da_completare" }, "🎁 " + x.regali + (x.regali === 1 ? " omaggio o abbuono" : " omaggi o abbuoni") + (x.valoreRegalato ? " · " + euro(x.valoreRegalato) : "")) : null,
  ];
}
function rigaRegistro(e, nomi) {
  const p = registro.peso(e);
  return h("li", { class: "riga" + (p ? " " + p : "") },
    h("span", { class: "codice" }, ora(e.avvenuto_il)),
    p === "cancellato" ? h("span", { class: "bollo rifiutato" }, "CANCELLATO") : p === "regalato" ? h("span", { class: "bollo da_completare" }, "REGALATO") : null,
    h("strong", {}, regole.descrivi(e)),
    h("span", { class: "nota" }, (e.persona_nome || "?") + (e.autorizza_id ? " · autorizzato da " + (nomi.get(e.autorizza_id) || "?") : "") + (e.dispositivo ? " · " + e.dispositivo : "")));
}
async function vistaRegistro() {
  const [eventi, persone] = await Promise.all([ctx.dati.eventiCassa(), ctx.dati.personale()]);
  const nomi = new Map(persone.map((p) => [p.id, p.nome]));
  const mesi = registro.mesi(registro.sere(eventi));
  const testa = h("div", { class: "testata" }, h("h2", {}, "Registro"),
    h("div", { class: "filtri" },
      h("button", { type: "button", class: regSolo ? "primario" : "", "aria-pressed": regSolo ? "true" : "false", onclick: () => { regSolo = !regSolo; disegna(); } }, regSolo ? "✕ Solo cancellazioni: sì" : "✕ Solo cancellazioni"),
      ctx.dispositivo ? null : h("a", { class: "pulsante", href: "index.html" }, "Magazzino")));
  if (!mesi.length) return [testa, vuoto("Ancora niente.")];
  let iMese = mesi.findIndex((m) => m.mese === regMese);
  if (iMese < 0) { iMese = 0; regMese = mesi[0].mese; }
  const mese = mesi[iMese];
  const sera = regSera ? mese.sere.find((s) => s.sera === regSera) : null;
  if (!sera) { regSera = null; regTavolo = null; }

  // ----- un giorno: i suoi tavoli, e dentro il tavolo aperto la sua storia -----
  if (sera) {
    const tavoli = regSolo ? sera.tavoli.filter((t) => t.cancellazioni) : sera.tavoli;
    const cassa = regSolo ? sera.cassa.filter((e) => registro.peso(e) === "cancellato") : sera.cassa;
    const esito = (t) => t.stato === "incassato" ? "incassato " + (t.totale == null ? "" : euro(t.totale)) : t.stato === "annullato" ? "annullato" : t.stato === "unito" ? "unito al tavolo " + (t.unito_in || "?") : "ancora aperto";
    return [testa,
      h("p", {}, h("button", { type: "button", onclick: () => { regSera = null; regTavolo = null; disegna(); } }, "‹ " + registro.nomeMese(mese.mese))),
      h("h3", {}, registro.nomeSera(sera.sera)),
      h("p", { class: "dose" }, h("span", { class: "bollo" }, sera.tavoli.length + (sera.tavoli.length === 1 ? " tavolo" : " tavoli")), bolliRegistro(sera)),
      tavoli.length ? h("ul", { class: "lista" }, tavoli.map((t) => {
        const aperto = regTavolo === t.id;
        return h("li", {},
          h("button", { type: "button", class: "riga" + (t.cancellazioni ? " cancellato" : t.regali ? " regalato" : ""), "aria-expanded": aperto ? "true" : "false", onclick: () => { regTavolo = aperto ? null : t.id; disegna(); } },
            h("strong", {}, (aperto ? "▾ " : "▸ ") + "Tavolo " + t.tavolo), h("span", { class: "codice" }, ora(t.aperto_il)),
            h("span", {}, esito(t)), h("span", { class: "dose numero" }, bolliRegistro(t))),
          aperto ? h("ul", { class: "lista storia" }, t.eventi.map((e) => rigaRegistro(e, nomi))) : null);
      })) : vuoto(regSolo ? "Nessuna cancellazione sui tavoli di questo giorno." : "Nessun tavolo."),
      cassa.length ? [h("h3", {}, "Cassa"), h("ul", { class: "lista" }, cassa.map((e) => rigaRegistro(e, nomi)))] : null,
    ];
  }

  // ----- un mese: i suoi giorni -----
  const giorni = regSolo ? mese.sere.filter((s) => s.cancellazioni) : mese.sere;
  const vai = (i) => () => { regMese = mesi[i].mese; disegna(); };
  return [testa,
    h("p", { class: "nota" }, "Scegli un giorno, poi un tavolo: dentro c'è tutto ciò che è successo, in ordine. Niente si può modificare o cancellare."),
    h("div", { class: "testata" },
      h("button", { type: "button", disabled: iMese >= mesi.length - 1, onclick: iMese < mesi.length - 1 ? vai(iMese + 1) : null }, "‹ prima"),
      h("h3", {}, registro.nomeMese(mese.mese)),
      h("button", { type: "button", disabled: iMese <= 0, onclick: iMese > 0 ? vai(iMese - 1) : null }, "dopo ›")),
    h("div", { class: "riquadri" },
      h("div", { class: "riquadro" + (mese.cancellazioni ? " rosso" : "") }, h("strong", {}, String(mese.cancellazioni)), h("span", {}, "cancellazioni nel mese" + (mese.valoreCancellato ? " · " + euro(mese.valoreCancellato) : ""))),
      h("div", { class: "riquadro" + (mese.regali ? " giallo" : "") }, h("strong", {}, String(mese.regali)), h("span", {}, "omaggi e abbuoni" + (mese.valoreRegalato ? " · " + euro(mese.valoreRegalato) : "")))),
    giorni.length ? h("ul", { class: "lista" }, giorni.map((s) => h("li", {},
      h("button", { type: "button", class: "riga" + (s.cancellazioni ? " cancellato" : s.regali ? " regalato" : ""), onclick: () => { regSera = s.sera; regTavolo = null; disegna(); } },
        h("strong", {}, registro.nomeSera(s.sera)), h("span", {}, s.tavoli.length + (s.tavoli.length === 1 ? " tavolo" : " tavoli")),
        h("span", { class: "dose numero" }, bolliRegistro(s)))))) : vuoto("Nessuna cancellazione in questo mese."),
  ];
}

let conferma = null;   // { testo, fino }: «✓ Comanda inviata…», in sala sui tablet, per una dozzina di secondi
let disegnando = 0;    // ridisegni in corso
let inStampa = 0;      // fogli ancora in coda
let nonStampate = 0;   // fogli di comande di conti ancora aperti che non sono usciti: si vede in testata, su ogni schermata
async function contaNonStampate(eventi) {
  try {
    const contiAperti = Array.from(regole.conti(eventi).values()).filter((c) => c.stato === "aperto");
    const aperti = new Set(contiAperti.map((c) => c.id));
    const tutta = await ctx.dati.stampe(inStampa > 0);
    const ultimi = stampa.statoStampe(tutta.filter((f) => aperti.has(f.conto_id)));
    // oltre ai fogli andati in errore, contano le comande salvate che in stampa non sono MAI andate (stampa.maiStampate)
    let mai = 0;
    try { const stampanti = await ctx.dati.stampanti(); mai = contiAperti.reduce((n, c) => n + stampa.maiStampate(c, tutta, stampanti).reduce((k, m) => k + m.fogli.length, 0), 0); } catch (e) { mai = 0; }
    nonStampate = ultimi.filter((f) => f.stato === "errore").length + mai;
    inStampa = ultimi.filter((f) => f.stato === "da_stampare").length;
  } catch (e) { nonStampate = 0; inStampa = 0; }
}

async function disegna() {
  if (!ctx || !chi) return;
  const mio = ++giro;
  disegnando += 1;
  try {
    await contaNonStampate(await ctx.dati.eventiCassa());
    if (vista === "registro" && !regole.puo(chi, "registro")) vista = "sala";
    let corpo;
    if (vista === "conto") {
      const [tavoli, eventi] = await Promise.all([ctx.dati.tavoli(), ctx.dati.eventiCassa()]);
      const s = regole.sala(tavoli, eventi);
      const c = regole.conti(eventi).get(contoAperto);
      let codaLettori = [];
      try { codaLettori = await ctx.dati.pagamenti(); } catch (e) { codaLettori = []; }
      if (!c || c.stato !== "aperto") { vista = "sala"; contoAperto = null; }
      else corpo = await vistaConto({ ctx: ctx, chi: chi, conto: c,
        // Tornando in sala da un tavolo su cui non si è ordinato niente (e senza una comanda scritta a metà), il tavolo
        // si libera da solo: vedi regole.contoVuoto. Se la riga non si salva il tavolo resta aperto, come prima.
        torna: () => { vista = "sala"; contoAperto = null;
          let vuoto = false; try { vuoto = regole.contoVuoto(c) && !leggiBozza(c.id).length; } catch (e) { vuoto = false; }
          if (!vuoto) return disegna();
          return scrivi(regole.evento("conto_annullato", c.id, regole.datiLiberaVuoto(c), chi)); },
        // Sui tablet delle comande, inviata la comanda si torna alla sala con la conferma scritta: così si è sicuri
        // che è partita, e il tavolo non resta aperto sotto le dita (deciso dal titolare il 29/12/2026).
        dopoInvio: soloComande() ? (dati) => { const pezzi = (dati.righe || []).reduce((n, r) => n + (Number(r.qta) || 0), 0);
          vista = "sala"; contoAperto = null;
          conferma = { testo: "✓ Comanda inviata · tavolo " + c.tavolo + " · " + pezzi + (pezzi === 1 ? " piatto" : " piatti"), fino: Date.now() + 12000 }; } : null,
        azioniTavolo: () => foglioConto(null, c, s), incassa: soloComande() ? null : () => foglioIncasso(c), tastoTurno: () => tastoTurno(c), azioniConto: () => azioniConto(c, codaLettori), totale: cifre(c).totale, foglio: foglio, chiudiFoglio: chiudiFoglio, conPermesso: conPermesso, scrivi: scrivi, ridisegna: disegna });
    }
    if (!corpo) corpo = vista === "registro" ? await vistaRegistro() : await vistaSala();
    if (mio !== giro || !chi) return;
    ultimoRinfresco = Date.now();
    const fatta = conferma && Date.now() < conferma.fino && vista === "sala" ? conferma.testo : "";
    if (conferma && !fatta) conferma = null;
    mostra(h("div", { class: "pos-pagina" }, testata(), fatta ? h("p", { class: "conferma-invio", role: "status" }, fatta) : null, avviso ? h("p", { class: "errore", role: "alert" }, avviso) : null, h("main", {}, corpo)));
  } catch (e) { guasto(e); } finally { disegnando -= 1; }
}

if ("serviceWorker" in navigator) { try { navigator.serviceWorker.register("sw.js").catch(() => { /* si lavora lo stesso */ }); } catch (e) { /* si lavora lo stesso */ } }
// Il tastierino dei numeri a schermo (vedi tastierino.js): sul PC della cassa Windows non apre la sua tastiera da solo.
try { tastiNumeri.accendi(window); } catch (e) { /* senza tastierino la cassa lavora lo stesso, con la tastiera del dispositivo */ }
parti();
