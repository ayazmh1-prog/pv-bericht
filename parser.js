/* PV-Bericht – reine Logik: OCR-Text auswerten, Vorlagen, Nachricht bauen.
   Keine DOM-Zugriffe, damit die Datei auch in tests/test.html geprüft werden kann. */
(function (root) {
  'use strict';

  /* ---------- Hilfsfunktionen ---------- */
  const pad = (n) => String(n).padStart(2, '0');

  function validDate(d, m, y) {
    const dt = new Date(+y, +m - 1, +d);
    return dt.getFullYear() === +y && dt.getMonth() === +m - 1 && dt.getDate() === +d;
  }

  // "14.12.2026" -> "2026-12-14" (für <input type=date>)
  function deToIso(s) {
    const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec((s || '').trim());
    if (!m || !validDate(m[1], m[2], m[3])) return '';
    return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  }
  // "2026-12-14" -> "14.12.2026"
  function isoToDe(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((s || '').trim());
    return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
  }

  // Zahl im deutschen Format halten: "12.48" -> "12,48"
  function deNumber(s) {
    return String(s || '').trim().replace(/^(\d+)\.(\d{1,3})$/, '$1,$2');
  }

  const NUM = '(\\d{1,4}(?:[.,]\\d{1,3})?)';

  /* ---------- OCR-Text auswerten ---------- */
  // Liefert nur, was eindeutig gefunden wurde. Alles andere bleibt "" (nichts erfinden).
  function parseAppointment(text) {
    const r = { kunde: '', von: '', bis: '', adresse: '', kwp: '', kwh: '', module: '' };
    if (!text) return r;

    const clean = String(text)
      .replace(/\r/g, '')
      .replace(/[‒–—―−]/g, '–') // alle Striche vereinheitlichen
      .replace(/[ \t ]+/g, ' ');
    const lines = clean.split('\n').map((l) => l.trim()).filter(Boolean);

    /* Datum: erste Zeile mit Datum; zweites Datum in derselben (oder der direkt folgenden) Zeile */
    const dateRe = /\b(\d{1,2})\s?\.\s?(\d{1,2})\s?\.\s?(\d{4})\b/g;
    const datesIn = (l) =>
      [...l.matchAll(dateRe)]
        .filter((m) => validDate(m[1], m[2], m[3]))
        .map((m) => `${m[3]}-${pad(m[2])}-${pad(m[1])}`);
    for (let i = 0; i < lines.length; i++) {
      const ds = datesIn(lines[i]);
      if (!ds.length) continue;
      r.von = ds[0];
      let second = ds[1];
      if (!second && /[–-]\s*$/.test(lines[i]) && lines[i + 1]) second = datesIn(lines[i + 1])[0];
      if (!second && lines[i + 1] && /^[–-]/.test(lines[i + 1])) second = datesIn(lines[i + 1])[0];
      if (second && second !== r.von) r.bis = second;
      break;
    }

    /* Kunde */
    for (const l of lines) {
      const m = /Kunden\s*-?\s*name\s*[:;.,]?\s*(.+)$/i.exec(l) || /^Kunde\s*[:;]\s*(.+)$/i.exec(l);
      if (m && m[1].trim()) { r.kunde = m[1].trim(); break; }
    }

    /* Adresse: Zeile mit fünfstelliger PLZ + Ort */
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (/kWp|kWh|Wp\b|Kunden/i.test(l) || datesIn(l).length) continue;
      const m = /^(.*?)(\b\d{5})\s+([A-Za-zÄÖÜäöüß][^\n]*)$/.exec(l);
      if (!m) continue;
      let street = m[1].replace(/[,\s]+$/, '').trim();
      if (!street && i > 0 && /[A-Za-zÄÖÜäöüß].*\d/.test(lines[i - 1]) && !datesIn(lines[i - 1]).length) {
        street = lines[i - 1].replace(/[,\s]+$/, '').trim();
      }
      r.adresse = (street ? street + ', ' : '') + m[2] + ' ' + m[3].trim();
      r.adresse = r.adresse.replace(/\s+,/g, ',');
      break;
    }

    /* kWp / kWh – bevorzugt aus der Zeile "Leistung" */
    const kwpRe = new RegExp(NUM + '\\s*kWp', 'i');
    const kwhRe = new RegExp(NUM + '\\s*kWh', 'i');
    const leistung = lines.find((l) => /Leistung/i.test(l) && kwpRe.test(l));
    if (leistung) {
      r.kwp = deNumber(kwpRe.exec(leistung)[1]);
      const h = kwhRe.exec(leistung);
      if (h) r.kwh = deNumber(h[1]);
    }
    if (!r.kwp) {
      const l = lines.find((x) => kwpRe.test(x));
      if (l) r.kwp = deNumber(kwpRe.exec(l)[1]);
    }
    if (!r.kwh) {
      // Batteriezeile: Nutzkapazität in Klammern "(9,74 kWh)"
      const bat = lines.find((x) => /Batterie|Speicher/i.test(x) && /\(\s*\d[\d.,]*\s*kWh\s*\)/i.test(x));
      if (bat) r.kwh = deNumber(/\(\s*(\d[\d.,]*)\s*kWh\s*\)/i.exec(bat)[1]);
    }

    /* Module: Zahl vor "×" in Zeilen mit "Wp" (nicht kWp). Mehrere Modulzeilen werden addiert. */
    let sum = 0, found = false;
    for (const l of lines) {
      if (!/\d\s*Wp\b/i.test(l.replace(/kWp/gi, ''))) continue;
      const m = /^\D{0,3}?(\d{1,4})\s*[×xX*✕✗%]\s*\S/.exec(l);
      if (m) { sum += +m[1]; found = true; }
    }
    if (found && sum > 0) r.module = String(sum);

    return r;
  }

  /* ---------- Vorlagen ---------- */
  const isOne = (v) => /^0*1$/.test(String(v).trim());
  const v = (x) => String(x == null ? '' : x).trim();

  // Token-Typen: String = fester Text, Objekt = Eingabefeld
  // f: Feldname, ph: Platzhalter, num: Ziffernblatt, w: Breite (Zeichen), link: Wert aus Kundendaten
  const TEMPLATES = {
    AC: [
      {
        id: 'ac_install',
        layout: ['AC-Installation der PV-Anlage (', { f: 'kwp', ph: 'kWp', num: true, w: 6, link: 'kwp' }, ' kWp)'],
        select: {
          f: 'sp',
          options: [
            ['vorerst', ', Batteriespeicher vorerst nicht installiert.'],
            ['inkl', ' inkl. Batteriespeicher (… kWh).'],
            ['ohne', 'ohne Speicher'],
          ],
        },
        extra: { f: 'kwh', ph: 'kWh', num: true, w: 6, link: 'kwh', showIf: (x) => x.sp === 'inkl', label: 'Batteriespeicher (kWh):' },
        required: (x) => ['kwp', 'sp'].concat(x.sp === 'inkl' ? ['kwh'] : []),
        text: (x) => {
          const base = `AC-Installation der PV-Anlage (${v(x.kwp)} kWp)`;
          if (x.sp === 'vorerst') return base + ', Batteriespeicher vorerst nicht installiert.';
          if (x.sp === 'inkl') return base + ` inkl. Batteriespeicher (${v(x.kwh)} kWh).`;
          return base + '.';
        },
      },
      { id: 'ac_zs', layout: ['Montage eines neuen Zählerschranks inkl. Vorbereitung nach §14a EnWG.'] },
      { id: 'ac_sls', layout: ['Montage und Anschluss eines SLS-Schalters.'] },
      { id: 'ac_uess', layout: ['Montage und Anschluss des Überspannungsschutzes (ÜSS).'] },
      { id: 'ac_notstrom', layout: ['Installation der Notstromversorgung.'] },
      {
        id: 'ac_zuleitung',
        layout: ['Verlegung einer neuen Zuleitung zum neuen Zählerschrank ', { f: 'von', ph: 'z. B. vom Hausanschluss', w: 18 }, ' (ca. ', { f: 'm', ph: 'm', num: true, w: 4 }, ' m).'],
      },
      { id: 'ac_lan', layout: ['Verlegung eines LAN-Kabels ', { f: 'wo', ph: 'z. B. zum Wechselrichter', w: 18 }, '.'] },
      {
        id: 'ac_steckdose',
        layout: ['Montage einer ', { f: 'n', ph: 'n', num: true, w: 3 }, '-fach Aufputzsteckdose (', { f: 'wo', ph: 'z. B. im Keller', w: 14 }, ').'],
      },
      { id: 'ac_wallbox', layout: ['Montage und Anschluss einer Wallbox (', { f: 'kw', ph: 'kW', num: true, w: 4 }, ' kW).'] },
    ],
    DC: [
      {
        id: 'dc_schraeg',
        layout: ['Montage von ', { f: 'n', ph: 'Anzahl', num: true, w: 4, link: 'module' }, ' PV-Modulen auf dem Schrägdach auf ', { f: 's', ph: 'n', num: true, w: 3 }, ' Dachseiten.'],
        text: (x) =>
          `Montage von ${isOne(x.n) ? '1 PV-Modul' : v(x.n) + ' PV-Modulen'} auf dem Schrägdach auf ${isOne(x.s) ? '1 Dachseite' : v(x.s) + ' Dachseiten'}.`,
      },
      {
        id: 'dc_flach',
        layout: ['Montage von ', { f: 'n', ph: 'Anzahl', num: true, w: 4, link: 'module' }, ' PV-Modulen auf dem Flachdach.'],
        text: (x) => `Montage von ${isOne(x.n) ? '1 PV-Modul' : v(x.n) + ' PV-Modulen'} auf dem Flachdach.`,
      },
      {
        id: 'dc_rest',
        layout: ['Die restlichen ', { f: 'n', ph: 'Anzahl', num: true, w: 4 }, ' PV-Module konnten aufgrund ', { f: 'grund', ph: 'z. B. fehlender Schienen', w: 18 }, ' nicht montiert werden.'],
        text: (x) =>
          isOne(x.n)
            ? `Das restliche PV-Modul konnte aufgrund ${v(x.grund)} nicht montiert werden.`
            : `Die restlichen ${v(x.n)} PV-Module konnten aufgrund ${v(x.grund)} nicht montiert werden.`,
      },
      {
        id: 'dc_kollektoren',
        layout: ['Demontage von ', { f: 'n', ph: 'Anzahl', num: true, w: 4 }, ' Kollektoren und Transport vom Dach auf den Boden.'],
        text: (x) => `Demontage von ${isOne(x.n) ? '1 Kollektor' : v(x.n) + ' Kollektoren'} und Transport vom Dach auf den Boden.`,
      },
    ],
  };

  function fieldsOf(tpl) {
    return tpl.layout.filter((t) => typeof t === 'object').map((t) => t.f);
  }
  function requiredOf(tpl, vals) {
    return tpl.required ? tpl.required(vals || {}) : fieldsOf(tpl);
  }
  function missingOf(tpl, vals) {
    vals = vals || {};
    return requiredOf(tpl, vals).filter((f) => !v(vals[f]));
  }
  function itemText(tpl, vals) {
    vals = vals || {};
    if (tpl.text) return tpl.text(vals);
    return tpl.layout.map((t) => (typeof t === 'string' ? t : v(vals[t.f]))).join('');
  }

  /* ---------- Nachricht ---------- */
  function emptyTab() {
    return { checked: {}, values: {}, custom: [], abschluss: false };
  }

  // Prüft einen Tab. Liefert { lines, errors } – errors: [{ id, field }]
  function evaluateTab(tabName, tab) {
    const lines = [], errors = [];
    for (const tpl of TEMPLATES[tabName]) {
      if (!tab.checked[tpl.id]) continue;
      const vals = tab.values[tpl.id] || {};
      const miss = missingOf(tpl, vals);
      miss.forEach((f) => errors.push({ id: tpl.id, field: f }));
      lines.push(itemText(tpl, vals));
    }
    for (const c of tab.custom || []) {
      if (!c.checked) continue;
      if (!v(c.text)) errors.push({ id: c.id, field: 'text' });
      else lines.push(v(c.text));
    }
    return { lines, errors };
  }

  function formatDate(customer, abschluss) {
    const von = isoToDe(customer.von), bis = isoToDe(customer.bis);
    let d = von && bis && bis !== von ? `${von} – ${bis}` : von || bis;
    if (abschluss) d += ' (Abschluss)';
    return d;
  }

  function buildMessage(customer, tabName, tab) {
    const { lines } = evaluateTab(tabName, tab);
    return [
      `Kunde: ${v(customer.kunde)}`,
      `Datum: ${formatDate(customer, tab.abschluss)}`,
      `Adresse: ${v(customer.adresse)}`,
      '',
      `Durchgeführte Arbeiten (${tabName}):`,
      '',
      ...lines.map((l) => `- ${l}`),
    ].join('\n');
  }

  root.PVB = { parseAppointment, TEMPLATES, fieldsOf, missingOf, itemText, evaluateTab, buildMessage, emptyTab, deToIso, isoToDe, formatDate };
})(typeof window !== 'undefined' ? window : globalThis);
