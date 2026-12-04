// Essai du serveur de notifications hors ligne : base D1 simulée avec SQLite, services d'envoi simulés.
// Usage : node tests/serveur.test.mjs CHEMIN/planning.json
import {DatabaseSync} from 'node:sqlite';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const planningTexte = fs.readFileSync(process.argv[2], 'utf8');
let sousRequetes = 0;
class Ordre {
  constructor(base, sql, args = []) { this.base = base; this.sql = sql; this.args = args; }
  bind(...a) { return new Ordre(this.base, this.sql, a); }
  executer(mode) {
    const s = this.base.db.prepare(this.sql);
    if (mode === 'all') return {results: s.all(...this.args)};
    if (mode === 'first') return s.get(...this.args) ?? null;
    const r = s.run(...this.args); return {success: true, meta: {changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid)}};
  }
  async all() { sousRequetes++; return this.executer('all'); }
  async first() { sousRequetes++; return this.executer('first'); }
  async run() { sousRequetes++; return this.executer('run'); }
}
class D1 {
  constructor() { this.db = new DatabaseSync(':memory:'); }
  prepare(sql) { return new Ordre(this, sql); }
  async batch(ordres) {
    sousRequetes++;
    this.db.exec('BEGIN');
    try { const r = ordres.map(o => /^\s*SELECT/i.test(o.sql) ? o.executer('all') : o.executer('run')); this.db.exec('COMMIT'); return r; }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
}

const envois = [], statuts = {};
let planningEnPanne = false;
globalThis.fetch = async (url, opts = {}) => {
  sousRequetes++;
  if (String(url).endsWith('planning.json')) return planningEnPanne ? new Response('', {status: 500}) : new Response(planningTexte, {status: 200});
  envois.push({url: String(url), opts});
  return new Response(null, {status: statuts[url] || 201});
};

const env = {DB: new D1(), SITE: 'https://sangtinell.github.io/Poubelles/'};
const W = (await import('../notifications/worker.js?a')).default;
const appel = (chemin, corps, origine = 'https://sangtinell.github.io') => W.fetch(new Request('https://notifs.example.workers.dev' + chemin,
  corps === undefined ? {headers: {Origin: origine}} : {method: 'POST', body: typeof corps === 'string' ? corps : JSON.stringify(corps), headers: {Origin: origine, 'Content-Type': 'text/plain'}}), env);
const minute = async iso => { sousRequetes = 0; await W.scheduled({scheduledTime: Date.parse(iso)}, env, {}); return sousRequetes; };

// clé publique : créée une fois, la même ensuite, et la même après redémarrage du serveur
const c1 = await (await appel('/cle')).json(), c2 = await (await appel('/cle')).json();
assert.equal(c1.cle, c2.cle); assert.equal(Buffer.from(c1.cle, 'base64url').length, 65);
const W2 = (await import('../notifications/worker.js?b')).default;
const c3 = await (await W2.fetch(new Request('https://x.workers.dev/cle'), env)).json();
assert.equal(c3.cle, c1.cle, 'clé perdue au redémarrage');
console.log('clé VAPID stable : ok');

// CORS
assert.equal((await appel('/cle')).headers.get('Access-Control-Allow-Origin'), 'https://sangtinell.github.io');
assert.equal((await appel('/cle', undefined, 'https://autre.example')).headers.get('Access-Control-Allow-Origin'), null);
assert.equal((await W.fetch(new Request('https://x/abonner', {method: 'OPTIONS', headers: {Origin: 'https://sangtinell.github.io'}}), env)).status, 204);

// inscriptions
const FCM = 'https://fcm.googleapis.com/fcm/send/abc123', MORT = 'https://fcm.googleapis.com/fcm/send/mort',
  APPLE = 'https://web.push.apple.com/QXyz', MOZ = 'https://updates.push.services.mozilla.com/wpush/v2/gAAA', PANNE = 'https://fcm.googleapis.com/fcm/send/panne';
for (const [b, attendu] of [[{endpoint: 'https://evil.example/x', cal: '21', heure: 19}, 400], [{endpoint: FCM, cal: '21', heure: 24}, 400],
  [{endpoint: FCM, cal: '21', heure: -1}, 400], [{endpoint: FCM, cal: '21', heure: 19, minute: 60}, 400], [{endpoint: FCM, cal: '21', heure: 19.5}, 400],
  [{endpoint: FCM, cal: '21', heure: '19'}, 400], [{endpoint: FCM, cal: '21'}, 400], [{endpoint: FCM, cal: '21', heure: 19, minute: '30'}, 400],
  [{endpoint: FCM, cal: 'abc', heure: 19}, 400], ['pas du json', 400]]) assert.equal((await appel('/abonner', b)).status, attendu, JSON.stringify(b));
for (const [e, cal, heure, lang] of [[FCM, '21', 19, 'fr'], [MORT, '21', 19, 'fr'], [APPLE, '2', 19, 'de'], [MOZ, '21', 20, 'fr'], [PANNE, '21', 19, 'fr']])
  assert.equal((await appel('/abonner', {endpoint: e, cal, heure, lang})).status, 200);
assert.equal((await appel('/abonner', {endpoint: FCM, cal: '21', heure: 19, lang: 'fr'})).status, 200, 'réinscription');
let etat = await (await appel('/etat')).json();
assert.equal(etat.abonnes, 5);
console.log('inscriptions et refus : ok');

// mardi 1er décembre 2026, 19 h à Paris (18 h UTC) : le calendrier 21 est ramassé le 2 → FCM, MORT, PANNE ; pas Apple (cal. 2, pas de ramassage le 2), pas Mozilla (20 h)
statuts[MORT] = 410; statuts[PANNE] = 503;
let n = await minute('2026-12-01T18:00:00Z');
assert.ok(n <= 50, 'trop de sous-requêtes : ' + n);
assert.deepEqual(envois.map(e => e.url).sort(), [FCM, MORT, PANNE].sort());
const e0 = envois.find(e => e.url === FCM), h = e0.opts.headers;
assert.equal(e0.opts.method, 'POST'); assert.equal(e0.opts.body.length, 0);
assert.equal(h.Urgency, 'high'); assert.equal(h.Topic, 'rappel'); assert.ok(+h.TTL > 13000 && +h.TTL <= 14400, 'TTL ' + h.TTL);
const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h.Authorization);
assert.ok(m, h.Authorization);
const entete = JSON.parse(Buffer.from(m[1], 'base64url')), contenu = JSON.parse(Buffer.from(m[2], 'base64url'));
assert.deepEqual(entete, {typ: 'JWT', alg: 'ES256'});
assert.equal(contenu.aud, 'https://fcm.googleapis.com'); assert.equal(contenu.sub, env.SITE);
assert.ok(contenu.exp - Date.now() / 1000 > 11 * 3600 && contenu.exp - Date.now() / 1000 <= 12 * 3600 + 5);
assert.equal(m[4], c1.cle);
const pub = await crypto.subtle.importKey('raw', Buffer.from(m[4], 'base64url'), {name: 'ECDSA', namedCurve: 'P-256'}, false, ['verify']);
assert.ok(await crypto.subtle.verify({name: 'ECDSA', hash: 'SHA-256'}, pub, Buffer.from(m[3], 'base64url'), new TextEncoder().encode(m[1] + '.' + m[2])), 'signature VAPID invalide');
etat = await (await appel('/etat')).json();
assert.equal(etat.abonnes, 4, 'le téléphone désabonné (410) doit être oublié');
assert.equal(etat.enAttente, 1, 'l’envoi en panne (503) doit être réessayé');
console.log('19 h la veille : 3 envois, signature VAPID vérifiée, abonné mort oublié, panne gardée pour réessai : ok (' + n + ' sous-requêtes)');

