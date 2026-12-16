// Le fatture ai clienti (tappa 10): chi paga «con fattura» non ha lo scontrino, e qui si prepara il file della
// fattura elettronica (XML, formato FPR12) da caricare a mano nel pannello di Aruba.
//
// Niente tabelle nuove: tutto sta nel registro della cassa, come ogni altra cosa.
//   fattura_cliente      { cliente }                       sul conto: a chi va intestata (scritto in cassa o dal magazzino)
//   fattura_fatta        { numero, data, file, cliente, importo, descrizione, quantita } oppure { a_mano: true }
//   fattura_non_fatta    {}                                rimette il conto fra quelli da fatturare
//   fattura_intestazione { ...i dati di chi emette }       senza conto: vale l'ultima
// I clienti «ricordati» sono quelli già scritti in questi eventi: non c'è un'anagrafica a parte.
import * as regole from "./regole.js";

const testo = (v, max) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max || 200);
const datiDi = (e) => { if (e && typeof e.dati === "object" && e.dati) return e.dati; try { return JSON.parse((e && e.dati) || "{}") || {}; } catch (x) { return {}; } };
const centesimi = (n) => Math.round((Number(n) || 0) * 100);

// Il codice di Aruba come «trasmittente»: è lei che manda la fattura all'Agenzia (dato pubblico, uguale per tutti).
export const TRASMITTENTE = "01879020517";
export const DESCRIZIONE = "Pasti completi";

// I dati del cliente ripuliti. «recapito» è il campo unico della cassa: con la chiocciola è una PEC, senza è il codice SDI.
// Nel campo della partita IVA può finire un codice fiscale di persona (16 caratteri): va al suo posto.
export function pulisciCliente(input) {
  const i = input || {};
  let piva = testo(i.piva, 30).toUpperCase().replace(/[\s.\-]/g, "");
  if (/^IT\d{11}$/.test(piva)) piva = piva.slice(2);
  let cf = testo(i.cf, 30).toUpperCase().replace(/[\s.\-]/g, "");
  if (!cf && /^[A-Z0-9]{16}$/.test(piva) && !/^\d+$/.test(piva)) { cf = piva; piva = ""; }
  let sdi = testo(i.sdi, 20).toUpperCase().replace(/\s/g, ""), pec = testo(i.pec, 256).toLowerCase().replace(/\s/g, "");
  const recapito = testo(i.recapito, 256).replace(/\s/g, "");
  if (recapito) { if (recapito.indexOf("@") >= 0) pec = recapito.toLowerCase(); else sdi = recapito.toUpperCase(); }
  return { piva: piva, cf: cf, nome: testo(i.nome, 80), indirizzo: testo(i.indirizzo, 60), cap: testo(i.cap, 10).replace(/\D/g, "").slice(0, 5),
    comune: testo(i.comune, 60), provincia: testo(i.provincia, 4).toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2), sdi: sdi.slice(0, 7), pec: pec };
}
export const clienteVuoto = (c) => { const p = pulisciCliente(c); return !Object.keys(p).some((k) => p[k]); };
export const recapito = (c) => (c && (c.sdi || c.pec)) || "";
// Cosa manca perché il file si possa fare. Vuoto = pronto.
export function mancaAlCliente(c) {
  const p = pulisciCliente(c), manca = [];
  if (!p.nome) manca.push("a chi intestarla");
  if (!p.piva && !p.cf) manca.push("partita IVA o codice fiscale");
  else if (p.piva && !/^\d{11}$/.test(p.piva)) manca.push("la partita IVA ha 11 cifre");
  else if (p.cf && !/^(\d{11}|[A-Z0-9]{16})$/.test(p.cf)) manca.push("il codice fiscale ha 16 caratteri (o 11 cifre)");
  if (!p.indirizzo) manca.push("indirizzo");
  if (!/^\d{5}$/.test(p.cap)) manca.push("CAP (5 cifre)");
  if (!p.comune) manca.push("comune");
  if (p.sdi && !/^[A-Z0-9]{7}$/.test(p.sdi)) manca.push("il codice SDI ha 7 caratteri");
  if (p.pec && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(p.pec)) manca.push("la PEC non sembra un indirizzo");
  return manca;
}
export const clienteInBreve = (c) => { const p = pulisciCliente(c); return [p.nome, p.piva ? "P.IVA " + p.piva : (p.cf ? "C.F. " + p.cf : "")].filter(Boolean).join(" · "); };

