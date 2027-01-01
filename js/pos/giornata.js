// La giornata di cassa: apertura, cassetto, chiusura. Solo logica, come regole.js.
//
// Anche qui niente è scritto a parte: la giornata si RICAVA dal registro. Tre righe la scandiscono:
//   cassa_aperta    { fondo }                         chi apre scrive quanto c'è nel cassetto
//   cassa_movimento { verso, importo, motivo }        soldi tolti dal cassetto («prelievo») o messi («versamento»)
//   cassa_chiusa    { automatica, contati, … }        la chiusura, con il riepilogo com'era in quel momento
// Una giornata va dalla chiusura precedente alla sua chiusura: un tavolo incassato all'una di notte conta
// per la sera prima. Finché la cassa nuova è in prova l'apertura NON è obbligatoria: senza, la cassa avvisa e basta.
import * as regole from "./regole.js";

const soldi = (n) => Math.round((Number(n) || 0) * 100) / 100;
const tempo = (v) => { const t = Date.parse(v); return Number.isNaN(t) ? 0 : t; };
const datiDi = regole.datiDi;   // letti una volta per riga e poi ricordati (vedi regole.js)

export const MOTIVI_CASSETTO = { prelievo: ["Pagamento a un fornitore", "Spesa per il locale", "Versamento in banca", "Mance al personale"], versamento: ["Cambio moneta", "Mancia lasciata in cassa", "Rimessi soldi presi prima"] };

// La giornata in corso: ciò che è successo dopo l'ultima chiusura.
//   da        = momento dell'ultima chiusura (0 = mai chiusa)
//   apertura  = { il, da (chi), fondo } se qualcuno ha aperto la cassa, altrimenti null
//   inizio    = quando è cominciata davvero: l'apertura, o la prima cosa successa in cassa
//   movimenti = prelievi e versamenti
//   ultima    = l'ultima chiusura (per sapere se era automatica: allora il cassetto va ricontato)
export function inCorso(eventi) {
  const tutti = regole.inOrdine(eventi);
  // Si cerca l'ultima chiusura partendo dal fondo: ciò che conta è la giornata in corso, non i mesi prima.
  let dove = tutti.length - 1;
  while (dove >= 0 && tutti[dove].tipo !== "cassa_chiusa") dove -= 1;
  const ultima = dove >= 0 ? tutti[dove] : null;
  const da = ultima ? tempo(ultima.avvenuto_il) : 0;
  const dopo = tutti.slice(dove + 1).filter((e) => tempo(e.avvenuto_il) > da);
  const ap = dopo.find((e) => e.tipo === "cassa_aperta");
  // cambiare l'ordine dei reparti è un'impostazione, non lavoro di cassa: non fa cominciare una giornata
  const prima = dopo.find((e) => e.tipo !== "cassa_chiusa" && e.tipo !== "reparti_ordine");
  return {
    da: da,
    apertura: ap ? { il: ap.avvenuto_il, da: ap.persona_nome || "", fondo: soldi(datiDi(ap).fondo) } : null,
    inizio: ap ? tempo(ap.avvenuto_il) : (prima ? tempo(prima.avvenuto_il) : 0),
    movimenti: dopo.filter((e) => e.tipo === "cassa_movimento").map((e) => { const d = datiDi(e); return { verso: d.verso === "versamento" ? "versamento" : "prelievo", importo: soldi(d.importo), motivo: d.motivo || "", il: e.avvenuto_il, da: e.persona_nome || "" }; }),
    ultima: ultima ? Object.assign({ il: ultima.avvenuto_il, da: ultima.persona_nome || "" }, datiDi(ultima)) : null,
  };
}

