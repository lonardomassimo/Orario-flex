/* Parser 100% locale per cedolini INAZ (AGESP / Gas-Acqua) */
(function (global) {
  'use strict';

  const MESI_ABBR = {
    GEN: 1, FEB: 2, MAR: 3, APR: 4, MAG: 5, GIU: 6,
    LUG: 7, AGO: 8, SET: 9, OTT: 10, NOV: 11, DIC: 12
  };
  const MESI_FULL = {
    gennaio: 1, febbraio: 2, marzo: 3, aprile: 4, maggio: 5, giugno: 6,
    luglio: 7, agosto: 8, settembre: 9, ottobre: 10, novembre: 11, dicembre: 12
  };

  // Codici noti che non riguardano la verifica presenze/straordinari (fiscali, previdenziali, TFR, prestito, premi)
  const CODICI_IGNORATI_EXTRA = new Set([
    '003I', '900', '954', 'YA2I', '9TCI', '4BAI', '70LI', '9UAI',
    '8FQI', '9MCI', '9L3I', '9MAI', '9MRI', 'B03', 'C75', 'CA1',
    'H61', 'H84', '60100', '60104', '60300', '60450', '60501',
    '50001', '50052', '50100', '51161', '52619'
  ]);

  function isCodiceFiscalePrev(cod) {
    if (!cod) return true;
    if (CODICI_IGNORATI_EXTRA.has(cod)) return true;
    if (/^(I\d{2}|IK\d|II\d|H\d{2}|V\d{2}|DA\d|DB\d|50\d{3}|51\d{3}|52\d{3}|60\d{3})/.test(cod)) return true;
    return false;
  }

  function itNum(s) {
    if (s === null || s === undefined) return null;
    let t = String(s).trim();
    if (!t) return null;
    let neg = false;
    if (t.endsWith('-')) { neg = true; t = t.slice(0, -1).trim(); }
    else if (t.startsWith('-')) { neg = true; t = t.slice(1).trim(); }
    // Rimuove separatori migliaia (.) e converte virgola decimale in punto
    t = t.replace(/\./g, '').replace(',', '.');
    if (!/^\d+(\.\d+)?$/.test(t)) return null;
    const n = parseFloat(t);
    return Number.isFinite(n) ? (neg ? -n : n) : null;
  }

  function oreCentToMin(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return 0;
    return Math.round(v * 60);
  }

  function prevYm(ym) {
    if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return null;
    let y = parseInt(ym.slice(0, 4), 10);
    let m = parseInt(ym.slice(5, 7), 10) - 1;
    if (m < 1) { m = 12; y -= 1; }
    return `${y}-${String(m).padStart(2, '0')}`;
  }

  function groupRows(items, yTol = 2.5) {
    const clean = (items || [])
      .filter(it => it && typeof it.str === 'string' && it.str.trim() !== '')
      .map(it => ({ str: it.str, x: +it.x || 0, y: +it.y || 0, w: +it.w || 0 }));
    clean.sort((a, b) => b.y - a.y || a.x - b.x);
    const rows = [];
    for (const it of clean) {
      let row = rows.find(r => Math.abs(r.y - it.y) <= yTol);
      if (!row) {
        row = { y: it.y, items: [] };
        rows.push(row);
      }
      row.items.push(it);
    }
    for (const r of rows) {
      r.items.sort((a, b) => a.x - b.x);
      r.text = r.items.map(i => i.str.trim()).join(' ').replace(/\s+/g, ' ').trim();
    }
    return rows;
  }

  function findColPositions(rows) {
    for (const r of rows) {
      if (r.text.includes('Descrizione') && (r.text.includes('Dato Base') || r.text.includes('Competenze'))) {
        const cols = {};
        for (const it of r.items) {
          const s = it.str.trim();
          const cx = it.x + (it.w || 0);
          if (s.includes('Ore/Giorni')) cols.qtyRight = cx;
          if (s.includes('Dato Base')) cols.baseRight = cx;
          if (s.includes('Dato Figurativo')) cols.figRight = cx;
          if (s.includes('Competenze')) cols.compRight = cx;
        }
        if (cols.qtyRight || cols.baseRight || cols.compRight) return cols;
      }
    }
    // Fallback approssimativo per layout A4 INAZ standard
    return { qtyRight: 375, baseRight: 445, figRight: 505, compRight: 575 };
  }

  function parseVoceRow(row, cols) {
    const txt = row.text;
    // Ignora righe intestazione o totali o separatori
    if (!txt || txt.startsWith('***') || txt.startsWith('Minimo Tabellare') || txt.startsWith('Ferie e Permessi')) return null;

    // Estrae eventuale prefisso assoggettamento (A|B|C) e codice voce
    // Esempi: "A 003I Retribuzione...", "412 Ticket elettronici", "A O30 Magg. str.", "YA2I Trattenuta..."
    const m = txt.match(/^(?:([ABC])\s+)?([0-9A-Z]{3,6})\s+(.+)$/);
    if (!m) return null;
    const assog = m[1] || '';
    const cod = m[2];
    const rest = m[3];

    // Esclude falsi positivi come date o intestazioni (es. "1 AGESP", "984 LONARDO", "2026 ...")
    if (cod === '1' || cod === '984' || /^\d{4}$/.test(cod) && +cod >= 2020) return null;
    if (/^(AGESP|LONARDO|Codice|Data|Impiegato|B0056|LNRMSM)/i.test(cod)) return null;

    // Raccoglie gli item numerici nella riga (x > 250)
    const numTokens = [];
    for (const it of row.items) {
      if (it.x < 240) continue;
      // Un singolo item potrebbe contenere "19,0000 8,00000" separati da spazi
      const parts = it.str.trim().split(/\s+/);
      if (parts.length === 1) {
        const v = itNum(parts[0]);
        if (v !== null) {
          numTokens.push({ val: v, raw: parts[0], x: it.x + (it.w || 0) });
        }
      } else {
        const step = (it.w || parts.length * 30) / parts.length;
        parts.forEach((p, idx) => {
          const v = itNum(p);
          if (v !== null) {
            numTokens.push({ val: v, raw: p, x: it.x + step * (idx + 1) });
          }
        });
      }
    }

    if (numTokens.length === 0 && !/^(60100|60104)$/.test(cod)) return null;

    // Descrizione senza i numeri finali
    const desc = rest.replace(/(\s+-?\d[\d.,]*-?)+\s*$/, '').trim();

    let qty = null, base = null, fig = null, comp = null;
    if (cols && numTokens.length > 0) {
      for (const nt of numTokens) {
        if (cols.qtyRight && nt.x <= cols.qtyRight + 18 && qty === null) qty = nt.val;
        else if (cols.baseRight && nt.x <= cols.baseRight + 18 && base === null) base = nt.val;
        else if (cols.figRight && nt.x <= cols.figRight + 18 && fig === null) fig = nt.val;
        else comp = nt.val;
      }
    } else if (numTokens.length === 1) {
      qty = numTokens[0].val;
    } else if (numTokens.length >= 2) {
      qty = numTokens[0].val;
      comp = numTokens[numTokens.length - 1].val;
    }

    return { assog, cod, desc, qty, base, fig, comp, dal: null, al: null };
  }

  function parseCalendarioLul(rows) {
    // Trova la riga con "GIORNI" e i numeri 1..31
    let gRowIdx = -1;
    for (let i = 0; i < rows.length; i++) {
      if (/\bGIORNI\b/.test(rows[i].text) && rows[i].text.includes('1') && rows[i].text.includes('31')) {
        gRowIdx = i;
        break;
      }
    }
    if (gRowIdx < 0) return { calendario: {}, hasCalendario: false, meseNome: null };

    // Cerca il nome del mese subito sopra la riga GIORNI (es. "PRESENZE MESE DI : Ottobre")
    let meseNome = null;
    for (let i = Math.max(0, gRowIdx - 4); i <= gRowIdx; i++) {
      const m = rows[i].text.match(/\b(Gennaio|Febbraio|Marzo|Aprile|Maggio|Giugno|Luglio|Agosto|Settembre|Ottobre|Novembre|Dicembre)\b/i);
      if (m) { meseNome = m[1].toLowerCase(); break; }
    }

    const gRow = rows[gRowIdx];
    const colX = {};
    for (const it of gRow.items) {
      const s = it.str.trim();
      if (/^\d{1,2}$/.test(s)) {
        const d = parseInt(s, 10);
        if (d >= 1 && d <= 31) colX[d] = it.x + (it.w || 10) / 2;
      } else if (/^\d{1,2}(\s+\d{1,2})+$/.test(s)) {
        const parts = s.split(/\s+/).map(Number);
        const step = (it.w || parts.length * 14) / parts.length;
        parts.forEach((d, idx) => {
          if (d >= 1 && d <= 31) colX[d] = it.x + step * (idx + 0.5);
        });
      }
    }

    // Interpola eventuali colonne mancanti tra giorno 1 e giorno 31
    if (colX[1] !== undefined && colX[31] !== undefined) {
      const dx = (colX[31] - colX[1]) / 30;
      for (let d = 1; d <= 31; d++) {
        if (colX[d] === undefined) colX[d] = colX[1] + (d - 1) * dx;
      }
    }
    if (Object.keys(colX).length < 28) {
      return { calendario: {}, hasCalendario: false, meseNome };
    }

    const nearestDay = x => {
      let best = 1, bestDist = Infinity;
      for (let d = 1; d <= 31; d++) {
        const dist = Math.abs(x - colX[d]);
        if (dist < bestDist) { bestDist = dist; best = d; }
      }
      return best;
    };

    // Identifica le fasce Y della tabella presenze sotto gRowIdx
    const gridRows = rows.slice(gRowIdx + 1);
    let yOrd = null, ySup = null, yStr = null;
    const oreAssRows = [];
    const causaleAssRows = [];

    for (const r of gridRows) {
      if (/STRAORDINARIE/i.test(r.text)) yStr = r.y;
      else if (/SUPPLEMENTARI/i.test(r.text)) ySup = r.y;
      else if (/ORDINARIE/i.test(r.text)) yOrd = r.y;
      else if (/^\s*Ore\b/i.test(r.text) || /\bOre\b/.test(r.items[0]?.str || '')) {
        if (yStr !== null && r.y < yStr) oreAssRows.push(r.y);
      } else if (/\bCausale\b/i.test(r.text)) {
        causaleAssRows.push(r.y);
      }
    }

    const minDayX = colX[1] - 10;
    const calendario = {};
    const ensureDay = d => {
      if (!calendario[d]) calendario[d] = { ordMin: 0, strMin: 0, ass: [] };
      return calendario[d];
    };

    // Helper per estrarre token da 4 cifre (es. "080008000600") o causali alfabetiche ("FER FER")
    // Usa un peso ridotto (0.55) per gli spazi per stimare correttamente la X nei blocchi con weekend vuoti
    function extractTokensFromItem(it, isAlpha) {
      const raw = it.str;
      const out = [];
      const charWeight = ch => (ch === ' ' ? 0.55 : 1);
      const cumWeights = [0];
      for (let i = 0; i < raw.length; i++) {
        cumWeights.push(cumWeights[i] + charWeight(raw[i]));
      }
      const totalW = Math.max(1, cumWeights[raw.length]);
      const re = isAlpha ? /[A-Z0-9]{2,5}/g : /\d{4}/g;
      let m;
      while ((m = re.exec(raw)) !== null) {
        if (isAlpha && /^(Ore|Causale|Assenze|GIORNI)$/i.test(m[0])) continue;
        const wStart = cumWeights[m.index];
        const wEnd = cumWeights[m.index + m[0].length];
        const centerFrac = ((wStart + wEnd) / 2) / totalW;
        out.push({ tok: m[0], cx: it.x + (it.w || raw.length * 5) * centerFrac });
      }
      return out;
    }

    const hhccToMin = tok => {
      const h = parseInt(tok.slice(0, 2), 10);
      const c = parseInt(tok.slice(2, 4), 10);
      return h * 60 + Math.round(c * 0.6);
    };

    // Mappa temporanea per assenze per riga (oreAssRows[k] <-> causaleAssRows[k])
    const assByPair = {}; // key: `${pairIdx}:${day}` -> { min, causale }

    for (const r of gridRows) {
      // Determina a quale riga logica appartiene r.y
      let kind = null, pairIdx = -1;
      if (yOrd !== null && Math.abs(r.y - yOrd) <= 3.5) kind = 'ORD';
      else if (ySup !== null && Math.abs(r.y - ySup) <= 3.5) kind = 'SUP';
      else if (yStr !== null && Math.abs(r.y - yStr) <= 3.5) kind = 'STR';
      else {
        for (let k = 0; k < oreAssRows.length; k++) {
          if (Math.abs(r.y - oreAssRows[k]) <= 3.5) { kind = 'ASS_ORE'; pairIdx = k; break; }
        }
        if (!kind) {
          for (let k = 0; k < causaleAssRows.length; k++) {
            if (Math.abs(r.y - causaleAssRows[k]) <= 3.5) { kind = 'ASS_CAU'; pairIdx = k; break; }
          }
        }
      }
      if (!kind) continue;

      const isAlpha = kind === 'ASS_CAU';
      for (const it of r.items) {
        if (it.x < minDayX) continue;
        if (/COPYRIGHT|RIPRODUZIONE|VIETATA|LSLU|MILANO|INAZ/i.test(it.str)) continue;
        const toks = extractTokensFromItem(it, isAlpha);
        for (const { tok, cx } of toks) {
          if (cx < minDayX) continue;
          const d = nearestDay(cx);
          if (kind === 'ORD') {
            ensureDay(d).ordMin += hhccToMin(tok);
          } else if (kind === 'STR') {
            ensureDay(d).strMin += hhccToMin(tok);
          } else if (kind === 'ASS_ORE') {
            const key = `${pairIdx}:${d}`;
            if (!assByPair[key]) assByPair[key] = { day: d, min: 0, causale: '' };
            assByPair[key].min += hhccToMin(tok);
          } else if (kind === 'ASS_CAU') {
            const key = `${pairIdx}:${d}`;
            if (!assByPair[key]) assByPair[key] = { day: d, min: 0, causale: '' };
            assByPair[key].causale = tok;
          }
        }
      }
    }

    const CAUSALI_NOTE = new Set(['FER', 'BHG', 'PRE', 'DON', 'MAL', 'AFL', 'PNR', 'EXF', 'ROL']);
    for (const entry of Object.values(assByPair)) {
      if (entry.min > 0 || (entry.causale && CAUSALI_NOTE.has(entry.causale))) {
        ensureDay(entry.day).ass.push({ causale: entry.causale || 'ASS', min: entry.min });
      }
    }

    return {
      calendario,
      hasCalendario: Object.keys(calendario).length > 0,
      meseNome
    };
  }

  function parseContatoriPiede(rows) {
    const res = { ferie: null, exFest: null, strRec: null };
    const orderKeys = ['residuoAP', 'maturato', 'goduti', 'residue', 'daMat', 'totAnno'];

    for (const r of rows) {
      let target = null;
      if (/^Ferie\b/i.test(r.text) && !/Ferie e Permessi/i.test(r.text)) target = 'ferie';
      else if (/^Ex-festiv\./i.test(r.text)) target = 'exFest';
      else if (/^Str\.c\.rec\./i.test(r.text)) target = 'strRec';
      if (!target) continue;

      // Estrae i numeri solo nella fascia sinistra/centrale dei contatori (x < 395, prima di Totale Ritenute)
      const nums = [];
      for (const it of r.items) {
        if (it.x > 395) continue;
        const parts = it.str.trim().split(/\s+/);
        for (const p of parts) {
          const v = itNum(p);
          if (v !== null) nums.push({ val: v, x: it.x });
        }
      }

      if (nums.length > 0) {
        const obj = {};
        if (target === 'strRec' && nums.length <= 3) {
          // Str.c.rec. ha Tipicamente: Maturato, Goduti, Residue (o AP, Mat, God, Res)
          if (nums.length === 2) {
            obj.maturato = 0; obj.goduti = nums[0].val; obj.residue = nums[1].val;
          } else if (nums.length === 3) {
            obj.maturato = nums[0].val; obj.goduti = nums[1].val; obj.residue = nums[2].val;
          }
        } else {
          nums.forEach((n, idx) => {
            if (idx < orderKeys.length) obj[orderKeys[idx]] = n.val;
          });
        }
        res[target] = obj;
      }
    }
    return res;
  }

  function parseInazPages(pagesItems, fileName) {
    if (!Array.isArray(pagesItems) || pagesItems.length === 0) {
      throw new Error('PDF vuoto o non leggibile');
    }

    const pagesRows = pagesItems.map(items => groupRows(items));
    const allText = pagesRows.map(rs => rs.map(r => r.text).join('\n')).join('\n');

    // 1. Mese di competenza busta (es. "11 NOV.2026" -> "2026-11")
    const mBusta = allText.match(/\b(\d{2})\s+(GEN|FEB|MAR|APR|MAG|GIU|LUG|AGO|SET|OTT|NOV|DIC)\.?\s*(\d{4})\b/i);
    if (!mBusta) {
      throw new Error(`Mese di competenza non trovato nel PDF${fileName ? ' (' + fileName + ')' : ''}. Verifica che sia un cedolino INAZ.`);
    }
    const meseNum = MESI_ABBR[mBusta[2].toUpperCase()];
    const annoNum = parseInt(mBusta[3], 10);
    const bustaYm = `${annoNum}-${String(meseNum).padStart(2, '0')}`;
    let presenzeYm = prevYm(bustaYm);

    // 2. Ore Lav., GG. Lav., Totale Elementi (dalla prima pagina)
    let oreLavMin = 0, ggLav = 0, totaleElementi = 0;
    const mOreGg = allText.match(/\b(\d{1,3},\d{2})\s+(\d{1,2},\d{2})\s+26,00\b/)
      || allText.match(/Lav\.\s*(\d{1,3},\d{2})[\s\S]{0,40}?Lav\.\s*(\d{1,2},\d{2})/i);
    if (mOreGg) {
      oreLavMin = oreCentToMin(itNum(mOreGg[1]));
      ggLav = Math.round(itNum(mOreGg[2]) || 0);
    }
    const mTotEl = allText.match(/\b(\d\.\d{3},\d{5})\b/);
    if (mTotEl) {
      totaleElementi = Math.round((itNum(mTotEl[1]) || 0) * 100) / 100;
    }

    // 3. Parsing voci del corpo su tutte le pagine
    const rawVoci = [];
    for (const rows of pagesRows) {
      const cols = findColPositions(rows);
      let inBody = false;
      for (const r of rows) {
        if (r.text.includes('ELEMENTI RETRIBUTIVI') || r.text.includes('Minimo Tabellare')) {
          inBody = true; continue;
        }
        if (/^Ferie e Permessi\b/i.test(r.text) || /^\*\*\*\s*SEGUE\s*\*\*\*/.test(r.text)) {
          inBody = false; continue;
        }
        if (!inBody) continue;

        const mDal = r.text.match(/dal:(\d{2}-\d{2}-\d{4})\s+al:(\d{2}-\d{2}-\d{4})/i);
        if (mDal && rawVoci.length > 0) {
          rawVoci[rawVoci.length - 1].dal = mDal[1];
          rawVoci[rawVoci.length - 1].al = mDal[2];
          continue;
        }

        const v = parseVoceRow(r, cols);
        if (v) rawVoci.push(v);
      }
    }

    // 4. Aggregazione voci rilevanti per Cronoflex
    const voci = {
      banMin: 0,
      pagMin: 0,
      pag681Min: 0,
      pagS30Min: 0,
      recGodMin: 0,
      tk: 0,
      tkVal: 0,
      swMin: 0,
      ferieMin: 0,
      visiteMin: 0,
      donGg: 0,
      donPeriodi: [],
      malMin: 0,
      malGg: 0,
      malPeriodi: [],
      congMin: 0,
      congGg: 0,
      congPeriodi: [],
      mancateAddeb: 0,
      ritardiMin: 0,
      repGg1: 0,
      festNonGodGg: 0
    };
    const vociExtra = [];

    for (const v of rawVoci) {
      const q = v.qty || 0;
      switch (v.cod) {
        case 'O30': voci.banMin += oreCentToMin(q); break;
        case '681': voci.pag681Min += oreCentToMin(q); break;
        case 'S30I': // Straordinario diurno feriale: unica fascia di maggiorazione +30%
        case 'S13I': voci.pagS30Min += oreCentToMin(q); break;
        case '213': voci.recGodMin += oreCentToMin(q); break;
        case '412':
          voci.tk += Math.round(q);
          if (v.base) voci.tkVal = v.base;
          break;
        case '625': voci.swMin += oreCentToMin(q); break;
        case '9FFI': voci.ferieMin += oreCentToMin(q); break;
        case '31SI': voci.visiteMin += oreCentToMin(q); break;
        case '87TI':
          voci.donGg += Math.round(q);
          if (v.dal) voci.donPeriodi.push(`${v.dal}${v.al && v.al !== v.dal ? '→' + v.al : ''}`);
          break;
        case '8MJI': voci.malMin += oreCentToMin(q); break;
        case '9MAI':
          voci.malGg += Math.round(q);
          if (v.dal) voci.malPeriodi.push(`${v.dal}${v.al && v.al !== v.dal ? '→' + v.al : ''}`);
          break;
        case '9MLI': voci.congMin += oreCentToMin(q); break;
        case '9MRI':
          voci.congGg += Math.round(q);
          if (v.dal) voci.congPeriodi.push(`${v.dal}${v.al && v.al !== v.dal ? '→' + v.al : ''}`);
          break;
        case '210': voci.mancateAddeb += Math.round(q); break;
        case '007I': voci.ritardiMin += oreCentToMin(q); break;
        case '080': voci.repGg1 += Math.round(q); break;
        case '4Z5I': voci.festNonGodGg += Math.round(q); break;
        default:
          if (!isCodiceFiscalePrev(v.cod)) {
            vociExtra.push({ cod: v.cod, desc: v.desc, qty: v.qty, base: v.base, comp: v.comp });
          }
          break;
      }
    }
    // Evita doppio conteggio: 681 (Ore Straord.ordinari) e S30I/S13I rappresentano le stesse ore pagate
    voci.pagMin = voci.pag681Min > 0 ? voci.pag681Min : voci.pagS30Min;

    // 5. Calendario presenze LUL e contatori piede dall'ultima pagina
    const lastRows = pagesRows[pagesRows.length - 1];
    const calRes = parseCalendarioLul(lastRows);
    const contatori = parseContatoriPiede(lastRows);

    // Conferma/verifica presenzeYm col nome mese stampato nel calendario
    if (calRes.meseNome && MESI_FULL[calRes.meseNome]) {
      const mCal = MESI_FULL[calRes.meseNome];
      const yCal = mCal > meseNum ? annoNum - 1 : annoNum;
      presenzeYm = `${yCal}-${String(mCal).padStart(2, '0')}`;
    }

    // Fallback garantito per oreLavMin e ggLav dal calendario LUL
    if (calRes.hasCalendario) {
      const calDays = Object.values(calRes.calendario);
      if (oreLavMin === 0) {
        oreLavMin = calDays.reduce((s, d) => s + (d.ordMin || 0), 0);
      }
      if (ggLav === 0) {
        ggLav = calDays.filter(d => (d.ordMin || 0) > 0).length;
      }
    }

    return {
      bustaYm,
      presenzeYm,
      oreLavMin,
      ggLav,
      totaleElementi,
      voci,
      vociExtra,
      calendario: calRes.calendario,
      hasCalendario: calRes.hasCalendario,
      contatori,
      importedAt: new Date().toISOString()
    };
  }

  let pdfJsPromise = null;
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = resolve;
      s.onerror = () => reject(new Error('Impossibile caricare ' + src));
      document.head.appendChild(s);
    });
  }

  async function ensurePdfJs() {
    if (global.pdfjsLib) return global.pdfjsLib;
    if (!pdfJsPromise) {
      pdfJsPromise = (async () => {
        const urls = [
          'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
          'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js'
        ];
        let lastErr = null;
        for (const u of urls) {
          try {
            await loadScript(u);
            if (global.pdfjsLib) return global.pdfjsLib;
          } catch (e) {
            lastErr = e;
          }
        }
        pdfJsPromise = null;
        throw lastErr || new Error('Libreria PDF non disponibile (verifica la connessione internet)');
      })();
    }
    return pdfJsPromise;
  }

  async function parseInazPdfFile(file) {
    const pdfjs = await ensurePdfJs();
    const buf = await file.arrayBuffer();
    const doc = await pdfjs.getDocument({ data: buf, disableWorker: true }).promise;
    const pagesItems = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      pagesItems.push(tc.items
        .filter(it => Math.abs(it.transform[1]) < 0.1 && Math.abs(it.transform[2]) < 0.1)
        .map(it => ({
          str: it.str,
          x: it.transform[4],
          y: it.transform[5],
          w: it.width || 0
        })));
    }
    return parseInazPages(pagesItems, file.name);
  }

  global.PayslipParser = {
    itNum,
    oreCentToMin,
    parseInazPages,
    parseInazPdfFile,
    ensurePdfJs
  };
})(typeof window !== 'undefined' ? window : globalThis);
