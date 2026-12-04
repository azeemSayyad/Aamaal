import { Bookmark, ChevronLeft, LayoutList } from 'lucide-react'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { ErrorState, PageLoader } from '../components/ui'
import {
  getLastPage,
  markMushaf,
  printedPage,
  readingMarks,
  saveLastPage,
  stripQuarterSigns,
  useLayout,
  useMushaf,
  WORD_RUKU_END,
  WORD_SAJDA,
  type Layout,
  type LineMarks,
  type MarginTag,
  type Mushaf,
  type MushafLine,
} from '../lib/quran'
import { cn } from '../lib/utils'

/** Pages rendered on each side of the current one (the rest are empty placeholders) */
const RENDER_WINDOW = 2

/** Page to open: ?page=<layout page>, else the "stopped here" mark, else the last page read */
function initialPage(layout: Layout) {
  const fromUrl = Number(new URLSearchParams(location.search).get('page'))
  if (Number.isInteger(fromUrl) && fromUrl >= 1) return fromUrl
  return readingMarks[layout].read()?.page ?? getLastPage(layout)
}

/**
 * IndoPak Mushaf reader (/quran/read), in the 15- or 13-line layout chosen on this device. Pages sit in a right-to-left horizontal
 * scroller with snap points, so swiping turns pages like a printed Mushaf.
 * Tapping a line marks "stopped here"; tapping it again clears the mark.
 * Daily surahs (?daily=1) are read separately: they never move Continue reading or the mark.
 */