// I clienti già scritti una volta, il più recente per ognuno (stessa partita IVA o codice fiscale), in ordine di nome.
export function clienti(eventi) {
  const per = new Map();
  regole.inOrdine((eventi || []).filter((e) => e.tipo === "fattura_cliente" || e.tipo === "fattura_fatta")).forEach((e) => {
    const d = datiDi(e);
    if (!d.cliente || clienteVuoto(d.cliente)) return;
    const c = pulisciCliente(d.cliente), chiave = c.piva || c.cf || c.nome.toLowerCase();
    if (chiave) per.set(chiave, c);
  });
  return Array.from(per.values()).sort((a, b) => a.nome.localeCompare(b.nome, "it"));
}
// Ciò che risponde l'archivio europeo delle partite IVA (VIES), messo nei campi del cliente.
// L'indirizzo arriva su più righe: «VIA ROMA 1 \n50100 FIRENZE FI\n». Quello che non si capisce resta nell'indirizzo.
export function daVies(r) {
  const pulito = (v) => { const t = testo(v, 200); return /^-+$/.test(t) ? "" : t; };
  const nome = pulito(r && r.nome), righe = String((r && r.indirizzo) || "").split(/\r?\n/).map((x) => pulito(x)).filter(Boolean);
  const out = { nome: nome, indirizzo: "", cap: "", comune: "", provincia: "" };
  const m = righe.length ? /^(\d{5})\s+(.+?)(?:\s+([A-Z]{2}))?$/.exec(righe[righe.length - 1]) : null;
  if (m) { out.cap = m[1]; out.comune = m[2]; out.provincia = m[3] || ""; righe.pop(); }
  out.indirizzo = righe.join(" ").slice(0, 60);
  return out;
}
// La frase per chi ha premuto «Cerca». esito = ciò che ha risposto l'archivio ({ esito, nome, indirizzo }) o l'errore.
export function esitoRicerca(r, errore) {
  if (errore) return errore.tipo === "rete" ? "Senza rete non posso cercarla: scrivi i dati a mano." : "La ricerca non è disponibile: scrivi i dati a mano.";
  if (r && r.esito === "trovata") return "";
  if (r && r.esito === "formato") return "La partita IVA ha 11 cifre.";
  if (r && r.esito === "non_trovata") return "Non è nell'archivio europeo delle partite IVA: scrivi i dati a mano.";
  return "L'archivio europeo adesso non risponde: scrivi i dati a mano (o riprova fra poco).";
}
const semplice = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
export function cercaClienti(lista, scritto) {
  const q = semplice(scritto).trim();
  if (!q) return lista || [];
  return (lista || []).filter((c) => semplice(c.nome).indexOf(q) >= 0 || c.piva.indexOf(q) >= 0 || semplice(c.cf).indexOf(q) >= 0);
}

