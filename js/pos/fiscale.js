// Lo scontrino fiscale: cosa si chiede al registratore (vedi archivio/migrazioni/0039_fiscale.sql). Solo logica.
//
// La cassa non parla col registratore: mette una richiesta in coda, la centralina la manda e scrive com'è andata.
// Qui si decide COSA va sullo scontrino di un conto. Regole decise dal titolare il 07/12/2026:
//   - conto normale: i piatti veri, uno per riga, col loro prezzo (aggiunte comprese), e il coperto; lo sconto del
//     conto è una riga sola di sconto sul totale;
//   - gli OMAGGI vanno sullo scontrino: il piatto col suo prezzo e la dicitura omaggio, senza farlo pagare;
//   - «AMICI» (offerto): nessuno scontrino fiscale. Un conto tutto offerto non ne fa; di un conto alla romana le
//     quote offerte restano fuori; se di un conto normale è offerta solo una parte, quella parte è uno sconto
//     «Offerto» sullo scontrino del resto (i piatti veri non si possono togliere a metà);
//   - conto ALLA ROMANA: sullo scontrino c'è sempre e solo «Pasto completo», mai i piatti. Si può fare uno
//     scontrino unico per tutto il tavolo (scontrinoDelConto) oppure uno per ogni pagamento (scontrinoDelPagamento).
//     Magazzino e report non c'entrano con lo scontrino: leggono il registro della cassa, dove restano i piatti veri.
//   - i CONTANTI sono arrotondati ai 5 centesimi (regole.arrotondaContanti): sullo scontrino i pagamenti sono i soldi
//     presi davvero, e la differenza viaggia in «arrotondamento».
// Le schermate stanno in avvio.js («scontrino fiscale»); l'interruttore è ristoranti.scontrino_dal.
import * as regole from "./regole.js";

const centesimi = (n) => Math.round((Number(n) || 0) * 100);
const euro = (c) => c / 100;
const soloAscii = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\x20-\x7e]/g, "?").trim();

// Il codice della lotteria degli scontrini: 8 lettere o numeri. Vuoto = il cliente non l'ha dato.
export function lotteria(testo) {
  const t = String(testo || "").toUpperCase().replace(/\s/g, "");
  if (!t) return "";
  if (!/^[A-Z0-9]{8}$/.test(t)) throw new Error("Il codice della lotteria è di 8 lettere e numeri.");
  return t;
}
// Il codice fiscale (16 lettere e numeri) o la partita IVA (11 cifre) del cliente. Vuoto = non lo vuole.
export function codiceFiscale(testo) {
  const t = String(testo || "").toUpperCase().replace(/\s/g, "");
  if (!t) return "";
  if (!/^([A-Z0-9]{16}|\d{11})$/.test(t)) throw new Error("Il codice fiscale è di 16 lettere e numeri (la partita IVA di 11 cifre).");
  return t;
}

