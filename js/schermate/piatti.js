// Piatti: ciò che si vende (anche un bicchiere di amaro o una lattina). Colore: terracotta.
import { h, campo, modulo, spunta, sceltaCategoria, vuoto } from "../dom.js";
import { euro, perCampo } from "../numeri.js";
import { categorie } from "../codici.js";
import { reparti } from "./reparti.js";
import { codice as segnoCodice, categoria as segnoCategoria } from "./segni.js";
import { aggiuntaPer } from "../varianti.js";

const vero = (x) => x === true || x === 1;

export const STATI = {
  da_completare: "manca la distinta",
  attivo: "attivo",
  archiviato: "archiviato",
};

export async function elenco(ctx) {
  const piatti = await ctx.dati.piatti();
  const riga = (p) => h("li", {}, h("a", { class: "riga tipo-piatto" + (p.stato === "archiviato" ? " spento" : ""), href: "#/piatti/" + p.id },
    h("strong", {}, p.nome),
    h("span", { class: "bollo " + p.stato }, p.senza_merce && p.stato !== "archiviato" ? "senza merce" : STATI[p.stato]),
    vero(p.aggiunta) ? h("span", { class: "bollo" }, "aggiunta") : null,
    h("span", { class: "nota" }, p.prezzo_listino != null ? euro(p.prezzo_listino) : "senza prezzo")));
  return h("section", { class: "tipo-piatto" },
    h("div", { class: "testata" },
      h("h2", {}, "Piatti in vendita"),
      ctx.titolare ? h("a", { class: "pulsante", href: "#/allinea-menu" }, "🔗 Allinea col menu") : null,
      ctx.titolare ? h("a", { class: "pulsante", href: "#/aggiunte" }, "＋ Aggiunte dagli ingredienti") : null,
      ctx.titolare ? h("a", { class: "pulsante primario", href: "#/piatti/nuovo" }, "＋ Nuovo") : null),
    h("p", { class: "nota" }, "Ciò che vendi. Quello che compri sta in Articoli."),
    reparti({ voci: piatti, riga: riga, memoria: "piatti", unita: ["piatto", "piatti"],
      allarme: (p) => p.stato === "da_completare" && !p.senza_merce, etichettaAllarme: (n) => n + (n === 1 ? " senza distinta" : " senza distinta"),
      cerca: "Cerca un piatto in tutti i reparti",
      vuoto: "Nessun piatto. Aggiungi il primo con «＋ Nuovo»: subito dopo ti chiedo la distinta base." }));
}

// Il codice non è fra i campi: lo assegna il sistema quando il piatto nasce.
export function campiPiatto(p, piatti) {
  return [
    campo("Nome", h("input", { name: "nome", value: p.nome || "", required: true, autocomplete: "off" })),
    campo("Categoria di vendita", sceltaCategoria(p.categoria, categorie(piatti.filter((x) => x.stato !== "archiviato"))),
      "Si sceglie fra quelle che ci sono; per una categoria nuova c'è la voce in fondo all'elenco."),
    campo("Prezzo di listino (€)", h("input", {
      name: "prezzo_listino", inputmode: "decimal", value: perCampo(p.prezzo_listino), autocomplete: "off",
    })),
    spunta("senza_merce", "Senza merce: si vende ma non consuma niente dal magazzino (coperto, acqua alla spina)", p.senza_merce === true),
    spunta("fine_pasto", "Di fine pasto: quando lo si ordina, in cassa il tavolo risulta alla fine (caffè, amari)", vero(p.fine_pasto)),
    // Aggiunta: un piatto che si vende sopra un altro («Bufala +2 €»). Ha il suo prezzo e la sua piccola distinta.
    h("details", Object.assign({ class: "tendina" }, vero(p.aggiunta) ? { open: "" } : {}),
      h("summary", {}, h("strong", {}, "Aggiunta"), h("span", { class: "nota" }, vero(p.aggiunta) ? "sì" : "no")),
      h("div", { style: "padding: 0 .8rem .8rem" },
        spunta("aggiunta", "È un'aggiunta: si vende sopra un altro piatto (per esempio «Bufala»)", vero(p.aggiunta)),
        h("p", { class: "nota" }, "Su quali piatti si può mettere? Nessuna spunta = su tutti. Il prezzo qui sopra è quello dell'aggiunta, sempre pieno."),
        categorie(piatti.filter((x) => x.stato !== "archiviato" && !vero(x.aggiunta))).map((c) =>
          spunta("per:" + c, c, aggiuntaPer(p).some((x) => x.toLocaleLowerCase("it") === c.toLocaleLowerCase("it")))))),
  ];
}

// Dal modulo ai dati: le spunte «per:Categoria» diventano l'elenco delle categorie; un'aggiunta senza
// categoria sua finisce in «Aggiunte».
export function sistemaAggiunta(d) {
  const out = {}, per = [];
  Object.keys(d).forEach((k) => { if (k.startsWith("per:")) { if (d[k]) per.push(k.slice(4)); } else out[k] = d[k]; });
  out.aggiunta = d.aggiunta === true;
  out.aggiunta_per = out.aggiunta ? per : [];
  if (out.aggiunta && !String(out.categoria || "").trim()) out.categoria = "Aggiunte";
  return out;
}

export async function nuovo(ctx) {
  const piatti = await ctx.dati.piatti();
  return h("section", { class: "tipo-piatto" },
    h("h2", {}, "Nuovo piatto in vendita"),
    modulo(campiPiatto({}, piatti), "Crea e passa alla distinta base", async (grezzi) => {
      const d = sistemaAggiunta(grezzi);
      if (!String(d.categoria || "").trim()) throw new Error("Scegli la categoria del piatto.");
      const p = await ctx.dati.salvaPiatto(d);
      location.hash = p.senza_merce ? "#/piatti" : "#/piatti/" + p.id;
    }));
}
