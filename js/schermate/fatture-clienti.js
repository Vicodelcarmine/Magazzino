// Fatture ai clienti: i conti pagati «con fattura» in cassa. Qui si completano i dati del cliente e si scarica il
// file della fattura (XML) da caricare nel pannello di Aruba. Il file non parte da solo verso nessuno.
// Tutto sta nel registro della cassa (vedi pos/fatture.js): niente tabelle a parte.
import { h, vuoto } from "../dom.js";
import { euro } from "../numeri.js";
import * as fatture from "../pos/fatture.js";

const quando = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : d.toLocaleString("it-IT", { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }); };
const giornoDi = (iso) => { const d = new Date(iso); if (Number.isNaN(d.getTime())) return ""; const p = (n) => String(n).padStart(2, "0"); return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()); };
const CAMPI = [["piva", "Partita IVA o codice fiscale"], ["nome", "Intestare a"], ["indirizzo", "Indirizzo"], ["cap", "CAP"], ["comune", "Comune"], ["provincia", "Prov."], ["recapito", "Codice SDI o PEC"]];
const MIEI = [["nome", "Denominazione"], ["piva", "Partita IVA"], ["cf", "Codice fiscale"], ["regime", "Regime fiscale"], ["indirizzo", "Indirizzo"], ["cap", "CAP"], ["comune", "Comune"], ["provincia", "Prov."], ["email", "Email (facoltativa)"]];
const progressivo = () => { const a = "abcdefghijklmnopqrstuvwxyz0123456789"; let s = ""; for (let i = 0; i < 5; i += 1) s += a[Math.floor(Math.random() * a.length)]; return s; };
function scarica(nome, testo) {
  const url = URL.createObjectURL(new Blob([testo], { type: "application/xml" }));
  const a = h("a", { href: url, download: nome, style: "display:none" });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// Cosa c'è aperto nella pagina: resta fra un ridisegno e l'altro.
let aperta = null, vediMiei = false, detto = "";

export async function pagina(ctx, ridisegna) {
  if (!ctx.titolare) return vuoto("Le fatture le prepara solo il titolare.");
  const eventi = await ctx.dati.eventiCassa();
  const intest = fatture.intestazione(eventi), lista = fatture.daFatturare(eventi), noti = fatture.clienti(eventi);
  const daFare = lista.filter((f) => !f.fatta), fatte = lista.filter((f) => f.fatta);
  const messaggio = detto; detto = "";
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

  // ----- una fattura da preparare -----
  function scheda(f) {
    const campi = {}, k = f.cliente || {};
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
      const esito = fatture.fattura(intest, cli, { numero: n, data: data.value, importo: f.importo, descrizione: descrizione.value, quantita: quantita.value, pagamenti: f.pagamenti, progressivo: progressivo() });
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
        h("label", {}, h("span", {}, "Numero"), numero), h("label", {}, h("span", {}, "Data"), data),
        h("label", { class: "larga" }, h("span", {}, "Descrizione"), descrizione), h("label", {}, h("span", {}, "Quantità"), quantita)),
      h("p", { class: "nota" }, "Il numero deve seguire l'ultimo che hai usato: guarda su Aruba qual è. IVA al 10% compresa nel prezzo: imponibile " + euro(Math.round(f.importo / 1.1 * 100) / 100) + ", IVA " + euro(f.importo - Math.round(f.importo / 1.1 * 100) / 100) + "."),
      sbaglio,
      h("div", { class: "azioni" },
        h("button", { type: "button", class: "primario", onclick: fai }, f.fatta ? "⬇ Scarica di nuovo il file" : "⬇ Scarica il file per Aruba"),
        h("button", { type: "button", onclick: soloCliente }, "Salva solo i dati del cliente"),
        f.fatta ? null : h("button", { type: "button", class: "leggero", onclick: aMano }, "L'ho già fatta a mano su Aruba"),
        h("button", { type: "button", class: "leggero", onclick: () => { aperta = null; ridisegna(); } }, "Chiudi")));
  }

  const riga = (f) => {
    const manca = f.cliente ? fatture.mancaAlCliente(f.cliente) : null;
    return h("li", { class: "riga" },
      h("strong", {}, "Tavolo " + f.tavolo + " · " + euro(f.importo)), h("span", { class: "nota" }, quando(f.il)),
      f.cliente ? h("span", {}, fatture.clienteInBreve(f.cliente)) : h("span", { class: "nota" }, "cliente da scrivere"),
      f.fatta ? h("span", { class: "bollo attivo" }, f.fatta.a_mano ? "fatta a mano" : "n. " + f.fatta.numero)
        : h("span", { class: "bollo da_completare" }, !f.cliente ? "mancano i dati" : (manca.length ? "dati da completare" : "pronta")),
      f.fatta && f.fatta.file ? h("span", { class: "nota" }, f.fatta.file) : null,
      h("button", { type: "button", class: f.fatta ? "leggero" : "primario", onclick: () => { aperta = f.conto_id; ridisegna(); } }, f.fatta ? "Riapri" : "Prepara"),
      f.fatta ? h("button", { type: "button", class: "leggero", onclick: async (ev) => { ev.currentTarget.disabled = true; try { await scrivi("fattura_non_fatta", f.conto_id, { tavolo: f.tavolo }); detto = "Rimessa fra quelle da fare."; ridisegna(); } catch (e) { errore.textContent = (e && e.message) || "Non salvato."; } } }, "Non è stata fatta") : null);
  };
  const inLavoro = aperta ? lista.find((f) => f.conto_id === aperta) : null;
  return h("section", {},
    h("div", { class: "testata" }, h("h2", {}, "Fatture ai clienti"),
      intest && !vediMiei ? h("button", { type: "button", class: "leggero", onclick: () => { vediMiei = true; ridisegna(); } }, "I tuoi dati in fattura") : null),
    messaggio ? h("p", { class: "nota" }, "✓ " + messaggio) : null,
    errore,
    !intest || vediMiei ? mieiDati() : null,
    inLavoro ? scheda(inLavoro) : null,
    h("h3", {}, "Da fare" + (daFare.length ? " · " + daFare.length : "")),
    daFare.length ? h("ul", { class: "lista" }, daFare.map(riga)) : vuoto("Nessuna fattura da fare. Compaiono qui i conti pagati in cassa con «Con fattura: niente scontrino»."),
    fatte.length ? [h("h3", {}, "Fatte"), h("ul", { class: "lista" }, fatte.slice(0, 60).map(riga))] : null,
    h("p", { class: "nota" }, "Il file scaricato va caricato a mano nel pannello di Aruba: è Aruba che lo firma e lo manda. Da qui non parte niente da solo."));
}
