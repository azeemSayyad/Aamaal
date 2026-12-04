import { useQuery } from '@tanstack/react-query'
import { localStore } from './localStore'

/*
 * Two IndoPak Mushaf layouts from the Quranic Universal Library, in the same script and font:
 *   15-line Qudratullah (hafizi, 610 pages): scripts/build-mushaf-15.py
 *   13-line Taj Company (848 pages):         scripts/build-quran.py
 * Served as static files and precached by the service worker, so they work fully offline.
 */

/** ["s", surah] surah header | ["b"] bismillah | ["a", centered, words] ayah line */
export type MushafLine = ['s', number] | ['b'] | ['a', 0 | 1, string[]]

export type MushafPage = { juz: number; surah: number | null; lines: MushafLine[] }

export type Layout = 13 | 15

export type LayoutInfo = {
  lines: number
  /** Printed page number = layout page + offset (the 13-line print has a title page first) */
  pageOffset: number
  label: string
  credit: string
}

export const LAYOUTS: Record<Layout, LayoutInfo & { file: string }> = {
  15: {
    file: '/mushaf/indopak-15.json',
    lines: 15,
    pageOffset: 0,
    label: '15-line IndoPak',
    credit: '15-line IndoPak (Qudratullah)',
  },
  13: {
    file: '/mushaf/indopak-13.json',
    lines: 13,
    pageOffset: 1,
    label: '13-line IndoPak',
    credit: '13-line IndoPak (Taj Company)',
  },
}

/** Lines per page chosen on this device (15 unless changed) */
export const mushafLayout = localStore<Layout>('aamaal.quran.lines', 15)
const validLayout = (l: unknown): Layout => (l === 13 ? 13 : 15)
export const useLayout = () => validLayout(mushafLayout.use())

export type Mushaf = {
  v: number
  /** Which layout this is (added on load) */
  layout: LayoutInfo
  bismillah: string
  surahs: { n: number; ar: string; en: string; ayahs: number; page: number }[]
  juz: { n: number; page: number }[]
  pages: MushafPage[]
}

export const printedPage = (m: Mushaf, layoutPage: number) => layoutPage + m.layout.pageOffset

/** The Mushaf in this device's chosen layout */
export function useMushaf() {
  const layout = useLayout()
  return useQuery({
    queryKey: ['mushaf', 'indopak', layout],
    queryFn: async () => {
      const { file, ...info } = LAYOUTS[layout]
      const res = await fetch(file)
      if (!res.ok) throw new Error(`Couldn't load the Quran (${res.status})`)
      const m = (await res.json()) as Omit<Mushaf, 'layout'>
      return fixParaBoundaries({ ...m, layout: info })
    },
    staleTime: Infinity,
    // Already cached by the service worker; keep it out of the IndexedDB query cache
    meta: { persist: false },
  })
}

/** Para-end flower drawn after the last ayah of each para */
const PARA_END = '\uf650'

/**
 * The file's juz table follows a different division for a few paras (e.g. it starts para 7 at 5:78),
 * but this IndoPak Mushaf marks its own para ends with a flower. Take para starts from those flowers
 * (para 7 وَاِذَا سَمِعُوْا, 11 یَعْتَذِرُوْنَ, 14 رُبَمَا, 20 اَمَّنْ خَلَقَ) and relabel the pages to match.
 */
function fixParaBoundaries(m: Mushaf): Mushaf {
  const starts = [1]
  m.pages.forEach((pg, p) => {
    if (p + 2 <= m.pages.length && pg.lines.some((l) => l[0] === 'a' && l[2].some((w) => w.includes(PARA_END))))
      starts.push(p + 2)
  })
  if (starts.length !== m.juz.length) return m // unexpected data: leave as is
  const juz = m.juz.map((j, i) => ({ ...j, page: starts[i] }))
  let n = 0
  const pages = m.pages.map((pg, p) => {
    while (n < starts.length && starts[n] <= p + 1) n++
    return pg.juz === n ? pg : { ...pg, juz: n }
  })
  return { ...m, juz, pages }
}

/* ------------------------------------------------------------------ */
/* Ruku, ruba/nisf/salasa, sajda and para-start marks                  */
/* ------------------------------------------------------------------ */
/*
 * Nothing here is looked up from an outside table: every mark is read from the Mushaf text itself.
 * In this IndoPak text each ayah ends with a separate token holding the ayah-number glyph, and the
 * print's signs ride on that token:
 *   U+06E0              ruku sign (ع)                    552 ayahs, plus 6 whose number glyph has the ع built in
 *   U+F64C / F64D / F64E ربع · نصف · ثلٰثہ cartouche        30 · 30 · 28
 *   U+F681 … U+F693      ayah number captioned السجدة      the 15 sajda ayahs (22:77 is "عند الشافعی")
 */

