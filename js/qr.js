// Disegna un codice QR da un testo. Fatto qui, senza programmi di altri e senza passare da nessun servizio:
// quello che c'è nel QR (per esempio un codice di collegamento) non esce da questo dispositivo.
//
// Solo ciò che serve: testo come bytes (UTF-8), correzione d'errore media (M), versioni 1–10 (fino a 213 bytes).
// Regole dello standard ISO/IEC 18004. Coordinate: x = colonna, y = riga.

const CORREZIONE = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];   // bytes di correzione per blocco, per versione
const BLOCCHI = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];                // in quanti blocchi si dividono i dati
const ALLINEAMENTI = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
export const MASSIMA = 10;

// Quanti bytes (dati + correzione) stanno in una versione.
function bytesTotali(v) {
  let moduli = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const n = Math.floor(v / 7) + 2;
    moduli -= (25 * n - 10) * n - 55;
    if (v >= 7) moduli -= 36;
  }
  return Math.floor(moduli / 8);
}
const bytesDati = (v) => bytesTotali(v) - CORREZIONE[v] * BLOCCHI[v];

// ----- correzione d'errore (Reed-Solomon sul campo a 256 elementi) -----
function per(a, b) {
  let z = 0;
  for (let i = 7; i >= 0; i -= 1) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((b >>> i) & 1) * a;
  }
  return z;
}
function divisore(grado) {
  const out = new Array(grado).fill(0);
  out[grado - 1] = 1;
  let radice = 1;
  for (let i = 0; i < grado; i += 1) {
    for (let j = 0; j < grado; j += 1) {
      out[j] = per(out[j], radice);
      if (j + 1 < grado) out[j] ^= out[j + 1];
    }
    radice = per(radice, 2);
  }
  return out;
}
function resto(dati, div) {
  const out = new Array(div.length).fill(0);
  dati.forEach((b) => {
    const f = b ^ out.shift();
    out.push(0);
    div.forEach((c, i) => { out[i] ^= per(c, f); });
  });
  return out;
}

// I bytes dei dati divisi in blocchi, ognuno con la sua correzione, e poi mescolati come vuole lo standard.
function conCorrezione(dati, v) {
  const nBlocchi = BLOCCHI[v], nCorr = CORREZIONE[v], totali = bytesTotali(v);
  const corti = nBlocchi - (totali % nBlocchi), lungo = Math.floor(totali / nBlocchi);
  const div = divisore(nCorr);
  const blocchi = [];
  for (let i = 0, k = 0; i < nBlocchi; i += 1) {
    const d = dati.slice(k, k + lungo - nCorr + (i < corti ? 0 : 1));
    k += d.length;
    const c = resto(d, div);
    if (i < corti) d.push(0);   // posto vuoto, per avere blocchi lunghi uguali: si salta qui sotto
    blocchi.push(d.concat(c));
  }
  const out = [];
  for (let i = 0; i < blocchi[0].length; i += 1) {
    blocchi.forEach((b, j) => { if (i !== lungo - nCorr || j >= corti) out.push(b[i]); });
  }
  return out;
}

// ----- dal testo ai bytes dei dati -----
export function versionePer(nBytes) {
  for (let v = 1; v <= MASSIMA; v += 1) {
    if (nBytes * 8 + 4 + (v < 10 ? 8 : 16) <= bytesDati(v) * 8) return v;
  }
  return 0;
}
function datiDi(bytes, v) {
  const bit = [];
  const metti = (valore, quanti) => { for (let i = quanti - 1; i >= 0; i -= 1) bit.push((valore >>> i) & 1); };
  metti(4, 4);                           // «sono bytes»
  metti(bytes.length, v < 10 ? 8 : 16);  // quanti
  bytes.forEach((b) => metti(b, 8));
  const capienza = bytesDati(v) * 8;
  metti(0, Math.min(4, capienza - bit.length));
  metti(0, (8 - (bit.length % 8)) % 8);
  for (let riempi = 0xec; bit.length < capienza; riempi ^= 0xec ^ 0x11) metti(riempi, 8);
  const out = [];
  for (let i = 0; i < bit.length; i += 8) out.push(bit.slice(i, i + 8).reduce((n, b) => (n << 1) | b, 0));
  return out;
}

const MASCHERE = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

// I 15 bit che dicono al lettore quale correzione e quale maschera sono state usate.
export function bitDiFormato(maschera) {
  const dato = maschera;   // correzione M = 00, poi i tre bit della maschera
  let r = dato;
  for (let i = 0; i < 10; i += 1) r = (r << 1) ^ ((r >>> 9) * 0x537);
  return ((dato << 10) | r) ^ 0x5412;
}