// même minute relancée : pas de doublon ; minutes suivantes : réessais puis abandon
envois.length = 0;
await minute('2026-12-01T18:00:00Z');
assert.deepEqual(envois.map(e => e.url), [PANNE]);
envois.length = 0; await minute('2026-12-01T18:01:00Z'); assert.deepEqual(envois.map(e => e.url), [PANNE]);
envois.length = 0; await minute('2026-12-01T18:02:00Z'); assert.deepEqual(envois.map(e => e.url), []);
assert.equal((await (await appel('/etat')).json()).enAttente, 0);
console.log('pas de doublon, 3 essais maximum : ok');

// 20 h : Mozilla seulement ; Apple (calendrier 1, ramassé le 2 décembre ?) dépend du planning
const p = JSON.parse(planningTexte);
envois.length = 0; await minute('2026-12-01T19:00:00Z');
assert.deepEqual(envois.map(e => e.url), [MOZ]);
console.log('20 h : bon téléphone seulement : ok');

// heure libre, à la minute : 7 h 30, 23 h 45 et 23 h 59 la veille du ramassage du 14 décembre (calendrier 21)
const MATIN = 'https://fcm.googleapis.com/fcm/send/matin', NUIT = 'https://fcm.googleapis.com/fcm/send/nuit', MINUIT = 'https://fcm.googleapis.com/fcm/send/minuit';
for (const [e, heure, minute] of [[MATIN, 7, 30], [NUIT, 23, 45], [MINUIT, 23, 59]])
  assert.equal((await appel('/abonner', {endpoint: e, cal: '21', heure, minute, lang: 'fr'})).status, 200);
