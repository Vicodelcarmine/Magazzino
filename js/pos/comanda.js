// Il conto di un tavolo: si scelgono i piatti, si compone la comanda e la si invia.
// Finché non è inviata la comanda è una BOZZA che vive su questo dispositivo: si può cambiare liberamente,
// nel registro non c'è ancora niente. Inviata, è una riga del registro e ogni riga tolta dopo resta scritta.
import { h, vuoto } from "../dom.js";
import { euro, nuovoId } from "../numeri.js";
import { filtra } from "../cerca.js";
import * as reparti from "./reparti.js";
import { righeAperte } from "../convalida.js";
import { aggiuntePer, baseDelPiatto } from "../varianti.js";
import * as regole from "./regole.js";
import * as stampa from "./stampa.js";
import * as vendite from "./vendite.js";
import * as motore from "../motore.js";
import * as giorno from "./giorno.js";

const vero = (x) => x === true || x === 1;
const chiaveBozza = (contoId) => "pos.bozza." + contoId;
const chiaveQuando = (contoId) => "pos.bozza-il." + contoId;   // l'ultimo ritocco alla bozza: serve alla sala per dire «non inviata da N min»
export function leggiBozza(contoId) {
  try { const v = JSON.parse(localStorage.getItem(chiaveBozza(contoId)) || "[]"); return Array.isArray(v) ? v : []; } catch (e) { return []; }
}
export function salvaBozza(contoId, righe) {
  try {
    if (righe && righe.length) { localStorage.setItem(chiaveBozza(contoId), JSON.stringify(righe)); localStorage.setItem(chiaveQuando(contoId), String(Date.now())); }
    else { localStorage.removeItem(chiaveBozza(contoId)); localStorage.removeItem(chiaveQuando(contoId)); }
  } catch (e) { /* la bozza resta solo a schermo */ }
}

// Ciò che su questo dispositivo è scritto per quel conto e non è stato inviato: quanti pezzi e da quando è fermo.
// null = niente. Una bozza di prima di questa versione non ha l'orario: parte da adesso.
export function bozzaFerma(contoId) {
  const pezzi = leggiBozza(contoId).reduce((n, r) => n + (Number(r.qta) || 0), 0);
  if (!pezzi) return null;
  let dal = Number(localStorage.getItem(chiaveQuando(contoId)));
  if (!(dal > 0)) { dal = Date.now(); try { localStorage.setItem(chiaveQuando(contoId), String(dal)); } catch (e) { /* pazienza */ } }
  return { pezzi: pezzi, dal: dal };
}

// La categoria e la ricerca restano quelle scelte mentre si passa da un tavolo all'altro.
let categoriaScelta = null;
// L'elenco dei piatti già inviati sta chiuso in una tendina: chi l'ha aperta la ritrova aperta finché non la richiude.
let inviateAperte = false;
// L'ultimo conto «a quali piatti manca un ingrediente» (vedi vistaConto).
let memoMerce = { ristorante: null, eventi: -1, quando: 0, mappa: new Map() };

const ora = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString("it-IT", { hour: "2-digit", minute: "2-digit" }); };