export const PASTO = "Pasto completo";
// Sullo scontrino non vanno né gli offerti né i pagamenti «con fattura» (il cliente ha già la fattura: due documenti
// fiscali per gli stessi soldi non si fanno).
const fiscali = (lista) => (lista || []).filter((p) => regole.NON_FISCALI.indexOf(p.modo) < 0 && p.fattura !== true && centesimi(p.importo) > 0);
// Le righe «Pasto completo» di un pagamento: una per quota. Se l'importo non si divide al centesimo, il resto va
// sull'ultima (come fanno le quote del conto). Le quote uguali stanno su una riga sola.
function righePasto(pagamento) {
  const k = pagamento.cosa && pagamento.cosa.tipo === "quote" ? Math.max(1, Math.round(Number(pagamento.cosa.quante) || 1)) : 1;
  // «Pasto completo» vale ciò che è stato incassato davvero (coi contanti: già arrotondato ai 5 centesimi)
  const tutto = centesimi(regole.incassato(pagamento)), una = Math.floor(tutto / k), resto = tutto - una * k;
  const out = [];
  if (resto && k > 1) out.push({ descrizione: PASTO, quantita: k - 1, prezzo: euro(una) }, { descrizione: PASTO, quantita: 1, prezzo: euro(una + resto) });
  else out.push({ descrizione: PASTO, quantita: k, prezzo: euro(una) });
  return out;
}
function insieme(righe) {
  const per = new Map();
  righe.forEach((r) => { const k = r.descrizione + "|" + r.prezzo + "|" + (r.omaggio ? 1 : 0); if (per.has(k)) per.get(k).quantita += r.quantita; else per.set(k, Object.assign({}, r)); });
  return Array.from(per.values());
}
function conPagamenti(out, lista, opz) {
  const somma = (modo) => lista.filter((p) => p.modo === modo).reduce((s, p) => s + centesimi(regole.incassato(p)), 0);
  // Per il registratore TheFork Pay è un pagamento elettronico come la carta (conosce solo contanti ed elettronico).
  const contanti = somma("contanti"), carta = somma("carta") + somma("thefork");
  out.pagamenti = [];
  if (contanti > 0) out.pagamenti.push({ modo: "contanti", importo: euro(contanti) });
  if (carta > 0) out.pagamenti.push({ modo: "carta", importo: euro(carta) });
  const l = lotteria(opz && opz.lotteria), cf = codiceFiscale(opz && opz.codiceFiscale);
  if (l) out.lotteria = l;
  if (cf) out.codice_fiscale = cf;
  return out;
}
// Gli omaggi di un conto, col prezzo che avrebbero avuto.
function omaggi(conto) {
  return insieme(((conto && conto.righe) || []).filter((r) => regole.offerteDi(r) > 0).map((r) => ({
    descrizione: soloAscii((r.nome_intero || r.nome) + (r.baby ? " baby" : "") + (r.aggiunte || []).map((a) => " + " + (a.nome_intero || a.nome)).join("")).slice(0, 38) || "Piatto",
    quantita: regole.offerteDi(r), prezzo: regole.prezzoPorzione(r), omaggio: true })));
}

// Lo scontrino UNICO di un conto. pagamenti = TUTTI i pagamenti del conto (quelli di datiChiusura). opz: { lotteria, codiceFiscale }.
// Restituisce null se non c'è niente da battere (tutto offerto). Lancia se i conti non tornano: meglio fermarsi
// qui che far uscire uno scontrino sbagliato.
export function scontrinoDelConto(conto, imp, pagamenti, opz) {
  const c = regole.contoInCifre(conto, imp), lista = pagamenti || [], veri = fiscali(lista);
  const pagato = lista.reduce((s, p) => s + centesimi(p.importo), 0), offerto = pagato - veri.reduce((s, p) => s + centesimi(p.importo), 0);
  if (pagato !== centesimi(c.totale)) throw new Error("I pagamenti non fanno il totale del conto: lo scontrino non parte.");
  if (!veri.length) return null;
  // Alla romana: solo «Pasto completo», una riga per quota pagata davvero. Le quote offerte restano fuori.
  if (conto.divisione) return conPagamenti({ righe: insieme(veri.reduce((tutte, p) => tutte.concat(righePasto(p)), [])) }, veri, opz);
  const righe = regole.righeDelConto(conto).filter((r) => !r.omaggio && r.qta > 0)
    .map((r) => ({ descrizione: soloAscii(r.nome).slice(0, 38) || "Piatto", quantita: r.qta, prezzo: r.prezzo }));
  if (c.coperti > 0 && c.copertoPrezzo > 0) righe.push({ descrizione: "Coperto", quantita: c.coperti, prezzo: c.copertoPrezzo });
  const lordo = righe.reduce((s, r) => s + Math.round(r.quantita * centesimi(r.prezzo)), 0);
  if (lordo - centesimi(c.sconto) !== centesimi(c.totale)) throw new Error("Le righe dello scontrino non fanno il totale del conto: lo scontrino non parte.");
  const sconto = centesimi(c.sconto) + offerto;
  const out = { righe: righe.concat(omaggi(conto)) };
  if (sconto > 0) { out.sconto = euro(sconto); out.sconto_nome = offerto && !c.sconto ? (lista.some((p) => p.fattura === true) ? "Con fattura" : (lista.some((p) => p.modo === "delivery") ? "Delivery" : "Offerto")) : "Sconto"; }
  // L'arrotondamento dei contanti (col segno): righe − sconto + arrotondamento = pagamenti. Alla romana non serve:
  // lì le righe «Pasto completo» valgono già ciò che è stato incassato.
  const tondo = veri.reduce((s, p) => s + centesimi(p.arrotondamento), 0);
  if (tondo) out.arrotondamento = euro(tondo);
  return conPagamenti(out, veri, opz);
}
// Lo scontrino di UN pagamento di un conto alla romana («uno per uno»): «Pasto completo» per le quote che paga.
// Vale solo per i conti divisi alla romana: negli altri lo scontrino è uno, coi piatti veri. Offerto = null.
export function scontrinoDelPagamento(conto, pagamento, opz) {
  if (!conto || !conto.divisione) throw new Error("Lo scontrino per ogni pagamento si fa solo sui conti divisi alla romana.");
  if (!fiscali([pagamento]).length) return null;
  return conPagamenti({ righe: righePasto(pagamento) }, [pagamento], opz);
}
export const totale = (scontrino) => euro(scontrino.pagamenti.reduce((s, p) => s + centesimi(p.importo), 0));