// Cosa è successo in cassa fra due momenti (da escluso, a compreso): incassi per modo di pagamento, e ciò che
// il titolare vuole tenere d'occhio — conti annullati, righe tolte dopo l'invio, sconti, omaggi.
export function riepilogo(eventi, da, a) {
  const dentro = (v) => { const t = tempo(v); return t > da && t <= a; };
  // «Offerto» (modo «amici»): deciso dal titolare il 15/12/2026, i soldi li mette lui. Quindi sta DENTRO i contanti
  // (e nei contanti che devono esserci nel cassetto) e dentro l'incasso; «offerto» dice quanta parte è, per vederla.
  const out = { incassi: { contanti: 0, carta: 0, thefork: 0, delivery: 0 }, offerto: 0, perLettore: {}, totale: 0, conti: 0, coperti: 0, sconti: 0, omaggi: 0, nonFiscale: 0, arrotondamenti: 0, conFattura: 0,
    annullati: { quanti: 0, valore: 0 }, tolte: { quante: 0, valore: 0 }, incassiAnnullati: { quanti: 0, valore: 0 },
    // incassi veloci senza tavolo: si contano a parte e NON entrano nel totale (il conto di quei soldi si fa altrove)
    veloci: { quanti: 0, valore: 0, perLettore: {} } };
  regole.conti(eventi).forEach((c) => {
    if (c.stato !== "incassato" || !dentro(c.chiuso_il)) return;
    const i = c.incasso || {};
    // Il pasto del personale non è un incasso: il conto non si conta e il suo importo non compare da nessuna parte.
    if (regole.soloPersonale(i.pagamenti)) return;
    out.conti += 1;
    out.coperti += Math.max(0, Math.round(Number(i.coperti) || 0));
    out.sconti = soldi(out.sconti + ((i.sconto && i.sconto.importo) || 0) + (Number(i.abbuono) || 0));   // percentuale + abbuono in euro
    out.omaggi = soldi(out.omaggi + (i.omaggi || 0));
    (Array.isArray(i.pagamenti) ? i.pagamenti : []).forEach((p) => {
      if (p.modo === regole.MODO_PERSONALE) return;
      const modo = out.incassi[p.modo] == null ? "contanti" : p.modo;
      // i soldi presi davvero: coi contanti c'è l'arrotondamento ai 5 centesimi (vedi regole.arrotondaContanti)
      const presi = regole.incassato(p);
      out.incassi[modo] = soldi(out.incassi[modo] + presi);
      if (p.modo === "amici") out.offerto = soldi(out.offerto + presi);
      out.totale = soldi(out.totale + presi);
      out.arrotondamenti = soldi(out.arrotondamenti + (Number(p.arrotondamento) || 0));
      // con la carta: quanto ha preso ogni lettore (senza nome = segnato a mano prima che i lettori esistessero)
      if (modo === "carta") { const l = p.lettore || "non indicato"; out.perLettore[l] = soldi((out.perLettore[l] || 0) + p.importo); }
      if (regole.NON_FISCALI.indexOf(p.modo) >= 0) out.nonFiscale = soldi(out.nonFiscale + p.importo);
      // incassati davvero, ma con la fattura al posto dello scontrino: stanno nel loro modo (contanti, carta) e si contano anche qui
      if (p.fattura === true) out.conFattura = soldi(out.conFattura + presi);
    });
  });
  (eventi || []).forEach((e) => {
    if (!dentro(e.avvenuto_il)) return;
    const d = datiDi(e);
    // un tavolo aperto e liberato senza ordinare (d.vuoto) non è un conto annullato da guardare
    if (e.tipo === "conto_annullato" && d.vuoto !== true) { out.annullati.quanti += 1; out.annullati.valore = soldi(out.annullati.valore + (d.valeva || 0)); }
    if (e.tipo === "incasso_annullato") { out.incassiAnnullati.quanti += 1; out.incassiAnnullati.valore = soldi(out.incassiAnnullati.valore + (d.totale || 0)); }
    if (e.tipo === "incasso_veloce") {
      const quanto = soldi(d.importo || 0), l = d.lettore || "non indicato";
      out.veloci.quanti += 1; out.veloci.valore = soldi(out.veloci.valore + quanto); out.veloci.perLettore[l] = soldi((out.veloci.perLettore[l] || 0) + quanto);
    }
    if (e.tipo === "riga_tolta") { out.tolte.quante += Math.max(1, Math.round(Number(d.qta) || 1)); out.tolte.valore = soldi(out.tolte.valore + (d.valeva || 0)); }
  });
  return out;
}

