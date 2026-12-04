# Liste les textes fixes du gabarit (hors scripts) : clés à traduire pour la version allemande
import re, sys, json
from html.parser import HTMLParser
src = open(sys.argv[1], encoding='utf8').read()
body = src[src.index('<body>'):src.index('<script>', src.index('<body>'))]
ATTRS = ('placeholder', 'aria-label', 'title', 'alt')
class P(HTMLParser):
    def __init__(s):
        super().__init__(convert_charrefs=True); s.keys = []; s.skip = 0
    def handle_starttag(s, tag, attrs):
        if tag in ('svg', 'style'): s.skip += 1
        for k, v in attrs:
            if k in ATTRS and v and re.search('[A-Za-zÀ-ÿ]', v): s.keys.append(('@' + k, v))
    def handle_endtag(s, tag):
        if tag in ('svg', 'style'): s.skip -= 1
    def handle_data(s, d):
        k = re.sub(r'\s+', ' ', d).strip()
        if k and not s.skip and re.search('[A-Za-zÀ-ÿ]', k): s.keys.append(('text', k))
p = P(); p.feed(body)
seen = []
for kind, k in p.keys:
    if k not in seen: seen.append(k)
if len(sys.argv) > 2: json.dump(seen, open(sys.argv[2], 'w', encoding='utf8'), ensure_ascii=False, indent=0)
else:
    for k in seen: print(repr(k))
