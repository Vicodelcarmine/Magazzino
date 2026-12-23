// Le prenotazioni tenute dentro il magazzino (vedi archivio/migrazioni/0045_prenotazioni.sql): per i ristoranti
// che non hanno il programma del menu di Vico del Carmine. Qui ci sono le regole (cosa è una prenotazione valida,
// i conti del giorno) e il piccolo programma di Google che legge le email di TheFork e le consegna al magazzino.
// La cassa le legge con la stessa «porta» di Vico: vedi pos/porta-menu.js (creaPortaInterna).

export const FONTI = { telefono: "Telefono", thefork: "TheFork", sito: "Sito", altro: "Altro" };
// Le fonti che si possono scegliere scrivendo a mano: TheFork no, arriva solo dalle sue email.
export const FONTI_A_MANO = ["telefono", "sito", "altro"];
export const STATI = { attesa: "da aspettare", arrivati: "arrivati", annullata: "annullata", non_venuti: "non venuti" };

const GIORNO = /^\d{4}-\d{2}-\d{2}$/;
const ORA = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

// Il giorno N giorni dopo (o prima, con N negativo). I conti si fanno sulle date, senza fusi.
export function giornoDopo(giorno, n) {
  const d = new Date(giorno + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + (n || 0));
  return d.toISOString().slice(0, 10);
}
// «mar 30 dic»
export function giornoInParole(giorno) {
  const d = new Date(giorno + "T12:00:00Z");
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("it-IT", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}
// «2030» o «20.30» o «20» → «20:30», «20:00». Vuoto resta vuoto; null = non è un'ora.
export function oraPulita(testo) {
  const t = String(testo == null ? "" : testo).trim();
  if (!t) return "";
  const m = /^(\d{1,2})(?:[:.,\s]?(\d{2}))?$/.exec(t);
  if (!m) return null;
  const ora = ("0" + m[1]).slice(-2) + ":" + (m[2] || "00");
  return ORA.test(ora) ? ora : null;
}

// Ciò che si scrive nel modulo → i dati da mandare all'archivio. { ok, dati } oppure { ok: false, errore }.
export function daModulo(d, oggi) {
  const nome = String((d && d.nome) || "").trim().slice(0, 80);
  if (!nome) return { ok: false, errore: "Scrivi il nome di chi prenota." };
  const persone = Math.round(Number(String((d && d.persone) || "").replace(/\D/g, "")));
  if (!(persone >= 1 && persone <= 500)) return { ok: false, errore: "Scrivi per quante persone." };
  const ora = oraPulita(d.ora);
  if (ora == null) return { ok: false, errore: "L'ora non è scritta bene: per esempio 20:30." };
  const sera = String(d.sera || oggi || "").slice(0, 10);
  if (!GIORNO.test(sera)) return { ok: false, errore: "Scegli il giorno." };
  const fonte = FONTI_A_MANO.indexOf(d.fonte) >= 0 ? d.fonte : "telefono";
  const dati = { sera: sera, ora: ora, nome: nome, persone: persone, telefono: String(d.telefono || "").trim().slice(0, 40),
    nota: String(d.nota || "").trim().slice(0, 300), fonte: fonte };
  if (d.id) dati.id = d.id;
  return { ok: true, dati: dati };
}

// I conti di un giorno, senza le annullate: quante prenotazioni e persone, di cui TheFork, e quante già arrivate.
export function riassunto(lista) {
  const t = { prenotazioni: 0, persone: 0, thefork: 0, personeThefork: 0, arrivate: 0, personeArrivate: 0 };
  (lista || []).forEach((p) => {
    if (!p || p.stato === "annullata") return;
    const n = Math.max(0, Number(p.persone) || 0);
    t.prenotazioni += 1; t.persone += n;
    if (p.fonte === "thefork") { t.thefork += 1; t.personeThefork += n; }
    if (p.stato === "arrivati") { t.arrivate += 1; t.personeArrivate += n; }
  });
  return t;
}
// TheFork fa pagare i coperti PRENOTATI: se al tavolo erano meno, va corretto sul sito di TheFork.
// null = niente da fare; altrimenti la frase da mostrare.
export function daCorreggereSuThefork(p) {
  if (!p || p.fonte !== "thefork" || p.stato !== "arrivati" || p.coperti == null) return null;
  const veri = Number(p.coperti), prenotati = Number(p.persone);
  if (!(veri >= 1) || !(veri < prenotati)) return null;
  return "Al tavolo erano " + veri + " su " + prenotati + " prenotati: correggi i coperti su TheFork.";
}

// ----- il programma di Google che legge le email di TheFork (va nell'account Gmail dove arrivano) -----
// Legge SOLO le email di info-reservation@thefork.com, in sola lettura, e consegna al magazzino: codice della
// prenotazione, giorno, nome, telefono, persone, percentuale della promozione. Ogni 5 minuti.
export function programmaThefork(urlArchivio, chiavePubblica, chiave) {
  return `// Dalle email di TheFork alle prenotazioni del Magazzino.
// Legge la posta in sola lettura: non cancella, non sposta, non invia niente. Guarda solo le email di TheFork.
//   installa()  da premere UNA volta: fa partire raccogli() ogni 5 minuti e fa subito un primo giro
//   prova()     legge le email degli ultimi 30 giorni e dice cosa ha capito, SENZA consegnare niente
//               e senza scrivere nomi o numeri di telefono nel registro
//   raccogli()  consegna le prenotazioni nuove, le modifiche e le cancellazioni degli ultimi 3 giorni

const ARCHIVIO = ${JSON.stringify(String(urlArchivio).replace(/\/+$/, "") + "/rest/v1/rpc/prenotazioni_thefork")};
const CHIAVE_PUBBLICA = ${JSON.stringify(chiavePubblica)};
const CHIAVE = ${JSON.stringify(chiave)};
const MITTENTE = "info-reservation@thefork.com";
const QUANTE_VISTE = 500;

// le email scrivono alcuni segni in codice: «=» può essere &#x3D; e l'apostrofo &#x27;
function decodifica(s) {
  return String(s || "")
    .replace(/&#x([0-9a-f]+);/gi, function (_, n) { return String.fromCharCode(parseInt(n, 16)); })
    .replace(/&#(\\d+);/g, function (_, n) { return String.fromCharCode(Number(n)); })
    .replace(/&amp;/g, "&");
}

// il corpo dell'email (HTML) → le righe di testo, senza tag e senza righe vuote
function righeDi(html) {
  return decodifica(html)
    .replace(/<(style|script|head)[\\s\\S]*?<\\/\\1>/gi, " ")
    .replace(/<br\\s*\\/?>|<\\/(td|tr|p|div|table|h\\d|li)>/gi, "\\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&agrave;/g, "à").replace(/&egrave;/g, "è").replace(/&eacute;/g, "é").replace(/&igrave;/g, "ì")
    .replace(/&ograve;/g, "ò").replace(/&ugrave;/g, "ù")
    .split("\\n").map(function (r) { return r.replace(/\\s+/g, " ").trim(); }).filter(Boolean);
}

// la riga subito dopo un'etichetta («Persone» → «4 persone»); vuoto se dopo c'è già un'altra etichetta
const ETICHETTE = ["Numero di telefono", "Email", "Persone", "Promozione", "Data", "Ora", "Vedi i dettagli", "Hai bisogno di aiuto?"];
function dopo(righe, etichetta) {
  const i = righe.indexOf(etichetta);
  if (i < 0 || i + 1 >= righe.length) return "";
  return ETICHETTE.indexOf(righe[i + 1]) >= 0 ? "" : righe[i + 1];
}

// un'email → una prenotazione. Il giorno e il codice stanno nel link «Vedi i dettagli».
function leggiEmail(html) {
  const righe = righeDi(html);
  const pulito = decodifica(html).replace(/%2F/gi, "/").replace(/%3F/gi, "?").replace(/%3D/gi, "=").replace(/%26/gi, "&");
  const link = pulito.match(/manager\\.thefork\\.com\\/booking\\/(\\d{4}-\\d{2}-\\d{2})[^"'\\s<>]*?reservationId=([\\w-]+)/i);
  const soloCodice = pulito.match(/reservationId=([\\w-]+)/i);
  const inizio = righe.findIndex(function (r) { return /^Hai ricevuto una (nuova prenotazione|modifica della prenotazione)/i.test(r); });
  const persone = (dopo(righe, "Persone").match(/\\d{1,3}/) || [""])[0];
  const promo = dopo(righe, "Promozione");
  const percento = (promo.match(/(\\d{1,3})\\s*%/) || [])[1];
  const ora = (dopo(righe, "Ora").match(/^([01]?\\d|2[0-3])[:.]([0-5]\\d)/) || []);
  return {
    id: link ? link[2] : (soloCodice ? soloCodice[1] : ""),
    sera: link ? link[1] : "",
    nome: inizio >= 0 && righe[inizio + 1] && ETICHETTE.indexOf(righe[inizio + 1]) < 0 ? righe[inizio + 1] : "",
    telefono: dopo(righe, "Numero di telefono"),
    persone: persone ? Number(persone) : null,
    promo: promo,
    sconto: percento ? Number(percento) : 0,
    ora: ora.length ? ("0" + ora[1]).slice(-2) + ":" + ora[2] : "",
  };
}

// che email è, dall'oggetto: "nuova", "modifica", "annulla" oppure "" (non ci interessa)
function azioneDi(oggetto) {
  const o = String(oggetto || "");
  if (/^Nuova prenotazione/i.test(o)) return "nuova";
  if (/^Prenotazione modificata/i.test(o)) return "modifica";
  if (/annull|cancell|disdett|cancel/i.test(o)) return "annulla";
  return "";
}

// la riga da consegnare al magazzino; null = email non capita
function rigaDa(azione, e) {
  if (!e.id) return null;
  if (azione === "annulla") return { azione: azione, id: e.id };
  if (azione === "nuova" && (!e.sera || !e.persone)) return null;
  const riga = { azione: azione, id: e.id, sera: e.sera, nome: e.nome, telefono: e.telefono, persone: e.persone, ora: e.ora };
  // in un'email di modifica senza la riga «Promozione» lo sconto non si tocca
  if (azione === "nuova" || e.promo) riga.sconto = e.sconto;
  return riga;
}

function corpoHtml(msg) {
  let trovato = "";
  (function scendi(p) {
    if (!p || trovato) return;
    if (p.mimeType === "text/html" && p.body && p.body.data) {
      trovato = Utilities.newBlob(Utilities.base64DecodeWebSafe(p.body.data)).getDataAsString("UTF-8");
      return;
    }
    (p.parts || []).forEach(scendi);
  })(msg.payload);
  return trovato;
}

// le email di TheFork degli ultimi giorni, dalla più vecchia alla più nuova
function messaggi(giorni) {
  const trovati = Gmail.Users.Messages.list("me", { q: "from:" + MITTENTE + " newer_than:" + giorni + "d", maxResults: 100 }).messages || [];
  const lista = [];
  trovati.forEach(function (m) {
    const msg = Gmail.Users.Messages.get("me", m.id, { format: "full" });
    const testa = {};
    ((msg.payload && msg.payload.headers) || []).forEach(function (h) { testa[h.name.toLowerCase()] = h.value; });
    if (String(testa.from || "").toLowerCase().indexOf(MITTENTE) < 0) return;
    lista.push({ id: m.id, oggetto: testa.subject || "", quando: Number(msg.internalDate) || 0, html: corpoHtml(msg) });
  });
  return lista.sort(function (a, b) { return a.quando - b.quando; });
}

function raccogli() {
  const memoria = PropertiesService.getScriptProperties();
  let viste = [];
  try { viste = JSON.parse(memoria.getProperty("viste") || "[]"); } catch (e) { viste = []; }
  const righe = [], nuoveViste = [];
  let nonCapite = 0;
  messaggi(3).forEach(function (m) {
    if (viste.indexOf(m.id) >= 0) return;
    const azione = azioneDi(m.oggetto);
    if (!azione) { nuoveViste.push(m.id); return; }
    const riga = rigaDa(azione, leggiEmail(m.html));
    if (!riga) { nonCapite += 1; return; }
    righe.push(riga);
    nuoveViste.push(m.id);
  });
  // si chiama anche senza novità: il magazzino vede che il collegamento è vivo
  const risposta = UrlFetchApp.fetch(ARCHIVIO, {
    method: "post", contentType: "application/json", muteHttpExceptions: true,
    headers: { apikey: CHIAVE_PUBBLICA },
    payload: JSON.stringify({ chiave: CHIAVE, righe: righe }),
  });
  if (risposta.getResponseCode() !== 200) {
    throw new Error("Il magazzino non ha accettato la consegna: " + risposta.getResponseCode() + " " + risposta.getContentText().slice(0, 200));
  }
  if (nuoveViste.length) memoria.setProperty("viste", JSON.stringify(viste.concat(nuoveViste).slice(-QUANTE_VISTE)));
  const esito = JSON.parse(risposta.getContentText() || "{}");
  console.log("Consegnate " + righe.length + " email: " + (esito.nuove || 0) + " prenotazioni nuove, " + (esito.cambiate || 0) + " modificate, "
    + (esito.annullate || 0) + " annullate, " + (esito.gia || 0) + " già note, " + (esito.scartate || 0) + " scartate.");
  // un'email non capita ferma il giro con un errore: così Google avvisa con la sua email di riepilogo
  if (nonCapite) throw new Error(nonCapite + " email di TheFork non capite: il formato potrebbe essere cambiato. Lancia prova() e manda il registro a chi ti segue.");
}

// Per controllare, senza consegnare niente e senza scrivere nomi o numeri.
function prova() {
  const lista = messaggi(30);
  console.log("Email di TheFork trovate negli ultimi 30 giorni: " + lista.length);
  lista.slice(-15).forEach(function (m) {
    const azione = azioneDi(m.oggetto), e = leggiEmail(m.html);
    console.log(Utilities.formatDate(new Date(m.quando), "Europe/Rome", "dd/MM HH:mm") + " · " + (azione || "altra email (non serve)")
      + " · codice " + (e.id ? "sì" : "NO") + " · giorno " + (e.sera || "NO") + " · nome " + (e.nome ? "sì" : "NO")
      + " · telefono " + (e.telefono ? "sì" : "NO") + " · persone " + (e.persone || "NO") + " · ora " + (e.ora || "non c'è")
      + " · promozione " + (e.promo ? (e.sconto ? e.sconto + "%" : "sì, senza percentuale") : "nessuna"));
  });
  console.log("Non ho consegnato niente al magazzino.");
}

// Da premere UNA volta.
function installa() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "raccogli") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("raccogli").timeBased().everyMinutes(5).create();
  raccogli();
}
`;
}

// Il file dei permessi: SOLA LETTURA della posta, più il minimo per consegnare e per partire da solo.
export function manifestoThefork() {
  return JSON.stringify({
    timeZone: "Europe/Rome",
    dependencies: { enabledAdvancedServices: [{ userSymbol: "Gmail", version: "v1", serviceId: "gmail" }] },
    exceptionLogging: "STACKDRIVER",
    runtimeVersion: "V8",
    oauthScopes: [
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/script.external_request",
      "https://www.googleapis.com/auth/script.scriptapp",
    ],
  }, null, 2);
}