// I conti incassati in un periodo, dal più recente: per poterne annullare uno incassato per sbaglio.
export function incassati(eventi, da, a) {
  return Array.from(regole.conti(eventi).values()).filter((c) => c.stato === "incassato" && tempo(c.chiuso_il) > da && tempo(c.chiuso_il) <= a)
    .sort((x, y) => tempo(y.chiuso_il) - tempo(x.chiuso_il));
}
export const MOTIVI_ANNULLO_INCASSO = ["Sbagliato come hanno pagato", "Sbagliato l'importo", "Incassato il tavolo sbagliato"];
// Annullare un incasso toglie dal conto l'ULTIMO pagamento, quello che lo aveva chiuso. Se era con la carta, i soldi al
// cliente sono già stati presi e la cassa non li può restituire: qui si dice quanti e su quale lettore, per avvisare.
//   automatico = l'importo era arrivato al lettore da solo (allora l'addebito è certo: l'ha confermato il lettore).
// null se l'ultimo pagamento non era con la carta.
export function cartaDi(incasso) {
  const lista = (incasso && Array.isArray(incasso.pagamenti)) ? incasso.pagamenti : [], p = lista[lista.length - 1];
  if (!p || p.modo !== "carta" || !(soldi(p.importo) > 0)) return null;
  return { importo: soldi(p.importo), lettore: p.lettore || "", automatico: !!p.pagamento_id };
}
// Un tavolo riaperto dopo un incasso annullato che era passato sulla carta, e su cui la carta non è ancora stata
// segnata di nuovo: finché è così, rimandare l'importo al lettore vorrebbe dire addebitare il cliente due volte.
export function cartaGiaPresa(conto) {
  if (!conto || conto.stato !== "aperto" || !conto.riaperto) return null;
  const carta = cartaDi(conto.riaperto.era);
  if (!carta) return null;
  const dopo = (conto.pagamenti || []).some((p) => p.modo === "carta" && tempo(p.il) > tempo(conto.riaperto.il));
  return dopo ? null : carta;
}
// La carta in parole: «35,00 € con la carta sul lettore Banco».
export function cartaInParole(carta) {
  return soldi(carta.importo).toFixed(2).replace(".", ",") + " € con la carta" + (carta.lettore ? " sul lettore " + carta.lettore : "");
}
export function datiAnnulloIncasso(conto, motivo) {
  if (!conto || conto.stato !== "incassato") throw new Error("Questo conto non è incassato.");
  if (!String(motivo || "").trim()) throw new Error("Scegli o scrivi il motivo.");
  const carta = cartaDi(conto.incasso);
  return Object.assign({ tavolo: conto.tavolo, totale: soldi((conto.incasso && conto.incasso.totale) || 0), pagamenti: (conto.incasso && conto.incasso.pagamenti) || [], motivo: String(motivo).trim().slice(0, 120) },
    carta ? { carta: carta } : {});   // resta scritto nel registro che c'erano soldi già presi con la carta
}