/** Margin labels for a line */
export type MarginTag = 'ruku' | 'rub' | 'nisf' | 'thulth' | 'sajda'

/** Per-word flags (bitmask) */
export const WORD_SAJDA = 1
export const WORD_RUKU_END = 2

export type LineMarks = {
  /** First ayah line of a para */
  paraStart?: boolean
  /** First line of a surah's text */
  surahStart?: boolean
  /** Ruku ending on this line: its number within the surah (shown above the ع) and within the para (below) */
  ruku?: { surah: number; para: number }
  tags: MarginTag[]
  /** word index → WORD_* flags */
  words?: Record<number, number>
}

const LETTER = /[\u0621-\u064a\u0671-\u06d3\u06fa-\u06fc]/
/** Ayah-end token: no letters, only the end-of-ayah sign and its number glyph */
const isAyahEnd = (w: string) => !LETTER.test(w) && /[\u06df\uf500-\uf5ff]/.test(w)
/** Ruku sign: the combining mark, or an ayah-number glyph drawn with the ع on top (e.g. 7:206) */
const RUKU_SIGN = /[\u06e0\uf63c\uf683\uf688\uf68a\uf68c\uf68e]/
/** Ayah-number glyphs captioned السجدة in the Mushaf font */
const SAJDA_GLYPH = /[\uf681\uf683-\uf68a\uf68c-\uf68e\uf692\uf693]/
const QUARTER_TAGS: [string, MarginTag][] = [
  ['\uf64c', 'rub'],
  ['\uf64d', 'nisf'],
  ['\uf64e', 'thulth'],
]

/** The ربع/نصف/ثلٰثہ cartouches are drawn as margin labels instead (inline they overlap the next line) */
export const stripQuarterSigns = (w: string) => w.replace(/[\uf64c-\uf64e]/g, '')

/** marks[page - 1][line] for the whole Mushaf */
export function markMushaf(m: Mushaf): LineMarks[][] {
  const out: LineMarks[][] = m.pages.map((p) => p.lines.map(() => ({ tags: [] })))
  const flag = (lm: LineMarks, word: number, f: number) => {
    lm.words ??= {}
    lm.words[word] = (lm.words[word] ?? 0) | f
  }

  // Words of the ayah being read (an ayah can run across lines and pages)
  let ayah: [page: number, line: number, word: number][] = []
  // Rukus counted so far in the current surah and para
  let surahRuku = 0
  let paraRuku = 0
  m.pages.forEach((pg, p) =>
    pg.lines.forEach((line, l) => {
      if (line[0] === 's') {
        ayah = []
        surahRuku = 0
      }
      if (line[0] !== 'a') return
      line[2].forEach((w, i) => {
        ayah.push([p, l, i])
        if (!isAyahEnd(w)) return
        const lm = out[p][l]
        if (SAJDA_GLYPH.test(w)) {
          for (const [ap, al, ai] of ayah) flag(out[ap][al], ai, WORD_SAJDA)
          lm.tags.push('sajda')
        }
        if (RUKU_SIGN.test(w)) {
          flag(lm, i, WORD_RUKU_END)
          lm.tags.push('ruku')
          lm.ruku = { surah: ++surahRuku, para: ++paraRuku }
        }
        if (w.includes(PARA_END)) paraRuku = 0
        for (const [ch, tag] of QUARTER_TAGS) if (w.includes(ch)) lm.tags.push(tag)
        ayah = []
      })
    }),
  )

  // First line of text from (page, line) on, skipping a line that is only the bismillah
  // (Al-Fatihah's ayah 1), so the highlight falls on الحمد rather than the bismillah
  const bismillah = m.bismillah
  const isBismillah = (words: string[]) => words.filter((w) => LETTER.test(w)).join(' ') === bismillah
  const firstTextLine = (page: number, line: number): LineMarks | undefined => {
    for (let p = page; p < m.pages.length; p++) {
      const lines = m.pages[p].lines
      for (let l = p === page ? line : 0; l < lines.length; l++) {
        const x = lines[l]
        if (x[0] === 'a' && !isBismillah(x[2])) return out[p][l]
      }
    }
  }

  for (const j of m.juz) {
    const lm = firstTextLine(j.page - 1, 0)
    if (lm) lm.paraStart = true
  }
  m.pages.forEach((pg, p) =>
    pg.lines.forEach((x, l) => {
      if (x[0] !== 's') return
      const lm = firstTextLine(p, l + 1)
      if (lm) lm.surahStart = true
    }),
  )
  return out
}

