// «Prenotazioni»: quelle tenute dentro il magazzino (vedi prenotazioni.js e 0045/0046). Si scrivono quelle di chi
// telefona, si vedono quelle arrivate da TheFork, e il titolare collega la casella dove arrivano le email di TheFork.
// La cassa le legge da sola e le abbina ai tavoli (pos/porta-menu.js, creaPortaInterna).
import { h, vuoto, modulo, campo, conConferma } from "../dom.js";
import { CONFIG } from "../config.js";
import { leggiPorta } from "../pos/porta-menu.js";
import { seraDi } from "../pos/cruscotto.js";
import * as regole from "../prenotazioni.js";

const quando = (t) => (t ? new Date(t).toLocaleString("it-IT", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "mai");
const persone = (n) => n + (Number(n) === 1 ? " persona" : " persone");

// Il giorno che si sta guardando e la chiave appena creata: valgono finché si resta nell'app.
let giornoScelto = null;
let appenaCreata = null;
let fattoOra = "";

function daCopiare(titolo, testo) {
  const esito = h("span", { class: "nota", role: "status" });
  const riquadro = h("textarea", { class: "codice", readonly: true, rows: "6", "aria-label": titolo });
  riquadro.value = testo;
  return h("div", { class: "blocco-codice" },
    h("div", { class: "azioni" }, h("strong", {}, titolo),
      h("button", { type: "button", class: "primario", onclick: async () => {
        try { await navigator.clipboard.writeText(testo); esito.textContent = "Copiato."; }
        catch (e) { riquadro.focus(); riquadro.select(); esito.textContent = "Selezionato: copia con il tasto Copia del telefono o Cmd+C."; }
      } }, "Copia"), esito),
    riquadro);
}

export async function pagina(ctx, nomeArchivio, ridisegna) {
  // Dove la cassa legge le prenotazioni dal programma del menu (Vico del Carmine), questa pagina non serve.
  if (leggiPorta(ctx.ristorante)) {
    return h("section", {}, h("div", { class: "testata" }, h("h2", {}, "Prenotazioni")),
      vuoto("Questo ristorante prende le prenotazioni dal programma del menu: si guardano e si scrivono là, e la cassa le legge da lì."));
  }
  const oggi = seraDi(Date.now());
  const giorno = giornoScelto || oggi;
  let lista = [], chiave = null;
  try {
    lista = (await ctx.dati.prenotazioniElenco(giorno, giorno)) || [];
    if (ctx.titolare) chiave = await ctx.dati.chiavePrenotazioni();
  } catch (e) { return vuoto("Per questa pagina serve la rete (" + e.message + ")."); }
  const messaggio = fattoOra; fattoOra = "";
  const vai = (g) => { giornoScelto = g === oggi ? null : g; ridisegna(); };
  const salva = async (d, detto) => { await ctx.dati.prenotazioneScrivi(d); fattoOra = detto; ridisegna(); };
  const conti = regole.riassunto(lista);

  // Da dove viene: pallini, non una tendina.
  const fonti = (scelta) => h("div", { class: "campo" }, regole.FONTI_A_MANO.map((f) => h("label", { class: "spunta" },
    h("input", { type: "radio", name: "fonte", value: f, checked: f === scelta }), " ", regole.FONTI[f])));
  const campi = (p) => [
    campo("Nome", h("input", { name: "nome", value: p.nome || "", required: true, autocomplete: "off", autocapitalize: "words" })),
    campo("Persone", h("input", { name: "persone", value: p.persone || "", inputmode: "numeric", autocomplete: "off", class: "corto" })),
    campo("Ora", h("input", { name: "ora", value: p.ora || "", inputmode: "numeric", autocomplete: "off", class: "corto", placeholder: "20:30" }), "Si può lasciare vuota."),
    campo("Giorno", h("input", { name: "sera", type: "date", value: p.sera || giorno })),
    campo("Telefono", h("input", { name: "telefono", type: "tel", value: p.telefono || "", autocomplete: "off" }), "Lo vede solo chi entra nel magazzino: ai tablet della cassa non arriva."),
    campo("Nota", h("input", { name: "nota", value: p.nota || "", autocomplete: "off", placeholder: "seggiolone, torta, tavolo fuori…" }), "Questa la vede anche la cassa."),
    h("p", { class: "nota" }, "Da dove viene:"), fonti(p.fonte || "telefono")];
  const scrivi = async (id, d) => {
    const e = regole.daModulo(Object.assign({}, d, id ? { id: id } : {}), giorno);
    if (!e.ok) throw new Error(e.errore);
    await salva(e.dati, e.dati.nome + ": " + (id ? "salvata." : "prenotazione scritta" + (e.dati.sera !== giorno ? " per " + regole.giornoInParole(e.dati.sera) + "." : ".")));
  };
  // Di una prenotazione TheFork si cambiano solo ora e nota: il resto lo dice TheFork con le sue email.
  const scriviThefork = async (p, d) => {
    const ora = regole.oraPulita(d.ora);
    if (ora == null) throw new Error("L'ora non è scritta bene: per esempio 20:30.");
    await salva({ id: p.id, ora: ora, nota: String(d.nota || "").trim() }, p.nome + ": salvata.");
  };
  const cambiaStato = (p, stato, detto) => async () => { try { await salva({ id: p.id, stato: stato }, p.nome + ": " + detto); } catch (e) { fattoOra = e.message; ridisegna(); } };
  const BOLLI = { attesa: "da_completare", arrivati: "attivo", annullata: "", non_venuti: "rifiutato" };
  const riga = (p) => {
    const correggi = regole.daCorreggereSuThefork(p), tf = p.fonte === "thefork";
    return h("details", { class: "tendina" + (p.stato === "annullata" ? " spento" : "") },
      h("summary", {},
        h("strong", {}, [p.ora, p.nome || "senza nome", persone(p.persone)].filter(Boolean).join(" · ")),
        h("span", { class: "bollo" + (tf ? " attivo" : "") }, tf ? (Number(p.sconto) > 0 ? "TheFork −" + p.sconto + "%" : "TheFork, prezzo pieno") : regole.FONTI[p.fonte] || p.fonte),
        h("span", { class: "bollo " + (BOLLI[p.stato] || "") }, regole.STATI[p.stato] || p.stato),
        correggi ? h("span", { class: "bollo rifiutato" }, "da correggere su TheFork") : null),
      correggi ? h("p", { class: "nota avviso", style: "margin: .2rem .9rem;" }, correggi) : null,
      p.telefono ? h("p", { class: "nota", style: "margin: .4rem .9rem;" }, "☎ ", h("a", { href: "tel:" + String(p.telefono).replace(/[^\d+]/g, "") }, p.telefono)) : null,
      tf ? modulo([
        h("p", { class: "nota" }, "Nome, persone, giorno e sconto li dice TheFork con le sue email: qui si aggiungono solo l'ora e una nota."),
        campo("Ora", h("input", { name: "ora", value: p.ora || "", inputmode: "numeric", autocomplete: "off", class: "corto", placeholder: "20:30" })),
        campo("Nota", h("input", { name: "nota", value: p.nota || "", autocomplete: "off" }))], "Salva", (d) => scriviThefork(p, d))
        : modulo(campi(p), "Salva", (d) => scrivi(p.id, d)),
      h("div", { class: "azioni", style: "padding: .5rem .9rem .8rem;" },
        p.stato === "attesa" ? conConferma("Non sono venuti", "Sì, non sono venuti", cambiaStato(p, "non_venuti", "segnata «non venuti».")) : null,
        p.stato === "attesa" ? conConferma("Annulla la prenotazione", "Sì, annullala", cambiaStato(p, "annullata", "annullata."), "pericolo") : null,
        p.stato === "annullata" || p.stato === "non_venuti" ? h("button", { type: "button", onclick: cambiaStato(p, "attesa", "di nuovo da aspettare.") }, "Rimettila fra quelle da aspettare") : null,
        p.stato === "arrivati" ? h("span", { class: "nota" }, "Segnata arrivata dalla cassa" + (p.coperti != null ? " · al tavolo erano " + p.coperti : "") + ".") : null));
  };

  // ----- le email di TheFork (solo il titolare) -----
  const archivio = CONFIG.archivi[nomeArchivio];
  const url = archivio.url || location.origin;
  const prova = async (azione) => { try { await azione(); } catch (e) { fattoOra = e.message; } ridisegna(); };
  const crea = () => prova(async () => { appenaCreata = await ctx.dati.creaChiavePrenotazioni(); });
  if (appenaCreata && !chiave) appenaCreata = null;
  const istruzioni = appenaCreata ? h("div", { class: "scheda-confronto" },
    h("h3", {}, "Come collegare le email di TheFork (una volta sola)"),
    h("p", { class: "nota avviso" }, "Il programma qui sotto ha dentro la chiave: resta visibile solo finché non esci da questa pagina. Se la perdi, crei una chiave nuova."),
    h("ol", { class: "passi" },
      h("li", {}, "Dal computer apri ", h("strong", {}, "script.google.com"), " entrando con l'account Gmail dove arrivano le email di TheFork di questo ristorante. Premi «Nuovo progetto» e chiamalo «TheFork → magazzino»."),
      h("li", {}, "A sinistra apri ", h("strong", {}, "Impostazioni progetto"), " (la rotella) e metti la spunta a «Mostra il file manifest appsscript.json nell'editor»."),
      h("li", {}, "Torna all'", h("strong", {}, "Editor"), ". Apri il file ", h("strong", {}, "appsscript.json"), ", cancella tutto e incolla questo:")),
    daCopiare("Permessi (appsscript.json)", regole.manifestoThefork()),
    h("ol", { class: "passi", start: "4" },
      h("li", {}, "Apri il file ", h("strong", {}, "Codice.gs"), ", cancella tutto e incolla questo:")),
    daCopiare("Programma (Codice.gs)", regole.programmaThefork(url, archivio.chiave, appenaCreata)),
    h("ol", { class: "passi", start: "5" },
      h("li", {}, "Premi il dischetto per salvare. In alto, nel menu delle funzioni, scegli ", h("strong", {}, "prova"), " e premi ", h("strong", {}, "Esegui"), ". Google chiede il permesso: scegli l'account, poi «Avanzate» → «Vai a … (non sicuro)» → «Consenti». L'avviso è normale per un programma fatto in casa; il permesso sulla posta è di sola lettura."),
      h("li", {}, "In basso, nel registro, per ogni email di TheFork compare cosa ha capito (senza nomi né numeri). «prova» non consegna niente. Se c'è scritto NO accanto a codice, giorno o persone, fermati e fallo vedere a chi ti segue."),
      h("li", {}, "Se è tutto a posto scegli ", h("strong", {}, "installa"), " e premi ", h("strong", {}, "Esegui"), ": da quel momento le prenotazioni arrivano qui ogni 5 minuti."))) : null;
  const posta = ctx.titolare ? h("details", Object.assign({ class: "tasto-scheda" }, appenaCreata ? { open: "" } : {}),
    h("summary", {}, "📧 Email di TheFork: " + (chiave ? (chiave.ultimo_uso ? "collegate" : "chiave creata, programma non ancora partito") : "non collegate")),
    h("p", { class: "nota" }, "Un piccolo programma dentro l'account Gmail dove TheFork manda le sue email le legge ogni 5 minuti, in sola lettura, e mette qui le prenotazioni: nome, telefono, persone, giorno e sconto. Segue anche le modifiche e le cancellazioni. Le prenotazioni TheFork non si scrivono mai a mano."),
    chiave ? h("ul", { class: "voci" },
      h("li", { class: "voce" }, h("span", {}, "Ultimo controllo della posta"), h("strong", {}, quando(chiave.ultimo_uso))),
      h("li", { class: "voce" }, h("span", {}, "Chiave creata"), h("strong", {}, quando(chiave.creato_il)))) : null,
    h("div", { class: "azioni" },
      chiave ? conConferma("Crea una chiave nuova (la vecchia smette di funzionare)", "Sì, crea la chiave nuova", crea)
        : h("button", { type: "button", class: "primario", onclick: crea }, "Collega le email di TheFork: crea la chiave"),
      chiave ? conConferma("Scollega le email di TheFork", "Sì, scollega", () => prova(async () => { appenaCreata = null; await ctx.dati.spegniChiavePrenotazioni(chiave.id); })) : null),
    istruzioni) : null;

  return h("section", {},
    h("div", { class: "testata" }, h("h2", {}, "Prenotazioni")),
    h("div", { class: "dose" },
      h("button", { type: "button", onclick: () => vai(regole.giornoDopo(giorno, -1)), "aria-label": "Giorno prima" }, "‹"),
      h("input", { type: "date", value: giorno, "aria-label": "Giorno", style: "width: auto; flex: 0 1 11rem;", onchange: (ev) => { if (ev.target.value) vai(ev.target.value); } }),
      h("button", { type: "button", onclick: () => vai(regole.giornoDopo(giorno, 1)), "aria-label": "Giorno dopo" }, "›"),
      giorno !== oggi ? h("button", { type: "button", class: "primario", onclick: () => vai(oggi) }, "Oggi") : null,
      h("strong", {}, giorno === oggi ? "Oggi, " + regole.giornoInParole(giorno) : regole.giornoInParole(giorno))),
    messaggio ? h("p", { class: "nota", role: "status" }, "✓ " + messaggio) : null,
    h("ul", { class: "voci in-riga" },
      h("li", { class: "voce" }, h("span", {}, "Prenotazioni"), h("strong", {}, String(conti.prenotazioni))),
      h("li", { class: "voce" }, h("span", {}, "Persone"), h("strong", {}, String(conti.persone))),
      h("li", { class: "voce" }, h("span", {}, "di cui da TheFork"), h("strong", {}, String(conti.personeThefork))),
      h("li", { class: "voce" }, h("span", {}, "Arrivate"), h("strong", {}, String(conti.personeArrivate)))),
    lista.length ? lista.map(riga) : vuoto("Nessuna prenotazione per questo giorno."),
    h("details", { class: "tasto-scheda" },
      h("summary", {}, "＋ Nuova prenotazione"), modulo(campi({ sera: giorno }), "Scrivi la prenotazione", (d) => scrivi(null, d))),
    h("p", { class: "nota" }, "In cassa: aperto un tavolo, «📅 Prenotazione» mostra quelle di oggi. Toccandone una il tavolo è abbinato, qui diventa «arrivati» e, se è TheFork con lo sconto, lo sconto va sul conto da solo. Le persone arrivate con prenotazione si contano nella Dashboard."),
    posta);
}
