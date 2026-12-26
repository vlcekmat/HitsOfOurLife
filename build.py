"""Turn songList.csv into docs/songs.json and docs/cards.json (for the app) .

Run: .venv/bin/python build.py            (update the app)
     .venv/bin/python build.py --cards    (also remake cards.pdf for printing)
Blank `id` and `apple_id` cells are filled in. Never change an id that is already printed.
To use your own recording, save it as docs/audio/<id>.m4a or .mp3.
"""
import csv, html, json, re, subprocess, sys, unicodedata
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import Request, urlopen
import segno

ROOT = Path(__file__).resolve().parent
CSV, DOCS = ROOT / 'songList.csv', ROOT / 'docs'
FIELDS = ['id', 'name', 'interpret', 'year', 'apple_id']
CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
COLS, ROWS = 3, 4


def apple(kind, **params):
    with urlopen(f'https://itunes.apple.com/{kind}?' + urlencode({'country': 'CZ', **params}), timeout=20) as r:
        return json.load(r)['results']


def plain(s):
    s = unicodedata.normalize('NFKD', s).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', ' ', s).strip()


def find_track(row):
    try:
        results = apple('search', term=f"{row['name']} {row['interpret']}", entity='song', limit=25)
    except Exception as e:
        return row, None, f'search failed ({e}); run the build again'
    artist = set(plain(row['interpret']).split())
    for want_exact in (True, False):
        for t in results:
            title, name = plain(t['trackName']), plain(row['name'])
            same = title == name if want_exact else title.startswith(name)
            if same and artist & set(plain(t['artistName']).split()) and t.get('previewUrl'):
                return row, t, None
    return row, None, 'not found at Apple'


def reachable(url):
    try:
        with urlopen(Request(url, method='HEAD'), timeout=20) as r:
            return r.status == 200
    except Exception:
        return False


def size(text, big, small, limit):
    return big if len(text) <= limit else max(small, big * limit / len(text))


def text_side(s):
    e = {k: html.escape(v) for k, v in s.items()}
    hue = int(s['year']) // 10 * 47 % 360
    return (f'<div class="card text"><p style="font-size:{size(s["interpret"], 15, 10, 20):.1f}pt">{e["interpret"]}</p>'
            f'<b style="color:hsl({hue} 65% 34%)">{e["year"]}</b>'
            f'<p class="name" style="font-size:{size(s["name"], 16, 10, 20):.1f}pt">{e["name"]}</p><small>{e["id"]}</small></div>')


def qr_side(s):
    svg = segno.make(s['id'], error='m', micro=False).svg_inline(border=4, omitsize=True)
    return f'<div class="card qr" data-id="{s["id"]}">{svg}</div>'


def cards_html(songs):
    pages, blank = [], '<div class="card"></div>'
    for i in range(0, len(songs), COLS * ROWS):
        chunk = songs[i:i + COLS * ROWS]
        pad = COLS * ROWS - len(chunk)
        front = [text_side(s) for s in chunk] + [blank] * pad
        back = [qr_side(s) for s in chunk] + [blank] * pad
        # Flipping on the long edge mirrors left and right, so reverse every row.
        back = [c for r in range(ROWS) for c in reversed(back[r * COLS:(r + 1) * COLS])]
        pages += [f'<main>{"".join(front)}</main>', f'<main>{"".join(back)}</main>']
    return '''<!DOCTYPE html><html lang="cs"><meta charset="utf-8"><title>Karty</title><style>
@page{size:A4 portrait;margin:0}*{box-sizing:border-box;margin:0}
body{font-family:"Avenir Next",Avenir,sans-serif;color:#1b1b1b;-webkit-print-color-adjust:exact}
main{width:210mm;height:297mm;padding:18.5mm 7.5mm;display:grid;grid-template:repeat(4,65mm)/repeat(3,65mm);break-after:page;overflow:hidden}
main:last-child{break-after:auto}
.card{width:65mm;height:65mm;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;position:relative;overflow:hidden}
.text{outline:.2mm solid #aaa;padding:6mm;justify-content:space-between}
.text p{font-weight:600;line-height:1.15;min-height:12mm;display:flex;align-items:center}
.text .name{font-style:italic;font-weight:500}
b{font-size:44pt;line-height:1;font-weight:800}
small{position:absolute;bottom:1.5mm;right:2.5mm;font-size:6pt;color:#888}
.qr svg{width:42mm;height:42mm}
</style>''' + ''.join(pages) + '</html>'


