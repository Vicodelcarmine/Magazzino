// Il tastierino numerico a schermo della cassa.
//
// Sul PC della cassa (Windows, schermo da toccare) toccando un campo dove si scrive un numero — un abbuono, uno sconto,
// i coperti, i soldi ricevuti, i pezzi del cassetto — Windows non apre da solo la sua tastiera: non si riusciva a
// scrivere (detto dal titolare l'1/1/2027). Qui compare un tastierino nostro, in basso, ogni volta che si tocca un
// campo numerico (quelli con inputmode «numeric» o «decimal»), e sparisce quando si esce dal campo.
//
// Sui tablet e sui telefoni NON compare: lì la tastiera dei numeri la apre già il dispositivo, e ne avremmo due.
//
// I tasti scrivono nel campo come farebbe una tastiera vera: cambiano il valore e avvisano con l'evento «input», così
// le regole già attaccate ai campi (la virgola dei soldi che si mette da sola, i conti che si aggiornano) valgono uguali.
import { h } from "../dom.js";

// Serve il nostro tastierino su questo dispositivo? No dove la tastiera dei numeri la dà il dispositivo (iPhone, iPad,
// Android). L'iPad di oggi si presenta come un Mac: lo si riconosce perché ha lo schermo da toccare.
export function serve(nav) {
  const ua = String((nav && nav.userAgent) || "");
  if (/Android|iPhone|iPad|iPod/i.test(ua)) return false;
  if (/Macintosh/i.test(ua) && Number(nav && nav.maxTouchPoints) > 1) return false;
  return true;
}
// Il campo è di quelli dove si scrivono numeri? decimale = ci può andare la virgola.
export function tipoDi(campo) {
  if (!campo || campo.tagName !== "INPUT" || campo.disabled || campo.readOnly) return null;
  const modo = String(campo.getAttribute("inputmode") || "").toLowerCase();
  if (modo === "numeric") return { decimale: false };
  if (modo === "decimal") return { decimale: true };
  return null;
}
// Il valore dopo un tasto. tasto: una cifra, "," (solo nei campi con la virgola, una sola), "⌫" (toglie l'ultimo),
// "C" (svuota). massimo = quanti caratteri al più (il maxlength del campo), 0 = quanti se ne vuole.
export function premi(valore, tasto, decimale, massimo) {
  const v = String(valore == null ? "" : valore);
  if (tasto === "C") return "";
  if (tasto === "⌫") return v.slice(0, -1);
  if (tasto === ",") return decimale && v.indexOf(",") < 0 && v.indexOf(".") < 0 ? (v === "" ? "0," : v + ",") : v;
  if (!/^[0-9]$/.test(String(tasto))) return v;
  if (massimo > 0 && v.length >= massimo) return v;
  return v + tasto;
}

// Accende il tastierino sulla pagina. Si chiama una volta sola. Restituisce falso se su questo dispositivo non serve.
export function accendi(finestra) {
  const w = finestra || window, doc = w.document;
  if (!serve(w.navigator)) return false;
  let campo = null, tipo = null;
  const tasto = (t, classe, cosa) => h("button", { type: "button", class: "tn-tasto" + (classe ? " " + classe : ""), "aria-label": cosa || t, "data-tasto": t }, t);
  const virgola = tasto(",", "", "virgola");
  const pannello = h("div", { class: "tastierino-numeri", role: "group", "aria-label": "Tastierino dei numeri", hidden: "" },
    ["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((n) => tasto(n)),
    virgola, tasto("0"), tasto("⌫", "tn-leggero", "cancella l'ultima cifra"),
    tasto("C", "tn-leggero", "svuota il campo"), tasto("Invio", "tn-invio", "conferma"), tasto("▾", "tn-leggero", "nascondi il tastierino"));
  doc.body.append(pannello);

  const nascondi = () => { pannello.hidden = true; campo = null; tipo = null; };
  // In basso a destra; se lì coprirebbe il campo in cui si scrive, in basso a sinistra; se no, in alto a destra.
  function posiziona() {
    if (!campo) return;
    pannello.className = "tastierino-numeri";
    const sopra = () => { const a = pannello.getBoundingClientRect(), b = campo.getBoundingClientRect(); return !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom); };
    if (sopra()) { pannello.classList.add("a-sinistra"); if (sopra()) { pannello.classList.remove("a-sinistra"); pannello.classList.add("in-alto"); } }
  }
  function mostra(c) {
    const t = tipoDi(c);
    if (!t) return;
    campo = c; tipo = t;
    virgola.disabled = !t.decimale;
    pannello.hidden = false;
    posiziona();
  }
  doc.addEventListener("focusin", (ev) => { if (tipoDi(ev.target)) mostra(ev.target); else if (!pannello.contains(ev.target)) nascondi(); });
  // toccare di nuovo un campo già acceso lo fa ricomparire (dopo «▾»)
  doc.addEventListener("click", (ev) => { if (ev.target === doc.activeElement && tipoDi(ev.target) && pannello.hidden) mostra(ev.target); });
  doc.addEventListener("focusout", () => { setTimeout(() => { if (campo && doc.activeElement !== campo) nascondi(); }, 0); });
  // I tasti non devono togliere il cursore dal campo: si ferma il «prendi il fuoco» prima che succeda.
  pannello.addEventListener("pointerdown", (ev) => ev.preventDefault());
  pannello.addEventListener("mousedown", (ev) => ev.preventDefault());
  pannello.addEventListener("click", (ev) => {
    const b = ev.target && ev.target.closest ? ev.target.closest("[data-tasto]") : null;
    if (!b || b.disabled) return;
    // il campo può essere sparito (la schermata si è ridisegnata): allora non c'è più niente da scrivere
    if (!campo || !campo.isConnected) return nascondi();
    const t = b.getAttribute("data-tasto");
    if (t === "▾") return nascondi();
    if (t === "Invio") {
      const c = campo;
      const e = new w.KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
      // come il tasto Invio vero: prima lo sente il campo (che può passare al campo dopo), poi, se è in un modulo, lo invia
      if (c.dispatchEvent(e) && c.form && typeof c.form.requestSubmit === "function") c.form.requestSubmit();
      if (doc.activeElement === c) { c.blur(); nascondi(); }
      return;
    }
    const nuovo = premi(campo.value, t, tipo.decimale, Number(campo.getAttribute("maxlength")) || 0);
    if (nuovo === campo.value) return;
    campo.value = nuovo;
    campo.dispatchEvent(new w.Event("input", { bubbles: true }));
    try { campo.setSelectionRange(campo.value.length, campo.value.length); } catch (e) { /* alcuni campi non hanno il cursore: non importa */ }
  });
  w.addEventListener("resize", posiziona);
  return true;
}
