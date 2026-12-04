// planning.json : les dates de ramassage réelles (jours fériés compris) de chaque calendrier, pour le serveur de notifications
// et pour le téléphone qui compose le message. Un événement = [date, type, déplacement, motif, écart en jours]
// déplacement : '' normal, 's' décalé, 'a' avancé, 'm' maintenu malgré un jour férié ; motif : nom du jour férié en français.
const fs = require('fs'), path = require('path');
const [, , dataFile, logicFile, outDir, stamp] = process.argv;
const data = fs.readFileSync(dataFile, 'utf8');
const L = new Function(fs.readFileSync(logicFile, 'utf8').replace('/*DATA*/null', data) + '; return LOGIC;')();
const from = L.addDays(stamp.slice(0, 10), -2);
const cals = {};
let n = 0;
for (const num of Object.keys(L.DATA.cals)) {
  cals[num] = L.calendar(num).events.filter(e => e.d >= from).map(e => {
    const k = e.shift ? 's' : e.avance ? 'a' : e.maintenu ? 'm' : '';
    n++;
    return [e.d, e.t, k, k === 'm' ? e.maintenu : e.motif || '', e.ecart || 0];
  });
}
const out = {v: 1, maj: stamp, cals};
fs.writeFileSync(path.join(outDir, 'planning.json'), JSON.stringify(out));
console.log('planning.json :', Object.keys(cals).length, 'calendriers,', n, 'ramassages à venir');