/* Last page read, remembered on this device for each layout (13-line keeps its original key) */
const lastPageKey = (layout: Layout) => (layout === 13 ? 'aamaal.quran.page' : `aamaal.quran.page.${layout}`)

export function getLastPage(layout: Layout): number {
  try {
    const n = Number(localStorage.getItem(lastPageKey(layout)))
    return Number.isInteger(n) && n >= 1 ? n : 1
  } catch {
    return 1
  }
}

export function saveLastPage(layout: Layout, page: number) {
  try {
    localStorage.setItem(lastPageKey(layout), String(page))
  } catch {
    /* storage unavailable */
  }
}

/* ------------------------------------------------------------------ */
/* One search across paras, surahs and pages                           */
/* ------------------------------------------------------------------ */

export type GotoResult = { key: string; kind: 'Para' | 'Surah' | 'Page'; title: string; ar?: string; page: number }

/** Lowercase, drop accents/punctuation/spaces: "Al-Fātiĥah" → "alfatihah" */
const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\u0600-\u06ff]/g, '')

/** Consonant skeleton of a normalized Latin name: "yaseen" → "ysn" */
const skeleton = (s: string) => normalize(s).replace(/[aeiou]/g, '')

export function searchMushaf(mushaf: Mushaf, raw: string): GotoResult[] {
  const q = raw.trim()
  if (!q) return []
  const results: GotoResult[] = []
  const num = Number(q.match(/\d+/)?.[0])
  const wants = (kind: string) => !/[a-z]/i.test(q.replace(/\d+/g, '')) || new RegExp(kind, 'i').test(q)

  // Numbers: "3", "para 3", "juz 3", "surah 36", "page 57"
  if (num) {
    const juz = mushaf.juz[num - 1]
    if (juz && (wants('para') || wants('juz')))
      results.push({ key: `p${num}`, kind: 'Para', title: `Para ${num}`, page: juz.page })
    const surah = mushaf.surahs[num - 1]
    if (surah && wants('sur'))
      results.push({ key: `s${num}`, kind: 'Surah', title: `${surah.n}. ${surah.en}`, ar: surah.ar, page: surah.page })
    const layoutPage = num - mushaf.layout.pageOffset
    if (layoutPage >= 1 && layoutPage <= mushaf.pages.length && wants('page'))
      results.push({ key: `g${num}`, kind: 'Page', title: `Page ${num}`, page: layoutPage })
  }

  // Surah names (English or Arabic)
  const nq = normalize(q.replace(/\b(surah|sura|surat)\b/gi, ''))
  // Vowel-free form so common spellings match: "yaseen" ≈ "Ya-Sin", "baqra" ≈ "Al-Baqarah"
  const nqSkel = skeleton(nq)
  if (nq && !/^\d+$/.test(nq)) {
    for (const s of mushaf.surahs) {
      if (
        normalize(s.en).includes(nq) ||
        normalize(s.ar).includes(nq) ||
        (nqSkel.length >= 2 && skeleton(s.en).includes(nqSkel))
      )
        results.push({ key: `s${s.n}`, kind: 'Surah', title: `${s.n}. ${s.en}`, ar: s.ar, page: s.page })
    }
  }

  // De-duplicate (a number can also match a surah name)
  return results.filter((r, i) => results.findIndex((x) => x.key === r.key) === i)
}

/* ------------------------------------------------------------------ */
/* Per-device reading state (localStorage), reactive across components */
/* ------------------------------------------------------------------ */

/** "Stopped here" mark: layout page + line index on that page, one per layout */
export type ReadingMark = { page: number; line: number }
export const readingMarks: Record<Layout, ReturnType<typeof localStore<ReadingMark | null>>> = {
  13: localStore<ReadingMark | null>('aamaal.quran.mark', null),
  15: localStore<ReadingMark | null>('aamaal.quran.mark.15', null),
}

/** Surahs people read often, for one-tap access (editable with the ☆ in the surah list) */
export const DEFAULT_FAVOURITE_SURAHS = [36, 56, 67, 18, 55, 32]
export const favouriteSurahs = localStore<number[]>('aamaal.quran.favs', DEFAULT_FAVOURITE_SURAHS)

export function toggleFavouriteSurah(n: number) {
  const cur = favouriteSurahs.read()
  favouriteSurahs.write(cur.includes(n) ? cur.filter((x) => x !== n) : [...cur, n])
}
