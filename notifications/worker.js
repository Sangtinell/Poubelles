// Serveur de notifications de l'appli Poubelles Nord Alsace (Cloudflare Workers, offre gratuite).
//
// Ce qu'il fait :
//  - enregistre les téléphones qui activent les notifications (adresse d'envoi anonyme + calendrier + heure + langue) ;
//  - chaque minute : à l'heure pile (heure de Paris), repère dans planning.json les calendriers ramassés le lendemain
//    et met en file les téléphones réglés sur cette heure ; puis envoie la file par lots de 40 ;
//  - envoie des notifications « vides » : le téléphone écrit lui-même le texte avec le planning à jour
//    (aucun chiffrement à faire ici, très peu de calcul) ;
//  - oublie les téléphones désabonnés (réponse 404 ou 410 du service d'envoi).
//
// Réglages Cloudflare : base D1 liée sous le nom DB, déclencheur Cron « * * * * * ».
// Variables facultatives : SITE (adresse de l'appli), ORIGINES (sites autorisés, séparés par des virgules).
// Les clés d'envoi (VAPID) sont créées toutes seules au premier usage et gardées dans la base.

const SITE_DEFAUT = 'https://sangtinell.github.io/Poubelles/';
const LOT = 40;                    // envois par passage (offre gratuite : 50 sous-requêtes par exécution)
const DUREE_VIE = 4 * 3600;        // un rappel non distribué après 4 h n'a plus de sens
const ESSAIS_MAX = 3;
const HEURES = [17, 18, 19, 20, 21, 22];
const SERVICES = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/,
  /^push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /^[a-z0-9-]+\.notify\.windows\.com$/];

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS abonnes (endpoint TEXT PRIMARY KEY, cal TEXT NOT NULL, heure INTEGER NOT NULL,
     lang TEXT NOT NULL, cree TEXT NOT NULL, vu TEXT NOT NULL, dernier_test INTEGER NOT NULL DEFAULT 0)`,
  `CREATE INDEX IF NOT EXISTS abonnes_heure ON abonnes (heure, cal)`,
  `CREATE TABLE IF NOT EXISTS file (id INTEGER PRIMARY KEY AUTOINCREMENT, endpoint TEXT NOT NULL, prevu INTEGER NOT NULL,
     essais INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS journal (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS config (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL)`
];

let pret = false, cles = null;
const jetons = new Map();

async function preparerBase(db) {
  if (pret) return;
  await db.batch(SCHEMA.map(s => db.prepare(s)));
  pret = true;
}

// ---------- outils ----------
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const texte = s => new TextEncoder().encode(s);
const json = (obj, statut, cors) => new Response(JSON.stringify(obj), {status: statut || 200,
  headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors}});

function heureParis(date) {
  const p = {};
  for (const x of new Intl.DateTimeFormat('fr-FR', {timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}).formatToParts(date)) p[x.type] = x.value;
  return {jour: `${p.year}-${p.month}-${p.day}`, heure: +p.hour, minute: +p.minute};
}
function lendemain(jour) {
  const d = new Date(jour + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
function serviceConnu(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && SERVICES.some(r => r.test(u.hostname)) && endpoint.length < 1200;
  } catch (e) { return false; }
}

// ---------- clés VAPID : créées une fois, gardées dans la base ----------
async function clesVapid(db) {
  if (cles) return cles;
  let ligne = await db.prepare('SELECT valeur FROM config WHERE cle = ?').bind('vapid').first();
  if (!ligne) {
    const k = await crypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-256'}, true, ['sign', 'verify']);
    const valeur = JSON.stringify({prive: await crypto.subtle.exportKey('jwk', k.privateKey), public: b64u(await crypto.subtle.exportKey('raw', k.publicKey))});
    await db.prepare('INSERT OR IGNORE INTO config (cle, valeur) VALUES (?, ?)').bind('vapid', valeur).run();
    ligne = await db.prepare('SELECT valeur FROM config WHERE cle = ?').bind('vapid').first();
  }
  const v = JSON.parse(ligne.valeur);
  cles = {public: v.public, prive: await crypto.subtle.importKey('jwk', v.prive, {name: 'ECDSA', namedCurve: 'P-256'}, false, ['sign'])};
  return cles;
}

// en-tête d'autorisation VAPID (RFC 8292), un jeton par service d'envoi, valable 12 h et réutilisé 1 h
async function autorisation(db, endpoint, site) {
  const aud = new URL(endpoint).origin, now = Math.floor(Date.now() / 1000), deja = jetons.get(aud);
  if (deja && deja.fin > now) return deja.valeur;
  const k = await clesVapid(db);
  const corps = b64u(texte(JSON.stringify({typ: 'JWT', alg: 'ES256'}))) + '.' + b64u(texte(JSON.stringify({aud, exp: now + 12 * 3600, sub: site})));
  const sig = await crypto.subtle.sign({name: 'ECDSA', hash: 'SHA-256'}, k.prive, texte(corps));
  const valeur = `vapid t=${corps}.${b64u(sig)}, k=${k.public}`;
  jetons.set(aud, {valeur, fin: now + 3600});
  return valeur;
}

async function pousser(db, endpoint, site, ttl) {
  const res = await fetch(endpoint, {method: 'POST', body: new Uint8Array(0), headers: {
    'TTL': String(ttl), 'Urgency': 'high', 'Topic': 'rappel', 'Authorization': await autorisation(db, endpoint, site)}});
  return res.status;
}

// ---------- tâche de chaque minute ----------
async function preparer(env, maintenant) {
  const db = env.DB, site = env.SITE || SITE_DEFAUT, p = heureParis(maintenant);
  if (p.minute !== 0 || !HEURES.includes(p.heure)) return {prepare: 0};
  const cle = `${p.jour} ${p.heure}h`;
  if (p.heure === HEURES[0]) await db.prepare('DELETE FROM journal WHERE cle < ?').bind(lendemain(p.jour).slice(0, 4) - 1 + p.jour.slice(4)).run();  // garde un an de journal
  const nouveau = await db.prepare('INSERT OR IGNORE INTO journal (cle, valeur) VALUES (?, ?)').bind(cle, 'en cours').run();
  if (!nouveau.meta || !nouveau.meta.changes) return {prepare: 0, deja: true};
  const r = await fetch(site + 'planning.json', {headers: {'Cache-Control': 'no-cache'}, cf: {cacheTtl: 0}});
  if (!r.ok) throw new Error('planning.json : ' + r.status);
  const planning = await r.json(), demain = lendemain(p.jour);
  const cals = Object.keys(planning.cals).filter(c => planning.cals[c].some(e => e[0] === demain));
  let n = 0;
  if (cals.length) {
    const res = await db.prepare(`INSERT INTO file (endpoint, prevu) SELECT endpoint, ? FROM abonnes
      WHERE heure = ? AND cal IN (${cals.map(() => '?').join(',')})`).bind(maintenant.getTime(), p.heure, ...cals).run();
    n = (res.meta && res.meta.changes) || 0;
  }
  await db.prepare('UPDATE journal SET valeur = ? WHERE cle = ?').bind(`${n} rappels pour ${demain} (calendriers ${cals.join(', ') || 'aucun'})`, cle).run();
  return {prepare: n, demain, cals};
}

async function envoyer(env, maintenant) {
  const db = env.DB, site = env.SITE || SITE_DEFAUT;
  const {results} = await db.prepare('SELECT id, endpoint, prevu, essais FROM file ORDER BY id LIMIT ?').bind(LOT).all();
  if (!results.length) return {envoye: 0};
  const faits = [], refaire = [], morts = [];
  let envoye = 0;
  await Promise.all(results.map(async l => {
    const reste = DUREE_VIE - Math.floor((maintenant.getTime() - l.prevu) / 1000);
    if (reste < 600 || reste > DUREE_VIE + 3600) { faits.push(l.id); return; }  // trop tard, ou date incohérente
    let statut = 0;
    try { statut = await pousser(db, l.endpoint, site, reste); } catch (e) { statut = 0; }
    if (statut >= 200 && statut < 300) { faits.push(l.id); envoye++; }
    else if (statut === 404 || statut === 410) { faits.push(l.id); morts.push(l.endpoint); }
    else if (statut === 400 || statut === 403 || l.essais + 1 >= ESSAIS_MAX) faits.push(l.id);
    else refaire.push(l.id);
  }));
  const ordres = [];
  if (faits.length) ordres.push(db.prepare(`DELETE FROM file WHERE id IN (${faits.map(() => '?').join(',')})`).bind(...faits));
  if (refaire.length) ordres.push(db.prepare(`UPDATE file SET essais = essais + 1 WHERE id IN (${refaire.map(() => '?').join(',')})`).bind(...refaire));
  if (morts.length) ordres.push(db.prepare(`DELETE FROM abonnes WHERE endpoint IN (${morts.map(() => '?').join(',')})`).bind(...morts));
  if (ordres.length) await db.batch(ordres);
  return {envoye, morts: morts.length, refaire: refaire.length};
}

// ---------- adresses appelées par l'appli ----------
function enTetesCors(request, env) {
  const origine = request.headers.get('Origin') || '';
  const permis = (env.ORIGINES || 'https://sangtinell.github.io').split(',').map(s => s.trim()).filter(Boolean);
  return permis.includes(origine) || permis.includes('*')
    ? {'Access-Control-Allow-Origin': origine || '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
       'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', 'Vary': 'Origin'} : {};
}

async function lireCorps(request) {
  const t = await request.text();
  if (t.length > 4000) throw new Error('trop long');
  return JSON.parse(t);
}

async function repondre(request, env) {
  const url = new URL(request.url), cors = enTetesCors(request, env), db = env.DB;
  if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers: cors});
  await preparerBase(db);
  if (url.pathname === '/' || url.pathname === '/etat') {
    const total = await db.prepare('SELECT COUNT(*) AS n FROM abonnes').first();
    const parHeure = (await db.prepare('SELECT heure, COUNT(*) AS n FROM abonnes GROUP BY heure ORDER BY heure').all()).results;
    const derniers = (await db.prepare('SELECT cle, valeur FROM journal ORDER BY cle DESC LIMIT 5').all()).results;
    const attente = await db.prepare('SELECT COUNT(*) AS n FROM file').first();
    return json({service: 'Notifications Poubelles Nord Alsace', abonnes: total.n, parHeure, enAttente: attente.n, derniersRappels: derniers}, 200, cors);
  }
  if (url.pathname === '/cle' && request.method === 'GET') return json({cle: (await clesVapid(db)).public}, 200, cors);
  if (request.method !== 'POST') return json({erreur: 'adresse inconnue'}, 404, cors);
  let b;
  try { b = await lireCorps(request); } catch (e) { return json({erreur: 'demande illisible'}, 400, cors); }
  if (!b || typeof b.endpoint !== 'string' || !serviceConnu(b.endpoint)) return json({erreur: 'adresse de notification refusée'}, 400, cors);
  const now = new Date().toISOString();
  if (url.pathname === '/abonner') {
    const cal = String(b.cal || ''), heure = Number(b.heure), lang = b.lang === 'de' ? 'de' : 'fr';
    if (!/^\d{1,3}$/.test(cal)) return json({erreur: 'calendrier inconnu'}, 400, cors);
    if (!HEURES.includes(heure)) return json({erreur: 'heure refusée'}, 400, cors);
    await db.prepare(`INSERT INTO abonnes (endpoint, cal, heure, lang, cree, vu) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (endpoint) DO UPDATE SET cal = excluded.cal, heure = excluded.heure, lang = excluded.lang, vu = excluded.vu`)
      .bind(b.endpoint, cal, heure, lang, now, now).run();
    return json({ok: true}, 200, cors);
  }
  if (url.pathname === '/desabonner') {
    await db.batch([db.prepare('DELETE FROM abonnes WHERE endpoint = ?').bind(b.endpoint), db.prepare('DELETE FROM file WHERE endpoint = ?').bind(b.endpoint)]);
    return json({ok: true}, 200, cors);
  }
  if (url.pathname === '/test') {
    const l = await db.prepare('SELECT dernier_test FROM abonnes WHERE endpoint = ?').bind(b.endpoint).first();
    if (!l) return json({erreur: 'téléphone non inscrit'}, 404, cors);
    if (Date.now() - l.dernier_test < 60000) return json({erreur: 'attendez une minute entre deux essais'}, 429, cors);
    await db.prepare('UPDATE abonnes SET dernier_test = ? WHERE endpoint = ?').bind(Date.now(), b.endpoint).run();
    const statut = await pousser(db, b.endpoint, env.SITE || SITE_DEFAUT, 600);
    if (statut === 404 || statut === 410) await db.prepare('DELETE FROM abonnes WHERE endpoint = ?').bind(b.endpoint).run();
    return json({ok: statut >= 200 && statut < 300, statut}, 200, cors);
  }
  return json({erreur: 'adresse inconnue'}, 404, cors);
}

export default {
  async fetch(request, env) {
    try { return await repondre(request, env); }
    catch (e) { return json({erreur: 'erreur du serveur', detail: String(e && e.message || e)}, 500, enTetesCors(request, env)); }
  },
  async scheduled(event, env, ctx) {
    await preparerBase(env.DB);
    const maintenant = new Date(event.scheduledTime);
    const a = await preparer(env, maintenant);
    const b = await envoyer(env, maintenant);
    if (a.prepare || b.envoye || b.morts) console.log(JSON.stringify({...a, ...b}));
  }
};
