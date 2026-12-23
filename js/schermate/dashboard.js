// Dashboard: incasso, coperti, scontrini, pagamenti, prenotazioni arrivate e articoli venduti del ristorante aperto,
// presi dal registro della sua cassa. Sono gli stessi numeri degli «Incassi» della dashboard da computer di Vico del
// Carmine, ma qui non serve nessun collegamento: vale per ogni ristorante (è nata per Il Vicolo). I conti li fa
// pos/dashboard.js. Pensata per lo schermo grande, si legge anche dal telefono.
import { h, vuoto } from "../dom.js";
import { euro } from "../numeri.js";
import * as cruscotto from "../pos/cruscotto.js";
import * as dashboard from "../pos/dashboard.js";
import { nelTempo, classifica } from "../grafici.js";

const INCASSO = "#d9704c"; // lo stesso colore delle vendite in Andamento
const PERSONE = "#4588dc";

const num = (n) => (n == null ? "—" : new Intl.NumberFormat("it-IT", { maximumFractionDigits: 0 }).format(n));
const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) + "%" : "—");
const migliaia = (n) => (Math.abs(n) >= 10000 ? num(n / 1000) + " mila" : num(n));
const data = (sera, opz) => { const d = new Date(sera + "T12:00:00"); return Number.isNaN(d.getTime()) ? sera : d.toLocaleDateString("it-IT", opz); };
const giornoCorto = (sera) => data(sera, { day: "2-digit", month: "2-digit" });
const giornoLungo = (sera) => data(sera, { weekday: "short", day: "2-digit", month: "2-digit" });
const venduti = (n) => num(n) + (n === 1 ? " venduto" : " venduti");
const nomeMese = (k) => data(k + "-01", { month: "long", year: "numeric" });

// Ciò che si è scelto resta mentre si gira per il programma (non fra un ristorante e l'altro: i periodi sono gli stessi).
let scelto = "30", aMano = null, metrica = "incasso";

const METRICHE = { incasso: ["Incasso", euro, migliaia, INCASSO], coperti: ["Coperti", num, num, PERSONE], conti: ["Scontrini", num, num, PERSONE] };

function riquadro(numero, cosa, sotto, classe) {
  return h("div", { class: "riquadro" + (classe ? " " + classe : "") }, h("strong", {}, numero), h("span", {}, cosa), sotto || null);
}
// «▲ 12% sul periodo prima»: verde se sale, rosso se scende
function confronto(ora, prima) {
  const v = dashboard.variazione(ora, prima);
  if (v == null) return null;
  const tondo = Math.round(Math.abs(v) * 100);
  if (!tondo) return h("span", { class: "confronto" }, "＝ come il periodo prima");
  return h("span", { class: "confronto " + (v > 0 ? "su" : "giu") }, (v > 0 ? "▲ +" : "▼ −") + tondo + "% sul periodo prima");
}
function scheda(titolo, sotto, contenuto) {
  return h("section", { class: "scheda-grafico" }, h("h3", {}, titolo), sotto ? h("p", { class: "nota" }, sotto) : null, contenuto);
}
const diCui = (r) => [r.offerto > 0 ? "🤝 offerto " + euro(r.offerto) : "", r.thefork > 0 ? "🍴 TheFork Pay " + euro(r.thefork) : "", r.delivery > 0 ? "🛵 delivery " + euro(r.delivery) : ""].filter(Boolean).join(" · ");