envois.length = 0; await minute('2026-12-13T06:29:00Z');                       // 7 h 29 à Paris
assert.deepEqual(envois.map(e => e.url), []);
n = await minute('2026-12-13T06:30:00Z');                                       // 7 h 30
assert.deepEqual(envois.map(e => e.url), [MATIN]);
assert.ok(n <= 50);
envois.length = 0; await minute('2026-12-13T06:31:00Z'); await minute('2026-12-13T06:32:00Z');
assert.deepEqual(envois.map(e => e.url), [], 'pas de doublon pendant le rattrapage');
// passage de 23 h 45 sauté : repris à 23 h 46, sans doublon à 23 h 47
envois.length = 0; await minute('2026-12-13T22:46:00Z');
assert.deepEqual(envois.map(e => e.url), [NUIT]);
envois.length = 0; await minute('2026-12-13T22:47:00Z');
assert.deepEqual(envois.map(e => e.url), []);
// passage de 23 h 59 sauté : repris à minuit, avec le bon jour (veille du 14)
envois.length = 0; await minute('2026-12-13T23:00:00Z');
assert.deepEqual(envois.map(e => e.url), [MINUIT]);
// le 14 au soir (pas de ramassage le 15) : rien
envois.length = 0; await minute('2026-12-14T06:30:00Z');
assert.deepEqual(envois.map(e => e.url), []);
etat = await (await appel('/etat')).json();
assert.deepEqual(etat.parHeure, [{heure: '07:30', n: 1}, {heure: '19:00', n: 3}, {heure: '20:00', n: 1}, {heure: '23:45', n: 1}, {heure: '23:59', n: 1}]);
assert.match(etat.derniersRappels[0].cle, /^2026-12-13 23:59$/);
console.log('heure libre à la minute, minute sautée rattrapée, passage de minuit : ok');

// 130 abonnés à 18 h : envoi par lots de 40, jamais plus de 50 sous-requêtes par minute
for (let i = 0; i < 130; i++) await appel('/abonner', {endpoint: 'https://fcm.googleapis.com/fcm/send/lot' + i, cal: '21', heure: 18, lang: 'fr'});
envois.length = 0;
const parMinute = [];
for (let k = 0; k < 5; k++) { const avant = envois.length; const sr = await minute(`2026-12-15T17:0${k}:00Z`); parMinute.push([envois.length - avant, sr]); }
assert.equal(envois.length, 130);
assert.ok(parMinute.every(([, sr]) => sr <= 50), JSON.stringify(parMinute));
console.log('lots de 40 (envois, sous-requêtes par minute) :', JSON.stringify(parMinute), ': ok');