// Le richieste da mettere in coda.
// parte = di che cosa è lo scontrino: "" per quello unico del conto, oppure l'identità del pagamento (uno per uno).
export function richiesta(conto, scontrino, parte) {
  if (!scontrino) throw new Error("Per questo conto non c'è uno scontrino da fare.");
  return { tipo: "scontrino", conto_id: conto.id, riferimento_id: null, importo: totale(scontrino),
    contenuto: JSON.stringify(Object.assign({}, scontrino, parte ? { parte: String(parte) } : {})) };
}
export function parteDi(riga) { try { return String((JSON.parse((riga && riga.contenuto) || "{}") || {}).parte || ""); } catch (e) { return ""; } }
// L'annullo di uno scontrino emesso: serve come il registratore l'ha numerato (chiusura, numero, giorno).
// Il giorno dello scontrino come lo vuole il registratore (GGMMAA). Se la centralina non l'ha scritto (gli scontrini
// del 07/12/2026: il registratore dà la data in un'altra forma) si ricava da quando lo scontrino è stato chiesto.
export function giornoDi(riga) {
  if (/^\d{6}$/.test(String((riga && riga.giorno) || ""))) return riga.giorno;
  const d = new Date((riga && (riga.creato_il || riga.aggiornato_il)) || "");
  if (Number.isNaN(d.getTime())) return "";
  const due = (n) => String(n).padStart(2, "0");
  return due(d.getDate()) + due(d.getMonth() + 1) + due(d.getFullYear() % 100);
}
export function richiestaAnnullo(riga) {
  if (!riga || riga.tipo !== "scontrino" || riga.stato !== "emesso") throw new Error("Si annulla solo uno scontrino emesso.");
  const giorno = giornoDi(riga);
  if (!(riga.numero > 0) || !(riga.chiusura > 0) || !giorno) throw new Error("Di questo scontrino non conosco il numero: l'annullo va fatto dal registratore.");
  return { tipo: "annullo", conto_id: riga.conto_id || null, riferimento_id: riga.id, importo: Math.round(Number(riga.importo) * 100) / 100,
    contenuto: JSON.stringify({ chiusura: riga.chiusura, numero: riga.numero, giorno: giorno }) };
}
export function richiestaChiusura() { return { tipo: "chiusura", conto_id: null, riferimento_id: null, importo: 0, contenuto: "{}" }; }

export const FINITO = ["emesso", "rifiutato", "errore"];
export const IN_PAROLE = { da_inviare: "Mando al registratore…", in_corso: "Il registratore sta stampando…", emesso: "Scontrino fatto",
  rifiutato: "Il registratore ha detto di no", errore: "Scontrino non fatto" };
// Un errore di cui non si sa l'esito: prima di rifare lo scontrino va guardato il registratore.
export const dubbio = (riga) => !!riga && riga.stato === "errore" && /GUARDA SUL REGISTRATORE/.test(riga.esito || "");
export const numero = (riga) => (riga && riga.numero > 0 ? String(riga.chiusura).padStart(4, "0") + "-" + String(riga.numero).padStart(4, "0") : "");

