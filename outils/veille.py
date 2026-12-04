"""Veille automatique des calendriers de collecte publiés par le SMICTOM Nord Alsace.

Usage : python3 outils/veille.py [--page URL] [--aujourdhui AAAA-MM-JJ]

Chaque nuit (GitHub Actions) :
 1. lit la page officielle des calendriers et la liste des PDF par commune ;
 2. télécharge les PDF (seulement s'ils ont changé, quand le site le permet) et compare leur empreinte ;
 3. si un PDF a changé, ou si le calendrier de l'année suivante est publié, relit les dates avec outils/extraire.py ;
 4. vérifie tout (année, rythme d'un ramassage toutes les deux semaines, jours fériés connus, ampleur des changements) ;
 5. met à jour donnees/base.json si tout est sûr ; sinon ne touche à rien et signale le problème.
Résultat : _veille/statut (rien, maj, alerte ou reseau) et _veille/rapport.md, utilisés par le workflow
pour publier l'appli et ouvrir un ticket GitHub (le propriétaire du dépôt le reçoit par mail).
"""
import argparse, datetime, hashlib, html, json, os, re, sys, tempfile, time, urllib.request, urllib.error

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'outils'))
BASE = os.path.join(ROOT, 'donnees', 'base.json')
SOURCES = os.path.join(ROOT, 'donnees', 'sources.json')
SORTIE = os.path.join(ROOT, '_veille')
PAGE = 'https://smictom-nord67.com/collectes/calendrier-de-collecte/'
AGENT = 'PoubellesNordAlsace-veille/1.0 (+https://sangtinell.github.io/Poubelles/)'
SEUIL_CHANGEMENT = 0.30     # au-delà de 30 % de dates changées pour un calendrier, on demande une vérification humaine


# ---------- jours fériés (France + Alsace-Moselle), mêmes noms que dans les données ----------
def paques(y):
    a, b, c = y % 19, y // 100, y % 100
    d, e = b // 4, b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    mois = (h + l - 7 * m + 114) // 31
    jour = (h + l - 7 * m + 114) % 31 + 1
    return datetime.date(y, mois, jour)


def feries(y):
    p = paques(y)
    j = lambda n: (p + datetime.timedelta(days=n)).isoformat()
    f = {f'{y}-01-01': "Jour de l'an", j(-2): 'Vendredi saint', j(0): 'Pâques', j(1): 'Lundi de Pâques',
         f'{y}-05-01': 'Fête du travail', f'{y}-05-08': 'Victoire 1945', j(39): 'Ascension', j(49): 'Pentecôte',
         j(50): 'Lundi de Pentecôte', f'{y}-07-14': 'Fête nationale', f'{y}-08-15': 'Assomption', f'{y}-11-01': 'Toussaint',
         f'{y}-11-11': 'Armistice', f'{y}-12-25': 'Noël', f'{y}-12-26': 'Saint-Étienne'}
    return dict(sorted(f.items()))


# ---------- lecture de la page officielle ----------
def texte_brut(s):
    return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', ' ', s))).strip()


def lire_page(contenu):
    """{année: [[nom affiché, numéro du calendrier, adresse du PDF], ...]} pour chaque section « Calendriers AAAA »."""
    titres = []
    for m in re.finditer(r'<h([1-6])\b[^>]*>(.*?)</h\1>', contenu, re.S | re.I):
        y = re.search(r'Calendriers?\s+(20\d\d)', texte_brut(m.group(2)), re.I)
        if y: titres.append((m.start(), int(y.group(1))))
    if not titres:  # au cas où les titres ne seraient plus des balises de titre
        titres = [(m.start(), int(m.group(1))) for m in re.finditer(r'Calendriers?\s+(?:&nbsp;|\s)*(20\d\d)', contenu, re.I)]
    sections = {}
    for i, (debut, annee) in enumerate(titres):
        fin = titres[i + 1][0] if i + 1 < len(titres) else len(contenu)
        liens = []
        for m in re.finditer(r'<a\b[^>]*?href\s*=\s*["\']([^"\']+?\.pdf)["\'][^>]*>(.*?)</a>', contenu[debut:fin], re.S | re.I):
            url, nom = html.unescape(m.group(1)), texte_brut(m.group(2))
            n = re.search(r'/(\d{1,2})(?:-[^/]*)?\.pdf$', url, re.I)
            if nom and n and '/wp-content/uploads/' in url:
                liens.append([nom, str(int(n.group(1))), url])
        if liens and annee not in sections:
            sections[annee] = liens
    return sections


