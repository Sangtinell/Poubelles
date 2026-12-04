"""Essai de la veille SMICTOM sur une copie locale du site officiel (page + 48 PDF 2027).

Usage : python3 tests/veille_test.py DOSSIER_DES_PDF_2027
Scénarios : rien de changé ; petite correction d'un PDF (appliquée) ; gros changement (bloqué) ;
calendrier 2028 publié (ajouté) ; PDF 2028 mal relu (bloqué) ; communes redistribuées (bloqué) ;
page méconnaissable (bloqué) ; site en panne (patience, puis alerte au 3e jour).
"""
import copy, datetime, functools, http.server, importlib, json, os, shutil, subprocess, sys, threading

DEPOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PDFS = sys.argv[1]
WEB = '/tmp/smictom_web'
echecs = []
def ok(c, t):
    print(('  ok  ' if c else '  ÉCHEC  ') + str(t))
    if not c: echecs.append(t)

class H(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
shutil.rmtree(WEB, ignore_errors=True); os.makedirs(WEB)
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(H, directory=WEB))
threading.Thread(target=srv.serve_forever, daemon=True).start()
ORIG = f'http://127.0.0.1:{srv.server_address[1]}'
PAGE = ORIG + '/collectes/calendrier-de-collecte/'

src0 = json.load(open(os.path.join(DEPOT, 'donnees', 'sources.json'), encoding='utf-8'))
carte = src0['annees']['2027']['carte']
fichiers = {n: v['url'].rsplit('/', 1)[1] for n, v in src0['annees']['2027']['pdf'].items()}

def site(sections=(2027, 2026), carte27=None, extra=None, sans_titres=False):
    shutil.rmtree(WEB, ignore_errors=True)
    os.makedirs(WEB + '/wp-content/uploads/2026/11'); os.makedirs(WEB + '/wp-content/uploads/2025/11'); os.makedirs(WEB + '/collectes/calendrier-de-collecte')
    for f in os.listdir(PDFS):
        if f.endswith('.pdf'): shutil.copy(os.path.join(PDFS, f), WEB + '/wp-content/uploads/2026/11/' + f[len('smictom-2027-'):])
    for n in fichiers: shutil.copy(WEB + '/wp-content/uploads/2026/11/' + fichiers[n], WEB + f'/wp-content/uploads/2025/11/{int(n):02d}.pdf')
    for y in sections:
        if y > 2027:
            os.makedirs(WEB + f'/wp-content/uploads/{y - 1}/11', exist_ok=True)
            for n in fichiers: shutil.copy(WEB + '/wp-content/uploads/2026/11/' + fichiers[n], WEB + f'/wp-content/uploads/{y - 1}/11/' + fichiers[n])
    corps = ['<html><head><title>Calendriers de collecte</title></head><body><nav><a href="/">Accueil</a> <a href="/collectes/calendrier-de-collecte/">Calendriers de collecte</a></nav>']
    for y in sections:
        corps.append(('<p><strong>Calendriers %d</strong></p>' if sans_titres else '<h2 class="wp-block-heading">Calendriers %d</h2>') % y
                     + '<h4>Cliquez sur le nom de la commune dont vous souhaitez ouvrir le calendrier de collecte</h4><figure class="wp-block-table"><table><tbody><tr>')
        for i, (nom, n) in enumerate(carte27 if (carte27 and y == 2027) else carte):
            if y == 2027: url = f'{ORIG}/wp-content/uploads/2026/11/{fichiers[n]}'
            elif y == 2026: url = f'{ORIG}/wp-content/uploads/2025/11/{int(n):02d}.pdf'
            else: url = f'{ORIG}/wp-content/uploads/{y - 1}/11/{fichiers[n]}'
            lien = f'<a href="{url}"><strong>{nom}</strong></a>' if i % 3 else f'<strong><a href="{url}">{nom}</a></strong>'
            corps.append(f'<td>{lien}</td>' + ('</tr><tr>' if i % 2 else ''))
        corps.append('</tr></tbody></table></figure>')
    corps.append('</body></html>')
    open(WEB + '/collectes/calendrier-de-collecte/index.html', 'w', encoding='utf-8').write('\n'.join(corps))
    if extra: extra()