def main():
    with CSV.open(encoding='utf-8-sig', newline='') as f:
        reader = csv.DictReader(f, skipinitialspace=True)
        songs = [{k: (r.get(k) or '').strip() for k in FIELDS} for r in reader]
    songs = [s for s in songs if s['name']]
    out = DOCS / 'songs.json'
    published = json.loads(out.read_text()) if out.exists() else {}

    bad = [s['name'] for s in songs if not re.fullmatch(r'\d{4}', s['year'])]
    if bad:
        sys.exit('These songs need a four-digit year: ' + ', '.join(bad))
    ids = [s['id'] for s in songs if s['id']]
    if len(ids) != len(set(ids)):
        sys.exit('The same id is used twice in songList.csv.')
    last = max([int(m[1]) for i in [*ids, *published] if (m := re.fullmatch(r'song-(\d+)', i))], default=0)
    for s in songs:
        if not s['id']:
            last += 1
            s['id'] = f'song-{last:03}'

    own = {s['id']: f'audio/{p.name}' for s in songs for ext in ('m4a', 'mp3')
           if (p := DOCS / 'audio' / f"{s['id']}.{ext}").exists()}
    problems, tracks = [], {}
    # Apple allows roughly 20 calls a minute, so known ids go in batches and searches run 3 at a time.
    known = [s['apple_id'] for s in songs if s['apple_id'] and s['id'] not in own]
    for i in range(0, len(known), 100):
        tracks.update({str(t['trackId']): t for t in apple('lookup', id=','.join(known[i:i + 100])) if 'trackId' in t})
    with ThreadPoolExecutor(3) as pool:
        for s, t, why in pool.map(find_track, [s for s in songs if not s['apple_id'] and s['id'] not in own]):
            if t:
                s['apple_id'] = str(t['trackId'])
                tracks[s['apple_id']] = t
                print(f"Matched {s['name']} -> {t['artistName']}: {t['trackName']} ({t.get('collectionName')})")
            else:
                problems.append((s, why))

    urls = dict(own)
    for s in songs:
        if s['id'] not in own and s['apple_id']:
            url = tracks.get(s['apple_id'], {}).get('previewUrl')
            if url:
                urls[s['id']] = url
            else:
                problems.append((s, 'Apple no longer has a preview for this apple_id'))
    remote = {k: u for k, u in urls.items() if k not in own}
    with ThreadPoolExecutor(8) as pool:
        for (k, _), ok in zip(remote.items(), pool.map(reachable, remote.values())):
            if not ok:
                problems.append((next(s for s in songs if s['id'] == k), 'the preview did not load'))
                del urls[k]

    with CSV.open('w', encoding='utf-8', newline='') as f:
        w = csv.DictWriter(f, FIELDS, lineterminator='\n')
        w.writeheader()
        w.writerows(songs)
    out.write_text(json.dumps({s['id']: urls[s['id']] for s in songs if s['id'] in urls}, indent=1) + '\n')

    ready = [s for s in songs if s['id'] in urls]
    # Titles and years for playing without printed cards.
    (DOCS / 'cards.json').write_text(json.dumps(
        {s['id']: [s['name'], s['interpret'], int(s['year'])] for s in ready}, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    print(f'{len(ready)} of {len(songs)} songs are ready.')
    if '--cards' in sys.argv[1:]:
        page = ROOT / 'cards.html'
        page.write_text(cards_html(ready), encoding='utf-8')
        subprocess.run([CHROME, '--headless', '--disable-gpu', '--no-pdf-header-footer',
                        f"--print-to-pdf={ROOT / 'cards.pdf'}", page.as_uri()], check=True, capture_output=True, timeout=300)
        print('Cards remade: cards.pdf')
    for s, why in problems:
        print(f"SKIPPED {s['id']} {s['name']}: {why}")


if __name__ == '__main__':
    main()