export function QuranReaderPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const daily = params.get('daily') === '1'
  const layout = useLayout()
  const readingMark = readingMarks[layout]
  const { data: mushaf, isLoading, error, refetch } = useMushaf()
  const scroller = useRef<HTMLDivElement>(null)
  const [page, setPage] = useState(() => initialPage(layout)) // layout page, 1-based
  const mark = readingMark.use()
  const marks = useMemo(() => (mushaf ? markMushaf(mushaf) : []), [mushaf])

  const total = mushaf?.pages.length ?? 0

  const scrollToPage = useCallback((p: number) => {
    const el = scroller.current?.children[p - 1] as HTMLElement | undefined
    el?.scrollIntoView({ behavior: 'instant', inline: 'center', block: 'nearest' })
  }, [])

  // Open at the initial page once the data is ready
  const opened = useRef(false)
  useLayoutEffect(() => {
    if (!mushaf || opened.current) return
    opened.current = true
    scrollToPage(Math.min(page, mushaf.pages.length))
  }, [mushaf, page, scrollToPage])

  // Track the page in view (RTL scrollLeft is negative in modern browsers, hence abs)
  const onScroll = () => {
    const el = scroller.current
    if (!el || !el.clientWidth) return
    const p = Math.round(Math.abs(el.scrollLeft) / el.clientWidth) + 1
    if (p !== page && p >= 1 && p <= total) setPage(p)
  }

  // Remember the page; keep the URL in sync so a reload opens the same page
  useEffect(() => {
    if (!total) return
    if (!daily) saveLastPage(layout, page)
    setParams(daily ? { page: String(page), daily: '1' } : { page: String(page) }, { replace: true })
  }, [page, total, daily, layout, setParams])

  const toggleMark = useCallback(
    (p: number, line: number) => {
      const cur = readingMark.read()
      readingMark.write(cur?.page === p && cur.line === line ? null : { page: p, line })
    },
    [readingMark],
  )

  if (error) return <ErrorState error={error} onRetry={() => refetch()} />
  if (isLoading || !mushaf) return <PageLoader />

  const current = mushaf.pages[Math.min(page, total) - 1]
  const surah = current?.surah ? mushaf.surahs[current.surah - 1] : undefined

  return (
    <div className="flex h-dvh flex-col bg-stone-100">
      {/* Top bar */}
      <header className="pt-safe flex h-12 shrink-0 items-center gap-1 bg-emerald-900 px-1 text-white">
        <button
          aria-label="Back to Quran menu"
          onClick={() => navigate('/quran')}
          className="grid h-10 w-10 place-items-center rounded-full active:bg-white/10"
        >
          <ChevronLeft className="h-6 w-6" />
        </button>
        <button onClick={() => navigate('/quran')} className="min-w-0 flex-1 text-left">
          <div className="truncate text-sm leading-tight font-semibold">{surah ? `${surah.n}. ${surah.en}` : 'Quran'}</div>
          <div className="text-[11px] text-emerald-200">
            Para {current?.juz} · Page {printedPage(mushaf, page)}
          </div>
        </button>
        <button
          aria-label="Quran menu"
          onClick={() => navigate('/quran')}
          className="grid h-10 w-10 place-items-center rounded-full active:bg-white/10"
        >
          <LayoutList className="h-5 w-5" />
        </button>
      </header>

      {/* Pages: right-to-left, one per screen, snap to each page */}
      <div
        ref={scroller}
        dir="rtl"
        onScroll={onScroll}
        className="no-scrollbar flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden"
      >
        {mushaf.pages.map((_, i) => (
          <div key={i} className="flex h-full w-full shrink-0 snap-center items-center justify-center p-1">
            {Math.abs(i + 1 - page) <= RENDER_WINDOW && (
              <Page
                mushaf={mushaf}
                pageNo={i + 1}
                marks={marks[i]}
                markedLine={!daily && mark?.page === i + 1 ? mark.line : null}
                onToggleMark={daily ? undefined : toggleMark}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* One Mushaf page                                                     */
/* ------------------------------------------------------------------ */

const Page = memo(function Page({
  mushaf,
  pageNo,
  marks,
  markedLine,
  onToggleMark,
}: {
  mushaf: Mushaf
  pageNo: number
  /** Ruku, ruba/nisf/salasa, sajda and para-start marks for each line */
  marks: LineMarks[]
  markedLine: number | null
  /** Omitted in daily-surah mode (no marking) */
  onToggleMark?: (page: number, line: number) => void
}) {
  const page = mushaf.pages[pageNo - 1]
  const surah = page.surah ? mushaf.surahs[page.surah - 1] : undefined
  // Short pages (Al-Fatihah, start of Al-Baqarah) are centred vertically like the print
  const lines = mushaf.layout.lines
  const short = page.lines.length < lines && pageNo <= 2

  return (
    <article
      dir="rtl"
      aria-label={`Page ${printedPage(mushaf, pageNo)}`}
      className="@container flex h-full w-full max-w-[min(100%,calc((100dvh-4rem)/1.5))] flex-col rounded-sm bg-[#fffdf4] p-[1.4cqw] pl-[5.4cqw] text-stone-900 shadow-md"
    >
      {/* Running header: para (right) · surah (left) */}
      <div className="flex shrink-0 items-center justify-between px-[1cqw] pb-[0.8cqw] text-[3.4cqw] font-medium text-emerald-900">
        <span>پارہ {page.juz}</span>
        <span>{surah && `${urduNum(surah.n)} · ${surah.ar}`}</span>
      </div>

      {/* Framed text area */}
      <div className="flex min-h-0 flex-1 flex-col border-[0.6cqw] border-double border-emerald-800/70 p-[0.4cqw]">
        <div
          className={cn(
            'grid min-h-0 flex-1 border border-emerald-800/30',
            short && 'content-center',
          )}
          style={short ? undefined : { gridTemplateRows: `repeat(${lines}, minmax(0, 1fr))` }}
        >
          {page.lines.map((line, i) => (
            <Line
              key={i}
              line={line}
              mushaf={mushaf}
              short={short}
              marks={marks[i]}
              marked={markedLine === i}
              onToggleMark={onToggleMark && line[0] === 'a' ? () => onToggleMark(pageNo, i) : undefined}
            />
          ))}
        </div>
      </div>

      {/* Page number */}
      <div className="shrink-0 pt-[0.8cqw] text-center text-[3cqw] font-medium text-stone-500" dir="ltr">
        {printedPage(mushaf, pageNo)}
      </div>
    </article>
  )
})

/**
 * A single line. Ayah lines are justified edge to edge (word spacing stretches like the print);
 * if a line is too long for the screen it is shrunk evenly (not squeezed) instead of wrapping.
 */
/** How much taller than wide ayah letters are drawn (rows have spare height, lines are full width) */
const TALLER = 1.15

function Line({
  line,
  mushaf,
  short,
  marks,
  marked,
  onToggleMark,
}: {
  line: MushafLine
  mushaf: Mushaf
  short: boolean
  marks: LineMarks
  marked: boolean
  onToggleMark?: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)

  // Sized directly on the element (not React state) so each measurement starts from the unscaled line
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const fit = () => {
      const inner = el.firstElementChild as HTMLElement | null
      if (!inner) return
      inner.style.width = ''
      inner.style.transform = ''
      const avail = inner.clientWidth
      const natural = inner.scrollWidth
      if (!avail) return
      // Too long: lay the line out at its natural width, then scale it down to fit, anchored at the right
      const sx = Math.min(1, avail / natural)
      if (sx < 1) inner.style.width = `${natural}px`
      // Lines are limited by width, not height: use some of the spare height by drawing letters taller
      const room = (el.clientHeight * 0.92) / inner.offsetHeight
      const sy = Math.max(sx, Math.min(sx * TALLER, room))
      if (sx < 1 || sy > 1) inner.style.transform = `scale(${sx}, ${sy})`
    }
    fit()
    void document.fonts?.ready.then(fit)
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [line])

  const rowCls = cn(
    'relative flex min-w-0 items-center border-b border-emerald-800/15 px-[0.5cqw] last:border-b-0',
    short && 'py-[1.4cqw]',
  )

  if (line[0] === 's') {
    const s = mushaf.surahs[line[1] - 1]
    return (
      <div className={rowCls}>
        <div className="mx-auto flex w-[78%] items-center justify-center rounded-full border border-emerald-800/50 bg-emerald-50 py-[0.4cqw] font-quran text-[5.4cqw] leading-[1.5] text-emerald-900">
          سُوْرَۃُ {s.ar}
        </div>
      </div>
    )
  }

  const words = line[0] === 'b' ? mushaf.bismillah.split(' ') : line[2]
  const centered = line[0] === 'b' || line[1] === 1

  return (
    <div
      ref={ref}
      onClick={onToggleMark}
      aria-pressed={onToggleMark ? marked : undefined}
      className={cn(
        rowCls,
        onToggleMark && 'cursor-pointer',
        marked ? 'bg-amber-100/70' : (marks.paraStart || marks.surahStart) && 'bg-emerald-200/70',
      )}
    >
      <div
        className={cn(
          'flex w-full shrink-0 origin-right items-center font-quran leading-[1.5] whitespace-nowrap',
          // 15-line pages carry more words per line, so their text is a little smaller
          mushaf.layout.lines === 15 ? 'text-[6.8cqw]' : 'text-[8cqw]',
          centered ? 'justify-center gap-[1cqw]' : 'justify-between gap-[0.9cqw]',
        )}
      >
        {words.map((w, i) => {
          const f = marks.words?.[i] ?? 0
          return (
            <span
              key={i}
              className={cn(
                f & WORD_SAJDA && 'bg-rose-100 text-rose-950',
                f & WORD_RUKU_END && 'text-emerald-700',
              )}
            >
              {stripQuarterSigns(w)}
            </span>
          )
        })}
      </div>
      {marks.tags.length > 0 && <MarginTags tags={marks.tags} ruku={marks.ruku} />}
      {/* "Stopped here" ribbon at the start (right edge) of the marked line */}
      {marked && (
        <Bookmark
          aria-label="Stopped here"
          className="absolute top-0 right-[-0.4cqw] h-[4.2cqw] w-[4.2cqw] fill-amber-500 text-amber-600"
        />
      )}
    </div>
  )
}

const TAG_LABEL: Record<MarginTag, { text: string; cls: string }> = {
  ruku: { text: 'ع', cls: 'text-emerald-700' },
  rub: { text: 'ربع', cls: 'text-amber-700' },
  nisf: { text: 'نصف', cls: 'text-amber-700' },
  thulth: { text: 'ثلٰثہ', cls: 'text-amber-700 text-[2.1cqw]' },
  sajda: { text: 'سجدہ', cls: 'text-rose-700 text-[2.1cqw]' },
}

/** Urdu (extended Arabic-Indic) digits, as printed in IndoPak Mushafs */
const urduNum = (n: number) => String(n).replace(/\d/g, (d) => String.fromCharCode(0x06f0 + Number(d)))

/**
 * Labels in the page's left margin, beside the line where the ayah ends (like the printed Mushaf).
 * Ruku: number within the surah above the ع, number within the para below it.
 */
function MarginTags({ tags, ruku }: { tags: MarginTag[]; ruku?: LineMarks['ruku'] }) {
  return (
    <div
      aria-label={tags
        .map((t) => (t === 'ruku' && ruku ? `ruku ${ruku.surah} of surah, ${ruku.para} of para` : t))
        .join(', ')}
      className="pointer-events-none absolute top-1/2 right-[calc(100%+1cqw+2px)] flex w-[4.2cqw] -translate-y-1/2 flex-col items-center gap-[0.4cqw] text-[2.5cqw] leading-none font-bold"
    >
      {tags.map((t) =>
        t === 'ruku' && ruku ? (
          <span key={t} className="flex flex-col items-center gap-[0.3cqw] text-emerald-700">
            <span className="text-[2.7cqw]">{urduNum(ruku.surah)}</span>
            <span className="rounded-[0.6cqw] bg-emerald-700 px-[0.6cqw] py-[0.3cqw] text-white">ع</span>
            <span className="text-[2.7cqw]">{urduNum(ruku.para)}</span>
          </span>
        ) : (
          <span key={t} className={TAG_LABEL[t].cls}>
            {TAG_LABEL[t].text}
          </span>
        ),
      )}
    </div>
  )
}