def telecharger(url, entetes=None, essais=3):
    for k in range(essais):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': AGENT, **(entetes or {})})
            with urllib.request.urlopen(req, timeout=60) as r:
                return r.status, r.read(), dict(r.headers)
        except urllib.error.HTTPError as e:
            if e.code == 304: return 304, b'', dict(e.headers)
            if e.code < 500 or k == essais - 1: raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if k == essais - 1: raise
        time.sleep(5 * (k + 1))


# ---------- contrôles d'un calendrier extrait ----------
def controler(r, annee, nom):
    pb = list(r.get('alertes', []))
    if f'COLLECTE {annee}' not in r.get('entete', '').upper():
        pb.append(f'en-tête inattendu « {r.get("entete", "")[:80]} » (année {annee} attendue)')
    connus = feries(annee)
    for t in ('om', 'tri'):
        ds = [datetime.date.fromisoformat(d) for d in r.get(t, [])]
        if any(d.year != annee for d in ds): pb.append(f'{t} : dates hors de {annee}')
        if not 22 <= len(ds) <= 30: pb.append(f'{t} : {len(ds)} ramassages dans l’année (24 à 28 attendus)')
        ecarts = sorted({(b - a).days for a, b in zip(ds, ds[1:])})
        if ecarts and (ecarts[0] < 10 or ecarts[-1] > 18): pb.append(f'{t} : écarts de {ecarts} jours entre deux ramassages (environ 14 attendus)')
    inconnus = [d for d in r.get('feries', []) if d not in connus]
    if inconnus: pb.append('jours fériés inconnus : ' + ', '.join(inconnus))
    return [f'{nom} : {x}' for x in pb]


def ecart(ancien, nouveau):
    a, n = set(ancien), set(nouveau)
    return sorted(n - a), sorted(a - n)