export async function pagina(ctx) {
  if (!ctx.titolare) return vuoto("La dashboard la vede solo il titolare.");
  const eventi = await ctx.dati.eventiCassa();
  const adesso = Date.now();
  const sere = cruscotto.sere(eventi, adesso);
  const nome = (ctx.ristorante && ctx.ristorante.nome) || "";
  const testata = h("div", { class: "testata" }, h("h2", {}, "Dashboard" + (nome ? " · " + nome : "")));
  if (!sere.length) return h("section", { class: "dashboard" }, testata, vuoto("La cassa non ha ancora incassi: i numeri compaiono da soli dal primo conto incassato."));
  const prenotazioni = dashboard.prenotazioniPerSera(eventi);
  const mappa = dashboard.categorieArticoli(eventi);
  const primaSera = sere[sere.length - 1].sera;
  const corpo = h("div", {});

  const disegna = () => {
    const p = aMano || dashboard.periodo(scelto, adesso, primaSera);
    const r = dashboard.riepilogo(sere, p.dal, p.al, prenotazioni, mappa);
    const pp = dashboard.periodoPrima(p);
    // il confronto ha senso solo se la cassa c'era già per tutto il periodo di prima
    const prima = !aMano && scelto === "tutto" || pp.dal < primaSera ? null : dashboard.riepilogo(sere, pp.dal, pp.al, prenotazioni, mappa);
    const cf = (k) => (prima ? confronto(r[k], prima[k]) : null);

    const tasti = h("div", { class: "filtri periodi" }, dashboard.PERIODI.map((v) =>
      h("button", { type: "button", class: "filtro" + (!aMano && scelto === v[0] ? " attivo" : ""), onclick: () => { scelto = v[0]; aMano = null; disegna(); } }, v[1])));
    const dal = h("input", { type: "date", value: p.dal, max: cruscotto.seraDi(adesso), "aria-label": "Dal" });
    const al = h("input", { type: "date", value: p.al, max: cruscotto.seraDi(adesso), "aria-label": "Al" });
    const cambia = () => { if (dal.value && al.value && dal.value <= al.value) { aMano = { dal: dal.value, al: al.value }; disegna(); } };
    dal.addEventListener("change", cambia); al.addEventListener("change", cambia);

    const m = METRICHE[metrica];
    const tastiMetrica = h("div", { class: "filtri" }, Object.keys(METRICHE).map((k) =>
      h("button", { type: "button", class: "filtro" + (metrica === k ? " attivo" : ""), onclick: () => { metrica = k; disegna(); } }, METRICHE[k][0])));
    const punti = r.giorni.map((g) => ({ etichetta: giornoCorto(g.sera), titolo: giornoLungo(g.sera) + (g.pronta ? "" : " (sera in corso)"), valore: g[metrica] }));
    const categorie = dashboard.perCategoria(r.articoli);
    const mesi = dashboard.perMese(r.giorni);
    const pr = r.prenotazioni;

    // dentro h(): è lui che apre gli elenchi (replaceChildren da solo no)
    corpo.replaceChildren(h("div", {},
      tasti,
      h("div", { class: "dal-al" }, h("label", {}, "Dal", dal), h("label", {}, "Al", al)),
      h("p", { class: "nota" }, r.sere ? (r.sere === 1 ? "Una sera con incassi" : r.sere + " sere con incassi") + (r.inCorso ? " · la sera di oggi è ancora in corso: i suoi numeri crescono" : "") + "."
        : "Nessun incasso in questo periodo."),
      h("div", { class: "riquadri" },
        riquadro(euro(r.incasso), "incasso", [cf("incasso"), diCui(r) ? h("span", {}, "di cui " + diCui(r)) : null]),
        r.offerto > 0 ? riquadro(euro(r.daClienti), "dai clienti", h("span", {}, "incasso meno offerto")) : null,
        riquadro(num(r.coperti), "coperti", [cf("coperti"), h("span", {}, "€ a coperto: " + (r.aCoperto == null ? "—" : euro(r.aCoperto)))]),
        riquadro(num(r.conti), "scontrini (conti incassati)", [cf("conti"), h("span", {}, "scontrino medio: " + (r.contoMedio == null ? "—" : euro(r.contoMedio)))]),
        riquadro(euro(r.contanti), "contanti", h("span", {}, pct(r.contanti, r.incasso) + " dell'incasso")),
        riquadro(euro(r.carte), "carte", h("span", {}, pct(r.carte, r.incasso) + " dell'incasso")),
        riquadro(euro(r.sconti), "sconti fatti", h("span", {}, pct(r.sconti, r.incasso + r.sconti) + " del lordo")),
        riquadro(euro(r.coperto), "coperto", h("span", {}, pct(r.coperto, r.incasso) + " dell'incasso")),
        riquadro(num(pr.persone), "persone arrivate con prenotazione", h("span", {}, pr.prenotazioni
          ? num(pr.prenotazioni) + (pr.prenotazioni === 1 ? " prenotazione" : " prenotazioni") + " · " + pct(pr.persone, r.coperti) + " dei coperti"
          : "nessuna prenotazione abbinata ai tavoli")),
        riquadro(num(pr.personeThefork), "di cui da TheFork", h("span", {}, pr.thefork ? num(pr.thefork) + (pr.thefork === 1 ? " prenotazione" : " prenotazioni") + " · " + pct(pr.personeThefork, r.coperti) + " dei coperti" : "nessuna da TheFork"))),

      h("div", { class: "griglia-grafici" },
        scheda("Andamento", "Sera per sera. Una sera dura fino alle 6 del mattino.", h("div", {}, tastiMetrica,
          nelTempo(punti, { tipo: "colonne", colore: m[3], formato: m[1], formatoAsse: m[2], titolo: m[0] + " sera per sera", intestazioni: ["Sera", m[0]] }))),
        scheda("Gli articoli che incassano di più", "I primi 15, a prezzo pieno (gli sconti sono a parte).",
          classifica(r.articoli.slice(0, 15).map((a) => ({ etichetta: a.nome, valore: a.euro, nota: venduti(a.qta) + " · " + a.categoria })),
            { colore: INCASSO, formato: euro, vuoto: "Nessun articolo venduto in questo periodo." })),
        scheda("Categorie", "Quanto incassa ogni categoria del menu.",
          classifica(categorie.map((k) => ({ etichetta: k.categoria, valore: k.euro, nota: venduti(k.qta) + " · " + pct(k.euro, r.incasso + r.sconti - r.coperto) + " dei piatti" })),
            { colore: INCASSO, formato: euro, vuoto: "Nessun articolo venduto in questo periodo." }))),

      h("h3", {}, "Sera per sera"),
      mesi.length ? mesi.map((ms, i) => h("details", Object.assign({ class: "tendina mese-incassi" }, i === 0 ? { open: true } : {}),
        h("summary", {}, h("strong", {}, nomeMese(ms.mese)), h("span", { class: "nota" }, ms.sere.length + (ms.sere.length === 1 ? " sera" : " sere") + " · " + num(ms.coperti) + " coperti"),
          h("span", { class: "numero" }, euro(ms.incasso))),
        h("ul", { class: "lista" }, ms.sere.map((g) => h("li", { class: "riga" },
          h("strong", {}, giornoLungo(g.sera)), h("span", { class: "numero" }, euro(g.incasso)),
          h("span", { class: "nota" }, num(g.conti) + (g.conti === 1 ? " scontrino · " : " scontrini · ") + num(g.coperti) + " coperti"
            + (g.coperti ? " · " + euro(g.incasso / g.coperti) + " a coperto" : "") + (g.prenotati ? " · " + num(g.prenotati) + " con prenotazione" : "")),
          g.offerto > 0 ? h("span", { class: "bollo offerto" }, "🤝 di cui offerto " + euro(g.offerto)) : null,
          g.pronta ? null : h("span", { class: "bollo da_completare" }, "sera in corso")))))) : vuoto("Nessuna sera in questo periodo."),

      h("h3", {}, "Tutti gli articoli venduti"),
      categorie.length ? categorie.map((k) => h("details", { class: "tendina reparto" },
        h("summary", {}, h("strong", {}, k.categoria), h("span", { class: "nota" }, k.articoli.length + (k.articoli.length === 1 ? " articolo" : " articoli") + " · " + venduti(k.qta) + ""),
          h("span", { class: "numero" }, euro(k.euro))),
        h("ul", { class: "lista" }, k.articoli.map((a) => h("li", { class: "riga" },
          h("strong", {}, a.nome), h("span", { class: "numero" }, euro(a.euro)),
          h("span", { class: "nota" }, venduti(a.qta) + " · in " + a.sere + (a.sere === 1 ? " sera" : " sere"))))))) : vuoto("Nessun articolo venduto in questo periodo."),

      h("p", { class: "nota" }, "I numeri vengono dalla cassa di questo ristorante. Incasso = soldi presi (contanti più carte); i conti offerti contano come contanti e restano in evidenza; i pasti del personale e gli incassi veloci senza tavolo non contano. Le prenotazioni sono quelle abbinate in cassa a un tavolo che ha pagato.")));
  };
  disegna();
  return h("section", { class: "dashboard" }, testata, corpo);
}