// Lo stato fiscale di un conto, dalla coda:
//   validi    = gli scontrini emessi e non annullati (uno, oppure uno per pagamento se alla romana «uno per uno»)
//   inCorso   = richieste partite e non ancora finite (non se ne chiede un'altra per la stessa parte)
//   daGuardare = richieste finite male senza sapere com'è andata (prima di rifare si guarda il registratore)
//   annullati = gli scontrini emessi e poi annullati
export function delConto(coda, contoId) {
  const sue = (coda || []).filter((f) => f.conto_id === contoId).sort((a, b) => String(a.creato_il || "").localeCompare(String(b.creato_il || "")));
  const tolti = new Set(sue.filter((f) => f.tipo === "annullo" && f.stato === "emesso").map((f) => f.riferimento_id));
  const scontrini = sue.filter((f) => f.tipo === "scontrino");
  const emessi = scontrini.filter((f) => f.stato === "emesso");
  return { validi: emessi.filter((f) => !tolti.has(f.id)), annullati: emessi.filter((f) => tolti.has(f.id)),
    inCorso: sue.filter((f) => FINITO.indexOf(f.stato) < 0), daGuardare: scontrini.filter(dubbio) };
}
// Si può chiedere adesso uno scontrino? parte = "" per quello unico del conto, o l'identità del pagamento.
// Restituisce il motivo del no, oppure "". Scontrino unico e scontrini per pagamento non si mescolano.
export function motivoDelNo(coda, contoId, parte) {
  const s = delConto(coda, contoId), p = String(parte || "");
  const stessa = s.validi.find((f) => parteDi(f) === p);
  if (stessa) return (p ? "Questo pagamento" : "Questo conto") + " ha già il suo scontrino (n. " + numero(stessa) + ").";
  if (!p && s.validi.length) return "Per questo conto sono già stati fatti gli scontrini uno per uno.";
  if (p && s.validi.some((f) => !parteDi(f))) return "Questo conto ha già lo scontrino unico (n. " + numero(s.validi.find((f) => !parteDi(f))) + ").";
  if (s.inCorso.some((f) => f.tipo !== "scontrino" || parteDi(f) === p || !p || !parteDi(f))) return "C'è già una richiesta al registratore per questo conto: aspetta che finisca.";
  return "";
}

