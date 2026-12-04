const LOGIC = (() => {
  // Données : calendriers de collecte 2027 du SMICTOM Nord Alsace (+ décembre 2026 pour le calendrier 21)
  const DATA = /*DATA*/null;
  const FERIES = DATA.feries, PNEUS = DATA.pneus;
  const TYPES = {tri: {label: 'Bac de tri'}, om: {label: 'Ordures ménagères'}};
  const pad = n => String(n).padStart(2, '0');
  const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const key = dt => dt.getFullYear() + '-' + pad(dt.getMonth() + 1) + '-' + pad(dt.getDate());
  const addDays = (s, n) => { const dt = parse(s); dt.setDate(dt.getDate() + n); return key(dt); };
  const diffDays = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
  const dow = s => (parse(s).getDay() + 6) % 7; // 0 = lundi
  // langue de l'interface : 'fr' (par défaut) ou 'de'
  let LANG = 'fr';
  const setLang = l => { LANG = l === 'de' ? 'de' : 'fr'; };
  const LOC = () => (LANG === 'de' ? 'de-DE' : 'fr-FR');
  const fmt = (s, o) => new Intl.DateTimeFormat(LOC(), o).format(parse(s));
  const er = t => (LANG === 'fr' ? t.replace(/(^|\s)1(\s)/, '$11er$2') : t);
  // allemand : « 14. Dezember » jamais coupé en fin de ligne
  const nbsp = t => (LANG === 'de' ? t.replace(/(\d+\.) /, '$1\u00a0') : t);
  const long = s => nbsp(er(fmt(s, {weekday: 'long', day: 'numeric', month: 'long'})));
  const dm = s => nbsp(er(fmt(s, {day: 'numeric', month: 'long'})));
  const wd = s => fmt(s, {weekday: 'long'});
  const mon = s => fmt(s, {month: 'short'});
  const lower = n => /^(Lundi|Fête|Jour|Vendredi|Victoire)/.test(n) ? n[0].toLowerCase() + n.slice(1) : n;
  const norm = s => s.replace(/œ/g, 'oe').replace(/Œ/g, 'Oe').replace(/æ/g, 'ae').replace(/ß/g, 'ss').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  // recherche souple : chaque mot tapé doit se retrouver dans le nom (sans accents, tirets ni majuscules)
  const match = (nom, q) => { const n = ' ' + norm(nom).replace(/[^a-z0-9]+/g, ' ') + ' '; return norm(q).split(/[^a-z0-9]+/).filter(Boolean).every(w => n.includes(w)); };
  const LIEUX = DATA.lieux.map(([nom, slug, cal]) => ({nom, slug, cal: String(cal)}));
  const lieu = slug => LIEUX.find(l => l.slug === slug) || null;
  const voisins = l => LIEUX.filter(x => x.cal === l.cal && x.slug !== l.slug).map(x => x.nom);

  const cache = {};
  function calendar(num) {
    if (cache[num]) return cache[num];
    const c = DATA.cals[num], usual = {};
    for (const t of ['om', 'tri']) {
      const cnt = [0, 0, 0, 0, 0, 0, 0];
      c[t].forEach(d => cnt[dow(d)]++);
      usual[t] = cnt.indexOf(Math.max(...cnt));
    }
    // ramassage déplacé : repoussé par un jour férié plus tôt dans la semaine,
    // ou avancé à cause d'un jour férié plus tard dans la semaine (Noël 2026 : toute la semaine avance d'un jour)
    const move = (t, d) => {
      const u = usual[t], w = dow(d);
      if (w === u) return {shift: '', avance: '', ecart: 0, motif: ''};
      let delta = w - u; if (delta > 3) delta -= 7; if (delta < -3) delta += 7;
      if (delta > 0) {
        for (let i = 1; i <= w; i++) { const n = FERIES[addDays(d, -i)]; if (n) return {shift: lower(n), avance: '', ecart: delta, motif: n}; }
        return {shift: 'jour férié', avance: '', ecart: delta, motif: ''};
      }
      const r = addDays(d, -delta);
      for (let i = 0; i <= 6 - u; i++) { const n = FERIES[addDays(r, i)]; if (n) return {shift: '', avance: lower(n), ecart: -delta, motif: n}; }
      return {shift: '', avance: 'jour férié', ecart: -delta, motif: ''};
    };
    const events = [...c.om.map(d => ({d, t: 'om'})), ...c.tri.map(d => ({d, t: 'tri'}))]
      .map(e => ({...e, eve: addDays(e.d, -1), ...move(e.t, e.d), maintenu: FERIES[e.d] || ''}))
      .sort((a, b) => a.d < b.d ? -1 : a.d > b.d ? 1 : 0);
    return cache[num] = {num, url: c.url, debut: c.debut, events, usual};
  }

  const upcoming = (cal, today) => cal.events.filter(e => e.d >= today);

  function status(e, today) {
    if (e.d === today) return {k: 'today', txt: LANG === 'de' ? 'Abholung heute' : "Ramassage aujourd'hui"};
    if (e.eve === today) return {k: 'tonight', txt: LANG === 'de' ? 'Heute Abend rausstellen' : 'À sortir ce soir'};
    const n = diffDays(today, e.eve);
    return {k: 'later', txt: LANG === 'de' ? (n === 1 ? 'Morgen Abend rausstellen' : 'In ' + n + ' Tagen rausstellen') : (n === 1 ? 'À sortir demain soir' : 'À sortir dans ' + n + ' jours'), n};
  }

  function monthOf(year, m) {
    const first = new Date(year, m - 1, 1), n = new Date(year, m, 0).getDate(), cells = [];
    for (let i = 0; i < (first.getDay() + 6) % 7; i++) cells.push(null);
    for (let d = 1; d <= n; d++) cells.push(year + '-' + pad(m) + '-' + pad(d));
    return {y: year, m, name: new Intl.DateTimeFormat(LOC(), {month: 'long'}).format(first), cells};
  }
  const months = year => Array.from({length: 12}, (_, i) => monthOf(year, i + 1));

  function dayInfo(cal, d) {
    const t = cal.events.filter(e => e.d === d).map(e => e.t);
    return {tri: t.includes('tri'), om: t.includes('om'), pneus: PNEUS.includes(d), ferie: FERIES[d] || ''};
  }

  // périodes de collecte des pneus : « du mardi 20 au samedi 24 avril »
  function pneusRanges() {
    const out = [];
    for (const d of PNEUS) {
      const last = out[out.length - 1];
      if (last && addDays(last[1], 1) === d) last[1] = d; else out.push([d, d]);
    }
    return out.map(([a, b]) => (LANG === 'de' ? 'vom ' : 'du ') + fmt(a, {weekday: 'long', day: 'numeric'}) + (LANG === 'de' ? ' bis ' : ' au ') + long(b));
  }

  // rappel récurrent Google Agenda, ancré sur un ramassage normal (non décalé)
  function gcal(cal, type, hhmm, today) {
    const evs = cal.events.filter(e => e.t === type);
    const regular = evs.filter(e => !e.shift && !e.avance && e.eve >= today);
    if (!regular.length) return null;
    const a = regular[0].eve, last = evs[evs.length - 1], [h, mi] = hhmm.split(':').map(Number);
    const endTot = h * 60 + mi + 15, endDay = endTot >= 1440 ? addDays(a, 1) : a, em = endTot % 1440;
    const st = a.replace(/-/g, '') + 'T' + pad(h) + pad(mi) + '00';
    const en = endDay.replace(/-/g, '') + 'T' + pad(Math.floor(em / 60)) + pad(em % 60) + '00';
    const until = last.eve.replace(/-/g, '') + 'T225959Z';
    const de = LANG === 'de';
    const title = type === 'tri' ? (de ? 'Wertstofftonne rausstellen' : 'Sortir le bac de tri') : (de ? 'Restmülltonne rausstellen' : 'Sortir les ordures ménagères');
    const details = de ? 'Abholung morgen. Die Tonne am Vorabend mit geschlossenem Deckel rausstellen. '
      + 'In Wochen mit Feiertag kann sich die Abholung verschieben: bitte in der App nachsehen.'
      : 'Ramassage demain. Bac à sortir la veille au soir, couvercle fermé. '
      + 'Les semaines de jour férié, le ramassage peut être décalé : vérifiez dans l’appli.';
    const rrule = 'RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=' + until;
    const url = 'https://calendar.google.com/calendar/render?action=TEMPLATE'
      + '&text=' + encodeURIComponent(title) + '&dates=' + st + '/' + en
      + '&ctz=Europe%2FParis&details=' + encodeURIComponent(details)
      + '&recur=' + encodeURIComponent(rrule) + '&crm=AVAILABLE';
    return {url, anchor: a, rrule, title};
  }

  // ---------- points de dépôt ----------
  const POS = DATA.pos, DECH = DATA.dech, DW = DATA.dechW;
  const PTS = {
    bio: DATA.pts.bio.map(([lat, lon, nom]) => ({lat, lon, nom, t: 'bio'})),
    verre: DATA.pts.verre.map(([lat, lon, nom]) => ({lat, lon, nom, t: 'verre'})),
    tex: DATA.pts.tex.map(([lat, lon, nom]) => ({lat, lon, nom, t: 'tex'})),
    dech: DECH.map(d => ({lat: d.lat, lon: d.lon, get nom() { return (LANG === 'de' ? 'Wertstoffhof ' : 'Déchèterie de ') + d.n; }, t: 'dech', d}))
  };
  const rad = x => x * Math.PI / 180;
  // distance à vol d'oiseau, en km
  const dist = (a, b) => {
    const h = Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(h));
  };
  // espaces insécables : « 1,2 km » et « 11 h 45 » ne sont jamais coupés en fin de ligne
  const kmTxt = d => d < 0.995 ? Math.max(10, Math.round(d * 100) * 10) + '\u00a0m' : (d < 9.95 ? (Math.round(d * 10) / 10) : Math.round(d)).toString().replace('.', ',') + '\u00a0km';
  const nearest = (type, from, n) => PTS[type].map(p => ({...p, km: dist(from, [p.lat, p.lon])})).sort((a, b) => a.km - b.km).slice(0, n);
  const lieuPos = l => POS[l.nom] || null;

  // déchèteries : du mardi au samedi, fermées les jours fériés
  const HIVER = [[540, 705], [810, 1005]];   // 9 h–11 h 45 et 13 h 30–16 h 45, du 1er octobre au 31 mars
  const ETE = [[540, 705], [840, 1035]];     // 9 h–11 h 45 et 14 h–17 h 15, du 1er avril au 30 septembre
  const FERMETURES = {'2026-12-10': 'fermeture exceptionnelle'};
  const TRAVAUX = {'février-mars': [2, 3], 'avril-mai': [4, 5], 'mai-juin': [5, 6], 'juillet-août': [7, 8], 'septembre-octobre': [9, 10]};
  const slots = d => { const m = +d.slice(5, 7); return m >= 4 && m <= 9 ? ETE : HIVER; };
  const closedWhy = d => FERIES[d] || FERMETURES[d] || (dow(d) === 0 || dow(d) === 6 ? 'x' : '');
  const hTxt = m => LANG === 'de' ? Math.floor(m / 60) + ':' + pad(m % 60) + '\u00a0Uhr' : Math.floor(m / 60) + '\u00a0h' + (m % 60 ? '\u00a0' + pad(m % 60) : '');
  const FE_DE = {"Noël": 'Weihnachten', 'Saint-Étienne': 'Stephanstag', "Jour de l'an": 'Neujahr', 'Vendredi saint': 'Karfreitag', 'Pâques': 'Ostersonntag', 'Lundi de Pâques': 'Ostermontag',
    'Fête du travail': 'Tag der Arbeit', 'Ascension': 'Christi Himmelfahrt', 'Victoire 1945': 'Tag des Sieges 1945', 'Pentecôte': 'Pfingstsonntag', 'Lundi de Pentecôte': 'Pfingstmontag',
    'Fête nationale': 'Nationalfeiertag', 'Assomption': 'Mariä Himmelfahrt', 'Toussaint': 'Allerheiligen', 'Armistice': 'Waffenstillstand 1918', 'fermeture exceptionnelle': 'außerordentliche Schließung'};
  const feNom = n => LANG === 'de' ? (FE_DE[n] || n) : lower(n);
  const TRAV_DE = {'février-mars': 'Februar–März', 'avril-mai': 'April–Mai', 'mai-juin': 'Mai–Juni', 'juillet-août': 'Juli–August', 'septembre-octobre': 'September–Oktober'};
  const travNom = t => LANG === 'de' ? TRAV_DE[t] || t : t;
  function dechStatus(now, dch) {
    const d = key(now), mins = now.getHours() * 60 + now.getMinutes();
    const tr = dch && dch.trav && TRAVAUX[dch.trav];
    const trNow = tr && d.slice(0, 4) === '2027' && +d.slice(5, 7) >= tr[0] && +d.slice(5, 7) <= tr[1];
    let st = null;
    const why = closedWhy(d);
    if (!why) {
      for (const [a, b] of slots(d)) {
        if (mins >= a && mins < b) { st = {open: true, txt: (LANG === 'de' ? 'Geöffnet bis ' : 'Ouverte jusqu’à ') + hTxt(b)}; break; }
        if (mins < a) { st = {open: false, txt: (LANG === 'de' ? 'Geschlossen, öffnet um ' : 'Fermée, ouvre à ') + hTxt(a)}; break; }
      }
    }
    if (!st) {
      for (let i = 1; i <= 21; i++) {
        const n = addDays(d, i);
        if (!closedWhy(n)) {
          const de = LANG === 'de', quand = i === 1 ? (de ? 'morgen' : 'demain') : i < 7 ? (de ? 'am ' : '') + wd(n) : (de ? 'am ' : 'le ') + long(n);
          st = {open: false, txt: de
            ? (why && why !== 'x' ? 'Geschlossen (' + feNom(why) + '), ' : 'Geschlossen, ') + 'öffnet ' + quand + ' um ' + hTxt(slots(n)[0][0])
            : (why && why !== 'x' ? 'Fermée (' + lower(why) + '), ' : 'Fermée, ') + 'ouvre ' + quand + ' à ' + hTxt(slots(n)[0][0])};
          break;
        }
      }
    }
    if (trNow) st = {open: false, warn: true, txt: LANG === 'de' ? 'Bauarbeiten geplant (' + travNom(dch.trav) + '): vorher anrufen' : 'Travaux prévus en ' + dch.trav + ' : appelez avant d’y aller'};
    return st;
  }
  // annonce des travaux 2027 : affichée jusqu'à la fin de la période prévue
  const travauxAVenir = (dch, today) => { const tr = dch.trav && TRAVAUX[dch.trav]; return !!tr && today < '2027-' + pad(tr[1] + 1) + '-01'; };
  const fermeturesProches = (today, jours) => Object.keys(FERMETURES).filter(d => d >= today && diffDays(today, d) <= (jours || 21)).map(d => ({d, why: FERMETURES[d]}));
  const horaires = d => (slots(d) === ETE ? 'Du mardi au samedi, 9 h–11 h 45 et 14 h–17 h 15 (horaires d’été)' : 'Du mardi au samedi, 9 h–11 h 45 et 13 h 30–16 h 45 (horaires d’hiver)');
  // ce que la déchèterie ne prend pas, parmi les déchets courants
  const DW_DE = ['Glühbirnen und Leuchtstoffröhren', 'Akkus und Autobatterien', 'Holz', 'Korken', 'Plastikdeckel', 'Gasflaschen', 'Karton', 'Druckerpatronen', 'Grünschnitt',
    'Elektrogeräte', 'Altmetall', 'Bauschutt', 'Speiseöl', 'Motoröl', 'PVC-Fenster und -Türen', 'Spielzeug', 'Möbel', 'Nicht Verwertbares', 'Solarmodule', 'Batterien', 'Gips',
    'Röntgenbilder', 'Sport- und Freizeitartikel', 'Schadstoffe', 'Glas', 'Kleidung', 'Glas- und Steinwolle', 'Hartplastik'];
  const sauf = dch => (LANG === 'de' ? DW_DE : DW).filter((w, i) => !dch.acc.includes(i) && i < 26);

  // ---------- où jeter ? ----------
  const GUIDE = DATA.guide.map(([nom, dest, tip, kw, nomDe, tipDe, kwDe], i) => ({nom, dest, tip, kw, nomDe, tipDe, kwDe, i}));
  const STOP = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'un', 'une', 'en', 'a', 'au', 'aux', 'd', 'l', 'et', 'ou', 'mon', 'ma', 'mes', 'vieux', 'vieille', 'vieil', 'vide', 'vides', 'usage', 'usagee', 'usages', 'usagees',
    'der', 'die', 'das', 'den', 'dem', 'ein', 'eine', 'einen', 'einer', 'alt', 'alte', 'alter', 'altes', 'alten', 'leer', 'leere', 'leerer', 'leeres', 'von', 'mit', 'und', 'oder', 'mein', 'meine']);
  const umlaut = s => (LANG === 'de' ? s.replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u') : s);
  const words = q => umlaut(norm(q)).split(/[^a-z0-9]+/).filter(w => w && !STOP.has(w));
  const has1 = (n, w) => n.includes(' ' + w) || (w.length > 3 && /[sx]$/.test(w) && n.includes(' ' + w.slice(0, -1)));
  // allemand : un mot composé est trouvé si son début et sa fin sont tous deux dans la fiche
  const has = (n, w) => has1(n, w) || (LANG === 'de' && w.length > 6 && Array.from({length: w.length - 6}, (_, i) => i + 3).some(i => has1(n, w.slice(0, i)) && n.includes(w.slice(i))));
  const exact = (n, w) => n.includes(' ' + w + ' ') || (w.length > 3 && /[sx]$/.test(w) && n.includes(' ' + w.slice(0, -1) + ' '));
  function findGuide(q) {
    const ws = words(q);
    if (!ws.length) return [];
    const res = [];
    for (const g of GUIDE) {
      const de = LANG === 'de' && g.nomDe, name = ' ' + umlaut(norm(de ? g.nomDe : g.nom)).replace(/[^a-z0-9]+/g, ' ') + ' ', all = name + umlaut(norm(de ? g.kwDe : g.kw)).replace(/[^a-z0-9]+/g, ' ') + ' ';
      if (!ws.every(w => has(all, w))) continue;
      // d'abord les objets dont le nom commence par le mot tapé, puis ceux où il apparaît tôt dans le nom, puis les mots-clés
      const at = name.indexOf(' ' + ws[0].replace(/[sx]$/, ''));
      // à égalité, le mot entier passe avant le début de mot (« Medikamente » avant « Medikamentenschachtel »)
      const score = ws.every(w => has(name, w)) ? (at === 0 ? 0 : 1 + Math.max(0, at) / name.length) - (ws.every(w => exact(name, w)) ? 0.5 : 0) : 3;
      res.push({...g, score});
    }
    return res.sort((a, b) => a.score - b.score || a.i - b.i);
  }

  // ---------- autocollants ----------
  const JOURS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'], TAGE = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
  const jourHabituel = (cal, t, lang) => ((lang || LANG) === 'de' ? TAGE : JOURS)[cal.usual[t]];

  return {DATA, FERIES, PNEUS, TYPES, LIEUX, lieu, voisins, calendar, pad, parse, key, addDays, diffDays, dow,
    long, dm, wd, mon, norm, match, upcoming, status, months, monthOf, dayInfo, pneusRanges, gcal, setLang, feNom, travNom, lower,
    PTS, DECH, DW, POS, dist, kmTxt, nearest, lieuPos, dechStatus, travauxAVenir, fermeturesProches, horaires, sauf, GUIDE, findGuide, jourHabituel};
})();