# ---------- programme ----------
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--page', default=PAGE)
    ap.add_argument('--aujourdhui', default=None)
    args = ap.parse_args()
    auj = datetime.date.fromisoformat(args.aujourdhui) if args.aujourdhui else datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=1))).date()
    os.makedirs(SORTIE, exist_ok=True)
    base = json.load(open(BASE, encoding='utf-8'))
    src = json.load(open(SOURCES, encoding='utf-8'))
    rapport, alertes, faits = [], [], []

    def fin(statut):
        if statut != 'reseau': src['echecs_reseau'] = 0
        ancien = src.get('verifie_le', '')
        if statut != 'reseau' and (not ancien or (auj - datetime.date.fromisoformat(ancien)).days >= 7):
            src['verifie_le'] = auj.isoformat()   # une trace par semaine : garde le dépôt actif pour les tâches planifiées
        json.dump(src, open(SOURCES, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        titre = {'rien': 'Calendriers du SMICTOM : rien de nouveau', 'maj': 'Calendriers du SMICTOM mis à jour automatiquement',
                 'alerte': 'Calendriers du SMICTOM : vérification nécessaire', 'reseau': 'Site du SMICTOM injoignable'}[statut]
        corps = [f'# {titre}', '', f'Vérification du {auj.strftime("%d/%m/%Y")}, page : {args.page}', '']
        if alertes: corps += ['## À vérifier', ''] + [f'- {a}' for a in alertes] + ['']
        if faits: corps += ['## Changements appliqués', ''] + [f'- {f}' for f in faits] + ['']
        corps += rapport
        if statut == 'alerte':
            corps += ['', 'Les données de l’appli n’ont pas été modifiées. Comparez avec le PDF officiel, puis corrigez ou relancez la veille.']
        open(os.path.join(SORTIE, 'statut'), 'w').write(statut)
        open(os.path.join(SORTIE, 'titre'), 'w').write(titre)
        open(os.path.join(SORTIE, 'rapport.md'), 'w', encoding='utf-8').write('\n'.join(corps) + '\n')
        print(statut, '-', titre)
        for l in alertes + faits: print('  ', l)
        return 0

    # 1. page officielle
    try:
        code, contenu, _ = telecharger(args.page)
        page = lire_page(contenu.decode('utf-8', 'replace'))
    except Exception as e:
        src['echecs_reseau'] = src.get('echecs_reseau', 0) + 1
        if src['echecs_reseau'] >= 3:
            alertes.append(f'la page du SMICTOM ne répond plus depuis {src["echecs_reseau"]} jours ({e})')
            return fin('alerte')
        rapport.append(f'Page injoignable ({e}) : nouvel essai la nuit prochaine.')
        return fin('reseau')
    if not page:
        alertes.append('aucune section « Calendriers AAAA » ni aucun lien vers un PDF trouvés : la page a changé de forme')
        return fin('alerte')
    rapport.append('Sections trouvées : ' + ', '.join(f'{y} ({len(l)} liens, {len({n for _, n, _ in l})} calendriers)' for y, l in sorted(page.items())))

    annees = src.setdefault('annees', {})
    connues = sorted(int(y) for y in annees)
    derniere = connues[-1] if connues else None
    a_traiter = []   # (année, nouvelle année ?)
    for y, liens in sorted(page.items()):
        carte = sorted([nom, n] for nom, n, _ in liens)
        if str(y) in annees:
            if carte != annees[str(y)]['carte']:
                if y == max(page):
                    avant = {tuple(x) for x in annees[str(y)]['carte']}
                    diff = sorted({tuple(x) for x in carte} ^ avant)
                    alertes.append(f'{y} : la répartition des communes entre les calendriers a changé : ' + '; '.join(f'{a} → n° {b}' for a, b in diff[:12]))
                continue
            a_traiter.append((y, False))
        elif derniere is not None and y > derniere:
            if carte != annees[str(derniere)]['carte']:
                alertes.append(f'le calendrier {y} est publié, mais la répartition des communes a changé par rapport à {derniere} : '
                               'les numéros de calendrier doivent être revus à la main.')
                continue
            a_traiter.append((y, True))
            rapport.append(f'Nouveau : calendriers {y} publiés.')
        # années plus anciennes que celles suivies (ex. 2026 en décembre 2026) : ignorées
    if alertes and not a_traiter:
        return fin('alerte')

    # 2. téléchargement et empreintes
    extraits, nouvelles_sources = {}, {}
    from extraire import extract
    with tempfile.TemporaryDirectory() as tmp:
        for y, nouvelle in a_traiter:
            liens = {}
            for nom, n, url in page[y]:
                liens.setdefault(n, url)
            avant = annees.get(str(y), {}).get('pdf', {})
            maj = {}
            for n, url in sorted(liens.items(), key=lambda x: int(x[0])):
                prec = avant.get(n, {})
                ent = {}
                if prec.get('url') == url and prec.get('etag'): ent['If-None-Match'] = prec['etag']
                if prec.get('url') == url and prec.get('modifie'): ent['If-Modified-Since'] = prec['modifie']
                try:
                    code, octets, h = telecharger(url, ent)
                except Exception as e:
                    alertes.append(f'{y} n° {n} : PDF injoignable ({e})')
                    continue
                if code == 304:
                    maj[n] = prec
                    continue
                emp = hashlib.sha256(octets).hexdigest()
                maj[n] = {'url': url, 'sha256': emp, 'etag': h.get('ETag', ''), 'modifie': h.get('Last-Modified', '')}
                if nouvelle or emp != prec.get('sha256'):
                    chemin = os.path.join(tmp, f'{y}-{n}.pdf')
                    open(chemin, 'wb').write(octets)
                    extraits[(y, n)] = extract(chemin)
                time.sleep(0.5)
            nouvelles_sources[y] = {'carte': sorted([nom, n] for nom, n, _ in page[y]), 'pdf': maj}

    # 3. contrôles
    for (y, n), r in sorted(extraits.items(), key=lambda x: (x[0][0], int(x[0][1]))):
        alertes += controler(r, y, f'{y} n° {n}')
    complets = set()   # années dont tous les PDF ont été relus : pneus et jours fériés peuvent alors être mis à jour
    for y in {y for y, _ in extraits}:
        lots = [r for (yy, _), r in extraits.items() if yy == y]
        if dict(a_traiter).get(y) or len(lots) == len({n for _, n, _ in page[y]}):
            complets.add(y)
        for cle, anciens in (('pneus', sorted(d for d in base['pneus'] if d.startswith(str(y)))),
                             ('feries', sorted(d for d in base['feries'] if d.startswith(str(y))))):
            vus = {tuple(sorted(set(r[cle]))) for r in lots}
            if len(vus) > 1:
                alertes.append(f'{y} : les dates « {cle} » diffèrent d’un PDF à l’autre')
            elif y not in complets and vus != {tuple(anciens)}:
                alertes.append(f'{y} : un PDF corrigé annonce d’autres dates « {cle} » que les autres calendriers')
    changements = {}
    for (y, n), r in extraits.items():
        if n not in base['cals']:
            alertes.append(f'{y} : calendrier n° {n} inconnu de l’appli')
            continue
        c = base['cals'][n]
        for t in ('om', 'tri'):
            ancien = [d for d in c[t] if d.startswith(str(y))]
            plus, moins = ecart(ancien, r[t])
            if plus or moins:
                changements.setdefault(n, []).append((y, t, plus, moins))
                if ancien and (len(plus) + len(moins)) / max(len(ancien), 1) > SEUIL_CHANGEMENT:
                    alertes.append(f'{y} n° {n} ({t}) : {len(plus)} dates ajoutées et {len(moins)} retirées sur {len(ancien)} : changement trop important pour être appliqué sans vérification')
    if alertes:
        rapport.append('Aucune donnée modifiée tant que les points ci-dessus ne sont pas vérifiés.')
        return fin('alerte')

    # 4. tout est sûr : mise à jour des données
    for y, s in nouvelles_sources.items():
        annees[str(y)] = s
    noms_t = {'om': 'ordures ménagères', 'tri': 'bac de tri'}
    for n, lst in sorted(changements.items(), key=lambda x: int(x[0])):
        for y, t, plus, moins in lst:
            c = base['cals'][n]
            avant = [d for d in c[t] if d.startswith(str(y))]
            c[t] = sorted([d for d in c[t] if not d.startswith(str(y))] + list(extraits[(y, n)][t]))
            communes = ', '.join(l[0] for l in base['lieux'] if str(l[2]) == n)
            if not avant:
                faits.append(f'calendrier n° {n} ({communes}) : {noms_t[t]} {y} ajouté ({len(plus)} dates)')
            else:
                faits.append(f'calendrier n° {n} ({communes}), {noms_t[t]} {y} : ' + '; '.join(
                    x for x in [('ajouté ' + ', '.join(plus)) if plus else '', ('retiré ' + ', '.join(moins)) if moins else ''] if x))
    for y in sorted(complets):
        lot = next(r for (yy, _), r in extraits.items() if yy == y)
        pneus = sorted(set(lot['pneus']))
        if pneus != sorted(d for d in base['pneus'] if d.startswith(str(y))):
            base['pneus'] = sorted([d for d in base['pneus'] if not d.startswith(str(y))] + pneus)
            faits.append(f'collecte des pneus {y} : ' + (', '.join(pneus) or 'aucune'))
        fe = {d: feries(y)[d] for d in sorted(set(lot['feries']))}
        if fe != {d: v for d, v in base['feries'].items() if d.startswith(str(y))}:
            base['feries'] = dict(sorted({**{d: v for d, v in base['feries'].items() if not d.startswith(str(y))}, **fe}.items()))
            faits.append(f'jours fériés {y} : ' + ', '.join(f'{v} ({d})' for d, v in fe.items()))
    # lien « calendrier officiel » : le PDF de la première année suivie qui n'est pas passée (en décembre 2026 : 2027)
    liens = 0
    suivies = sorted(int(k) for k in annees)
    ordre = [y for y in suivies if y >= auj.year] + sorted((y for y in suivies if y < auj.year), reverse=True)
    for n, c in base['cals'].items():
        for y in ordre:
            u = annees.get(str(y), {}).get('pdf', {}).get(n, {}).get('url')
            if u:
                if c.get('url') != u:
                    c['url'] = u
                    liens += 1
                break
    if liens:
        faits.append(f'lien « calendrier officiel » mis à jour pour {liens} calendrier(s)')
    if faits:
        json.dump(base, open(BASE, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
        return fin('maj')
    rapport.append(f'{len(extraits)} PDF relus, aucune date changée.' if extraits else 'Aucun PDF modifié.')
    return fin('rien')


if __name__ == '__main__':
    sys.exit(main())
