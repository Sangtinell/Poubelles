"""Essai des notifications dans l'appli (Chrome sans écran) : boutons, échanges avec le serveur, service worker.

Usage : python3 tests/appli_notifs.py DOSSIER_DU_SITE
Le serveur de notifications est simulé ; le service d'envoi aussi (Chrome n'a pas accès à Internet ici).
Le message « push » est livré au service worker par les outils de développement de Chrome.
"""
import json, os, shutil, sys, threading, datetime, functools, http.server
from playwright.sync_api import sync_playwright

SRC = sys.argv[1]
SITE = '/tmp/site_notifs'
shutil.rmtree(SITE, ignore_errors=True); shutil.copytree(SRC, SITE)
API = 'https://poubelles.exemple.workers.dev'

# planning d'essai : demain, bac de tri + ordures (calendrier 21, décalé à cause de Noël) ; rien pour le calendrier 2 ;
# calendrier 3 : ramassage aujourd'hui seulement (rappel arrivé après minuit)
aujourdhui = datetime.date.today().isoformat()
demain = (datetime.date.today() + datetime.timedelta(days=1)).isoformat()
p = json.load(open(f'{SITE}/planning.json', encoding='utf-8'))
p['cals']['21'] = [[demain, 'tri', '', '', 0], [demain, 'om', 's', 'Noël', 1]] + [e for e in p['cals']['21'] if e[0] != demain]
p['cals']['2'] = [e for e in p['cals']['2'] if e[0] not in (aujourdhui, demain)]
p['cals']['3'] = [[aujourdhui, 'tri', '', '', 0]] + [e for e in p['cals']['3'] if e[0] not in (aujourdhui, demain)]
json.dump(p, open(f'{SITE}/planning.json', 'w', encoding='utf-8'))

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=SITE))
threading.Thread(target=srv.serve_forever, daemon=True).start()
BASE = f'http://localhost:{srv.server_address[1]}/'

STUB = """
(() => {
  // abonnement simulé, gardé comme dans un vrai téléphone (il survit au rechargement de la page)
  const fake = {endpoint: 'https://fcm.googleapis.com/fcm/send/essai-123', unsubscribe: async () => { window.__unsub = (window.__unsub || 0) + 1; localStorage.removeItem('stub-sub'); return true; }};
  PushManager.prototype.getSubscription = async function () { return localStorage.getItem('stub-sub') ? fake : null; };
  PushManager.prototype.subscribe = async function (o) { window.__key = o.applicationServerKey && o.applicationServerKey.length; localStorage.setItem('stub-sub', '1'); return fake; };
})();
"""
echecs = []
def ok(cond, txt):
    print(('  ok  ' if cond else '  ÉCHEC  ') + txt)
    if not cond: echecs.append(txt)