def copie_depot():
    d = '/tmp/depot_veille'
    shutil.rmtree(d, ignore_errors=True)
    shutil.copytree(DEPOT, d, ignore=shutil.ignore_patterns('_site', '_build', '_veille', 'tests', '.git'))
    s = json.load(open(d + '/donnees/sources.json', encoding='utf-8'))
    for v in s['annees']['2027']['pdf'].values(): v['url'] = v['url'].replace('https://smictom-nord67.com', ORIG)
    json.dump(s, open(d + '/donnees/sources.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    b = json.load(open(d + '/donnees/base.json', encoding='utf-8'))
    for c in b['cals'].values(): c['url'] = c['url'].replace('https://smictom-nord67.com', ORIG)
    json.dump(b, open(d + '/donnees/base.json', 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
    return d

def lancer(d, jour='2026-12-04', faux=None, page=PAGE):
    """Lance la veille ; avec « faux », l'extraction des PDF est remplacée par une fonction d'essai."""
    if faux is None:
        r = subprocess.run([sys.executable, d + '/outils/veille.py', '--page', page, '--aujourdhui', jour], capture_output=True, text=True)
        if r.returncode: print(r.stdout, r.stderr)
    else:
        sys.path.insert(0, d + '/outils')
        for m in ('veille', 'extraire'): sys.modules.pop(m, None)
        import extraire, veille
        extraire.extract = faux
        sys.argv = ['veille.py', '--page', page, '--aujourdhui', jour]
        veille.main()
        sys.path.remove(d + '/outils')
    return open(d + '/_veille/statut').read(), open(d + '/_veille/rapport.md', encoding='utf-8').read()

base0 = open(os.path.join(DEPOT, 'donnees', 'base.json'), encoding='utf-8').read()
B0 = json.loads(base0)

print('== 1. Rien de changé')
site(); d = copie_depot(); avant = open(d + '/donnees/base.json').read()
st, rap = lancer(d)
ok(st == 'rien', 'statut « rien » (' + st + ')')
ok(open(d + '/donnees/base.json').read() == avant, 'données intactes')
ok('Sections trouvées : 2026 (112 liens, 48 calendriers), 2027 (112 liens, 48 calendriers)' in rap, rap.split('\n')[4][:120])

print('== 2. Le SMICTOM corrige le PDF n° 21 (un ramassage déplacé)')
sys.path.insert(0, d + '/outils'); import extraire as vrai; sys.path.remove(d + '/outils')
reel21 = vrai.extract(os.path.join(PDFS, [f for f in os.listdir(PDFS) if f.startswith('smictom-2027-21-')][0]))
def corrige(chemin):
    r = copy.deepcopy(reel21)
    r['om'] = sorted([d_ for d_ in r['om'] if d_ != '2027-06-16'] + ['2027-06-17'])
    return r
def retoucher():
    with open(WEB + '/wp-content/uploads/2026/11/' + fichiers['21'], 'ab') as f: f.write(b'\n% correction\n')
site(extra=retoucher); d = copie_depot()
st, rap = lancer(d, faux=corrige)
b = json.load(open(d + '/donnees/base.json', encoding='utf-8'))
ok(st == 'maj', 'statut « maj » (' + st + ')')
ok('2027-06-17' in b['cals']['21']['om'] and '2027-06-16' not in b['cals']['21']['om'], 'date déplacée dans les données')
ok(b['cals']['21']['om'][:3] == B0['cals']['21']['om'][:3], 'dates de décembre 2026 conservées')
ok(all(b['cals'][n] == {**B0['cals'][n], 'url': b['cals'][n]['url']} for n in b['cals'] if n != '21'), 'autres calendriers inchangés')
ok('calendrier n° 21 (Buhl, Croettwiller, Kaidenbourg, Siegen, Trimbach), ordures ménagères 2027 : ajouté 2027-06-17; retiré 2027-06-16' in rap, [l for l in rap.split('\n') if 'n° 21' in l][:1])
s = json.load(open(d + '/donnees/sources.json', encoding='utf-8'))
ok(s['annees']['2027']['pdf']['21']['sha256'] != src0['annees']['2027']['pdf']['21']['sha256'], 'nouvelle empreinte enregistrée')
st, _ = lancer(d, faux=corrige)
ok(st == 'rien', 'nuit suivante : plus rien à faire (' + st + ')')

print('== 3. Gros changement (le PDF n° 22 remplacé par un autre calendrier) : bloqué')
def echanger():
    shutil.copy(WEB + '/wp-content/uploads/2026/11/' + fichiers['21'], WEB + '/wp-content/uploads/2026/11/' + fichiers['22'])
site(extra=echanger); d = copie_depot(); avant = open(d + '/donnees/base.json').read()
st, rap = lancer(d)
ok(st == 'alerte', 'statut « alerte » (' + st + ')')
ok('changement trop important' in rap, [l for l in rap.split('\n') if 'n° 22' in l][:1])
ok(open(d + '/donnees/base.json').read() == avant, 'données intactes')

print('== 4. Le calendrier 2028 est publié')
import veille as V
def faux2028(chemin):
    n = os.path.basename(chemin).split('-')[1].split('.')[0]
    if os.path.basename(chemin).startswith('2027'):
        return vrai.extract(chemin)
    dep = datetime.date(2028, 1, 3) + datetime.timedelta(days=int(n) % 14)
    om = [(dep + datetime.timedelta(days=14 * k)).isoformat() for k in range(26)]
    tri = [(dep + datetime.timedelta(days=7 + 14 * k)).isoformat() for k in range(26)]
    return {'fichier': os.path.basename(chemin), 'entete': 'CALENDRIER DE COLLECTE 2028', 'om': om, 'tri': [t for t in tri if t < '2029'],
            'pneus': ['2028-04-18', '2028-04-19', '2028-10-10'], 'feries': sorted(V.feries(2028)), 'alertes': []}
site(sections=(2028, 2027, 2026)); d = copie_depot()
st, rap = lancer(d, faux=faux2028)
b = json.load(open(d + '/donnees/base.json', encoding='utf-8'))
ok(st == 'maj', 'statut « maj » (' + st + ')')
ok(all(sum(x.startswith('2028') for x in b['cals'][n]['om']) == 26 for n in b['cals']), 'dates 2028 ajoutées aux 48 calendriers')
ok(all(b['cals'][n]['om'][:5] == B0['cals'][n]['om'][:5] for n in b['cals']), 'dates 2026 et 2027 conservées')
ok({k: v for k, v in b['feries'].items() if k.startswith('2028')} == V.feries(2028), 'jours fériés 2028 nommés')
ok([x for x in b['pneus'] if x.startswith('2028')] == ['2028-04-18', '2028-04-19', '2028-10-10'], 'pneus 2028 ajoutés')
ok(b['cals']['21']['url'].endswith('/2026/11/' + fichiers['21']), 'en 2026-2027, le lien officiel reste le PDF 2027')
ok('2028' in json.load(open(d + '/donnees/sources.json'))['annees'], 'année 2028 suivie désormais')
ok('calendrier n° 21 (Buhl, Croettwiller, Kaidenbourg, Siegen, Trimbach) : ordures ménagères 2028 ajouté (26 dates)' in rap, 'rapport lisible')
st, _ = lancer(d, faux=faux2028)
ok(st == 'rien', 'nuit suivante : rien (' + st + ')')
st, rap = lancer(d, jour='2028-01-02', faux=faux2028)
b = json.load(open(d + '/donnees/base.json', encoding='utf-8'))
ok(st == 'maj' and b['cals']['21']['url'].endswith('/2027/11/' + fichiers['21']), 'au 1er janvier 2028, lien officiel vers le PDF 2028')
r = subprocess.run([sys.executable, d + '/outils/construire.py', '/tmp/site_2028'], capture_output=True, text=True)
ok(r.returncode == 0, 'l’appli se construit avec les données 2028 : ' + (r.stdout.strip().split('\n')[-1] if r.returncode == 0 else r.stderr[-300:]))

print('== 5. Calendrier 2028 publié mais relu de travers (en-tête 2027) : bloqué')
site(sections=(2028, 2027)); d = copie_depot(); avant = open(d + '/donnees/base.json').read()
st, rap = lancer(d)
ok(st == 'alerte' and 'en-tête inattendu' in rap, 'alerte « en-tête inattendu » (' + st + ')')
ok(open(d + '/donnees/base.json').read() == avant, 'données intactes')

print('== 6. Une commune change de calendrier : bloqué')
autre = [[nom, '38' if nom == 'Altenstadt' else n] for nom, n in carte]
site(carte27=autre); d = copie_depot()
st, rap = lancer(d)
ok(st == 'alerte' and 'Altenstadt → n° 38' in rap, 'alerte répartition (' + st + ')')

print('== 7. Page méconnaissable / titres sans balise de titre')
site(sections=()); d = copie_depot()
st, rap = lancer(d)
ok(st == 'alerte' and 'la page a changé de forme' in rap, 'aucun lien : alerte (' + st + ')')
site(sans_titres=True); d = copie_depot()
st, rap = lancer(d)
ok(st == 'rien', 'titres en gras au lieu de balises de titre : lus quand même (' + st + ')')

print('== 8. Site du SMICTOM en panne')
d = copie_depot()
mort = 'http://127.0.0.1:9/collectes/'
res = [lancer(d, page=mort)[0] for _ in range(3)]
ok(res == ['reseau', 'reseau', 'alerte'], 'deux nuits de patience puis alerte : ' + str(res))
st, _ = lancer(d)
ok(st == 'rien' and json.load(open(d + '/donnees/sources.json'))['echecs_reseau'] == 0, 'site revenu : compteur remis à zéro')

srv.shutdown()
print('VEILLE : ' + ('TOUS LES ESSAIS PASSENT' if not echecs else f'{len(echecs)} ÉCHEC(S)'))
sys.exit(1 if echecs else 0)