// env: { ctx, chi, conto, torna(), azioniTavolo(), foglio(), chiudiFoglio(), conPermesso(), scrivi(evento) → vero se salvato }
export async function vistaConto(env) {
  const { ctx, chi, conto: c } = env;
  const piatti = (await ctx.dati.piatti()).filter((p) => p.stato !== "archiviato");
  // In cassa i piatti si scelgono per reparto di cassa (vedi reparti.js): se un piatto non ne ha uno, vale la sua categoria.
  const veri = piatti.filter((p) => !vero(p.aggiunta) && reparti.inCassa(p));
  // Il menu del giorno (vedi giorno.js): solo nei giorni e nell'orario in cui è acceso. I suoi piatti stanno in un
  // reparto loro, in cima, divisi come nel menu, E anche nel reparto giusto (Primi, Secondi…) con un colore loro.
  // Se il menu non si legge, semplicemente non ci sono: la cassa lavora coi piatti di sempre.
  let delGiorno = [];
  try {
    const g = await giorno.leggiGiorno(ctx.ristorante.menu_indirizzo, null, null, (nome) => ctx.dati.menuPubblicato(nome));
    if (giorno.acceso(g, new Date())) delGiorno = giorno.piattiDelGiorno(g, Array.from(new Set(veri.map((p) => p.categoria))));
  } catch (e) { delGiorno = []; }
  const vendibili = veri.concat(delGiorno);
  const stessoNome = (n) => String(n || "").toLowerCase().replace(/\s+/g, " ").trim();
  const doppioni = new Set(delGiorno.filter((g) => veri.some((p) => reparti.repartoDi(p) === reparti.repartoDi(g) && stessoNome(p.nome) === stessoNome(g.nome))).map((g) => g.id));
  const perCodice = new Map(piatti.concat(delGiorno).map((p) => [p.id, p]));
  // L'ordine di serie, poi quello scelto dal titolare (se l'ha scelto): vedi reparti.ordineScelto.
  const diSerie = (delGiorno.length ? [giorno.REPARTO] : []).concat(reparti.elenco(vendibili));
  let ordineReparti = null;
  try { ordineReparti = reparti.ordineScelto(await ctx.dati.eventiCassa()); } catch (e) { ordineReparti = null; }
  const categorie = reparti.nellOrdineScelto(diSerie, ordineReparti);
  if (categoriaScelta == null || categorie.indexOf(categoriaScelta) < 0) categoriaScelta = categorie[0] || null;
  const babyPrezzo = ctx.ristorante.baby_prezzo;
  // A quali piatti manca un ingrediente, secondo il magazzino. È un avviso (il piatto diventa rosso), non un divieto:
  // si può ordinare lo stesso. Se il conto non riesce (per esempio manca qualche dato), semplicemente niente rosso.
  // Il conto del magazzino si rifà al più ogni mezzo minuto e dopo ogni comanda inviata: il conto del tavolo deve restare svelto.
  let senzaMerce = new Map(), diPesce = new Set();
  try {
    const eventiVisti = (await ctx.dati.eventiCassa()).length;
    if (memoMerce.ristorante !== ctx.ristorante.id || memoMerce.eventi !== eventiVisti || Date.now() - memoMerce.quando > 30000) {
      const conto = motore.prepara(await ctx.dati.perLaCassa(ctx.ristorante));
      memoMerce = { ristorante: ctx.ristorante.id, eventi: eventiVisti, quando: Date.now(),
        // anche per le aggiunte: se la bufala è finita, lo deve dire anche il riquadro «Bufala» fra le aggiunte
        mappa: vendite.piattiSenzaMerce(conto, veri.concat(piatti.filter((p) => vero(p.aggiunta)))),
        pesce: vendite.piattiDiPesce(conto, veri) };
    }
    senzaMerce = memoMerce.mappa; diPesce = memoMerce.pesce || new Set();
  } catch (e) { senzaMerce = new Map(); diPesce = new Set(); }
  let bozza = leggiBozza(c.id);
  let cerca = "";
  // Per ogni piatto, com'è fatta l'ultima porzione messa nella comanda: è quella che apre il tocco lungo.
  const ultima = new Map();

  const zonaBozza = h("div", {});
  // Sul telefono la comanda sta dietro una barra fissa in basso: qui c'è scritto quanti piatti e quanto.
  const barra = h("button", { type: "button", class: "barra-comanda", "aria-expanded": "false" });
  const zonaPiatti = h("div", { class: "griglia-piatti" });
  const zonaCategorie = h("nav", { class: "secondario categorie" });
  const errore = h("p", { class: "errore", role: "alert" });

  // Dopo ogni cambio si ridisegnano anche i piatti: quelli già nella comanda si accendono di arancione col loro numero.
  function cambiaBozza(nuova) { bozza = nuova.filter((r) => r.qta > 0); salvaBozza(c.id, bozza); disegnaBozza(); disegnaPiatti(); }

  // Ciò che si può fare a una riga: cosa togliere (gli ingredienti della distinta), se può essere baby, le aggiunte.
  async function possibilita(piatto) {
    // Un piatto del menu del giorno non è nel magazzino: niente ricetta, quindi niente da togliere e niente baby.
    // Restano la portata, la nota e le aggiunte della sua categoria.
    if (piatto.del_giorno === true) return { ingredienti: [], togliibili: [], baby: false, aggiunte: aggiuntePer(piatto, piatti), gruppi: new Map() };
    const [righe, articoli, righePrep] = await Promise.all([ctx.dati.righeDi({ piatto_id: piatto.id }), ctx.dati.articoli(), ctx.dati.righePreparazioni()]);
    const perId = new Map(articoli.map((a) => [a.id, a]));
    const ingredienti = righeAperte(righe).map((r) => perId.get(r.articolo_id)).filter(Boolean);
    // La base (l'impasto e ciò di cui è fatto: farina, sale, olio) non si può togliere: non si mostra.
    const base = baseDelPiatto(articoli, righePrep);
    // Di ogni aggiunta serve sapere di che gruppo è (latticini, carne, verdure, altro): lo dice il suo nome o,
    // se non basta, la categoria in magazzino dell'ingrediente di cui è fatta.
    const aggiunte = aggiuntePer(piatto, piatti), gruppi = new Map();
    if (aggiunte.length) {
      let tutte = [];
      try { tutte = await ctx.dati.righeRicette(); } catch (e) { tutte = []; }
      const suo = new Map();
      tutte.forEach((r) => { if (r.articolo_id && !suo.has(r.piatto_id)) suo.set(r.piatto_id, perId.get(r.articolo_id)); });
      aggiunte.forEach((a) => gruppi.set(a.id, reparti.gruppoAggiunta(a.nome, (suo.get(a.id) || {}).categoria)));
    }
    return { ingredienti: ingredienti, togliibili: ingredienti.filter((a) => !base.has(a.id)),
      baby: ingredienti.some((a) => vero(a.baby_intero)), aggiunte: aggiunte, gruppi: gruppi };
  }

  // daPiatto = vero quando si arriva dal tocco lungo sul riquadro del piatto: la riga è una porzione NUOVA che nella
  // comanda non c'è ancora; ci entra solo con «Fatto» (chiudendo il foglio non succede niente).
  async function modificaRiga(riga, daPiatto) {
    const piatto = perCodice.get(riga.piatto_id);
    if (!piatto) return;
    let p;
    try { p = await possibilita(piatto); } catch (e) { p = { ingredienti: [], togliibili: [], baby: false, aggiunte: [], gruppi: new Map() }; }
    const suoi = p.togliibili;
    const piu = riga.qta > 1;
    // Con più porzioni uguali si lavora UNA porzione alla volta (la bufala solo su una, una alla seconda portata…):
    // quella porzione si stacca dalle altre e diventa una riga sua. «Tutte» resta a un tocco.
    const st = { tutte: !piu, uscita: riga.uscita || 1, baby: riga.baby === true, etti: Number(riga.etti) || 0, senza: new Set((riga.senza || []).map((x) => x.id)),
      aggiunte: new Set((riga.aggiunte || []).map((a) => a.piatto_id)) };
    const corpo = h("div", {});
    const nota = h("input", { type: "text", value: riga.nota || "", placeholder: "Nota per la cucina (ben cotta, tagliata in 8…)", "aria-label": "Nota", maxlength: "80" });
    const quante = () => (st.tutte ? riga.qta : 1);
    const nuova = () => regole.rigaDaPiatto(piatto, { qta: quante(), uscita: st.uscita, baby: st.baby && p.baby, babyPrezzo: babyPrezzo, nota: nota.value, etti: st.etti,
      senza: suoi.filter((a) => st.senza.has(a.id)), aggiunte: p.aggiunte.filter((a) => st.aggiunte.has(a.id)) });
    const resto = () => (st.tutte ? bozza.filter((x) => x !== riga) : regole.staccaUna(bozza, riga));
    const spia = (acceso, testo, alTocco, classe) => h("button", { type: "button", class: "spia" + (classe ? " " + classe : "") + (acceso ? " accesa" : ""), "aria-pressed": acceso ? "true" : "false", onclick: alTocco }, testo);
    // Dopo aver toccato un ingrediente trovato cercando, la ricerca si svuota: si rivede tutto, con la scelta accesa.
    const gira = (insieme, id) => { if (insieme.has(id)) insieme.delete(id); else insieme.add(id); cercaIngr = ""; campoIngr.value = ""; ridisegna(); };
    // Con tanti ingredienti si cerca scrivendo: restano quelli che cominciano così, più ciò che è già stato toccato.
    let cercaIngr = "";
    const campoIngr = h("input", { type: "search", placeholder: "Cerca un ingrediente", "aria-label": "Cerca un ingrediente", autocomplete: "off" });
    const zonaIngr = h("div", {});
    function disegnaIngredienti() {
      const trovati = cercaIngr ? new Set(filtra(suoi.concat(p.aggiunte), cercaIngr, "").map((a) => a.id)) : null;
      const si = (a, toccato) => !trovati || trovati.has(a.id) || toccato;
      const tolti = suoi.filter((a) => si(a, st.senza.has(a.id))), messi = p.aggiunte.filter((a) => si(a, st.aggiunte.has(a.id)));
      // Sopra, ciò che c'è nel piatto (arancione: un tocco lo toglie). Sotto, le aggiunte: riquadri tutti uguali,
      // divisi in gruppi col loro colore, in ordine alfabetico, senza prezzo (il totale della riga è in alto).
      const gruppi = reparti.aggiunteInGruppi(messi, (a) => (p.gruppi && p.gruppi.get(a.id)) || "altro");
      zonaIngr.replaceChildren(...[
        tolti.length ? h("div", { class: "dose ingredienti" }, tolti.map((a) => spia(!st.senza.has(a.id), (st.senza.has(a.id) ? "SENZA " : "") + a.nome, () => gira(st.senza, a.id), "ingrediente" + (st.senza.has(a.id) ? " tolto" : "")))) : null,
        ...gruppi.map((g) => h("div", { class: "gruppo-aggiunte gruppo-" + g.id },
          h("p", { class: "titolo-gruppo" }, h("span", { "aria-hidden": "true" }, g.icona + " "), g.nome),
          // Un'aggiunta che secondo il magazzino è finita è rossa, come i piatti: è un avviso, si può mettere lo stesso.
          h("div", { class: "griglia-aggiunte" }, g.voci.map((a) => { const messa = st.aggiunte.has(a.id), finita = senzaMerce.has(a.id);
            return h("button", { type: "button", class: "tasto-aggiunta" + (messa ? " messa" : "") + (finita ? " manca" : ""), "aria-pressed": messa ? "true" : "false",
              "aria-label": a.nome + (finita ? ", secondo il magazzino è finita" : ""), onclick: () => gira(st.aggiunte, a.id) },
              h("span", {}, (messa ? "✓ " : "") + reparti.nomeCassa(a)), finita ? h("span", { class: "manca-cosa" }, "manca") : null); })))),
        tolti.length || messi.length ? null : h("span", { class: "nota" }, "Nessun ingrediente così.")].filter(Boolean));
    }
    campoIngr.addEventListener("input", () => { cercaIngr = campoIngr.value.trim(); disegnaIngredienti(); });
    function ridisegna() {
      const r = nuova();
      disegnaIngredienti();
      corpo.replaceChildren(h("div", {},
        // «Fatto» sta in cima e resta fermo mentre si scorre: con tante aggiunte non serve arrivare in fondo.
        h("div", { class: "barra-fatto" }, h("span", { class: "numero" }, euro(regole.totaleRiga(r))),
          h("button", { type: "button", class: "primario", onclick: () => { const r2 = nuova(), altre = resto(); env.chiudiFoglio(); ultima.set(r2.piatto_id, regole.chiaveRiga(r2)); cambiaBozza(regole.aggiungiAllaBozza(altre, r2)); } }, "✓ Fatto")),
        piu ? [h("div", { class: "dose" }, spia(!st.tutte, "Solo una", () => { st.tutte = false; ridisegna(); }), spia(st.tutte, "Tutte e " + riga.qta, () => { st.tutte = true; ridisegna(); })),
          h("p", { class: "nota" }, st.tutte ? "Le modifiche valgono per tutte e " + riga.qta + "." : "Le modifiche valgono per una sola; " + (riga.qta === 2 ? "l'altra resta com'è." : "le altre " + (riga.qta - 1) + " restano come sono."))]
          : null,
        // A peso: il peso si corregge qui di un etto alla volta (la bilancia dice sempre qualcosa di diverso).
        st.etti > 0 ? [h("h4", {}, "Peso"), h("div", { class: "dose" },
          h("button", { type: "button", class: "tasto-cifra piccolo", "aria-label": "Un etto in meno", onclick: () => { if (st.etti > 1) { st.etti -= 1; ridisegna(); } } }, "−"),
          h("strong", { class: "quanti" }, regole.pesoInParole(st.etti)),
          h("button", { type: "button", class: "tasto-cifra piccolo", "aria-label": "Un etto in più", onclick: () => { if (st.etti < regole.ETTI_MASSIMI) { st.etti += 1; ridisegna(); } } }, "+"),
          h("span", { class: "nota" }, euro(Number(piatto.prezzo_listino) || 0) + " all'etto"))] : null,
        h("h4", {}, "Portata"),
        h("div", { class: "dose" }, regole.PORTATE.map((n) => spia(st.uscita === n, n + "ª", () => { st.uscita = n; ridisegna(); }, "turno-" + n))),
        p.baby ? [h("h4", {}, "Porzione"), h("div", { class: "dose" }, spia(!st.baby, "Intera", () => { st.baby = false; ridisegna(); }), spia(st.baby, "Baby", () => { st.baby = true; ridisegna(); }))] : null,
        // Una lista sola: prima ciò che c'è nel piatto (arancione: un tocco lo toglie), poi ciò che si può aggiungere.
        suoi.length || p.aggiunte.length ? [h("h4", {}, "Ingredienti"),
          suoi.length ? h("p", { class: "nota" }, "In arancione ciò che c'è nel piatto: tocca per toglierlo." + (p.aggiunte.length ? " Sotto, ciò che si può aggiungere." : "")) : null,
          suoi.length + p.aggiunte.length > 8 ? campoIngr : null,
          zonaIngr] : null,
        h("h4", {}, "Nota"), nota,
        h("div", { class: "azioni" },
          daPiatto ? h("button", { type: "button", onclick: () => env.chiudiFoglio() }, "Annulla")
            : h("button", { type: "button", class: "pericolo", onclick: () => { const altre = resto(); env.chiudiFoglio(); cambiaBozza(altre); } }, piu && !st.tutte ? "Togline una" : "Togli la riga"))));
    }
    ridisegna();
    const velo = env.foglio(riga.nome + (piu ? " × " + riga.qta : ""), corpo);
    // Con tante aggiunte la finestra su tablet si allarga (sul telefono resta com'è).
    const carta = velo && velo.querySelector ? velo.querySelector(".foglio") : null;
    if (carta && suoi.length + p.aggiunte.length > 8) carta.classList.add("largo");
  }

  async function invia(tasto) {
    errore.textContent = "";
    tasto.disabled = true;
    let dati;
    try { dati = regole.datiComanda(c, bozza, nuovoId); } catch (e) { errore.textContent = e.message; tasto.disabled = false; return; }
    const mandate = bozza;
    // La bozza si svuota PRIMA di scrivere e si rimette se la scrittura fallisce: due tocchi veloci non mandano due comande.
    bozza = []; salvaBozza(c.id, []);
    // La comanda ha un'identità sua: i fogli di stampa la portano scritta, così si sa se è uscita in ogni reparto.
    const idComanda = nuovoId(), adesso = new Date().toISOString();
    const ev = Object.assign(regole.evento("comanda_inviata", c.id, dati, chi, null, adesso), { id: idComanda });
    const ok = await env.scrivi(ev, async () => {
      // La comanda è scritta. Sui tablet si torna subito alla sala (lo decide chi ci ha aperti, vedi dopoInvio in
      // pos/avvio.js): si fa PRIMA di stampare, così ci si torna anche se una stampante dà errore, e l'errore si legge lì.
      if (typeof env.dopoInvio === "function") env.dopoInvio(dati);
      const stampanti = await ctx.dati.stampanti();
      if (!stampanti.some((s) => s.attiva !== false && s.attiva !== 0)) return;   // nessuna stampante preparata: la comanda resta solo a schermo
      const f = stampa.fogliComanda(dati, c, chi, adesso, stampanti);
      await ctx.dati.accodaStampe(f.fogli.map((x) => stampa.inCoda(x, c.id, idComanda)));
      if (f.senza.length) throw new Error("Comanda inviata, ma queste righe non hanno una stampante: " + f.senza.map((r) => r.nome).join(", ") + ".");
    });
    if (!ok) { salvaBozza(c.id, mandate); }
  }

  function disegnaBozza() {
    const totale = bozza.reduce((s, r) => s + regole.totaleRiga(r), 0);
    const pezzi = bozza.reduce((s, r) => s + r.qta, 0);
    const tasto = h("button", { type: "button", class: "primario grande", onclick: (ev) => invia(ev.currentTarget) }, "Invia la comanda (" + pezzi + ")");
    const sposta = (r, n) => cambiaBozza(regole.aggiungiAllaBozza(bozza.filter((x) => x !== r), Object.assign({}, r, { uscita: n })));
    // Una riga = un rettangolo solo, su due file strette: sopra il nome (si tocca per cambiarla) e il prezzo,
    // sotto quanti sono e in che portata escono.
    const riga = (r) => h("li", { class: "riga-comanda compatta" },
      h("button", { type: "button", class: "nome-riga", "aria-label": r.nome + ": cambia", onclick: () => modificaRiga(r) },
        h("strong", {}, r.nome), regole.variantiInParole(r) ? h("span", { class: "varianti" }, regole.variantiInParole(r)) : null),
      h("span", { class: "quante" },
        h("button", { type: "button", class: "tasto-cifra piccolo", "aria-label": "Uno in meno", onclick: () => cambiaBozza(regole.staccaUna(bozza, r)) }, "−"),
        h("strong", { class: "quanti" }, String(r.qta)),
        h("button", { type: "button", class: "tasto-cifra piccolo", "aria-label": "Uno in più", onclick: () => cambiaBozza(bozza.map((x) => (x === r ? Object.assign({}, x, { qta: x.qta + 1 }) : x))) }, "+")),
      // In quale portata esce: un tocco sposta tutta la riga. Per spostarne una sola si tocca il nome.
      h("span", { class: "portate", role: "group", "aria-label": "Portata" }, regole.PORTATE.map((n) =>
        h("button", { type: "button", class: "spia mini turno-" + n + ((r.uscita || 1) === n ? " accesa" : ""), "aria-pressed": (r.uscita || 1) === n ? "true" : "false", onclick: () => sposta(r, n) }, n + "ª"))),
      h("span", { class: "numero" }, euro(regole.totaleRiga(r))));
    zonaBozza.replaceChildren(bozza.length ? h("div", { class: "bozza" },
      h("h3", {}, "Da inviare", h("span", { class: "numero" }, euro(totale))),
      regole.perPortata(bozza).map((g) => [h("h4", { class: "portata turno-" + g.portata }, g.nome), h("ul", { class: "lista" }, g.righe.map(riga))]),
      errore, tasto) : h("p", { class: "nota" }, "Tocca i piatti per comporre la comanda. Tieni premuto un piatto per aggiunte e modifiche (se l'hai già toccato, cambia quello: non ne aggiunge un altro)."));
    barra.replaceChildren(
      h("strong", {}, pezzi ? "Da inviare: " + pezzi + (pezzi === 1 ? " piatto" : " piatti") : "Conto del tavolo"),
      h("span", { class: "numero" }, euro(pezzi ? totale : (env.totale != null ? env.totale : c.totale))),
      h("span", { class: "freccia", "aria-hidden": "true" }, "▴"));
    barra.classList.toggle("piena", pezzi > 0);
  }

  // Un piatto venduto a peso (regole.aPeso: «Fiorentina all'etto»): toccandolo si sceglie quanto pesa, in etti.
  // Un tocco sul peso lo mette nella comanda: una riga sola, «Fiorentina 1,3 kg», col prezzo già fatto.
  function foglioPeso(p) {
    const etto = Number(p.prezzo_listino) || 0;
    const metti = (etti) => {
      const n = Math.round(Number(String(etti).replace(",", ".")) || 0);
      if (!(n > 0) || n > regole.ETTI_MASSIMI) { sbaglio.textContent = "Scrivi il peso in etti, da 1 a " + regole.ETTI_MASSIMI + " (1,3 kg = 13 etti)."; return; }
      const r = regole.rigaDaPiatto(p, { etti: n, babyPrezzo: babyPrezzo });
      env.chiudiFoglio(); ultima.set(p.id, regole.chiaveRiga(r)); cambiaBozza(regole.aggiungiAllaBozza(bozza, r));
    };
    const sbaglio = h("p", { class: "errore", role: "alert" });
    const altro = h("input", { type: "text", inputmode: "numeric", placeholder: "altro peso, in etti", "aria-label": "Altro peso in etti", autocomplete: "off" });
    altro.addEventListener("keydown", (ev) => { if (ev.key === "Enter") metti(altro.value); });
    env.foglio(regole.senzaSegnoPeso(reparti.nomeCassa(p)) + " — quanto pesa?",
      h("p", { class: "nota" }, etto > 0 ? euro(etto) + " all'etto. Tocca il peso: entra nella comanda col prezzo già fatto." : "ATTENZIONE: questo piatto non ha ancora il prezzo all'etto (lo scrive il titolare nella scheda del piatto)."),
      h("div", { class: "griglia-peso" }, Array.from({ length: 18 }, (_, i) => i + 8).map((n) =>
        h("button", { type: "button", class: "tasto-peso", onclick: () => metti(n) }, h("strong", {}, regole.pesoInParole(n)), h("span", { class: "nota" }, euro(etto * n))))),
      h("div", { class: "dose" }, altro, h("button", { type: "button", class: "primario", onclick: () => metti(altro.value) }, "Metti")),
      sbaglio);
  }

  // Tocco lungo sul riquadro di un piatto (o tasto destro): si apre subito il foglio di aggiunte, ingredienti da
  // togliere, portata e nota, senza passare dalla comanda «Da inviare». Se il piatto è già nella comanda NON se ne
  // aggiunge un altro: si modifica l'ultima porzione messa (il cliente chiede l'aggiunta qualche secondo dopo che
  // la pizza è già stata toccata); se ce n'è più d'una, una sola: l'ultima. Se non c'è ancora, è una porzione
  // nuova, che entra con «Fatto». Il tocco breve resta quello di sempre (ne aggiunge uno liscio). Se il dito si sposta (si sta scorrendo la lista o cambiando reparto)
  // il tocco lungo non parte; il tocco che segue un tocco lungo non conta.
  function conToccoLungo(nodo, breve, lungo) {
    let timer = null, fatto = false, da = null;
    const via = () => { clearTimeout(timer); timer = null; };
    nodo.addEventListener("pointerdown", (ev) => {
      fatto = false; via();
      if (ev.target && ev.target.closest && ev.target.closest(".quanti")) return;   // il bollino «togline uno» resta com'è
      da = { x: ev.clientX, y: ev.clientY };
      timer = setTimeout(() => { fatto = true; timer = null; lungo(); }, 500);
    });
    nodo.addEventListener("pointermove", (ev) => { if (timer && da && Math.abs(ev.clientX - da.x) + Math.abs(ev.clientY - da.y) > 12) via(); });
    ["pointerup", "pointerleave", "pointercancel"].forEach((e) => nodo.addEventListener(e, via));
    nodo.addEventListener("contextmenu", (ev) => { ev.preventDefault(); if (!fatto) { via(); fatto = true; lungo(); } });
    nodo.addEventListener("click", (ev) => { if (fatto) { fatto = false; ev.preventDefault(); return; } breve(); });
    return nodo;
  }

  function disegnaPiatti() {
    const nelGiorno = !cerca && categoriaScelta === giorno.REPARTO;
    // Accanto ai piatti di sempre un piatto del giorno con lo STESSO nome di uno fisso («Patate al forno») non si
    // ripete: lì resta quello fisso, e quello del giorno, col suo prezzo, si batte dal reparto «Menu del giorno».
    const lista = cerca ? filtra(vendibili, cerca, "").slice(0, 40) : nelGiorno ? delGiorno
      : reparti.inOrdine(vendibili.filter((p) => reparti.repartoDi(p) === categoriaScelta && !(p.del_giorno === true && doppioni.has(p.id))), categoriaScelta);
    // Quanti ce ne sono già nella comanda da inviare, per piatto: sul telefono la comanda è nascosta dietro la barra,
    // quindi è il tasto stesso a dire «preso» (pieno, arancione) e quanti.
    const presi = new Map();
    bozza.forEach((r) => presi.set(r.piatto_id, (presi.get(r.piatto_id) || 0) + r.qta));
    const tasto = (p) => {
      const mancano = senzaMerce.get(p.id), sp = reparti.spina(p), quanti = presi.get(p.id) || 0;
      // Nel reparto dei vini le bottiglie hanno il colore del vino: paglierino i bianchi, bordeaux i rossi.
      const vn = !cerca && reparti.repartoDiVini(categoriaScelta) ? reparti.vino(p) : null;
      // Nel reparto delle birre anche le bottiglie prendono il colore del loro tipo (più leggero di quello delle spine).
      const br = !cerca && !sp && reparti.repartoDiBirre(categoriaScelta) ? reparti.birra(p) : null;
      // Fuori da birre e vini: azzurro i piatti di pesce (dalla ricetta), stellina e bordo viola le specialità del menu.
      // Nel reparto «Caffè e amari» due colori: marrone la caffetteria, verde bottiglia amari e liquori.
      const dp = !cerca && reparti.repartoDiCaffe(categoriaScelta) ? reparti.dopoPasto(p) : null;
      // Nelle «Bevande»: azzurro chiaro l'acqua naturale, blu pieno la gassata, verde lime bibite e lattine, viola i
      // calici; il vino sfuso ha i colori del vino (paglierino il bianco, bordeaux il rosso).
      const bv = !cerca && reparti.repartoDiBevande(categoriaScelta) ? reparti.bevanda(p) : null;
      const sfuso = bv === "vino" ? reparti.vino(p) : null;
      const colorato = vn || br || sp || dp || bv, pesce = !colorato && diPesce.has(p.id), stella = !colorato && vero(p.speciale);
      const oggi = p.del_giorno === true;   // del menu del giorno: verde, ovunque compaia
      const pesato = regole.aPeso(p);       // a peso: il tocco chiede gli etti
      return conToccoLungo(h("button", { type: "button", class: "piatto-tasto" + (oggi ? " del-giorno" : "") + (pesce ? " pesce" : "") + (stella ? " speciale" : "") + (vn ? " vino-" + vn : "") + (dp ? " dopo-" + dp : "") + (sfuso ? " vino-" + sfuso : bv ? " bere-" + bv : "") + (br ? " bottiglia spina-" + br : "") + (sp ? " spina spina-" + sp.tipo + " misura-" + sp.misura : "") + (mancano ? " manca" : "") + (quanti ? " preso" : ""),
        "aria-label": p.nome + (oggi ? ", menu del giorno" : "") + (quanti ? ", " + quanti + " nella comanda" : "") },
        // Il bollino dice quanti ce ne sono ed è anche il tasto per toglierne uno (chi cambia idea non deve andare
        // nella comanda): il resto del riquadro continua ad aggiungere. Sta dentro il nome, a destra, e il testo gli
        // gira intorno: così il nome non si stringe più del necessario.
        h("strong", {}, quanti ? h("span", { class: "quanti", role: "button", tabindex: "0", "aria-label": "Togline uno: ora " + quanti,
          onclick: (ev) => { ev.stopPropagation(); ev.preventDefault(); cambiaBozza(regole.togliUnaDelPiatto(bozza, p.id)); } },
          h("span", { class: "meno", "aria-hidden": "true" }, "−"), "×" + quanti) : null,
          stella ? h("span", { class: "stella", "aria-label": "specialità" }, "★ ") : null, reparti.nomeCassa(p)),
        // Il prezzo nel riquadro non c'è più (si vede nella comanda): resta solo l'avviso se manca del tutto.
        p.prezzo_listino != null ? (pesato ? h("span", { class: "nota" }, "⚖ " + euro(Number(p.prezzo_listino) || 0) + "/etto") : null) : h("span", { class: "nota" }, "senza prezzo"),
        mancano ? h("span", { class: "manca-cosa" }, "manca: " + mancano.slice(0, 2).join(", ") + (mancano.length > 2 ? "…" : "")) : null),
        () => { if (pesato) return foglioPeso(p); const r = regole.rigaDaPiatto(p, { babyPrezzo: babyPrezzo }); ultima.set(p.id, regole.chiaveRiga(r)); cambiaBozza(regole.aggiungiAllaBozza(bozza, r)); },
        () => { const gia = regole.rigaDaModificare(bozza, p.id, ultima.get(p.id));
          if (gia) modificaRiga(gia); else if (pesato) foglioPeso(p); else modificaRiga(regole.rigaDaPiatto(p, { babyPrezzo: babyPrezzo }), true); });
    };
    // Le spine stanno in cima, a coppie: ogni tipo su una riga sua, la piccola a sinistra e la media a destra,
    // su ogni schermo. Se a un tipo manca una misura, il suo posto resta vuoto: le colonne non si sfalsano.
    const coppie = cerca ? [] : reparti.righeSpine(lista);
    const inCoppia = new Set(coppie.reduce((tutti, r) => tutti.concat(r.filter(Boolean)), []));
    // Il reparto «Menu del giorno»: un elenco solo, nell'ordine del menu, con il titolo di ogni sezione.
    if (nelGiorno) zonaPiatti.replaceChildren(...giorno.inSezioni(lista).reduce((tutti, s) =>
      tutti.concat([h("p", { class: "separa-giorno" }, s.nome)], s.piatti.map(tasto)), []));
    else zonaPiatti.replaceChildren(...(lista.length ? [
      coppie.length ? h("div", { class: "spine-coppie" }, coppie.map((r) => r.map((p) => (p ? tasto(p) : h("span", { "aria-hidden": "true" }))))) : null,
      // Il resto in due blocchi staccati: prima i piatti di terra, poi quelli di pesce sotto la loro riga. Dentro ogni
      // blocco l'ordine resta per nome; le specialità stanno nel blocco a cui appartengono, con la loro stellina.
      ...(() => {
        const altri = lista.filter((p) => !inCoppia.has(p));
        const vale = !cerca && !reparti.repartoDiVini(categoriaScelta) && !reparti.repartoDiBirre(categoriaScelta);
        const mare = vale ? altri.filter((p) => diPesce.has(p.id)) : [], terra = vale ? altri.filter((p) => !diPesce.has(p.id)) : altri;
        return terra.map(tasto).concat(mare.length && terra.length ? [h("p", { class: "separa-pesce" }, h("span", { "aria-hidden": "true" }, "🐟 "), "Pesce")] : [], mare.map(tasto));
      })()].filter(Boolean) : [h("p", { class: "nota" }, "Nessun piatto così.")]));
    zonaCategorie.replaceChildren(...[...categorie.map((k) => {
      const a = k === giorno.REPARTO ? { icona: "📅", colore: "#34d399" } : reparti.aspetto(k);
      return h("button", { type: "button", class: "reparto-tasto" + (!cerca && k === categoriaScelta ? " qui" : ""), // il colore anche come terna «r,g,b»: serve per le velature sui dispositivi che non conoscono color-mix (iPad con iPadOS 15)
        style: "--tinta: " + a.colore + "; --tinta-rgb: " + [1, 3, 5].map((i) => parseInt(a.colore.slice(i, i + 2), 16)).join(","), "aria-pressed": !cerca && k === categoriaScelta ? "true" : "false",
        onclick: () => { categoriaScelta = k; cerca = ""; campoCerca.value = ""; disegnaPiatti(); } }, h("span", { class: "icona", "aria-hidden": "true" }, a.icona), h("span", {}, k));
    }), puoOrdinare ? h("button", { type: "button", class: "reparto-tasto ordina-reparti", style: "--tinta: #94a3b8; --tinta-rgb: 148,163,184", onclick: ordinaReparti },
      h("span", { class: "icona", "aria-hidden": "true" }, "⇅"), h("span", {}, "Ordina")) : null].filter(Boolean));
  }
  // «⇅ Ordina»: il titolare mette i reparti nell'ordine in cui è abituato a cercarli. Solo sulla cassa vera (non sui
  // tablet delle comande) e solo lui. Si sposta con le frecce, un posto alla volta; si salva una riga nel registro.
  const puoOrdinare = !!(chi && chi.titolare) && !ctx.dispositivo && typeof env.foglio === "function" && categorie.length > 1;
  function ordinaReparti() {
    let lista = categorie.slice();
    const corpo = h("div", {}), errore = h("p", { class: "errore", role: "alert" });
    const nomeDi = (k) => { const a = k === giorno.REPARTO ? { icona: "📅" } : reparti.aspetto(k); return [h("span", { class: "icona", "aria-hidden": "true" }, a.icona + " "), k]; };
    const disegna = () => corpo.replaceChildren(h("ol", { class: "lista ordina-lista" }, lista.map((k, i) => h("li", { class: "riga ordina-riga" },
      h("strong", {}, (i + 1) + ". ", nomeDi(k)),
      h("span", { class: "dose" },
        h("button", { type: "button", disabled: i === 0, "aria-label": "Sposta " + k + " prima", onclick: () => { lista = reparti.spostaReparto(lista, i, -1); disegna(); } }, "▲"),
        h("button", { type: "button", disabled: i === lista.length - 1, "aria-label": "Sposta " + k + " dopo", onclick: () => { lista = reparti.spostaReparto(lista, i, 1); disegna(); } }, "▼"))))));
    const salva = async (dati, tasto) => { tasto.disabled = true; errore.textContent = ""; try { if (!(await env.scrivi(regole.evento(reparti.TIPO_ORDINE, null, dati, chi)))) throw new Error("Non salvato: riprova."); } catch (e) { errore.textContent = e.message || "Non salvato."; tasto.disabled = false; } };
    disegna();
    env.foglio("Ordina i reparti",
      h("p", { class: "nota" }, "Sposta i reparti con le frecce finché sono nell'ordine in cui li cerchi. Vale per questa cassa e per tutti i tablet, da subito."),
      corpo, errore,
      h("button", { type: "button", class: "primario grande", onclick: (ev) => salva(reparti.datiOrdine(lista), ev.currentTarget) }, "Salva quest'ordine"),
      ordineReparti ? h("div", { class: "azioni" }, h("button", { type: "button", class: "leggero", onclick: (ev) => salva(reparti.datiOrdine([]), ev.currentTarget) }, "Torna all'ordine di serie")) : null);
  }
  const campoCerca = h("input", { type: "search", placeholder: "Cerca un piatto", "aria-label": "Cerca un piatto", autocomplete: "off" });
  campoCerca.addEventListener("input", () => { cerca = campoCerca.value.trim(); disegnaPiatti(); });

  // Col dito di traverso sulla lista dei piatti si passa al reparto accanto: verso sinistra il successivo, verso destra
  // il precedente (come sfogliare). Ai due capi ci si ferma. Deve essere un gesto netto e orizzontale: scorrere la lista
  // in su e in giù, o toccare un piatto, non cambia reparto. Mentre si cerca non vale (non c'è un reparto acceso).
  function repartoAccanto(passo) {
    if (cerca) return;
    const k = categorie[categorie.indexOf(categoriaScelta) + passo];
    if (!k) return;
    categoriaScelta = k;
    disegnaPiatti();
    zonaPiatti.scrollTop = 0;
    // La lista entra dal lato da cui arriva, così si capisce da che parte si è andati.
    zonaPiatti.classList.remove("entra-da-destra", "entra-da-sinistra");
    void zonaPiatti.offsetWidth;
    zonaPiatti.classList.add(passo > 0 ? "entra-da-destra" : "entra-da-sinistra");
    // Il tasto del reparto acceso deve vedersi nella striscia in alto, anche se era fuori schermo.
    const acceso = zonaCategorie.querySelector(".qui");
    if (acceso) zonaCategorie.scrollLeft = Math.max(0, acceso.offsetLeft - zonaCategorie.offsetLeft - (zonaCategorie.clientWidth - acceso.offsetWidth) / 2);
  }
  let parte = null;
  zonaPiatti.addEventListener("touchstart", (ev) => {
    parte = ev.touches.length === 1 ? { x: ev.touches[0].clientX, y: ev.touches[0].clientY, t: Date.now() } : null;
  }, { passive: true });
  zonaPiatti.addEventListener("touchcancel", () => { parte = null; }, { passive: true });
  zonaPiatti.addEventListener("touchend", (ev) => {
    if (!parte) return;
    const dito = ev.changedTouches[0], dx = dito.clientX - parte.x, dy = dito.clientY - parte.y, durata = Date.now() - parte.t;
    parte = null;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.8 || durata > 700) return;
    repartoAccanto(dx < 0 ? 1 : -1);
  }, { passive: true });

  // ----- ciò che è già partito -----
  function togliInviata(r) {
    const restano = r.qta - r.tolte - (r.pagate || 0);   // ciò che è già stato pagato non si toglie più
    env.conPermesso("togli_dopo", "Togliere " + r.nome + " dal tavolo " + c.tavolo, (autorizza) => {
      let quante = 1;
      const altro = h("input", { type: "text", placeholder: "oppure scrivi il motivo", "aria-label": "Motivo" });
      const fai = (motivo) => {
        if (!String(motivo || "").trim()) return;
        env.scrivi(regole.evento("riga_tolta", c.id, { tavolo: c.tavolo, riga_id: r.id, nome: r.nome, qta: quante,
          valeva: Math.round(regole.prezzoPorzione(r) * quante * 100) / 100, motivo: String(motivo).trim() }, chi, autorizza));
      };
      const scelta = h("div", { class: "dose" });
      const disegnaScelta = () => scelta.replaceChildren(...Array.from({ length: restano }, (_, i) => i + 1).map((n) =>
        h("button", { type: "button", class: "spia" + (n === quante ? " accesa" : ""), onclick: () => { quante = n; disegnaScelta(); } }, String(n))));
      disegnaScelta();
      env.foglio("Togli " + r.nome,
        h("p", { class: "nota" }, "La comanda è già partita: la riga tolta resta nel registro col tuo nome e il motivo."),
        restano > 1 ? [h("h4", {}, "Quante?"), scelta] : null,
        h("h4", {}, "Perché?"),
        h("div", { class: "azioni colonna" }, ["Errore di battitura", "Il cliente ha cambiato idea", "Piatto finito"].map((m) => h("button", { type: "button", class: "pericolo", onclick: () => fai(m) }, m))),
        h("div", { class: "dose" }, altro, h("button", { type: "button", class: "pericolo", onclick: () => fai(altro.value) }, "Togli")));
    });
  }
  const comande = [];
  c.righe.forEach((r) => { if (!comande[r.comanda]) comande[r.comanda] = []; comande[r.comanda].push(r); });
  // Com'è andata la stampa di ogni comanda (riferimento = la riga del registro della comanda).
  let coda = [], mai = [];
  try {
    const tutta = await ctx.dati.stampe();
    coda = tutta.filter((f) => f.conto_id === c.id);
    // comande salvate ma mai arrivate alla coda di stampa (vedi stampa.maiStampate): si vedono e si mandano da qui
    mai = stampa.maiStampate(c, tutta, await ctx.dati.stampanti());
  } catch (e) { coda = []; mai = []; }
  const stampaAdesso = async (m, tasto) => {
    tasto.disabled = true;
    try { await ctx.dati.accodaStampe(m.fogli.map((x) => stampa.inCoda(x, c.id, m.riferimento))); env.ridisegna(); }
    catch (e) { errore.textContent = "La stampa non è partita: " + ((e && e.message) || "riprova") + " Dillo a voce in cucina."; tasto.disabled = false; }
  };
  const ristampa = async (fogli) => {
    await ctx.dati.accodaStampe(fogli.map((f) => ({ stampante_id: f.stampante_id, stampante: f.stampante, indirizzo: f.indirizzo, porta: f.porta,
      titolo: f.titolo, contenuto: f.contenuto, conto_id: f.conto_id, riferimento: f.riferimento })));
    env.ridisegna();
  };
  function segnoStampa(riferimento) {
    const e = stampa.esitoDi(riferimento, coda);
    if (e.stato === "niente") {
      const m = mai.find((x) => x.riferimento === riferimento);
      return m ? [h("span", { class: "bollo rifiutato" }, "🖨 MAI andata in stampa"),
        h("button", { type: "button", class: "pericolo", onclick: (ev) => stampaAdesso(m, ev.currentTarget) }, "Stampa adesso")] : null;
    }
    if (e.stato === "stampata") return h("span", { class: "bollo attivo" }, "🖨 stampata");
    if (e.stato === "in_coda") return h("span", { class: "bollo da_completare" }, "🖨 in stampa…");
    const rotti = e.fogli.filter((f) => f.stato === "errore");
    return [h("span", { class: "bollo rifiutato" }, "🖨 NON stampata: " + rotti.map((f) => f.stampante).join(", ")),
      h("button", { type: "button", class: "pericolo", onclick: () => ristampa(rotti) }, "Ristampa")];
  }
  // Il riepilogo di ciò che è già partito sta in una tendina CHIUSA: una riga sola con quanti piatti e quanto, così
  // il conto con sconti, abbuoni e incasso resta a portata di dito senza scorrere. Si apre toccandola. Se una comanda
  // (o una portata chiamata) non è uscita in stampa la tendina si apre da sola: quell'avviso non deve restare nascosto.
  const pezziInviati = c.righe.reduce((n, r) => n + Math.max(0, r.qta - r.tolte), 0);
  const nonStampata = mai.length > 0 || comande.some((righe) => righe && stampa.esitoDi(righe[0].evento_id, coda).stato === "errore")
    || c.chiamate.some((x) => stampa.esitoDi(x.evento_id, coda).stato === "errore");
  const inviate = c.righe.length ? h("details", Object.assign({ class: "tendina inviate", ontoggle: (ev) => { if (!nonStampata) inviateAperte = ev.currentTarget.open; } }, inviateAperte || nonStampata ? { open: "" } : {}),
    h("summary", {}, h("strong", {}, "Già inviate"), h("span", { class: "nota" }, pezziInviati + (pezziInviati === 1 ? " piatto" : " piatti") + (nonStampata ? " · 🖨 una stampa non è uscita" : "")), h("span", { class: "numero" }, euro(c.totale))),
    comande.map((righe, n) => (righe ? [
      h("p", { class: "nota dose" }, "Comanda " + n + " · " + ora(righe[0].inviata_il) + " · " + (righe[0].inviata_da || "?"), segnoStampa(righe[0].evento_id)),
      h("ul", { class: "lista" }, righe.map((r) => {
        const restano = r.qta - r.tolte;
        return h("li", { class: "riga riga-comanda" + (restano ? "" : " spento") },
          h("strong", { class: "quanti" }, String(restano)),
          h("span", { class: "nome-riga" }, h("strong", {}, r.nome), regole.variantiInParole(r) ? h("span", { class: "varianti" }, regole.variantiInParole(r)) : null,
            (r.uscita || 1) > 1 && r.fine !== true ? h("span", { class: "bollo turno-" + (r.uscita || 1) }, (r.uscita || 1) + "ª portata") : null,
            r.tolte ? h("span", { class: "bollo rifiutato" }, r.tolte === r.qta ? "tolta" : r.tolte + " tolte") : null),
          h("span", { class: "numero" }, euro(regole.totaleRiga(r))),
          regole.offerteDi(r) ? h("span", { class: "bollo attivo" }, "🎁 " + (regole.offerteDi(r) >= restano ? "omaggio" : regole.offerteDi(r) + " in omaggio")) : null,
          r.pagate ? h("span", { class: "bollo attivo" }, r.pagate >= restano ? "pagato" : r.pagate + " pagat" + (r.pagate === 1 ? "o" : "i")) : null,
          restano - (r.pagate || 0) > 0 ? h("button", { type: "button", class: "leggero", onclick: () => togliInviata(r) }, "Togli") : null);
      }))] : null)),
    // Le portate già chiamate, e se il loro foglio è uscito.
    c.chiamate.map((x) => h("p", { class: "nota dose" }, "▶ " + regole.NOME_TURNO[x.portata] + " chiamata alle " + ora(x.il) + " · " + (x.da || "?"), segnoStampa(x.evento_id)))) : null;

  disegnaBozza();
  disegnaPiatti();
  // I piatti da una parte e la comanda dall'altra, ognuno col suo scorrimento: aggiungere piatti allunga la comanda,
  // ma la griglia dei piatti resta ferma dov'è. Sul telefono la comanda si apre dalla barra in basso.
  const colPiatti = h("div", { class: "col-piatti" }, campoCerca, zonaCategorie, zonaPiatti);
  const colComanda = h("div", { class: "col-comanda" }, zonaBozza, env.tastoTurno ? env.tastoTurno() : null, inviate, env.azioniConto ? env.azioniConto() : null);
  const corpo = h("div", { class: "comanda-corpo" }, colPiatti, colComanda, barra);
  barra.addEventListener("click", () => { barra.setAttribute("aria-expanded", corpo.classList.toggle("aperta") ? "true" : "false"); });
  // L'altezza la dà la pagina (stile.css, «in-comanda»): lo schermo è fermo e questo riquadro prende ciò che resta sotto
  // la testata. Prima si misurava una volta sola con un calcolo: se sopra compariva un avviso, o la barra del browser
  // del tablet cambiava altezza, il riquadro sforava e scorreva tutta la pagina, titolo compreso.
  return [
    h("div", { class: "testata conto-su" },
      h("button", { type: "button", onclick: env.torna }, "‹ Sala"),
      h("h2", {}, "Tavolo " + c.tavolo, h("span", { class: "nota" }, " · " + c.coperti + " coperti · dalle " + ora(c.aperto_il))),
      // «Incassa» sta anche qui in cima: non serve scorrere fino in fondo al conto per trovarlo.
      env.incassa ? h("button", { type: "button", class: "primario incassa-su", onclick: env.incassa }, "💶 Incassa") : null,
      h("button", { type: "button", class: "leggero", onclick: env.azioniTavolo }, "Tavolo…")),
    corpo,
  ];
}
