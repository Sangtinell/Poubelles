// Appli Poubelles : réseau d'abord (mises à jour immédiates), copie locale si pas d'Internet,
// et notification la veille du ramassage, à l'heure choisie : le serveur envoie un message vide, le téléphone écrit le texte.
const CACHE = '/*VERSION*/';
const FILES = ['./', './index.html', './manifest.webmanifest', './planning.json', './icon-192.png', './icon-512.png',
  './icon-maskable-512.png', './apple-touch-icon.png', './favicon-48.png', './badge-96.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== self.location.origin) return;
  e.respondWith(
    fetch(r).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)); }
      return res;
    }).catch(() => caches.match(r, {ignoreSearch: true}).then(m => m || (r.mode === 'navigate' ? caches.match('./index.html') : undefined)))
  );
});

/* ----- notifications ----- */
// réglages écrits par l'appli : {cal, slug, nom, heure, minute, lang, api, cle, essai}
function reglages() {
  return new Promise(res => {
    try {
      const r = indexedDB.open('poubelles', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('reglages');
      r.onsuccess = () => {
        const tx = r.result.transaction('reglages', 'readonly'), q = tx.objectStore('reglages').get('notif');
        q.onsuccess = () => { r.result.close(); res(q.result || null); };
        q.onerror = () => res(null);
      };
      r.onerror = () => res(null);
    } catch (x) { res(null); }
  });
}
function ecrire(val) {
  return new Promise(res => {
    try {
      const r = indexedDB.open('poubelles', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('reglages');
      r.onsuccess = () => { const tx = r.result.transaction('reglages', 'readwrite'); tx.objectStore('reglages').put(val, 'notif'); tx.oncomplete = () => { r.result.close(); res(); }; tx.onerror = () => res(); };
      r.onerror = () => res();
    } catch (x) { res(); }
  });
}
// planning le plus récent, sinon la copie gardée sur le téléphone
async function planning() {
  try {
    const r = await fetch('./planning.json', {cache: 'no-store'});
    if (r.ok) { const copy = r.clone(); (await caches.open(CACHE)).put('./planning.json', copy); return await r.json(); }
  } catch (x) {}
  try { const m = await caches.match('./planning.json', {ignoreSearch: true}); return m ? await m.json() : null; } catch (x) { return null; }
}
const n2 = n => String(n).padStart(2, '0');
const jour = d => d.getFullYear() + '-' + n2(d.getMonth() + 1) + '-' + n2(d.getDate());
const FE_DE = {'Noël': 'Weihnachten', 'Saint-Étienne': 'Stephanstag', "Jour de l'an": 'Neujahr', 'Vendredi saint': 'Karfreitag', 'Pâques': 'Ostersonntag',
  'Lundi de Pâques': 'Ostermontag', 'Fête du travail': 'Tag der Arbeit', 'Ascension': 'Christi Himmelfahrt', 'Victoire 1945': 'Tag des Sieges 1945',
  'Pentecôte': 'Pfingstsonntag', 'Lundi de Pentecôte': 'Pfingstmontag', 'Fête nationale': 'Nationalfeiertag', 'Assomption': 'Mariä Himmelfahrt',
  'Toussaint': 'Allerheiligen', 'Armistice': 'Waffenstillstand 1918'};
const TXT = {
  fr: {
    tri: 'le bac de tri', om: 'les ordures ménagères', et: ' et ',
    titre: q => 'Ce soir : sortez ' + q, corps: (d, nom) => 'Ramassage demain, ' + d + (nom ? ', à ' + nom : '') + '.',
    titreJour: q => 'Ramassage aujourd’hui : ' + q,
    corpsJour: (d, nom, n) => 'Aujourd’hui, ' + d + (nom ? ', à ' + nom : '') + '. Si le camion n’est pas encore passé, sortez ' + (n > 1 ? 'les bacs' : 'le bac') + ' tout de suite.',
    heure: (h, m) => h + ' h' + (m ? ' ' + n2(m) : ''),
    deplace: (k, n, m) => k === 'm' ? ' Maintenu malgré ' + (m || 'le jour férié') + '.'
      : (k === 's' ? ' Décalé ' : ' Avancé ') + (n === 2 ? 'de deux jours' : 'd’un jour') + (m ? ' (' + m + ')' : '') + '.',
    vide: ['Rappel poubelles', 'Ramassage demain : ouvrez l’appli pour voir quelle poubelle sortir.'],
    essai: h => ['Les notifications marchent', 'Vous serez prévenu la veille de chaque ramassage' + (h ? ', vers ' + h : '') + '.'],
    date: {weekday: 'long', day: 'numeric', month: 'long'}, loc: 'fr-FR'
  },
  de: {
    tri: 'Wertstofftonne', om: 'Restmülltonne', et: ' und ',
    titre: q => 'Heute Abend: ' + q + ' rausstellen', corps: (d, nom) => 'Abholung morgen, ' + d + (nom ? ', in ' + nom : '') + '.',
    titreJour: q => 'Abholung heute: ' + q,
    corpsJour: (d, nom, n) => 'Heute, ' + d + (nom ? ', in ' + nom : '') + '. Falls das Müllauto noch nicht da war, ' + (n > 1 ? 'die Tonnen' : 'die Tonne') + ' sofort rausstellen.',
    heure: (h, m) => (m ? h + ':' + n2(m) : h) + ' Uhr',
    deplace: (k, n, m) => k === 'm' ? ' Findet trotz ' + (FE_DE[m] || m || 'Feiertag') + ' statt.'
      : ' Wegen ' + (FE_DE[m] || m || 'eines Feiertags') + ' um ' + (n === 2 ? 'zwei Tage' : 'einen Tag') + (k === 's' ? ' verschoben.' : ' vorgezogen.'),
    vide: ['Mülltonnen-Erinnerung', 'Morgen ist Abholung: Öffnen Sie die App, um zu sehen, welche Tonne raus muss.'],
    essai: h => ['Benachrichtigungen funktionieren', 'Sie werden am Tag vor jeder Abholung erinnert' + (h ? ', gegen ' + h : '') + '.'],
    date: {weekday: 'long', day: 'numeric', month: 'long'}, loc: 'de-DE'
  }
};
async function montrer() {
  const st = await reglages(), X = TXT[st && st.lang === 'de' ? 'de' : 'fr'];
  const opts = {icon: './icon-192.png', badge: './badge-96.png', lang: st && st.lang === 'de' ? 'de' : 'fr',
    data: {url: './' + (st && st.slug ? '#' + st.slug : '')}};
  // notification d'essai demandée depuis l'appli il y a moins de 10 minutes
  if (st && st.essai && Date.now() - st.essai < 600000) {
    await ecrire({...st, essai: 0});
    const [t, b] = X.essai(Number.isInteger(st.heure) ? X.heure(st.heure, st.minute) : '');
    return self.registration.showNotification(t, {...opts, body: b, tag: 'essai'});
  }
  const auj = new Date(), d = new Date(); d.setDate(d.getDate() + 1);
  const demain = jour(d);
  let evs = [], tard = [];
  try {
    const p = await planning(), liste = st && p && p.cals[st.cal] ? p.cals[st.cal] : [];
    evs = liste.filter(e => e[0] === demain);
    // rappel arrivé après minuit (téléphone éteint, réseau coupé…) : le ramassage est aujourd'hui
    if (!evs.length) tard = liste.filter(e => e[0] === jour(auj));
  } catch (x) {}
  const moves = l => l.filter(e => e[2]).map(e => X.deplace(e[2], e[4], e[3])).filter((x, i, a) => a.indexOf(x) === i).join('');
  const types = l => ['tri', 'om'].filter(t => l.some(e => e[1] === t));
  if (!evs.length && tard.length) {
    const ty = types(tard);
    return self.registration.showNotification(X.titreJour(ty.map(t => X[t]).join(X.et)),
      {...opts, body: X.corpsJour(new Intl.DateTimeFormat(X.loc, X.date).format(auj), st.nom, ty.length) + moves(tard), tag: 'rappel-' + jour(auj)});
  }
  if (!evs.length) return self.registration.showNotification(X.vide[0], {...opts, body: X.vide[1], tag: 'rappel-' + demain});
  const quand = new Intl.DateTimeFormat(X.loc, X.date).format(d);
  return self.registration.showNotification(X.titre(types(evs).map(t => X[t]).join(X.et)),
    {...opts, body: X.corps(quand, st.nom) + moves(evs), tag: 'rappel-' + demain});
}
self.addEventListener('push', e => { e.waitUntil(montrer()); });
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({type: 'window', includeUncontrolled: true}).then(list => {
    for (const c of list) if (c.url.split('#')[0] === url.split('#')[0] && 'focus' in c) return c.focus();
    return self.clients.openWindow(url);
  }));
});
// le service d'envoi a changé l'adresse du téléphone : on se réinscrit avec les mêmes réglages
self.addEventListener('pushsubscriptionchange', e => {
  e.waitUntil((async () => {
    const st = await reglages();
    if (!st || !st.api || !st.cle) return;
    const b64 = s => Uint8Array.from(atob((s + '==='.slice((s.length + 3) % 4)).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
    const sub = await self.registration.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: b64(st.cle)});
    await fetch(st.api + '/abonner', {method: 'POST', headers: {'Content-Type': 'text/plain'},
      body: JSON.stringify({endpoint: sub.endpoint, cal: st.cal, heure: st.heure, minute: st.minute || 0, lang: st.lang})});
  })());
});
