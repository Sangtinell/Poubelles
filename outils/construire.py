"""Construit le site complet dans _site/ à partir des sources du dépôt.

Usage : python3 outils/construire.py [DOSSIER_DE_SORTIE]
Sources : appli/ (gabarit, logique, icônes, polices), donnees/ (calendriers, points), outils/ (traductions, guide du tri).
Adresse du serveur de notifications : variable d'environnement NOTIF_API (laissée vide, l'appli masque les notifications).
"""
import base64, datetime, hashlib, json, os, re, shutil, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
A, D, O = (os.path.join(ROOT, d) for d in ('appli', 'donnees', 'outils'))
OUT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, '_site')
TMP = os.path.join(ROOT, '_build')
sys.path.insert(0, O)
from guide import G, DE as GDE
from i18n_de import DE

for d in (OUT, TMP):
    shutil.rmtree(d, ignore_errors=True)
    os.makedirs(d)

# ----- données : calendriers (mis à jour par la veille) + points de collecte + guide du tri -----
data = json.load(open(os.path.join(D, 'base.json'), encoding='utf-8'))
pts = json.load(open(os.path.join(D, 'points.json'), encoding='utf-8'))
data.update({'pos': pts['pos'], 'pts': pts['pts'], 'dech': pts['dech'], 'dechW': pts['dechW'],
             'guide': [list(g) + list(GDE[g[0]]) for g in G]})
assert set(data['pos']) == {l[0] for l in data['lieux']}, 'position manquante pour une localité'
assert {str(l[2]) for l in data['lieux']} == set(data['cals']), 'calendrier sans localité ou localité sans calendrier'
djson = json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c')
open(os.path.join(TMP, 'data.json'), 'w', encoding='utf-8').write(djson)

logic_src = open(os.path.join(A, 'logic.js'), encoding='utf-8').read()
assert logic_src.count('/*DATA*/null') == 1
logic = logic_src.replace('/*DATA*/null', djson)

fonts = '/* Roboto Condensed (instance de Roboto, © The Roboto Project Authors, SIL Open Font License 1.1), réduite aux caractères utiles */\n'
for w, f in [(700, 'cond700'), (600, 'cond600')]:
    b = base64.b64encode(open(os.path.join(A, 'polices', f + '.woff'), 'rb').read()).decode()
    fonts += '@font-face{font-family:"PC";font-weight:%d;font-style:normal;font-display:swap;src:url(data:font/woff;base64,%s) format("woff")}\n' % (w, b)

t = open(os.path.join(A, 'template.html'), encoding='utf-8').read()

# ----- version allemande : chaque texte du gabarit et de l'appli doit avoir sa traduction -----
keys = json.loads(subprocess.run([sys.executable, os.path.join(O, 'i18n_extract.py'), os.path.join(A, 'template.html'), '/dev/stdout'],
                                 capture_output=True, text=True, check=True).stdout)
script = t[t.index('<script>', t.index('<body>')):]
lits = []
for m in re.finditer(r'\btt\(', script):
    i, depth = m.end(), 1
    while depth:
        c = script[i]
        if c in '([{': depth += 1
        elif c in ')]}': depth -= 1
        elif c == "'":
            j = i + 1
            while script[j] != "'": j += 2 if script[j] == '\\' else 1
            if depth == 1: lits.append(script[i + 1:j])
            i = j
        i += 1
manque = [k for k in keys + lits if k not in DE]
assert not manque, 'traductions manquantes : %r' % manque
i18n = json.dumps(DE, ensure_ascii=False, separators=(',', ':')).replace('<', '\\u003c')

api = os.environ.get('NOTIF_API', '').strip().rstrip('/')
assert api == '' or re.fullmatch(r'https://[a-z0-9.-]+(/[A-Za-z0-9._~/-]*)?', api), 'NOTIF_API doit être une adresse https://… : %r' % api
for k, v in [('/*I18N*/{}', i18n), ('/*NOTIF_API*/', api), ('/*FONTS*/', fonts),
             ('/*ICONS*/', open(os.path.join(A, 'icons.js'), encoding='utf-8').read()),
             ('/*QR*/', open(os.path.join(A, 'qr.js'), encoding='utf-8').read()), ('/*LOGIC*/', logic)]:
    assert t.count(k) == 1, k
    t = t.replace(k, v)
assert 'fonts.googleapis' not in t and 'fonts.gstatic' not in t
open(os.path.join(OUT, 'index.html'), 'w', encoding='utf-8').write(t)

# ----- fichiers annexes -----
for f in ['manifest.webmanifest', 'confidentialite.html']:
    shutil.copy(os.path.join(A, f), OUT)
for f in os.listdir(os.path.join(A, 'icones')):
    shutil.copy(os.path.join(A, 'icones', f), OUT)

stamp = datetime.datetime.now(datetime.timezone.utc)
subprocess.run(['node', os.path.join(O, 'gen_feeds.js'), os.path.join(TMP, 'data.json'), os.path.join(A, 'logic.js'), OUT,
                stamp.strftime('%Y%m%dT%H%M%SZ')], check=True)
subprocess.run(['node', os.path.join(O, 'planning.js'), os.path.join(TMP, 'data.json'), os.path.join(A, 'logic.js'), OUT,
                stamp.strftime('%Y-%m-%dT%H:%M:%SZ')], check=True)

# service worker : sa version suit le contenu du site, pour que chaque téléphone prenne la nouvelle version
h = hashlib.sha256()
for f in sorted(os.listdir(OUT)):
    p = os.path.join(OUT, f)
    if os.path.isfile(p) and f != 'planning.json':
        h.update(f.encode()); h.update(open(p, 'rb').read())
sw = open(os.path.join(A, 'sw.js'), encoding='utf-8').read()
assert sw.count('/*VERSION*/') == 1
open(os.path.join(OUT, 'sw.js'), 'w', encoding='utf-8').write(sw.replace('/*VERSION*/', 'poubelles-' + h.hexdigest()[:12]))

shutil.rmtree(TMP, ignore_errors=True)
n = sum(len(fs) for _, _, fs in os.walk(OUT))
print('Site construit dans', OUT, ':', n, 'fichiers ; index', os.path.getsize(os.path.join(OUT, 'index.html')) // 1024, 'Ko ;',
      len(keys), 'textes fixes et', len(set(lits)), 'textes traduits ; notifications', 'activées : ' + api if api else 'désactivées (NOTIF_API vide)')