// Chi emette la fattura: l'ultima intestazione scritta. null = mai scritta.
export function pulisciIntestazione(input) {
  const i = input || {}, c = pulisciCliente(i);
  return { piva: c.piva, cf: c.cf, nome: c.nome, indirizzo: c.indirizzo, cap: c.cap, comune: c.comune, provincia: c.provincia,
    regime: (testo(i.regime, 4).toUpperCase() || "RF01"), email: testo(i.email, 256), trasmittente: testo(i.trasmittente, 28).replace(/\s/g, "") || TRASMITTENTE };
}
export function mancaAllIntestazione(i) {
  const p = pulisciIntestazione(i), manca = [];
  if (!p.nome) manca.push("denominazione");
  if (!/^\d{11}$/.test(p.piva)) manca.push("partita IVA (11 cifre)");
  if (!p.indirizzo) manca.push("indirizzo");
  if (!/^\d{5}$/.test(p.cap)) manca.push("CAP");
  if (!p.comune) manca.push("comune");
  if (!/^RF\d{2}$/.test(p.regime)) manca.push("regime fiscale (es. RF01)");
  return manca;
}
export function intestazione(eventi) {
  const lista = regole.inOrdine((eventi || []).filter((e) => e.tipo === "fattura_intestazione"));
  return lista.length ? pulisciIntestazione(datiDi(lista[lista.length - 1])) : null;
}
// I dati di chi emette, letti da una fattura già fatta con Aruba (il file XML scaricato dal suo pannello).
export function intestazioneDaXml(xml) {
  const s = String(xml || ""), pezzo = (da, nome) => { const m = new RegExp("<" + nome + ">([\\s\\S]*?)</" + nome + ">").exec(da || ""); return m ? m[1] : ""; };
  const chiaro = (v) => v.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&").trim();
  const ced = pezzo(s, "CedentePrestatore");
  if (!ced) return null;
  const sede = pezzo(ced, "Sede"), ana = pezzo(ced, "Anagrafica");
  return pulisciIntestazione({ piva: chiaro(pezzo(pezzo(ced, "IdFiscaleIVA"), "IdCodice")), cf: chiaro(pezzo(ced, "CodiceFiscale")),
    nome: chiaro(pezzo(ana, "Denominazione")) || [chiaro(pezzo(ana, "Nome")), chiaro(pezzo(ana, "Cognome"))].filter(Boolean).join(" "),
    regime: chiaro(pezzo(ced, "RegimeFiscale")), indirizzo: [chiaro(pezzo(sede, "Indirizzo")), chiaro(pezzo(sede, "NumeroCivico"))].filter(Boolean).join(" "),
    cap: chiaro(pezzo(sede, "CAP")), comune: chiaro(pezzo(sede, "Comune")), provincia: chiaro(pezzo(sede, "Provincia")),
    email: chiaro(pezzo(pezzo(ced, "Contatti"), "Email")), trasmittente: chiaro(pezzo(pezzo(s, "IdTrasmittente"), "IdCodice")) });
}

// I conti con almeno un pagamento «con fattura»: uno per conto, il più recente in cima.
// fatta = { numero, data, file, a_mano } quando la fattura è già stata fatta, altrimenti null.
export function daFatturare(eventi) {
  const out = [];
  regole.conti(eventi).forEach((c) => {
    if (c.stato === "annullato") return;
    const tutti = c.stato === "incassato" && c.incasso && Array.isArray(c.incasso.pagamenti) ? c.incasso.pagamenti : (c.pagamenti || []);
    const suoi = tutti.filter((p) => p && p.fattura === true);
    if (!suoi.length) return;
    out.push({ conto_id: c.id, tavolo: c.tavolo, il: c.chiuso_il || suoi[suoi.length - 1].il || c.aperto_il || "", aperto: c.stato === "aperto", coperti: Number(c.coperti) || 0,
      importo: suoi.reduce((s, p) => s + centesimi(p.importo), 0) / 100, pagamenti: suoi.map((p) => ({ modo: p.modo, importo: centesimi(p.importo) / 100 })),
      cliente: c.fatturaCliente ? pulisciCliente(c.fatturaCliente) : null, fatta: c.fattura || null });
  });
  return out.sort((a, b) => String(b.il).localeCompare(String(a.il)));
}
// Il numero da proporre: quello dell'ultima fattura fatta da qui, più uno («7/C» → «8/C»). Vuoto se è la prima.
export function prossimoNumero(eventi) {
  const fatte = regole.inOrdine((eventi || []).filter((e) => e.tipo === "fattura_fatta")).map(datiDi).filter((d) => d.numero && !d.a_mano);
  if (!fatte.length) return "";
  const ultimo = String(fatte[fatte.length - 1].numero), m = /\d+/.exec(ultimo);
  return m ? ultimo.slice(0, m.index) + (Number(m[0]) + 1) + ultimo.slice(m.index + m[0].length) : "";
}
export const numeroUsato = (eventi, numero) => (eventi || []).some((e) => e.tipo === "fattura_fatta" && String(datiDi(e).numero || "").trim().toLowerCase() === String(numero || "").trim().toLowerCase() && !datiDi(e).a_mano);