// Chi ha fatto cosa, in un periodo: per ogni persona gli incassi e le cose «delicate» — righe tolte dopo l'invio,
// conti annullati, incassi annullati, sconti a mano, piatti scontati o no a mano, omaggi, coperti tolti,
// prenotazioni tolte, soldi tolti dal cassetto. E quante volte ha messo il suo codice per autorizzare un altro.
// nomi = Map id persona → nome (per chi ha solo autorizzato). Restituisce l'elenco, prima chi ha più cose delicate.
export function perPersona(eventi, da, a, nomi) {
  const per = new Map();
  const di = (nome) => { const k = nome || "?"; if (!per.has(k)) per.set(k, { nome: k, incassi: { quanti: 0, valore: 0 }, tolte: { quante: 0, valore: 0 }, annullati: { quanti: 0, valore: 0 },
    incassiAnnullati: { quanti: 0, valore: 0 }, scontiAMano: 0, piattiAMano: 0, omaggi: { quanti: 0, valore: 0 }, copertiTolti: 0, prenotazioniTolte: 0,
    prelievi: { quanti: 0, valore: 0 }, autorizzazioni: 0, fatti: [] }); return per.get(k); };
  const ultimoIncasso = new Map();   // conto → chi l'ha incassato e per quanto
  regole.inOrdine(eventi).forEach((e) => {
    const t = tempo(e.avvenuto_il);
    if (!(t > da && t <= a)) return;
    const d = datiDi(e), p = di(e.persona_nome);
    let delicato = true;
    if (e.tipo === "conto_incassato") { p.incassi.quanti += 1; p.incassi.valore = soldi(p.incassi.valore + (d.totale || 0)); ultimoIncasso.set(e.conto_id, { chi: p, valore: soldi(d.totale || 0) }); delicato = false; }
    else if (e.tipo === "conto_pagamento") delicato = false;   // il conto si conta a chi lo chiude
    else if (e.tipo === "riga_tolta") { p.tolte.quante += Math.max(1, Math.round(Number(d.qta) || 1)); p.tolte.valore = soldi(p.tolte.valore + (d.valeva || 0)); }
    else if (e.tipo === "conto_annullato" && d.vuoto === true) delicato = false;
    else if (e.tipo === "conto_annullato") { p.annullati.quanti += 1; p.annullati.valore = soldi(p.annullati.valore + (d.valeva || 0)); }
    else if (e.tipo === "incasso_annullato") {
      // Conta solo se ha annullato davvero un incasso (una riga ripetuta non fa niente), e quell'incasso non resta
      // contato a chi l'aveva fatto.
      const u = ultimoIncasso.get(e.conto_id);
      if (!u) return;
      p.incassiAnnullati.quanti += 1; p.incassiAnnullati.valore = soldi(p.incassiAnnullati.valore + u.valore);
      u.chi.incassi.quanti -= 1; u.chi.incassi.valore = soldi(u.chi.incassi.valore - u.valore); ultimoIncasso.delete(e.conto_id);
    }
    else if ((e.tipo === "sconto_messo" && d.motivo === "altro") || e.tipo === "abbuono_messo") p.scontiAMano += 1;
    else if (e.tipo === "riga_sconto") p.piattiAMano += 1;
    else if (e.tipo === "riga_offerta") { p.omaggi.quanti += Math.max(1, Math.round(Number(d.qta) || 1)); p.omaggi.valore = soldi(p.omaggi.valore + (d.valeva || 0)); }
    else if (e.tipo === "conto_coperti" && Number(d.prima) > Number(d.coperti)) p.copertiTolti += Number(d.prima) - Number(d.coperti);
    else if (e.tipo === "prenotazione_tolta") p.prenotazioniTolte += 1;
    else if (e.tipo === "cassa_movimento" && d.verso !== "versamento") { p.prelievi.quanti += 1; p.prelievi.valore = soldi(p.prelievi.valore + (d.importo || 0)); }
    else delicato = false;
    if (delicato) p.fatti.push({ il: e.avvenuto_il, testo: regole.descrivi(e), autorizzato: e.autorizza_id ? ((nomi && nomi.get(e.autorizza_id)) || "?") : "" });
    if (e.autorizza_id) di((nomi && nomi.get(e.autorizza_id)) || "?").autorizzazioni += 1;
  });
  return Array.from(per.values()).filter((p) => p.nome !== "automatica").sort((x, y) => y.fatti.length - x.fatti.length || x.nome.localeCompare(y.nome, "it"));
}
// I periodi delle giornate chiuse: ogni chiusura va dalla chiusura precedente a se stessa.
export function periodi(eventi) {
  const lista = regole.inOrdine((eventi || []).filter((e) => e.tipo === "cassa_chiusa"));
  return lista.map((e, i) => ({ id: e.id, da: i ? tempo(lista[i - 1].avvenuto_il) : 0, a: tempo(e.avvenuto_il) }));
}

// Quanti contanti dovrebbero esserci nel cassetto: fondo + incassi in contanti + versamenti − prelievi.
export function cassetto(giornata, r) {
  const fondo = giornata.apertura ? giornata.apertura.fondo : 0;
  const versamenti = soldi(giornata.movimenti.filter((m) => m.verso === "versamento").reduce((s, m) => s + m.importo, 0));
  const prelievi = soldi(giornata.movimenti.filter((m) => m.verso === "prelievo").reduce((s, m) => s + m.importo, 0));
  return { fondo: fondo, contanti: r.incassi.contanti, versamenti: versamenti, prelievi: prelievi, attesi: soldi(fondo + r.incassi.contanti + versamenti - prelievi) };
}

// I tavoli ancora aperti: finché ce ne sono la giornata non si chiude, né a mano né da sola.
export function tavoliAperti(eventi) {
  return Array.from(regole.conti(eventi).values()).filter((c) => c.stato === "aperto").map((c) => c.tavolo);
}

// Le 02:00 (ora del dispositivo) che seguono un momento: è quando la giornata cominciata allora va chiusa.
export function scadenza(inizio) {
  const d = new Date(inizio);
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 2, 0, 0, 0).getTime();
  return s > inizio ? s : s + 86400000;
}
// La giornata in corso va chiusa da sola? Sì se è cominciata, sono passate le sue 02:00 e non ci sono tavoli aperti.
// Vale anche il giorno dopo: se alle 02:00 non c'era nessuna cassa accesa, la chiude la prima che si accende.
export function daChiudereDaSola(eventi, adesso) {
  const g = inCorso(eventi);
  if (!g.inizio || adesso < scadenza(g.inizio)) return false;
  return tavoliAperti(eventi).length === 0;
}

