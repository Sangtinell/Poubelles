"""Extrait les dates de collecte des calendriers PDF du SMICTOM Nord Alsace.

Usage : python3 -I extract.py DOSSIER_PDF SORTIE_JSON
Pour chaque jour des grilles mensuelles, la couleur de la case est lue sur le
rendu de la page (4 points près des coins de la case, loin du chiffre), ce qui
gère aussi les cases coupées en diagonale (ordures + pneus).
"""
import sys, os, re, json, datetime, unicodedata
import pdfplumber, pypdfium2 as pdfium

MONTHS = {'JANVIER': 1, 'FEVRIER': 2, 'MARS': 3, 'AVRIL': 4, 'MAI': 5, 'JUIN': 6, 'JUILLET': 7,
          'AOUT': 8, 'SEPTEMBRE': 9, 'OCTOBRE': 10, 'NOVEMBRE': 11, 'DECEMBRE': 12}
HEAD = ['SEM.', 'LUN', 'MAR', 'MER', 'JEU', 'VEN', 'SAM', 'DIM']
PALETTE = {  # couleurs de remplissage relevées dans les PDF (RVB 0-255)
    'blanc': (255, 255, 255), 'tri': (249, 218, 27), 'om': (154, 73, 22),
    'ferie': (135, 135, 135), 'pneus': (237, 110, 156), 'vert': (187, 208, 61)}
SCALE = 3


def norm(s):
    return ''.join(c for c in unicodedata.normalize('NFD', s.upper()) if unicodedata.category(c) != 'Mn')


def classify(rgb):
    best, dist = None, 1e9
    for k, ref in PALETTE.items():
        d = sum((a - b) ** 2 for a, b in zip(rgb, ref)) ** .5
        if d < dist:
            best, dist = k, d
    return best if dist < 60 else 'autre'


