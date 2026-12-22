// Fatture ai clienti: i conti pagati «con fattura» in cassa. Qui si completano i dati del cliente e la fattura parte.
//  - con Aruba collegata (0043): «Manda ad Aruba». Il numero lo dà l'archivio, il file lo carica lui, e qui si vede
//    a che punto è (consegnata, scartata…). Nome utente e password di Aruba si scrivono qui e non si rileggono più;
//  - senza: si scarica il file (XML) e lo si carica a mano nel pannello di Aruba, come prima.
// Tutto il resto sta nel registro della cassa (vedi pos/fatture.js).
import { h, vuoto, conConferma } from "../dom.js";
import { euro } from "../numeri.js";
import * as fatture from "../pos/fatture.js";

const quando = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("it-IT", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); };
const giornoDi = (iso) => { const d = new Date(iso); if (Number.isNaN(d.getTime())) return ""; const p = (n) => String(n).padStart(2, "0"); return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); };
const CAMPI = [["piva", "Partita IVA o codice fiscale"], ["nome", "Intestare a"], ["indirizzo", "Indirizzo"], ["cap", "CAP"], ["comune", "Comune"], ["provincia", "Prov."], ["recapito", "Codice SDI o PEC"]];
const MIEI = [["nome", "Denominazione"], ["piva", "Partita IVA"], ["cf", "Codice fiscale"], ["regime", "Regime fiscale"], ["indirizzo", "Indirizzo"], ["cap", "CAP"], ["comune", "Comune"], ["provincia", "Prov."], ["email", "Email (facoltativa)"]];
function scarica(nome, testo) {
  const url = URL.createObjectURL(new Blob([testo], { type: "application/xml" }));
  const a = h("a", { href: url, download: nome, style: "display:none" });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// Tutte insieme. Dove il browser lo permette (Edge e Chrome sul computer) si sceglie UNA cartella e i file finiscono
// lì dentro: è la «cartella per Aruba», da cui poi si trascinano tutti nel suo pannello. Altrove (Safari, tablet)
// scendono uno dopo l'altro nella cartella Download. Rende { dove, quanti }; null = l'utente ha chiuso la scelta.
async function scaricaTutte(file) {
  if (typeof window.showDirectoryPicker === "function") {
    let cartella;
    try { cartella = await window.showDirectoryPicker({ id: "fatture-aruba", mode: "readwrite", startIn: "downloads" }); }
    catch (e) { if (e && e.name === "AbortError") return null; cartella = null; }
    if (cartella) {
      for (const f of file) {
        const w = await (await cartella.getFileHandle(f.file, { create: true })).createWritable();
        await w.write(new Blob([f.xml], { type: "application/xml" }));
        await w.close();
      }
      return { dove: "nella cartella «" + cartella.name + "»", quanti: file.length };
    }
  }
  for (const f of file) { scarica(f.file, f.xml); await new Promise((r) => setTimeout(r, 400)); }
  return { dove: "nella cartella Download", quanti: file.length };
}

// Cosa c'è aperto nella pagina: resta fra un ridisegno e l'altro.
let aperta = null, vediMiei = false, vediAruba = false, detto = "", richiestoIl = 0;

export async function pagina(ctx, ridisegna) {
  if (!ctx.titolare) return vuoto("Le fatture le prepara solo il titolare.");
  const eventi = await ctx.dati.eventiCassa();
  const intest = fatture.intestazione(eventi), lista = fatture.daFatturare(eventi), noti = fatture.clienti(eventi);
  const daFare = lista.filter((f) => !f.fatta), fatte = lista.filter((f) => f.fatta);
  const messaggio = detto; detto = "";
  // Aruba: null = l'archivio non ha ancora la funzione (0043 non eseguita) oppure manca la rete: resta il file a mano.
  let aruba = null, senzaAruba = "";
  try { aruba = await ctx.dati.arubaStato(); } catch (e) { senzaAruba = e && e.tipo === "rete" ? "Senza rete non vedo il collegamento con Aruba." : "L'archivio non ha ancora l'invio ad Aruba (va eseguito il testo 0043 in Supabase)."; }
  // a pagina aperta si chiede ad Aruba a che punto sono le fatture in viaggio (non più di una volta al minuto)
  if (aruba && aruba.collegato && fatture.daRichiedere(aruba.fatture) && Date.now() - richiestoIl > 60000) {
    richiestoIl = Date.now();
    try { aruba = await ctx.dati.arubaAggiorna(); } catch (e) { /* resta lo stato di prima */ }
  }
  const mandate = new Map(((aruba && aruba.fatture) || []).map((x) => [String(x.conto_id), x]));
  const collegata = !!(aruba && aruba.collegato);
  const scrivi = async (tipo, contoId, dati) => { await ctx.dati.registraEvento(fatture.eventoDalMagazzino(tipo, contoId, dati), "magazzino"); };
  const errore = h("p", { class: "errore", role: "alert" });

  // ----- i miei dati (chi emette) -----
  function mieiDati() {
    const campi = {}, v = intest || {};
    MIEI.forEach((f) => { campi[f[0]] = h("input", { type: "text", value: v[f[0]] || (f[0] === "regime" ? "RF01" : ""), autocomplete: "off", "aria-label": f[1] }); });
    const sbaglio = h("p", { class: "errore", role: "alert" });
    let trasmittente = v.trasmittente || "";
    const file = h("input", { type: "file", accept: ".xml,text/xml,application/xml", "aria-label": "Una fattura già fatta con Aruba" });
    file.addEventListener("change", async () => {
      sbaglio.textContent = "";
      const f = file.files && file.files[0];
      if (!f) return;
      const letti = fatture.intestazioneDaXml(await f.text());
      if (!letti) { sbaglio.textContent = "In questo file non trovo i dati di chi emette: è una fattura elettronica in XML?"; return; }
      MIEI.forEach((x) => { campi[x[0]].value = letti[x[0]] || ""; });
      trasmittente = letti.trasmittente || "";
      sbaglio.textContent = "Dati letti dal file: controllali e premi «Salva i miei dati».";
    });
    const salva = async (ev) => {
      const dati = {}; MIEI.forEach((x) => { dati[x[0]] = campi[x[0]].value; });
      dati.trasmittente = trasmittente;
      const puliti = fatture.pulisciIntestazione(dati), manca = fatture.mancaAllIntestazione(puliti);
      if (manca.length) { sbaglio.textContent = "Manca: " + manca.join(", ") + "."; return; }
      ev.currentTarget.disabled = true;
      try { await scrivi("fattura_intestazione", null, puliti); detto = "I tuoi dati sono salvati."; vediMiei = false; ridisegna(); }
      catch (e) { sbaglio.textContent = (e && e.message) || "Non salvato."; ev.currentTarget.disabled = false; }
    };
    return h("div", { class: "scheda fattura-scheda" },
      h("h3", {}, "I tuoi dati in fattura"),
      h("p", { class: "nota" }, "Si scrivono una volta sola. Il modo più sicuro: scegli qui sotto una fattura che hai già fatto con Aruba (il file XML scaricato dal suo pannello) e i dati si copiano da lì, uguali."),
      h("label", {}, h("span", { class: "nota" }, "Una fattura già fatta con Aruba (file XML): "), file),
      h("div", { class: "cliente-campi" }, MIEI.map((f) => h("label", { class: "cliente-" + (f[0] === "email" || f[0] === "nome" ? "indirizzo" : f[0]) }, h("span", {}, f[1]), campi[f[0]]))),
      sbaglio,
      h("div", { class: "azioni" }, h("button", { type: "button", class: "primario", onclick: salva }, "Salva i miei dati"),
        intest ? h("button", { type: "button", onclick: () => { vediMiei = false; ridisegna(); } }, "Chiudi") : null));
  }

  // ----- il collegamento con Aruba -----
  function collegamento() {
    const utente = h("input", { type: "text", value: aruba.utente || "", autocomplete: "off", autocapitalize: "none", spellcheck: false, "aria-label": "Nome utente di Aruba" });
    const parola = h("input", { type: "password", autocomplete: "new-password", placeholder: aruba.collegato ? "lascia vuoto per tenere quella che c'è" : "", "aria-label": "Password di Aruba" });
    const prossimo = h("input", { type: "text", value: aruba.prossimo || fatture.prossimoNumero(eventi), placeholder: "es. 1/C", autocomplete: "off", "aria-label": "Numero della prossima fattura" });
    const prova = h("input", { type: "checkbox" }); prova.checked = !!aruba.prova;
    const sbaglio = h("p", { class: "errore", role: "alert" });
    const salva = async (ev) => {
      sbaglio.textContent = "";
      if (!utente.value.trim()) { sbaglio.textContent = "Scrivi il nome utente di Aruba."; return; }
      if (!aruba.collegato && !parola.value) { sbaglio.textContent = "Scrivi la password di Aruba."; return; }
      if (!/\d/.test(prossimo.value)) { sbaglio.textContent = "Scrivi il numero della prossima fattura (es. 1/C)."; return; }
      const tasto = ev.currentTarget; tasto.disabled = true;
      try {
        const r = await ctx.dati.arubaCollega({ utente: utente.value.trim(), parola: parola.value, prova: prova.checked, prossimo: prossimo.value.trim() });
        if (r.accesso === "ok") { detto = "Aruba è collegata: l'accesso è riuscito."; vediAruba = false; }
        else if (r.accesso === "credenziali") detto = "ATTENZIONE: salvato, ma Aruba NON riconosce nome utente e password. Controllali e salva di nuovo (Aruba accetta un tentativo al minuto).";
        else if (r.accesso === "aspetta") detto = "Salvato. Aruba accetta un accesso al minuto: lo proverà alla prima fattura.";
        else detto = "Salvato, ma Aruba adesso non risponde: l'accesso si proverà alla prima fattura.";
        ridisegna();
      } catch (e) { sbaglio.textContent = (e && e.message) || "Non salvato."; tasto.disabled = false; }
    };
    const stacca = async (ev) => {
      ev.currentTarget.disabled = true;
      try { await ctx.dati.arubaStacca(); detto = "Aruba staccata: nome utente e password sono stati cancellati. Le fatture tornano a mano."; vediAruba = false; ridisegna(); }
      catch (e) { sbaglio.textContent = (e && e.message) || "Non salvato."; ev.currentTarget.disabled = false; }
    };
    return h("div", { class: "scheda fattura-scheda" },
      h("h3", {}, "Collegamento con Aruba"),
      h("p", {}, h("strong", {}, aruba.collegato ? "Collegata" + (aruba.prova ? " all'ambiente di PROVA" : "") + ": le fatture partono da qui. La prossima sarà la n. " + aruba.prossimo + "." : "Non collegata: le fatture si scaricano e si caricano a mano.")),
      h("p", { class: "nota" }, "Servono il nome utente e la password che Aruba dà per il collegamento dei programmi alla Fatturazione Elettronica. Restano chiusi nell'archivio: da qui si scrivono e non si rileggono più, e ai tablet non arrivano."),
      h("div", { class: "cliente-campi" },
        h("label", { class: "cliente-indirizzo" }, h("span", {}, "Nome utente di Aruba"), utente),
        h("label", { class: "cliente-indirizzo" }, h("span", {}, "Password di Aruba"), parola),
        h("label", { class: "cliente-piva" }, h("span", {}, "Numero della prossima fattura"), prossimo)),
      h("p", { class: "nota" }, "Da qui in poi il numero lo dà l'archivio, uno dopo l'altro (1/C, 2/C…): due casse non possono prendere lo stesso. Finché la cassa di prima fa ancora fatture, usa una serie diversa dalla sua. A inizio anno rimetti qui il primo numero."),
      h("label", { class: "riga-spunta" }, prova, h("span", {}, " Ambiente di prova di Aruba (le fatture non arrivano all'Agenzia: servono credenziali di prova)")),
      sbaglio,
      h("div", { class: "azioni" },
        h("button", { type: "button", class: "primario", onclick: salva }, aruba.collegato ? "Salva" : "Collega"),
        aruba.collegato ? h("button", { type: "button", class: "pericolo", onclick: stacca }, "Stacca") : null,
        h("button", { type: "button", class: "leggero", onclick: () => { vediAruba = false; ridisegna(); } }, "Chiudi")));
  }

  // ----- una fattura da preparare -----
  function scheda(f) {
    const campi = {}, k = f.cliente || {};
    const inAruba = fatture.statoAruba(mandate.get(String(f.conto_id)));
    // con Aruba collegata la fattura parte da qui; una già partita si può solo rimandare, e solo se è tornata indietro
    const daMandare = collegata && (!inAruba || inAruba.rimandabile) && !(f.fatta && f.fatta.a_mano);
    const riempi = (x) => CAMPI.forEach((c) => { campi[c[0]].value = c[0] === "recapito" ? fatture.recapito(x) : (c[0] === "piva" ? (x.piva || x.cf || "") : (x[c[0]] || "")); });
    CAMPI.forEach((c) => { campi[c[0]] = h("input", { type: "text", autocomplete: "off", "aria-label": c[1] }); });
    riempi(k);
    const trovati = h("div", { class: "cliente-trovati" });
    const cerca = h("input", { type: "search", placeholder: "🔎 Cerca un cliente già usato (nome o partita IVA)", "aria-label": "Cerca un cliente già usato", autocomplete: "off" });
    const mostra = () => trovati.replaceChildren(...(cerca.value.trim() ? fatture.cercaClienti(noti, cerca.value).slice(0, 8) : []).map((x) => h("button", { type: "button", class: "spia", onclick: () => { riempi(x); cerca.value = ""; mostra(); } }, fatture.clienteInBreve(x))));
    cerca.addEventListener("input", mostra);
    const trovata = h("p", { class: "nota", role: "status" });
    const cercaIva = h("button", { type: "button", onclick: async () => {
      cercaIva.disabled = true; trovata.textContent = "Cerco…";
      let r = null, guasto = null;
      try { r = await ctx.dati.cercaPartitaIva(campi.piva.value); } catch (e) { guasto = e; }
      cercaIva.disabled = false;
      if (r && r.esito === "trovata") { const d = fatture.daVies(r); ["nome", "indirizzo", "cap", "comune", "provincia"].forEach((n) => { if (d[n]) campi[n].value = d[n]; }); trovata.textContent = "✓ Trovata: " + d.nome + "."; }
      else trovata.textContent = fatture.esitoRicerca(r, guasto);
    } }, "🔎 Cerca i dati");
    const numero = h("input", { type: "text", value: fatture.prossimoNumero(eventi), placeholder: "es. 1/C", autocomplete: "off", "aria-label": "Numero della fattura" });
    const data = h("input", { type: "date", value: giornoDi(f.il) || giornoDi(new Date().toISOString()), "aria-label": "Data della fattura" });
    const descrizione = h("input", { type: "text", value: fatture.DESCRIZIONE, autocomplete: "off", "aria-label": "Descrizione" });
    const quantita = h("input", { type: "text", inputmode: "numeric", value: String(f.coperti > 0 ? f.coperti : 1), "aria-label": "Quantità" });
    const sbaglio = h("p", { class: "errore", role: "alert" });
    const cliente = () => { const x = {}; CAMPI.forEach((c) => { x[c[0]] = campi[c[0]].value; }); return fatture.pulisciCliente(x); };
    const fai = async (ev) => {
      sbaglio.textContent = "";
      if (!intest) { sbaglio.textContent = "Prima scrivi i tuoi dati (in alto, «I tuoi dati in fattura»)."; return; }
      const cli = cliente(), n = numero.value.trim();
      if (n && fatture.numeroUsato(eventi, n) && !(f.fatta && f.fatta.numero === n)) { sbaglio.textContent = "Il numero " + n + " l'hai già usato per un'altra fattura fatta da qui."; return; }
      const esito = fatture.fattura(intest, cli, { numero: n, data: data.value, importo: f.importo, descrizione: descrizione.value, quantita: quantita.value, pagamenti: f.pagamenti, progressivo: fatture.progressivo() });
      if (esito.errori) { sbaglio.textContent = esito.errori.join(" "); return; }
      const tasto = ev.currentTarget; tasto.disabled = true;
      try {
        // prima resta scritto (numero e cliente), poi esce il file: se il registro non salva, il file non c'è
        await scrivi("fattura_fatta", f.conto_id, { tavolo: f.tavolo, numero: n, data: data.value, file: esito.file, cliente: cli, importo: f.importo, descrizione: descrizione.value.trim() || fatture.DESCRIZIONE, quantita: Math.max(1, Math.round(Number(quantita.value) || 1)) });
        scarica(esito.file, esito.xml);
        detto = "Fattura " + n + " di " + euro(f.importo) + " (imponibile " + euro(esito.imponibile) + " + IVA " + euro(esito.imposta) + "): il file " + esito.file + " è nella cartella Download. Caricalo su Aruba.";
        aperta = null; ridisegna();
      } catch (e) { sbaglio.textContent = (e && e.message) || "Non salvato."; tasto.disabled = false; }
    };
    // Manda ad Aruba: il numero lo mette l'archivio. Nel registro si scrive solo dopo che Aruba ha preso il file.
    const manda = async (ev) => {
      sbaglio.textContent = "";
      if (!intest) { sbaglio.textContent = "Prima scrivi i tuoi dati (in alto, «I tuoi dati in fattura»)."; return; }
      if (f.aperto) { sbaglio.textContent = "Il tavolo è ancora aperto: la fattura si manda a conto chiuso."; return; }
      const cli = cliente();
      const file = fatture.fattura(intest, cli, { numeroDallArchivio: true, data: data.value, importo: f.importo, descrizione: descrizione.value, quantita: quantita.value, pagamenti: f.pagamenti, progressivo: fatture.progressivo() });
      if (file.errori) { sbaglio.textContent = file.errori.join(" "); return; }
      const tasto = ev.currentTarget; tasto.disabled = true; tasto.textContent = "Mando ad Aruba…";
      let r = null, guasto = null;
      try { r = await ctx.dati.mandaAdAruba({ conto: f.conto_id, xml: file.xml, data: data.value, importo: f.importo, cliente: fatture.clienteInBreve(cli) }); } catch (e) { guasto = e; }
      const esito = fatture.esitoInvio(r, guasto);
      try {
        if (esito.ok || esito.incerta) await scrivi("fattura_fatta", f.conto_id, fatture.datiFatta(f, cli, r, { data: data.value, descrizione: descrizione.value, quantita: quantita.value }));
        else if (!fatture.clienteVuoto(cli)) await scrivi("fattura_cliente", f.conto_id, { tavolo: f.tavolo, cliente: cli });
      } catch (e) { esito.testo += " ATTENZIONE: non sono riuscito a scriverlo nel registro (" + ((e && e.message) || "errore") + "): riapri la fattura e premi di nuovo «Manda»."; }
      if (esito.ok) { detto = esito.testo + " " + euro(f.importo) + " (imponibile " + euro(file.imponibile) + " + IVA " + euro(file.imposta) + ")."; aperta = null; }
      else detto = "⚠ " + esito.testo;
      ridisegna();
    };
    const soloCliente = async (ev) => {
      const cli = cliente();
      if (fatture.clienteVuoto(cli)) { sbaglio.textContent = "Scrivi almeno il nome o la partita IVA."; return; }
      ev.currentTarget.disabled = true;
      try { await scrivi("fattura_cliente", f.conto_id, { tavolo: f.tavolo, cliente: cli }); detto = "Dati del cliente salvati."; ridisegna(); }
      catch (e) { sbaglio.textContent = (e && e.message) || "Non salvato."; ev.currentTarget.disabled = false; }
    };
    const aMano = async (ev) => {
      ev.currentTarget.disabled = true;
      try { await scrivi("fattura_fatta", f.conto_id, { tavolo: f.tavolo, a_mano: true, importo: f.importo }); detto = "Segnata come già fatta a mano."; aperta = null; ridisegna(); }
      catch (e) { sbaglio.textContent = (e && e.message) || "Non salvato."; ev.currentTarget.disabled = false; }
    };
    return h("div", { class: "scheda fattura-scheda" },
      h("h3", {}, "Fattura · tavolo " + f.tavolo + " · " + euro(f.importo)),
      h("p", { class: "nota" }, quando(f.il) + " · pagato " + f.pagamenti.map((p) => (p.modo === "carta" ? "con carta " : p.modo === "thefork" ? "con TheFork Pay " : "in contanti ") + euro(p.importo)).join(" + ")
        + (f.aperto ? " · ATTENZIONE: il tavolo è ancora aperto, l'importo può crescere" : "")),
      h("h4", {}, "A chi va"),
      noti.length ? [cerca, trovati] : null,
      h("div", { class: "cliente-campi" }, CAMPI.map((c) => h("label", { class: "cliente-" + c[0] }, h("span", {}, c[1]), c[0] === "piva" ? h("div", { class: "con-tasto" }, campi[c[0]], cercaIva) : campi[c[0]]))),
      trovata,
      h("p", { class: "nota" }, "Senza codice SDI né PEC il file si fa lo stesso (codice 0000000): il cliente trova la fattura nel suo cassetto fiscale."),
      h("h4", {}, "La fattura"),
      h("div", { class: "fattura-numeri" },
        daMandare ? null : h("label", {}, h("span", {}, "Numero"), numero), h("label", {}, h("span", {}, "Data"), data),
        h("label", { class: "larga" }, h("span", {}, "Descrizione"), descrizione), h("label", {}, h("span", {}, "Quantità"), quantita)),
      inAruba ? h("p", { class: inAruba.classe === "rifiutato" ? "nota avviso" : "nota" }, "Aruba: " + inAruba.testo + (inAruba.dettaglio ? " — " + inAruba.dettaglio : "") + ".") : null,
      h("p", { class: "nota" }, (daMandare ? (inAruba && mandate.get(String(f.conto_id)).numero ? "Riparte col suo numero, il " + mandate.get(String(f.conto_id)).numero + "." : "Il numero lo dà l'archivio al momento dell'invio: sarà il " + aruba.prossimo + ", se nel frattempo non ne parte un'altra.") : "Il numero deve seguire l'ultimo che hai usato: guarda su Aruba qual è.") + " IVA al 10% compresa nel prezzo: imponibile " + euro(Math.round(f.importo / 1.1 * 100) / 100) + ", IVA " + euro(f.importo - Math.round(f.importo / 1.1 * 100) / 100) + "."),
      sbaglio,
      h("div", { class: "azioni" },
        daMandare ? h("button", { type: "button", class: "primario", onclick: manda }, inAruba ? "📨 Manda di nuovo ad Aruba" : "📨 Manda ad Aruba") : null,
        collegata ? null : h("button", { type: "button", class: "primario", onclick: fai }, f.fatta ? "⬇ Scarica di nuovo il file" : "⬇ Scarica il file per Aruba"),
        h("button", { type: "button", onclick: soloCliente }, "Salva solo i dati del cliente"),
        f.fatta || (inAruba && !inAruba.rimandabile) ? null : h("button", { type: "button", class: "leggero", onclick: aMano }, "L'ho già fatta a mano su Aruba"),
        h("button", { type: "button", class: "leggero", onclick: () => { aperta = null; ridisegna(); } }, "Chiudi")));
  }

  const riga = (f) => {
    const manca = f.cliente ? fatture.mancaAlCliente(f.cliente) : null;
    const riga0 = mandate.get(String(f.conto_id)), inAruba = fatture.statoAruba(riga0);
    // una fattura partita davvero non si può «disfare» da qui: per annullarla serve una nota di credito
    const partita = !!(inAruba && !inAruba.rimandabile);
    return h("li", { class: "riga" },
      h("strong", {}, "Tavolo " + f.tavolo + " · " + euro(f.importo)), h("span", { class: "nota" }, quando(f.il)),
      f.cliente ? h("span", {}, fatture.clienteInBreve(f.cliente)) : h("span", { class: "nota" }, "cliente da scrivere"),
      f.fatta ? h("span", { class: "bollo attivo" }, f.fatta.a_mano ? "fatta a mano" : "n. " + f.fatta.numero)
        : h("span", { class: "bollo da_completare" }, !f.cliente ? "mancano i dati" : (manca.length ? "dati da completare" : "pronta")),
      inAruba ? h("span", { class: "bollo " + inAruba.classe, title: inAruba.dettaglio || "" }, "Aruba: " + inAruba.testo) : (f.fatta && f.fatta.file ? h("span", { class: "nota" }, f.fatta.file) : null),
      // senza collegamento: il file va portato su Aruba a mano, e qui si vede se è già stato fatto
      !collegata && !inAruba && f.fatta && !f.fatta.a_mano && !f.fatta.aruba && f.fatta.numero
        ? (f.fatta.caricata ? h("span", { class: "bollo attivo" }, "caricata su Aruba") : h("span", { class: "bollo da_completare" }, "da caricare su Aruba")) : null,
      inAruba && inAruba.classe === "rifiutato" && inAruba.dettaglio ? h("span", { class: "nota avviso" }, inAruba.dettaglio) : null,
      h("button", { type: "button", class: f.fatta && !(inAruba && inAruba.rimandabile) ? "leggero" : "primario", onclick: () => { aperta = f.conto_id; ridisegna(); } }, inAruba && inAruba.rimandabile ? "Correggi e rimanda" : (f.fatta ? "Riapri" : "Prepara")),
      !collegata && !inAruba && f.fatta && !f.fatta.a_mano && !f.fatta.aruba && f.fatta.numero ? h("button", { type: "button", class: "leggero", onclick: async (ev) => { ev.currentTarget.disabled = true;
        try { await scrivi("fattura_caricata", f.conto_id, { tavolo: f.tavolo, numero: f.fatta.numero, caricata: !f.fatta.caricata }); ridisegna(); } catch (e) { errore.textContent = (e && e.message) || "Non salvato."; } } },
        f.fatta.caricata ? "Non è su Aruba" : "È già su Aruba") : null,
      f.fatta && !partita ? h("button", { type: "button", class: "leggero", onclick: async (ev) => { ev.currentTarget.disabled = true; try { await scrivi("fattura_non_fatta", f.conto_id, { tavolo: f.tavolo }); detto = "Rimessa fra quelle da fare."; ridisegna(); } catch (e) { errore.textContent = (e && e.message) || "Non salvato."; } } }, "Non è stata fatta") : null);
  };
  // ----- tutte insieme: i file ancora da portare su Aruba -----
  const attesa = collegata ? [] : fatture.daCaricare(lista);
  function daCaricareInsieme() {
    const sbaglio = h("p", { class: "errore", role: "alert" });
    const tutte = async (ev) => {
      sbaglio.textContent = "";
      if (!intest) { sbaglio.textContent = "Prima scrivi i tuoi dati (in alto, «I tuoi dati in fattura»)."; return; }
      const file = [], rotte = [];
      attesa.forEach((f) => { const r = fatture.rifaiFile(intest, f); if (r.errori) rotte.push("n. " + f.fatta.numero + " (" + r.errori.join(" ") + ")"); else file.push(r); });
      if (rotte.length) { sbaglio.textContent = "Non riesco a rifare il file di: " + rotte.join("; ") + ". Riaprila qui sotto e sistemala."; return; }
      const tasto = ev.currentTarget; tasto.disabled = true;
      try {
        const r = await scaricaTutte(file);
        if (r) { detto = r.quanti + (r.quanti === 1 ? " file è" : " file sono") + " " + r.dove + ": trascinali tutti insieme su Aruba, in «Carica fattura». Quando Aruba li ha presi, premi «Le ho caricate su Aruba»."; ridisegna(); return; }
      } catch (e) { sbaglio.textContent = "Non sono riuscito a scrivere i file (" + ((e && e.message) || "errore") + ")."; }
      tasto.disabled = false;
    };
    const caricate = async () => {
      try {
        for (const f of attesa) await scrivi("fattura_caricata", f.conto_id, { tavolo: f.tavolo, numero: f.fatta.numero });
        detto = (attesa.length === 1 ? "Segnata come caricata" : "Segnate come caricate") + " su Aruba: " + attesa.map((f) => f.fatta.numero).join(", ") + ".";
      } catch (e) { errore.textContent = (e && e.message) || "Non salvato."; }
      ridisegna();
    };
    return h("div", { class: "scheda fattura-scheda" },
      h("h3", {}, "Da caricare su Aruba · " + attesa.length),
      (() => { const p = fatture.promemoriaCarico(lista, new Date()); return p && p.dovuto ? h("p", { class: "nota avviso", role: "alert" }, p.testo + ".") : h("p", { class: "nota" }, "Il promemoria arriva ogni venerdì a mezzogiorno, qui e in cima alla Home."); })(),
      h("p", { class: "nota" }, "Fatture già fatte da qui e non ancora portate su Aruba: " + attesa.map((f) => "n. " + f.fatta.numero + " (" + euro(f.importo) + ")").join(", ") + ". Vanno trasmesse entro 12 giorni dalla data del conto."),
      sbaglio,
      h("div", { class: "azioni" },
        h("button", { type: "button", class: "primario", onclick: tutte }, "⬇ Scarica tutte (" + attesa.length + ")"),
        conConferma("Le ho caricate su Aruba", attesa.length === 1 ? "Sì, è su Aruba" : "Sì, tutte e " + attesa.length + " sono su Aruba", caricate, "")));
  }
  const inLavoro = aperta ? lista.find((f) => f.conto_id === aperta) : null;
  // le fatture tornate indietro (scartate, respinte, incerte) stanno in cima: sono quelle da guardare
  const tornate = lista.filter((f) => { const s = fatture.statoAruba(mandate.get(String(f.conto_id))); return !!(s && s.rimandabile); });
  return h("section", {},
    h("div", { class: "testata" }, h("h2", {}, "Fatture ai clienti"),
      intest && !vediMiei ? h("button", { type: "button", class: "leggero", onclick: () => { vediMiei = true; ridisegna(); } }, "I tuoi dati in fattura") : null,
      aruba && !vediAruba ? h("button", { type: "button", class: "leggero", onclick: () => { vediAruba = true; ridisegna(); } }, collegata ? "Aruba: collegata" + (aruba.prova ? " (prova)" : "") : "Collega Aruba") : null),
    messaggio ? h("p", { class: /^(⚠|ATTENZIONE)/.test(messaggio) ? "nota avviso" : "nota" }, (/^(⚠|ATTENZIONE)/.test(messaggio) ? "" : "✓ ") + messaggio) : null,
    errore,
    tornate.length ? h("p", { class: "nota avviso", role: "alert" }, "⚠ " + (tornate.length === 1 ? "Una fattura è tornata indietro" : tornate.length + " fatture sono tornate indietro") + " da Aruba: " + tornate.map((f) => "tavolo " + f.tavolo + " (" + euro(f.importo) + ")").join(", ") + ". Aprile qui sotto con «Correggi e rimanda».") : null,
    !intest || vediMiei ? mieiDati() : null,
    aruba && vediAruba ? collegamento() : null,
    inLavoro ? scheda(inLavoro) : null,
    attesa.length ? daCaricareInsieme() : null,
    h("h3", {}, "Da fare" + (daFare.length ? " · " + daFare.length : "")),
    daFare.length ? h("ul", { class: "lista" }, daFare.map(riga)) : vuoto("Nessuna fattura da fare. Compaiono qui i conti pagati in cassa con «Con fattura: niente scontrino»."),
    fatte.length ? [h("h3", {}, "Fatte"), h("ul", { class: "lista" }, fatte.slice(0, 60).map(riga))] : null,
    h("p", { class: "nota" }, collegata ? "Le fatture partono da qui verso Aruba, che le firma e le manda all'Agenzia. Lo stato si aggiorna aprendo questa pagina."
      : (senzaAruba || "I file scaricati vanno caricati a mano nel pannello di Aruba («Carica fattura», anche tutti insieme). Il promemoria arriva ogni venerdì a mezzogiorno.")));
}