with sync_playwright() as pw:
    b = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 420, 'height': 900}, locale='fr-FR')
    ctx.grant_permissions(['notifications'], origin=BASE.rstrip('/'))
    ctx.add_init_script(STUB)
    appels = []
    def api(route):
        r = route.request
        chemin = r.url[len(API):]
        corps = json.loads(r.post_data) if r.post_data else None
        appels.append((r.method, chemin, corps))
        rep = {'/cle': {'cle': 'BPx' + 'A' * 84}, '/abonner': {'ok': True}, '/desabonner': {'ok': True}, '/test': {'ok': True, 'statut': 201}}.get(chemin, {})
        route.fulfill(status=200, headers={'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json'}, body=json.dumps(rep))
    ctx.route(API + '/**', api)
    pg = ctx.new_page()
    erreurs = []
    pg.on('pageerror', lambda e: erreurs.append(str(e)))
    pg.goto(BASE + '#siegen'); pg.wait_for_timeout(800)
    pg.evaluate("navigator.serviceWorker.ready")
    print('== Français, commune Siegen')
    ok(pg.is_visible('#notif') and not pg.is_visible('#sansNotif'), 'bloc des notifications affiché, phrase « pas de notification » masquée')
    ok(not pg.is_visible('#agenda'), 'agenda masqué : les notifications le remplacent')
    ok(pg.input_value('#notifHeure') == '19:00', 'heure proposée : 19:00')
    ok('Siegen' in pg.inner_text('#notifOnSub'), 'bouton « Activer » pour Siegen : ' + pg.inner_text('#notifOnSub'))
    pg.click('#notifOn'); pg.wait_for_timeout(600)
    ab = [a for a in appels if a[1] == '/abonner']
    ok(len(ab) == 1 and ab[0][2] == {'endpoint': 'https://fcm.googleapis.com/fcm/send/essai-123', 'cal': '21', 'heure': 19, 'minute': 0, 'lang': 'fr'}, 'inscription envoyée au serveur : ' + json.dumps(ab[-1][2] if ab else None))
    ok(pg.evaluate("window.__key") == 65, 'clé du serveur transmise au téléphone (65 octets)')
    ok('Notifications activées pour Siegen, la veille à 19 h.' in pg.inner_text('#notifEtat'), pg.inner_text('#notifEtat'))
    ok(pg.is_visible('#notifTest') and pg.is_visible('#notifOff') and not pg.is_visible('#notifOn'), 'boutons Essai et Arrêter affichés')
    reg = pg.evaluate("""new Promise(r => { const q = indexedDB.open('poubelles', 1); q.onsuccess = () => { const g = q.result.transaction('reglages').objectStore('reglages').get('notif'); g.onsuccess = () => r(g.result); }; })""")
    ok(reg and reg['cal'] == '21' and reg['api'] == API and reg['cle'] and reg['nom'] == 'Siegen', 'réglages partagés avec le service worker : ' + json.dumps({k: reg[k] for k in ('cal', 'nom', 'heure', 'lang')}))
    avant = len(appels)
    pg.fill('#notifHeure', '06:40'); pg.wait_for_timeout(200); pg.fill('#notifHeure', '06:45'); pg.wait_for_timeout(1400)
    nouveaux = [a for a in appels[avant:] if a[1] == '/abonner']
    ok(len(nouveaux) == 1 and nouveaux[0][2]['heure'] == 6 and nouveaux[0][2]['minute'] == 45, 'heure libre envoyée une seule fois (6 h 45) : ' + json.dumps([a[2] for a in nouveaux]))
    ok('Heure enregistrée : 6 h 45.' in pg.inner_text('#notifMsg'), pg.inner_text('#notifMsg'))
    ok('Notifications activées pour Siegen, la veille à 6 h 45.' in pg.inner_text('#notifEtat'), pg.inner_text('#notifEtat'))
    pg.fill('#notifHeure', '23:59'); pg.wait_for_timeout(1400)
    ok(appels[-1][2]['heure'] == 23 and appels[-1][2]['minute'] == 59, 'tard le soir accepté (23 h 59)')
    pg.fill('#notifHeure', '06:45'); pg.wait_for_timeout(1400)
    pg.reload(); pg.wait_for_timeout(800)
    ok(pg.input_value('#notifHeure') == '06:45' and not pg.is_visible('#agenda'), 'heure retrouvée après rechargement : ' + pg.input_value('#notifHeure'))

    # livraison d'un message vide au service worker, comme le ferait le serveur
    cdp = ctx.new_cdp_session(pg)
    regs = {}
    cdp.on('ServiceWorker.workerRegistrationUpdated', lambda ev: regs.update({r['registrationId']: r for r in ev['registrations']}))
    cdp.send('ServiceWorker.enable'); pg.wait_for_timeout(500)
    rid = next(iter(regs))
    def pousser():
        pg.evaluate("navigator.serviceWorker.ready.then(r => r.getNotifications()).then(l => l.forEach(n => n.close()))")
        cdp.send('ServiceWorker.deliverPushMessage', {'origin': BASE.rstrip('/'), 'registrationId': rid, 'data': ''})
        pg.wait_for_timeout(1200)
        return pg.evaluate("navigator.serviceWorker.ready.then(r => r.getNotifications()).then(l => l.map(n => ({t: n.title, b: n.body, tag: n.tag, data: n.data})))")
    n = pousser()
    ok(len(n) == 1 and n[0]['t'] == 'Ce soir : sortez le bac de tri et les ordures ménagères', 'notification du soir : ' + (n[0]['t'] if n else 'aucune'))
    ok(n and n[0]['b'].startswith('Ramassage demain, ') and ', à Siegen.' in n[0]['b'] and 'Décalé d’un jour (Noël).' in n[0]['b'], 'texte : ' + (n[0]['b'] if n else ''))
    ok(n and n[0]['tag'] == 'rappel-' + demain and n[0]['data']['url'] == './#siegen', 'étiquette du jour et lien vers la commune')

    pg.click('#notifTest'); pg.wait_for_timeout(500)
    ok(appels[-1][1] == '/test' and appels[-1][2]['endpoint'].endswith('essai-123'), 'essai demandé au serveur')
    ok('Notification envoyée' in pg.inner_text('#notifMsg'), pg.inner_text('#notifMsg'))
    n = pousser()
    ok(n and n[0]['t'] == 'Les notifications marchent' and n[0]['b'].endswith(', vers 6 h 45.'), 'notification d’essai : ' + (n[0]['t'] + ' / ' + n[0]['b'] if n else 'aucune'))
    n = pousser()
    ok(n and n[0]['t'].startswith('Ce soir'), 'le message suivant redevient un rappel normal')

    # une autre commune : proposition de transférer les notifications
    pg.goto(BASE + '#altenstadt'); pg.wait_for_timeout(700)
    ok(pg.is_visible('#notifChange') and 'celles d’Altenstadt' in pg.inner_text('#notifChange'), 'proposition : ' + pg.inner_text('#notifChange'))
    ok('Siegen' in pg.inner_text('#notifEtat'), 'rappel que les notifications sont pour Siegen')
    pg.click('#notifChange'); pg.wait_for_timeout(600)
    der = [a for a in appels if a[1] == '/abonner'][-1][2]
    ok(der['cal'] == '37' and der['heure'] == 6 and der['minute'] == 45, 'transfert vers Altenstadt (calendrier 37, 6 h 45 gardé) : ' + json.dumps(der))
    ok('Altenstadt' in pg.inner_text('#notifEtat') and not pg.is_visible('#notifChange'), pg.inner_text('#notifEtat'))
    # calendrier sans ramassage demain : message général
    pg.evaluate("""new Promise(r => { const q = indexedDB.open('poubelles', 1); q.onsuccess = () => { const s = q.result.transaction('reglages', 'readwrite').objectStore('reglages'); const g = s.get('notif'); g.onsuccess = () => { s.put({...g.result, cal: '2'}, 'notif'); r(); }; }; })""")
    n = pousser()
    ok(n and n[0]['t'] == 'Rappel poubelles', 'sans ramassage connu demain : message général « ' + (n[0]['t'] if n else '') + ' »')
    pg.evaluate("""new Promise(r => { const q = indexedDB.open('poubelles', 1); q.onsuccess = () => { const s = q.result.transaction('reglages', 'readwrite').objectStore('reglages'); const g = s.get('notif'); g.onsuccess = () => { s.put({...g.result, cal: '3'}, 'notif'); r(); }; }; })""")
    n = pousser()
    ok(n and n[0]['t'] == 'Ramassage aujourd’hui : le bac de tri' and n[0]['b'].startswith('Aujourd’hui, ') and n[0]['b'].endswith('sortez le bac tout de suite.')
       and n[0]['tag'] == 'rappel-' + aujourdhui, 'rappel arrivé après minuit : ' + (n[0]['t'] + ' / ' + n[0]['b'] if n else 'aucun'))

    pg.click('#notifOff'); pg.wait_for_timeout(600)
    ok(appels[-1][1] == '/desabonner' and pg.evaluate('window.__unsub') == 1, 'désinscription au serveur et sur le téléphone')
    ok(pg.is_visible('#notifOn') and not pg.is_visible('#notifEtat'), 'retour à l’état initial')
    ok('Notifications arrêtées.' in pg.inner_text('#notifMsg'), pg.inner_text('#notifMsg'))
    pg.screenshot(path='/tmp/notifs_fr.png', full_page=False)

    print('== Allemand')
    pg2 = ctx.new_page(); pg2.on('pageerror', lambda e: erreurs.append(str(e)))
    pg2.goto(BASE + '?lang=de#siegen'); pg2.wait_for_timeout(800)
    ok(pg2.inner_text('#notifOn').startswith('Benachrichtigungen aktivieren') and 'Für Siegen' in pg2.inner_text('#notifOn'), pg2.inner_text('#notifOn').replace('\n', ' / '))
    ok('Uhrzeit der Benachrichtigung' in pg2.inner_text('#notif') and pg2.input_value('#notifHeure') == '19:00', 'réglage de l’heure en allemand')
    pg2.click('#notifOn'); pg2.wait_for_timeout(600)
    ok(appels[-1][2]['lang'] == 'de' and appels[-1][2]['cal'] == '21', 'inscription en allemand')
    ok('Benachrichtigungen aktiv für Siegen, am Vortag um 19 Uhr.' in pg2.inner_text('#notifEtat'), pg2.inner_text('#notifEtat'))
    cdp2 = ctx.new_cdp_session(pg2); regs.clear()
    cdp2.on('ServiceWorker.workerRegistrationUpdated', lambda ev: regs.update({r['registrationId']: r for r in ev['registrations']}))
    cdp2.send('ServiceWorker.enable'); pg2.wait_for_timeout(400)
    pg2.evaluate("navigator.serviceWorker.ready.then(r => r.getNotifications()).then(l => l.forEach(n => n.close()))")
    cdp2.send('ServiceWorker.deliverPushMessage', {'origin': BASE.rstrip('/'), 'registrationId': next(iter(regs)), 'data': ''}); pg2.wait_for_timeout(1200)
    n = pg2.evaluate("navigator.serviceWorker.ready.then(r => r.getNotifications()).then(l => l.map(n => ({t: n.title, b: n.body})))")
    ok(n and n[0]['t'] == 'Heute Abend: Wertstofftonne und Restmülltonne rausstellen', 'notification en allemand : ' + (n[0]['t'] if n else ''))
    ok(n and 'Wegen Weihnachten um einen Tag verschoben.' in n[0]['b'] and ', in Siegen.' in n[0]['b'], (n[0]['b'] if n else ''))
    ok(not [k for k in pg2.evaluate("Array.from(document.querySelectorAll('#notif, #agenda summary')).map(e => e.innerText).join(' ')").split() if k in ('notification', 'Activer', 'Rappels')], 'aucun reste de français')

    print('== Navigateur sans notifications / iPhone hors écran d’accueil')
    ctx3 = b.new_context(viewport={'width': 390, 'height': 844}, user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1')
    ctx3.add_init_script("delete window.PushManager;")
    p3 = ctx3.new_page(); p3.on('pageerror', lambda e: erreurs.append(str(e)))
    p3.goto(BASE + '#siegen'); p3.wait_for_timeout(700)
    ok(p3.is_visible('#notifIos') and not p3.is_visible('#notif') and not p3.is_visible('#sansNotif'), 'iPhone dans Safari : explication « écran d’accueil »')
    ok(p3.is_visible('#agenda') and not p3.evaluate("document.getElementById('agenda').open"), 'agenda proposé en secours, replié')
    ctx4 = b.new_context(viewport={'width': 420, 'height': 900})
    ctx4.add_init_script("delete window.PushManager;")
    p4 = ctx4.new_page(); p4.on('pageerror', lambda e: erreurs.append(str(e))); p4.goto(BASE + '#siegen'); p4.wait_for_timeout(700)
    ok(not p4.is_visible('#notif') and not p4.is_visible('#notifIos') and p4.is_visible('#sansNotif'), 'navigateur sans notifications : phrase d’explication')
    ok(p4.is_visible('#agenda') and p4.evaluate("document.getElementById('agenda').open"), 'navigateur sans notifications : agenda ouvert, comme avant')
    print('== Notifications refusées dans les réglages du téléphone')
    ctx5 = b.new_context(viewport={'width': 420, 'height': 900})
    ctx5.add_init_script(STUB + "Object.defineProperty(Notification, 'permission', {get: () => 'denied'}); Notification.requestPermission = async () => 'denied';")
    p5 = ctx5.new_page(); p5.on('pageerror', lambda e: erreurs.append(str(e))); p5.goto(BASE + '#siegen'); p5.wait_for_timeout(700)
    ok(p5.is_visible('#notif') and p5.is_visible('#agenda'), 'bouton des notifications, et agenda proposé en secours')
    p5.click('#notifOn'); p5.wait_for_timeout(400)
    ok('bloquées' in p5.inner_text('#notifMsg'), p5.inner_text('#notifMsg'))
    ok(not erreurs, 'aucune erreur JavaScript' + ('' if not erreurs else ' : ' + '; '.join(erreurs)))
    b.close()
srv.shutdown()
print('APPLI : ' + ('TOUS LES ESSAIS PASSENT' if not echecs else str(len(echecs)) + ' ÉCHEC(S)'))
sys.exit(1 if echecs else 0)