def extract(path):
    out = {'fichier': os.path.basename(path), 'om': [], 'tri': [], 'pneus': [], 'feries': [], 'alertes': [], 'entete': ''}
    doc = pdfium.PdfDocument(path)
    with pdfplumber.open(path) as pdf:
        for pi, page in enumerate(pdf.pages):
            words = page.extract_words(extra_attrs=['size'])
            head_words = [w for w in words if w['top'] < 100]
            header = ' '.join(w['text'] for w in head_words)
            if pi == 0:
                out['entete'] = header
            ym = re.search(r'COLLECTE (20\d\d)', header)
            year = int(ym.group(1)) if ym else None
            if not year:
                out['alertes'].append(f'page {pi + 1}: année introuvable')
                continue
            img = doc[pi].render(scale=SCALE).to_pil().convert('RGB')
            W, H = img.size
            if abs(W / SCALE - page.width) > 1 or abs(H / SCALE - page.height) > 1:
                out['alertes'].append(f'page {pi + 1}: taille de rendu inattendue')
            rects = [r for r in page.rects if 19 < r['width'] < 24 and 19 < r['height'] < 23]
            titles = [w for w in words if norm(w['text']) in MONTHS and w['size'] > 10.5]
            hw = sorted((w for w in words if norm(w['text']) in HEAD), key=lambda w: (round(w['top']), w['x0']))
            rows = []
            for w in hw:
                if rows and abs(rows[-1][0]['top'] - w['top']) < 3:
                    rows[-1].append(w)
                else:
                    rows.append([w])
            groups = []
            for row in rows:
                cur = None
                for w in sorted(row, key=lambda w: w['x0']):
                    if norm(w['text']) == 'SEM.':
                        cur = [w]
                        groups.append(cur)
                    elif cur is not None:
                        cur.append(w)
            groups = [g for g in groups if [norm(w['text']) for w in g] == HEAD]
            for t in titles:
                month = MONTHS[norm(t['text'])]
                cx = (t['x0'] + t['x1']) / 2
                g = next((g for g in groups if t['top'] < g[0]['top'] < t['top'] + 50 and g[0]['x0'] < cx < g[-1]['x1']), None)
                if not g:
                    out['alertes'].append(f'{year}-{month:02d}: grille introuvable')
                    continue
                cols = {norm(w['text']): (w['x0'] + w['x1']) / 2 for w in g}
                htop = g[0]['top']
                xmin, xmax = g[0]['x0'] - 3, g[-1]['x1'] + 5
                days = [w for w in words if re.fullmatch(r'\d{1,2}', w['text']) and htop + 8 < w['top'] < htop + 140
                        and xmin < (w['x0'] + w['x1']) / 2 < xmax]
                seen = set()
                out.setdefault('mois', []).append(month)
                entries = []
                for w in days:
                    wx, wy = (w['x0'] + w['x1']) / 2, (w['top'] + w['bottom']) / 2
                    col = min(cols, key=lambda k: abs(cols[k] - wx))
                    if col != 'SEM.':
                        entries.append((w, HEAD.index(col) - 1, wx, wy))

                def printed(w, ci):
                    try:
                        d = datetime.date(year, month, int(w['text']))
                    except ValueError:
                        return None
                    return d if d.weekday() == ci else None

                for w, ci, wx, wy in entries:
                    date = printed(w, ci)
                    if date is None:
                        anchors = [(a, aci) for a, aci, ax, ay in entries if abs(ay - wy) < 4 and printed(a, aci)]
                        if not anchors:
                            out['alertes'].append(f'{year}-{month:02d}: case « {w["text"]} » illisible')
                            continue
                        a, aci = anchors[0]
                        date = printed(a, aci) + datetime.timedelta(days=ci - aci)
                        if date.month != month:
                            out['alertes'].append(f'{year}-{month:02d}: case « {w["text"]} » hors du mois')
                            continue
                        out.setdefault('fautes_pdf', []).append(f'{date} : le PDF affiche « {w["text"]} » dans cette case')
                    if date in seen:
                        out['alertes'].append(f'{date}: en double')
                    seen.add(date)
                    cell = next((r for r in rects if r['x0'] - 1 < wx < r['x1'] + 1 and r['top'] - 1 < wy < r['bottom'] + 1), None)
                    if cell:
                        x0, x1, y0, y1 = cell['x0'], cell['x1'], cell['top'], cell['bottom']
                    else:
                        x0, x1, y0, y1 = wx - 10.6, wx + 10.6, wy - 10.4, wy + 10.4
                    pts = [(x0 + .18 * (x1 - x0), y0 + .18 * (y1 - y0)), (x1 - .18 * (x1 - x0), y0 + .18 * (y1 - y0)),
                           (x0 + .18 * (x1 - x0), y1 - .18 * (y1 - y0)), (x1 - .18 * (x1 - x0), y1 - .18 * (y1 - y0))]
                    kinds = {classify(img.getpixel((int(x * SCALE), int(y * SCALE)))) for x, y in pts}
                    kinds -= {'blanc'}
                    if len(kinds) > 1:
                        kinds -= {'autre'}  # trait de la diagonale entre deux couleurs
                    if 'vert' in kinds or 'autre' in kinds:
                        out['alertes'].append(f'{date}: couleur inattendue {sorted(kinds)}')
                    key = {'om': 'om', 'tri': 'tri', 'pneus': 'pneus', 'ferie': 'feries'}
                    for k in kinds:
                        if k in key:
                            out[key[k]].append(str(date))
                n_days = len(seen)
                expect = (datetime.date(year + (month == 12), month % 12 + 1, 1) - datetime.timedelta(days=1)).day
                if n_days != expect:
                    out['alertes'].append(f'{year}-{month:02d}: {n_days} jours lus au lieu de {expect}')
    if sorted(out.get('mois', [])) != list(range(1, 13)):
        out['alertes'].append(f"mois lus : {sorted(out.get('mois', []))}")
    out.pop('mois', None)
    for k in ('om', 'tri', 'pneus', 'feries'):
        out[k] = sorted(set(out[k]))
    return out


if __name__ == '__main__':
    src, dst = sys.argv[1], sys.argv[2]
    files = sorted(f for f in os.listdir(src) if f.lower().endswith('.pdf'))
    res = []
    for f in files:
        r = extract(os.path.join(src, f))
        res.append(r)
        print(f"{f[:40]:40} om={len(r['om']):2} tri={len(r['tri']):2} pneus={len(r['pneus']):2} feries={len(r['feries']):2} alertes={len(r['alertes'])}")
    json.dump(res, open(dst, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
