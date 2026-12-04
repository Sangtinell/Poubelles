// Fichiers d'abonnement d'agenda (un par calendrier, en français et en allemand), générés avec la même logique que l'appli.
// Événements « toute la journée » la veille du ramassage, avec une alerte à 19 h que chacun peut changer dans son agenda.
const fs = require('fs'), path = require('path');
const [, , dataFile, logicFile, outDir, stamp] = process.argv;
const data = fs.readFileSync(dataFile, 'utf8');
const L = new Function(fs.readFileSync(logicFile, 'utf8').replace('/*DATA*/null', data) + '; return LOGIC;')();
const enc = new TextEncoder();
const esc = s => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
const fold = line => { const out = []; let c = '', n = 0; for (const ch of line) { const k = enc.encode(ch).length; if (n + k > (out.length ? 74 : 75)) { out.push(c); c = ''; n = 0; } c += ch; n += k; } out.push(c); return out.join('\r\n '); };
const ymd = s => s.replace(/-/g, '');
const FE_DE = {"Noël": 'Weihnachten', 'Saint-Étienne': 'Stephanstag', "Jour de l'an": 'Neujahr', 'Vendredi saint': 'Karfreitag', 'Pâques': 'Ostersonntag', 'Lundi de Pâques': 'Ostermontag',
  'Fête du travail': 'Tag der Arbeit', 'Ascension': 'Christi Himmelfahrt', 'Victoire 1945': 'Tag des Sieges 1945', 'Pentecôte': 'Pfingstsonntag', 'Lundi de Pentecôte': 'Pfingstmontag',
  'Fête nationale': 'Nationalfeiertag', 'Assomption': 'Mariä Himmelfahrt', 'Toussaint': 'Allerheiligen', 'Armistice': 'Waffenstillstand 1918'};
const longDE = s => new Intl.DateTimeFormat('de-DE', {weekday: 'long', day: 'numeric', month: 'long'}).format(L.parse(s));
const TXT = {
  fr: {
    cal: n => 'Poubelles · ' + n, desc: 'Jours de ramassage des poubelles (calendrier du SMICTOM Nord Alsace), avec l’appli Poubelles Nord Alsace. Appli non officielle : en cas de doute, le calendrier officiel fait foi.',
    tri: 'Sortir le bac de tri ce soir', om: 'Sortir les ordures ménagères ce soir',
    body: (e, d) => 'Ramassage demain, ' + L.long(e.d) + (d ? ' (' + d + ')' : '') + '. Bac à sortir la veille au soir, couvercle fermé.',
    move: e => e.shift ? 'décalé ' + (e.ecart === 2 ? 'de deux jours' : 'd’un jour') + ' : ' + e.shift : e.avance ? 'avancé ' + (e.ecart === 2 ? 'de deux jours' : 'd’un jour') + ' : ' + e.avance : e.maintenu ? 'maintenu malgré l’' + e.maintenu : '',
    pneus: 'Collecte des pneus en déchèterie', pneusDesc: 'Aux déchèteries de Lauterbourg, Niederbronn-les-Bains, Soultz-sous-Forêts, Wissembourg et Woerth, aux heures d’ouverture.'
  },
  de: {
    cal: n => 'Mülltonnen · ' + n, desc: 'Abfuhrtermine (Abfallkalender des SMICTOM Nord Alsace), mit der App Poubelles Nord Alsace. Keine offizielle App: im Zweifel gilt der offizielle Kalender.',
    tri: 'Wertstofftonne heute Abend rausstellen', om: 'Restmülltonne heute Abend rausstellen',
    body: (e, d) => 'Abholung morgen, ' + longDE(e.d) + (d ? ' (' + d + ')' : '') + '. Tonne am Vorabend mit geschlossenem Deckel rausstellen.',
    move: e => { const why = FE_DE[e.motif] || e.motif; return e.shift ? 'wegen ' + why + ' um ' + (e.ecart === 2 ? 'zwei Tage' : 'einen Tag') + ' verschoben' : e.avance ? 'wegen ' + why + ' um ' + (e.ecart === 2 ? 'zwei Tage' : 'einen Tag') + ' vorgezogen' : e.maintenu ? 'findet trotz ' + (FE_DE[e.maintenu] || e.maintenu) + ' statt' : ''; },
    pneus: 'Reifensammlung in den Wertstoffhöfen', pneusDesc: 'In den Wertstoffhöfen Lauterbourg, Niederbronn-les-Bains, Soultz-sous-Forêts, Wissembourg und Woerth, während der Öffnungszeiten.'
  }
};
// périodes de collecte des pneus
const ranges = []; for (const d of L.PNEUS) { const last = ranges[ranges.length - 1]; if (last && L.addDays(last[1], 1) === d) last[1] = d; else ranges.push([d, d]); }
let files = 0;
for (const lang of ['fr', 'de']) {
  const dir = path.join(outDir, lang === 'fr' ? 'agenda' : 'agenda-de'), X = TXT[lang];
  fs.mkdirSync(dir, {recursive: true});
  for (const num of Object.keys(L.DATA.cals)) {
    const cal = L.calendar(num), noms = L.LIEUX.filter(l => l.cal === num).map(l => l.nom).sort((a, b) => a.localeCompare(b, 'fr')).join(', ');
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Poubelles Nord Alsace//Abonnement//' + lang.toUpperCase(), 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'X-WR-CALNAME:' + esc(X.cal(noms)), 'X-WR-CALDESC:' + esc(X.desc), 'X-WR-TIMEZONE:Europe/Paris', 'REFRESH-INTERVAL;VALUE=DURATION:PT12H', 'X-PUBLISHED-TTL:PT12H'];
    for (const e of cal.events) {
      const title = X[e.t];
      lines.push('BEGIN:VEVENT', 'UID:abo-' + lang + '-c' + num + '-' + e.t + '-' + ymd(e.d) + '@poubelles-nord-alsace', 'DTSTAMP:' + stamp,
        'DTSTART;VALUE=DATE:' + ymd(e.eve), 'DTEND;VALUE=DATE:' + ymd(e.d), 'SUMMARY:' + esc(title), 'DESCRIPTION:' + esc(X.body(e, X.move(e))),
        'TRANSP:TRANSPARENT', 'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + esc(title), 'TRIGGER;RELATED=START:PT19H', 'END:VALARM', 'END:VEVENT');
    }
    ranges.forEach(([a, b]) => lines.push('BEGIN:VEVENT', 'UID:abo-' + lang + '-c' + num + '-pneus-' + ymd(a) + '@poubelles-nord-alsace', 'DTSTAMP:' + stamp,
      'DTSTART;VALUE=DATE:' + ymd(a), 'DTEND;VALUE=DATE:' + ymd(L.addDays(b, 1)), 'SUMMARY:' + esc(X.pneus), 'DESCRIPTION:' + esc(X.pneusDesc), 'TRANSP:TRANSPARENT', 'END:VEVENT'));
    lines.push('END:VCALENDAR');
    fs.writeFileSync(path.join(dir, String(num).padStart(2, '0') + '.ics'), lines.map(fold).join('\r\n') + '\r\n');
    files++;
  }
}
console.log(files + ' fichiers d’abonnement');