// heure d'été : 19 h à Paris = 17 h UTC ; veille d'un ramassage du calendrier 21 en juin 2027
const juin = p.cals['21'].find(e => e[0] > '2027-06-10')[0];
const veille = new Date(Date.parse(juin + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);
envois.length = 0; await minute(veille + 'T17:00:00Z');
assert.ok(envois.some(e => e.url === FCM), 'heure d’été');
envois.length = 0; await minute(veille + 'T18:00:00Z');
assert.ok(!envois.some(e => e.url === FCM));
console.log('heure d’été (' + veille + ' 17 h UTC) : ok');

// rappel trop vieux : jeté sans envoi
await env.DB.prepare('DELETE FROM file').run();
await env.DB.prepare('INSERT INTO file (endpoint, prevu) VALUES (?, ?)').bind(FCM, Date.parse('2026-12-01T18:00:00Z')).run();
envois.length = 0; await minute('2026-12-01T21:55:00Z');
assert.equal(envois.length, 0); assert.equal((await (await appel('/etat')).json()).enAttente, 0);
console.log('rappel périmé non envoyé : ok');

// essai depuis l'appli : une fois par minute
envois.length = 0;
let r = await (await appel('/test', {endpoint: FCM})).json();
assert.equal(r.ok, true); assert.equal(envois.length, 1); assert.ok(+envois[0].opts.headers.TTL <= 600);
assert.equal((await appel('/test', {endpoint: FCM})).status, 429);
assert.equal((await appel('/test', {endpoint: 'https://fcm.googleapis.com/fcm/send/inconnu'})).status, 404);
console.log('notification d’essai : ok');

// désabonnement
await appel('/desabonner', {endpoint: FCM});
etat = await (await appel('/etat')).json();
assert.equal(etat.abonnes, 4 + 3 + 130 - 1);
console.log('désabonnement : ok ;', JSON.stringify(etat.parHeure), JSON.stringify(etat.derniersRappels[0]));
// planning injoignable : la file part quand même, et la minute est reprise au passage suivant
{
  const env2 = {DB: new D1(), SITE: env.SITE};
  const W4 = (await import('../notifications/worker.js?d')).default;
  const A = 'https://fcm.googleapis.com/fcm/send/a', B = 'https://fcm.googleapis.com/fcm/send/b';
  await W4.fetch(new Request('https://x/abonner', {method: 'POST', body: JSON.stringify({endpoint: A, cal: '21', heure: 19, minute: 0, lang: 'fr'})}), env2);
  await W4.fetch(new Request('https://x/abonner', {method: 'POST', body: JSON.stringify({endpoint: B, cal: '21', heure: 12, minute: 0, lang: 'fr'})}), env2);
  await env2.DB.prepare('INSERT INTO file (endpoint, prevu) VALUES (?, ?)').bind(B, Date.parse('2026-12-01T17:58:00Z')).run();
  planningEnPanne = true; envois.length = 0;
  await W4.scheduled({scheduledTime: Date.parse('2026-12-01T18:00:00Z')}, env2, {});
  assert.deepEqual(envois.map(e => e.url), [B], 'la file doit partir même sans planning');
  planningEnPanne = false; envois.length = 0;
  await W4.scheduled({scheduledTime: Date.parse('2026-12-01T18:01:00Z')}, env2, {});
  assert.deepEqual(envois.map(e => e.url), [A], 'minute de 19 h reprise à 19 h 01');
  envois.length = 0;
  await W4.scheduled({scheduledTime: Date.parse('2026-12-01T18:02:00Z')}, env2, {});
  assert.deepEqual(envois.map(e => e.url), []);
  console.log('planning injoignable puis rattrapage : ok');
}

// base de l'ancienne version (heures de 17 h à 22 h, sans colonne des minutes) : complétée toute seule, rien n'est perdu
{
  const env3 = {DB: new D1(), SITE: env.SITE}, ANCIEN = 'https://fcm.googleapis.com/fcm/send/ancien';
  env3.DB.db.exec(`CREATE TABLE abonnes (endpoint TEXT PRIMARY KEY, cal TEXT NOT NULL, heure INTEGER NOT NULL,
       lang TEXT NOT NULL, cree TEXT NOT NULL, vu TEXT NOT NULL, dernier_test INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX abonnes_heure ON abonnes (heure, cal);
    CREATE TABLE file (id INTEGER PRIMARY KEY AUTOINCREMENT, endpoint TEXT NOT NULL, prevu INTEGER NOT NULL, essais INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE journal (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL);
    CREATE TABLE config (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL);
    INSERT INTO abonnes (endpoint, cal, heure, lang, cree, vu) VALUES ('${ANCIEN}', '21', 19, 'fr', '2026-12-01', '2026-12-01');
    INSERT INTO journal VALUES ('2026-11-30 19h', '1 rappels pour 2026-12-01 (calendriers 21)');`);
  const W3 = (await import('../notifications/worker.js?c')).default;
  envois.length = 0; sousRequetes = 0;
  await W3.scheduled({scheduledTime: Date.parse('2026-12-01T18:00:00Z')}, env3, {});
  assert.deepEqual(envois.map(e => e.url), [ANCIEN], 'ancien abonné de 19 h');
  assert.ok(sousRequetes <= 50);
  const cols = env3.DB.db.prepare('PRAGMA table_info(abonnes)').all().map(c => c.name);
  const idx = env3.DB.db.prepare('PRAGMA index_list(abonnes)').all().map(i => i.name);
  assert.ok(cols.includes('minute'), cols); assert.ok(idx.includes('abonnes_minute') && !idx.includes('abonnes_heure'), idx);
  const e3 = await (await W3.fetch(new Request('https://x/etat'), env3)).json();
  assert.deepEqual(e3.parHeure, [{heure: '19:00', n: 1}]);
  assert.equal((await W3.fetch(new Request('https://x/abonner', {method: 'POST', body: JSON.stringify({endpoint: ANCIEN, cal: '21', heure: 6, minute: 5, lang: 'fr'})}), env3)).status, 200);
  assert.deepEqual((await (await W3.fetch(new Request('https://x/etat'), env3)).json()).parHeure, [{heure: '06:05', n: 1}]);
  console.log('mise à jour d’une base de l’ancienne version : ok');
}
console.log('SERVEUR : TOUS LES ESSAIS PASSENT');