function importo(v, nome) {
  const n = typeof v === "number" ? v : Number(String(v == null ? "" : v).trim().replace(",", "."));
  if (String(v == null ? "" : v).trim() === "" || Number.isNaN(n) || n < 0 || n > 100000) throw new Error(nome + ": scrivi una cifra.");
  return soldi(n);
}
// ----- contare il cassetto per tagli -----
// Il titolare non scrive la cifra: scrive QUANTI pezzi ha di ogni taglio, e il conto lo fa la cassa (deciso il 20/12/2026).
// I tagli sono solo questi: un biglietto da 100 si segna come due da 50, e le monetine sotto i 50 centesimi non si contano.
export const TAGLI = [50, 20, 10, 5, 2, 1, 0.5];
export const nomeTaglio = (t) => (t === 0.5 ? "0,50 €" : t + " €");
// pezzi = { "50": 2, "0.5": 7, … } com'è scritto nei campi (anche testo). Vuoto vale zero.
// Restituisce { totale, pezzi (solo i tagli con qualcosa), scritto (almeno un campo riempito) }.
export function contaTagli(pezzi) {
  const out = { totale: 0, pezzi: {}, scritto: false };
  TAGLI.forEach((t) => {
    const grezzo = String(pezzi == null || pezzi[t] == null ? "" : pezzi[t]).trim();
    if (grezzo === "") return;
    if (!/^\d{1,4}$/.test(grezzo)) throw new Error("Taglio da " + nomeTaglio(t) + ": scrivi quanti pezzi sono (un numero intero).");
    out.scritto = true;
    const n = Number(grezzo);
    if (n > 0) out.pezzi[t] = n;
    out.totale = soldi(out.totale + n * t);
  });
  return out;
}
// tagli (facoltativo) = i pezzi contati: restano scritti nel registro accanto alla cifra.
const conTagli = (dati, tagli) => (tagli && Object.keys(tagli).length ? Object.assign(dati, { tagli: tagli }) : dati);
export function datiApertura(fondo, tagli) { return conTagli({ fondo: importo(fondo, "Contanti nel cassetto") }, tagli); }
export function datiMovimento(verso, quanto, motivo) {
  if (verso !== "prelievo" && verso !== "versamento") throw new Error("Scegli se i soldi escono o entrano.");
  const n = importo(quanto, "Importo");
  if (!(n > 0)) throw new Error("L'importo deve essere più di zero.");
  if (!String(motivo || "").trim()) throw new Error("Scegli o scrivi il motivo.");
  return { verso: verso, importo: n, motivo: String(motivo).trim().slice(0, 80) };
}
// I dati della chiusura. contati = i contanti contati nel cassetto; null = chiusura automatica (non verificati).
export function datiChiusura(eventi, adesso, contati, tagli) {
  const aperti = tavoliAperti(eventi);
  if (aperti.length) throw new Error("Ci sono ancora tavoli aperti (" + aperti.join(", ") + "): la giornata si chiude quando sono tutti incassati o annullati.");
  const g = inCorso(eventi), r = riepilogo(eventi, g.da, adesso), k = cassetto(g, r);
  const automatica = contati == null;
  const visti = automatica ? null : importo(contati, "Contanti contati");
  return Object.assign({ automatica: automatica, aperta_il: g.apertura ? g.apertura.il : null, aperta_da: g.apertura ? g.apertura.da : "",
    cassetto: k, contati: visti, differenza: automatica ? null : soldi(visti - k.attesi), movimenti: g.movimenti }, r,
    !automatica && tagli && Object.keys(tagli).length ? { tagli: tagli } : {});
}

// Le giornate già chiuse, dalla più recente: ognuna con ciò che fu scritto alla chiusura.
export function chiuse(eventi) {
  return regole.inOrdine((eventi || []).filter((e) => e.tipo === "cassa_chiusa")).reverse()
    .map((e) => Object.assign({ id: e.id, il: e.avvenuto_il, da: e.persona_nome || "" }, datiDi(e)));
}
// L'identità della chiusura AUTOMATICA di una giornata: sempre la stessa, da qualunque dispositivo. Così se due
// casse accese chiudono nello stesso minuto, nel registro resta una chiusura sola.
export async function idChiusuraAutomatica(ristoranteId, inizio, cripto) {
  const c = cripto || crypto.subtle;
  const b = new Uint8Array(await c.digest("SHA-256", new TextEncoder().encode("chiusura-automatica|" + ristoranteId + "|" + scadenza(inizio))));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;   // forma di un'identità valida
  const h = Array.from(b.slice(0, 16)).map((x) => x.toString(16).padStart(2, "0")).join("");
  return h.slice(0, 8) + "-" + h.slice(8, 12) + "-" + h.slice(12, 16) + "-" + h.slice(16, 20) + "-" + h.slice(20, 32);
}