function griglia(v) {
  const lato = v * 4 + 17;
  const scuro = Array.from({ length: lato }, () => new Array(lato).fill(false));
  const fisso = Array.from({ length: lato }, () => new Array(lato).fill(false));
  const metti = (x, y, s) => { scuro[y][x] = !!s; fisso[y][x] = true; };

  for (let i = 0; i < lato; i += 1) { metti(6, i, i % 2 === 0); metti(i, 6, i % 2 === 0); }
  // i tre occhi agli angoli, col loro bordo chiaro
  [[3, 3], [lato - 4, 3], [3, lato - 4]].forEach(([cx, cy]) => {
    for (let dy = -4; dy <= 4; dy += 1) for (let dx = -4; dx <= 4; dx += 1) {
      const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && x < lato && y >= 0 && y < lato) metti(x, y, d !== 2 && d !== 4);
    }
  });
  // gli occhietti di allineamento (non sopra i tre occhi)
  const pos = ALLINEAMENTI[v], ultimo = pos.length - 1;
  pos.forEach((cx, i) => pos.forEach((cy, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === ultimo) || (i === ultimo && j === 0)) return;
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) metti(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  // il numero di versione (solo dalle versioni grandi)
  if (v >= 7) {
    let r = v;
    for (let i = 0; i < 12; i += 1) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
    const bits = (v << 12) | r;
    for (let i = 0; i < 18; i += 1) {
      const s = ((bits >>> i) & 1) === 1, a = lato - 11 + (i % 3), b = Math.floor(i / 3);
      metti(a, b, s); metti(b, a, s);
    }
  }
  const formato = (maschera) => {
    const bits = bitDiFormato(maschera), b = (i) => ((bits >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i += 1) metti(8, i, b(i));
    metti(8, 7, b(6)); metti(8, 8, b(7)); metti(7, 8, b(8));
    for (let i = 9; i < 15; i += 1) metti(14 - i, 8, b(i));
    for (let i = 0; i < 8; i += 1) metti(lato - 1 - i, 8, b(i));
    for (let i = 8; i < 15; i += 1) metti(8, lato - 15 + i, b(i));
    metti(8, lato - 8, true);
  };
  formato(0);   // per ora serve solo a segnare i posti come occupati
  return { lato: lato, scuro: scuro, fisso: fisso, formato: formato };
}

// Quanto è «brutto» da leggere un disegno: righe lunghe dello stesso colore, macchie, finti occhi, sbilanciamento.
function penalita(scuro) {
  const lato = scuro.length;
  let p = 0, neri = 0;
  const linea = (leggi) => {
    let serie = 0, colore = null, storia = "";
    for (let i = 0; i < lato; i += 1) {
      const c = leggi(i);
      storia += c ? "1" : "0";
      if (c === colore) { serie += 1; if (serie === 5) p += 3; else if (serie > 5) p += 1; } else { colore = c; serie = 1; }
    }
    // la sequenza degli occhi (scuro-chiaro-scuro×3-chiaro-scuro) con quattro chiari accanto inganna il lettore
    const larga = "0000" + storia + "0000";
    for (let i = 0; i + 11 <= larga.length; i += 1) {
      const pezzo = larga.substr(i, 11);
      if (pezzo === "10111010000" || pezzo === "00001011101") p += 40;
    }
  };
  for (let y = 0; y < lato; y += 1) { linea((x) => scuro[y][x]); linea((x) => scuro[x][y]); }
  for (let y = 0; y < lato; y += 1) for (let x = 0; x < lato; x += 1) {
    if (scuro[y][x]) neri += 1;
    if (x + 1 < lato && y + 1 < lato && scuro[y][x] === scuro[y][x + 1] && scuro[y][x] === scuro[y + 1][x] && scuro[y][x] === scuro[y + 1][x + 1]) p += 3;
  }
  return p + Math.floor(Math.abs(neri * 20 - lato * lato * 10) / (lato * lato)) * 10;
}

// Il QR di un testo: { lato, scuro[y][x], versione, maschera }. opz.maschera (0–7) la impone, altrimenti si sceglie la più leggibile.
export function matriceQR(testo, opz) {
  const bytes = Array.from(new TextEncoder().encode(String(testo)));
  const v = versionePer(bytes.length);
  if (!v) throw new Error("Testo troppo lungo per un QR: " + bytes.length + " caratteri.");
  const parole = conCorrezione(datiDi(bytes, v), v);
  const g = griglia(v);
  // i dati salgono e scendono a zig-zag, a colonne di due, da destra, saltando ciò che è fisso
  let k = 0;
  for (let destra = g.lato - 1; destra >= 1; destra -= 2) {
    if (destra === 6) destra = 5;
    for (let passo = 0; passo < g.lato; passo += 1) for (let j = 0; j < 2; j += 1) {
      const x = destra - j, su = ((destra + 1) & 2) === 0, y = su ? g.lato - 1 - passo : passo;
      if (!g.fisso[y][x] && k < parole.length * 8) { g.scuro[y][x] = ((parole[k >>> 3] >>> (7 - (k & 7))) & 1) === 1; k += 1; }
    }
  }
  const applica = (m) => { for (let y = 0; y < g.lato; y += 1) for (let x = 0; x < g.lato; x += 1) if (!g.fisso[y][x] && MASCHERE[m](x, y)) g.scuro[y][x] = !g.scuro[y][x]; };
  let scelta = opz && Number.isInteger(opz.maschera) ? opz.maschera : -1;
  if (scelta < 0) {
    let minima = Infinity;
    for (let m = 0; m < 8; m += 1) {
      applica(m); g.formato(m);
      const p = penalita(g.scuro);
      if (p < minima) { minima = p; scelta = m; }
      applica(m);   // applicata due volte, la maschera si toglie
    }
  }
  applica(scelta); g.formato(scelta);
  return { lato: g.lato, scuro: g.scuro, versione: v, maschera: scelta };
}

// Il disegno, pronto da mostrare: nero su bianco con il bordo chiaro che i lettori vogliono (quattro quadretti).
export function svgQR(testo) {
  const q = matriceQR(testo), bordo = 4, lato = q.lato + bordo * 2;
  let d = "";
  for (let y = 0; y < q.lato; y += 1) for (let x = 0; x < q.lato; x += 1) if (q.scuro[y][x]) d += "M" + (x + bordo) + " " + (y + bordo) + "h1v1h-1z";
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + lato + " " + lato + '" shape-rendering="crispEdges">'
    + '<rect width="100%" height="100%" fill="#fff"/><path d="' + d + '" fill="#000"/></svg>';
}
export const immagineQR = (testo) => "data:image/svg+xml;utf8," + encodeURIComponent(svgQR(testo));
