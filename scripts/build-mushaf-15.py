#!/usr/bin/env python3
"""
Build public/mushaf/indopak-15.json, the 15-line IndoPak (Qudratullah, hafizi) Mushaf.

Inputs:
  1. The QUL layout "Indopak 15 lines layout (Qudratullah)" as SQLite
     (https://qul.tarteel.ai/resources/mushaf-layout/indopak-15-lines-layout-qudratullah).
     It gives each line as a range of word ids in QUL's indopak-nastaleeq word-by-word script.
  2. public/mushaf/indopak-13.json, which holds that same script's words in order
     (83,668 words), so word id N is the N-th word of the 13-line file.

The script refuses to write anything unless the two agree: same word count, every surah heading
starting at that surah's first word, and every page ending on a complete ayah.

Usage: python3 scripts/build-mushaf-15.py path/to/qudratullah-indopak-15-lines.db
"""
import json
import re
import sqlite3
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'public/mushaf/indopak-13.json'
OUT = ROOT / 'public/mushaf/indopak-15.json'

LETTER = re.compile('[ء-يٱ-ۓۺ-ۼ]')
PARA_END = ''


def is_ayah_end(w: str) -> bool:
    return not LETTER.search(w) and bool(re.search('[۟-]', w))


def main(db_path: str) -> None:
    m13 = json.loads(SRC.read_text(encoding='utf-8'))

    # The script's words in order, and where each surah starts
    words: list[str] = []
    surah_first: dict[int, int] = {}
    for pg in m13['pages']:
        for line in pg['lines']:
            if line[0] == 's':
                surah_first[line[1]] = len(words) + 1
            elif line[0] == 'a':
                words.extend(line[2])

    db = sqlite3.connect(db_path)
    name, n_pages, per_page, font = db.execute(
        'select name, number_of_pages, lines_per_page, font_name from info'
    ).fetchone()
    assert per_page == 15 and font == 'indopak-nastaleeq', (name, per_page, font)
    rows = db.execute(
        'select page_number, line_number, line_type, is_centered, first_word_id, last_word_id, surah_number '
        'from pages order by page_number, line_number'
    ).fetchall()

    # ---- checks: the layout must line up with the word list ----
    ranges = [(r[4], r[5]) for r in rows if r[2] == 'ayah']
    assert ranges[0][0] == 1 and ranges[-1][1] == len(words), 'word count differs'
    assert all(a == b[1] + 1 for (a, _), b in zip(ranges[1:], ranges)), 'gap in word ids'

    pages: list[dict] = []
    surah_page: dict[int, int] = {}
    surah = 0
    word_surah = [0] * (len(words) + 1)  # surah of each word id
    starts = sorted((v, k) for k, v in surah_first.items())
    for first, n in starts:
        word_surah[first:] = [n] * (len(words) + 1 - first)

    for p in range(1, n_pages + 1):
        lines = [r for r in rows if r[0] == p]
        out_lines: list = []
        for r in lines:
            kind = r[2]
            if kind == 'surah_name':
                surah = r[6]
                surah_page.setdefault(surah, p)
                out_lines.append(['s', surah])
            elif kind == 'basmallah':
                out_lines.append(['b'])
            elif kind == 'ayah':
                out_lines.append(['a', 1 if r[3] else 0, words[r[4] - 1 : r[5]]])
            else:
                raise ValueError(f'unknown line type {kind}')
        ayah_lines = [r for r in lines if r[2] == 'ayah']
        assert is_ayah_end(words[ayah_lines[-1][5] - 1]), f'page {p} does not end on an ayah'
        # Surah shown for the page: a heading on the first line, else the surah of the first word
        page_surah = lines[0][6] if lines[0][2] == 'surah_name' else word_surah[ayah_lines[0][4]]
        pages.append({'juz': 0, 'surah': page_surah, 'lines': out_lines})

    for n, first in surah_first.items():
        heading_word = None
        for r_i, r in enumerate(rows):
            if r[2] == 'surah_name' and r[6] == n:
                heading_word = next(x[4] for x in rows[r_i:] if x[2] == 'ayah')
                break
        assert heading_word == first, f'surah {n} heading does not start at its first word'

    # Paras: each ends with the flower after its last ayah
    juz_pages = [1]
    for i, pg in enumerate(pages):
        if i + 1 < len(pages) and any(l[0] == 'a' and any(PARA_END in w for w in l[2]) for l in pg['lines']):
            juz_pages.append(i + 2)
    assert len(juz_pages) == 30, juz_pages
    j = 0
    for i, pg in enumerate(pages):
        while j < 30 and juz_pages[j] <= i + 1:
            j += 1
        pg['juz'] = j

    out = {
        'v': 1,
        'name': name,
        'bismillah': m13['bismillah'],
        'surahs': [{**s, 'page': surah_page[s['n']]} for s in m13['surahs']],
        'juz': [{'n': i + 1, 'page': pg} for i, pg in enumerate(juz_pages)],
        'pages': pages,
    }
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'wrote {OUT.relative_to(ROOT)}: {len(pages)} pages, paras start on {juz_pages}')


if __name__ == '__main__':
    main(sys.argv[1])