// Nel file vanno solo lettere «latine»: virgolette e trattini tipografici diventano quelli semplici, il resto «?».
const latino = (s) => String(s == null ? "" : s).replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/€/g, "EUR").replace(/[^ -~ -ÿ]/g, "?");
const x = (s) => latino(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const riga = (rientro, nome, valore) => (valore === "" || valore == null ? "" : rientro + "<" + nome + ">" + x(valore) + "</" + nome + ">\n");
const MODALITA = { contanti: "MP01", carta: "MP08", thefork: "MP08" };

// Il file della fattura. Prezzi IVA compresa al 10%: l'imponibile è il totale diviso 1,1 e l'imposta è il resto,
// così imponibile + imposta fanno esattamente quello che il cliente ha pagato.
// f = { numero, data: "AAAA-MM-GG", importo, descrizione, quantita, pagamenti: [{ modo, importo }], progressivo (5 caratteri) }
// Rende { errori: [...] } oppure { xml, file, imponibile, imposta, totale }.
export function fattura(intest, cliente, f) {
  const ced = pulisciIntestazione(intest), cli = pulisciCliente(cliente), errori = [];
  const mi = mancaAllIntestazione(ced), mc = mancaAlCliente(cli);
  if (mi.length) errori.push("Nei tuoi dati manca: " + mi.join(", ") + ".");
  if (mc.length) errori.push("Nei dati del cliente manca: " + mc.join(", ") + ".");
  const numero = testo(f && f.numero, 20), data = testo(f && f.data, 10), totale = centesimi(f && f.importo);
  const quantita = Math.max(1, Math.round(Number(f && f.quantita) || 1)), descrizione = testo(f && f.descrizione, 200) || DESCRIZIONE;
  const progressivo = testo(f && f.progressivo, 5).replace(/[^A-Za-z0-9]/g, "");
  if (!numero) errori.push("Manca il numero della fattura.");
  else if (!/\d/.test(numero)) errori.push("Nel numero della fattura ci vuole almeno una cifra.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) errori.push("Manca la data della fattura.");
  if (totale <= 0) errori.push("L'importo della fattura è zero.");
  if (!progressivo) errori.push("Manca il progressivo del file.");
  if (errori.length) return { errori: errori };
  const imponibile = Math.round(totale / 1.1), imposta = totale - imponibile;
  const unitario = Number((totale / 1.1 / quantita / 100).toFixed(8)), soldi = (c) => (c / 100).toFixed(2);
  const pagamenti = ((f && f.pagamenti) || []).filter((p) => centesimi(p.importo) > 0);
  const paga = pagamenti.length && pagamenti.reduce((s, p) => s + centesimi(p.importo), 0) === totale ? pagamenti : [{ modo: (pagamenti[0] && pagamenti[0].modo) || "carta", importo: totale / 100 }];
  const xml = '<?xml version="1.0" encoding="utf-8"?>\n'
    + '<FatturaElettronica versione="FPR12" xmlns="http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2">\n'
    + '  <FatturaElettronicaHeader xmlns="">\n'
    + "    <DatiTrasmissione>\n      <IdTrasmittente>\n" + riga("        ", "IdPaese", "IT") + riga("        ", "IdCodice", ced.trasmittente) + "      </IdTrasmittente>\n"
    + riga("      ", "ProgressivoInvio", progressivo) + riga("      ", "FormatoTrasmissione", "FPR12") + riga("      ", "CodiceDestinatario", cli.sdi || "0000000")
    + (!cli.sdi && cli.pec ? riga("      ", "PECDestinatario", cli.pec) : "") + "    </DatiTrasmissione>\n"
    + "    <CedentePrestatore>\n      <DatiAnagrafici>\n        <IdFiscaleIVA>\n" + riga("          ", "IdPaese", "IT") + riga("          ", "IdCodice", ced.piva) + "        </IdFiscaleIVA>\n"
    + riga("        ", "CodiceFiscale", ced.cf) + "        <Anagrafica>\n" + riga("          ", "Denominazione", ced.nome) + "        </Anagrafica>\n" + riga("        ", "RegimeFiscale", ced.regime)
    + "      </DatiAnagrafici>\n      <Sede>\n" + riga("        ", "Indirizzo", ced.indirizzo) + riga("        ", "CAP", ced.cap) + riga("        ", "Comune", ced.comune) + riga("        ", "Provincia", ced.provincia) + riga("        ", "Nazione", "IT")
    + "      </Sede>\n" + (ced.email ? "      <Contatti>\n" + riga("        ", "Email", ced.email) + "      </Contatti>\n" : "") + "    </CedentePrestatore>\n"
    + "    <CessionarioCommittente>\n      <DatiAnagrafici>\n"
    + (cli.piva ? "        <IdFiscaleIVA>\n" + riga("          ", "IdPaese", "IT") + riga("          ", "IdCodice", cli.piva) + "        </IdFiscaleIVA>\n" : "")
    + riga("        ", "CodiceFiscale", cli.cf) + "        <Anagrafica>\n" + riga("          ", "Denominazione", cli.nome) + "        </Anagrafica>\n"
    + "      </DatiAnagrafici>\n      <Sede>\n" + riga("        ", "Indirizzo", cli.indirizzo) + riga("        ", "CAP", cli.cap) + riga("        ", "Comune", cli.comune) + riga("        ", "Provincia", cli.provincia) + riga("        ", "Nazione", "IT")
    + "      </Sede>\n    </CessionarioCommittente>\n  </FatturaElettronicaHeader>\n"
    + '  <FatturaElettronicaBody xmlns="">\n    <DatiGenerali>\n      <DatiGeneraliDocumento>\n'
    + riga("        ", "TipoDocumento", "TD01") + riga("        ", "Divisa", "EUR") + riga("        ", "Data", data) + riga("        ", "Numero", numero) + riga("        ", "ImportoTotaleDocumento", soldi(totale))
    + "      </DatiGeneraliDocumento>\n    </DatiGenerali>\n    <DatiBeniServizi>\n      <DettaglioLinee>\n"
    + riga("        ", "NumeroLinea", "1") + riga("        ", "Descrizione", descrizione) + riga("        ", "Quantita", quantita.toFixed(2)) + riga("        ", "PrezzoUnitario", unitario.toFixed(8))
    + riga("        ", "PrezzoTotale", (unitario * quantita).toFixed(8)) + riga("        ", "AliquotaIVA", "10.00")
    + "      </DettaglioLinee>\n      <DatiRiepilogo>\n" + riga("        ", "AliquotaIVA", "10.00") + riga("        ", "ImponibileImporto", soldi(imponibile)) + riga("        ", "Imposta", soldi(imposta))
    + "      </DatiRiepilogo>\n    </DatiBeniServizi>\n    <DatiPagamento>\n" + riga("      ", "CondizioniPagamento", "TP02")
    + paga.map((p) => "      <DettaglioPagamento>\n" + riga("        ", "ModalitaPagamento", MODALITA[p.modo] || "MP08") + riga("        ", "DataScadenzaPagamento", data) + riga("        ", "ImportoPagamento", soldi(centesimi(p.importo))) + "      </DettaglioPagamento>\n").join("")
    + "    </DatiPagamento>\n  </FatturaElettronicaBody>\n</FatturaElettronica>\n";
  return { xml: xml, file: "IT" + ced.piva + "_" + progressivo + ".xml", imponibile: imponibile / 100, imposta: imposta / 100, totale: totale / 100 };
}

// La riga del registro pronta da scrivere dal magazzino (dove non c'è una persona entrata col codice).
export function eventoDalMagazzino(tipo, contoId, dati, quando) {
  return { conto_id: contoId || null, tipo: tipo, dati: JSON.stringify(dati || {}), persona_id: null, persona_nome: "magazzino", autorizza_id: null, avvenuto_il: quando || new Date().toISOString() };
}