// ----- per le schermate della cassa -----
// Lo scontrino dalla cassa nuova è acceso? (ristoranti.scontrino_dal: da quando; vuoto = spento)
export function acceso(ristorante) { const t = Date.parse((ristorante && ristorante.scontrino_dal) || ""); return !Number.isNaN(t); }
// Un conto incassato PRIMA che lo scontrino venisse acceso: il suo scontrino è stato fatto sulla cassa di prima,
// qui non si rifà (sarebbe un secondo corrispettivo).
export function primaDellAccensione(conto, ristorante) {
  return !!conto && conto.stato === "incassato" && acceso(ristorante) && Date.parse(conto.chiuso_il) < Date.parse(ristorante.scontrino_dal);
}
// Le impostazioni con cui rifare i conti di un conto GIÀ incassato: il coperto vale quanto valeva alla chiusura.
export function impostazioniChiuso(conto, ristorante) {
  const adesso = regole.impostazioniConto(ristorante), allora = conto && conto.incasso;
  return { coperto: allora && allora.coperto_prezzo != null ? Number(allora.coperto_prezzo) || 0 : adesso.coperto, scontabili: adesso.scontabili };
}
// I pagamenti di un conto, ognuno con la sua «parte» (p1, p2… nell'ordine in cui sono stati fatti): serve per gli
// scontrini uno per uno. Per un conto incassato sono quelli scritti alla chiusura; per uno aperto quelli fatti finora.
export function pagamentiDi(conto) {
  const lista = conto && conto.incasso && Array.isArray(conto.incasso.pagamenti) ? conto.incasso.pagamenti : ((conto && conto.pagamenti) || []);
  return lista.map((p, i) => ({ parte: "p" + (i + 1), pagamento: p }));
}
// Cosa si può fare adesso per un conto INCASSATO:
//   stato      = quello di delConto
//   unico      = lo scontrino unico pronto da chiedere (null se non si può o non serve), motivoUnico = perché no
//   perUno     = alla romana: per ogni pagamento { parte, pagamento, scontrino (null = offerto), fatto (riga emessa), inCorso }
//   completo   = non resta niente da battere
export function quadro(conto, ristorante, coda) {
  const stato = delConto(coda, conto.id), imp = impostazioniChiuso(conto, ristorante), pagamenti = pagamentiDi(conto);
  let unico = null, motivoUnico = "";
  try { unico = scontrinoDelConto(conto, imp, pagamenti.map((x) => x.pagamento)); } catch (e) { motivoUnico = e.message; }
  const tuttoOfferto = !unico && !motivoUnico;
  if (unico) { motivoUnico = motivoDelNo(coda, conto.id, ""); if (motivoUnico) unico = null; }
  const perUno = !conto.divisione ? [] : pagamenti.map((x) => {
    const fatto = stato.validi.find((f) => parteDi(f) === x.parte) || null;
    return { parte: x.parte, pagamento: x.pagamento, scontrino: scontrinoDelPagamento(conto, x.pagamento), fatto: fatto,
      inCorso: stato.inCorso.some((f) => f.tipo === "scontrino" && parteDi(f) === x.parte) };
  });
  const haUnico = stato.validi.some((f) => !parteDi(f));
  const completo = tuttoOfferto || haUnico || (perUno.length > 0 && stato.validi.length > 0 && perUno.every((x) => !x.scontrino || x.fatto));
  return { stato: stato, unico: unico, motivoUnico: motivoUnico, perUno: perUno, haUnico: haUnico, tuttoOfferto: tuttoOfferto, completo: completo };
}
// Lo scontrino che può partire DA SOLO appena il conto si chiude (pagamento con carta): quello unico, e solo se non
// c'è niente da decidere né da controllare. Altrimenti null, e si apre la finestra: conto alla romana (unico o uno per
// uno?), uno scontrino già fatto o in corso, una richiesta finita senza sapere com'è andata, conti che non tornano.
export function daSolo(conto, ristorante, coda) {
  if (!acceso(ristorante) || !conto || conto.stato !== "incassato" || conto.divisione || primaDellAccensione(conto, ristorante)) return null;
  const q = quadro(conto, ristorante, coda);
  if (q.stato.validi.length || q.stato.inCorso.length || q.stato.daGuardare.length) return null;
  return q.unico || null;
}
// I conti incassati da quando lo scontrino è acceso che non hanno ancora tutto il loro scontrino (e non hanno una
// richiesta in corso): la sala li ricorda finché non sono a posto. incassati = giornata.incassati(…).
export function senzaScontrino(incassati, ristorante, coda) {
  if (!acceso(ristorante)) return [];
  const dal = Date.parse(ristorante.scontrino_dal);
  return (incassati || []).filter((c) => Date.parse(c.chiuso_il) >= dal).filter((c) => { const q = quadro(c, ristorante, coda); return !q.completo && !q.stato.inCorso.length; });
}
// La chiusura fiscale di una giornata: l'ultima richiesta di chiusura fatta dopo «da».
export function chiusuraDopo(coda, da) {
  return (coda || []).filter((f) => f.tipo === "chiusura" && Date.parse(f.creato_il) > da).sort((a, b) => String(a.creato_il).localeCompare(String(b.creato_il))).pop() || null;
}
// L'identità della richiesta di uno scontrino: sempre la stessa per lo stesso conto, la stessa parte e lo stesso
// tentativo, da qualunque dispositivo. Due casse che premono insieme scrivono UNA riga, e lo scontrino è uno.
// tentativo = quante richieste di scontrino ci sono già state per quel conto e quella parte (riuscite o no).
export function tentativo(coda, contoId, parte) {
  return (coda || []).filter((f) => f.conto_id === contoId && f.tipo === "scontrino" && parteDi(f) === String(parte || "")).length;
}
export async function idRichiesta(contoId, parte, quale, cripto) {
  const c = cripto || crypto.subtle;
  const b = new Uint8Array(await c.digest("SHA-256", new TextEncoder().encode("scontrino|" + contoId + "|" + String(parte || "") + "|" + quale)));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;   // forma di un'identità valida
  const x = Array.from(b.slice(0, 16)).map((y) => y.toString(16).padStart(2, "0")).join("");
  return x.slice(0, 8) + "-" + x.slice(8, 12) + "-" + x.slice(12, 16) + "-" + x.slice(16, 20) + "-" + x.slice(20, 32);
}
