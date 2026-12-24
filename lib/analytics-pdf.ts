"use client"
// Renders the screen's values; never recalculates.

import { PDFDocument, PDFString, rgb, StandardFonts, type PDFFont, type PDFPage } from "pdf-lib"
import fontkit from "@pdf-lib/fontkit"

export type PdfKpi = { label: string; value: string; sub?: string }
export type PdfBar = { label: string; value: string; pct: number; note?: string; color?: string }
export type PdfRow = { label: string; value: string }
export type PdfBlock =
  | { kind: "kpis"; items: PdfKpi[] }
  | { kind: "bars"; title?: string; items: PdfBar[] }
  | { kind: "rows"; title?: string; items: PdfRow[] }
export type PdfSection = { title: string; blocks: PdfBlock[] }
export type PdfReport = {
  brandName: string
  dateRange: string
  filters: string
  sections: PdfSection[]
  /** "Made with Instroom" line; null = white-label. */
  footer: { text: string; url: string } | null
}

const GREEN = rgb(0x1f / 255, 0xae / 255, 0x5b / 255)
const DARK_GREEN = rgb(0x0f / 255, 0x6b / 255, 0x3e / 255)
const INK = rgb(0x1e / 255, 0x1e / 255, 0x1e / 255)
const MUTED = rgb(0x71 / 255, 0x71 / 255, 0x7a / 255)
const LINE = rgb(0.9, 0.91, 0.9)
const TRACK = rgb(0.94, 0.95, 0.94)
const TINT = rgb(0.965, 0.98, 0.97)

function hex(color?: string) {
  const m = color?.match(/^#?([0-9a-f]{6})$/i)
  if (!m) return GREEN
  const n = parseInt(m[1], 16)
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}

type Fonts = { body: PDFFont; bold: PDFFont; head: PDFFont }

async function loadFonts(doc: PDFDocument): Promise<Fonts> {
  try {
    doc.registerFontkit(fontkit)
    const bytes = (url: string) => fetch(url).then((r) => {
      if (!r.ok) throw new Error(url)
      return r.arrayBuffer()
    })
    const [body, bold, head] = await Promise.all([
      bytes("/fonts/inter-400.woff"),
      bytes("/fonts/inter-600.woff"),
      bytes("/fonts/manrope-700.woff"),
    ])
    return {
      body: await doc.embedFont(body, { subset: true }),
      bold: await doc.embedFont(bold, { subset: true }),
      head: await doc.embedFont(head, { subset: true }),
    }
  } catch (error) {
    console.warn("[analytics-pdf] brand fonts unavailable, using Helvetica", error)
    return {
      body: await doc.embedFont(StandardFonts.Helvetica),
      bold: await doc.embedFont(StandardFonts.HelveticaBold),
      head: await doc.embedFont(StandardFonts.HelveticaBold),
    }
  }
}

// Characters some fonts lack.
const clean = (s: string) => s.replace(/≤/g, "<=").replace(/≥/g, ">=").replace(/→/g, "->").replace(/[▼▲]/g, "")

export async function buildAnalyticsPdf(report: PdfReport): Promise<Blob> {
  const doc = await PDFDocument.create()
  doc.setTitle(`${report.brandName} campaign report`)
  doc.setProducer("Instroom")
  doc.setCreator("Instroom")
  const fonts = await loadFonts(doc)

  // Letter for US/Canada, A4 elsewhere.
  const letter = /^en-(US|CA)$/i.test(navigator.language)
  const [W, H] = letter ? [612, 792] : [595.28, 841.89]
  const M = 44
  const CW = W - M * 2

  let page: PDFPage = doc.addPage([W, H])
  let y = H - M

  const text = (s: string, x: number, yy: number, size: number, font: PDFFont, color = INK) =>
    page.drawText(clean(s), { x, y: yy, size, font, color })
  const width = (s: string, size: number, font: PDFFont) => font.widthOfTextAtSize(clean(s), size)
  const fit = (s: string, max: number, size: number, font: PDFFont) => {
    let out = clean(s)
    while (out.length > 1 && font.widthOfTextAtSize(out, size) > max) out = out.slice(0, -2) + "…"
    return out
  }
  const ensure = (h: number) => {
    if (y - h >= M + 24) return
    page = doc.addPage([W, H])
    y = H - M
  }

  page.drawRectangle({ x: 0, y: H - 6, width: W, height: 6, color: GREEN })
  if (report.footer) text("Instroom", M, y - 10, 11, fonts.head, DARK_GREEN)
  const tag = "Campaign report"
  text(tag, W - M - width(tag, 9, fonts.body), y - 10, 9, fonts.body, MUTED)
  y -= 42
  text(fit(report.brandName, CW, 24, fonts.head), M, y, 24, fonts.head)
  y -= 20
  const made = new Date().toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" })
  text(`${report.dateRange}  ·  Made ${made}`, M, y, 10, fonts.body, MUTED)
  if (report.filters) {
    y -= 14
    text(fit(`Filters: ${report.filters}`, CW, 9, fonts.body), M, y, 9, fonts.body, MUTED)
  }
  y -= 18
  page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: LINE })
  y -= 22

  /** Moves a short block to the next page rather than splitting it. */
  const keepTogether = (h: number) => {
    if (h < H / 2) ensure(h)
  }
  const wrap = (s: string, max: number, size: number, font: PDFFont, lines: number) => {
    const out: string[] = []
    let line = ""
    for (const word of clean(s).split(" ")) {
      const next = line ? `${line} ${word}` : word
      if (font.widthOfTextAtSize(next, size) <= max) line = next
      else {
        if (line) out.push(line)
        line = word
      }
    }
    if (line) out.push(line)
    if (out.length > lines) out.splice(lines - 1, out.length, fit(out.slice(lines - 1).join(" "), max, size, font))
    return out
  }

  const subTitle = (t: string) => {
    ensure(40)
    text(t, M, y, 10, fonts.bold, INK)
    y -= 16
  }

  for (const section of report.sections) {
    ensure(90)
    text(section.title, M, y, 14, fonts.head, DARK_GREEN)
    y -= 20

    for (const block of section.blocks) {
      if (block.kind === "kpis") {
        const n = block.items.length
        const perRow = n === 5 || n === 6 ? 3 : Math.min(n, 4) || 1
        const gap = 8
        const bw = (CW - gap * (perRow - 1)) / perRow
        const bh = 64
        for (let i = 0; i < block.items.length; i += perRow) {
          ensure(bh + gap)
          block.items.slice(i, i + perRow).forEach((k, j) => {
            const x = M + j * (bw + gap)
            page.drawRectangle({ x, y: y - bh, width: bw, height: bh, color: TINT, borderColor: LINE, borderWidth: 0.6 })
            text(fit(k.label.toUpperCase(), bw - 16, 7, fonts.bold), x + 8, y - 14, 7, fonts.bold, MUTED)
            text(fit(k.value, bw - 16, 17, fonts.head), x + 8, y - 34, 17, fonts.head, INK)
            wrap(k.sub ?? "", bw - 16, 7.5, fonts.body, 2).forEach((line, li) =>
              text(line, x + 8, y - 47 - li * 9, 7.5, fonts.body, MUTED))
          })
          y -= bh + gap
        }
        y -= 8
      } else if (block.kind === "bars") {
        keepTogether(16 + block.items.length * 26)
        if (block.title) subTitle(block.title)
        for (const b of block.items) {
          ensure(30)
          text(fit(b.label, CW * 0.6, 9.5, fonts.body), M, y, 9.5, fonts.body)
          const v = b.value
          text(v, W - M - width(v, 9.5, fonts.bold), y, 9.5, fonts.bold)
          if (b.note) {
            const n = fit(b.note, CW * 0.3, 8, fonts.body)
            text(n, W - M - width(v, 9.5, fonts.bold) - 10 - width(n, 8, fonts.body), y, 8, fonts.body, MUTED)
          }
          y -= 8
          page.drawRectangle({ x: M, y: y - 4, width: CW, height: 4, color: TRACK })
          const pct = Math.max(0, Math.min(100, b.pct))
          if (pct > 0) page.drawRectangle({ x: M, y: y - 4, width: Math.max(2, (CW * pct) / 100), height: 4, color: hex(b.color) })
          y -= 18
        }
        y -= 4
      } else {
        keepTogether(16 + block.items.length * 18)
        if (block.title) subTitle(block.title)
        for (const r of block.items) {
          ensure(18)
          text(fit(r.label, CW * 0.7, 9.5, fonts.body), M, y, 9.5, fonts.body)
          text(r.value, W - M - width(r.value, 9.5, fonts.bold), y, 9.5, fonts.bold)
          y -= 6
          page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: LINE })
          y -= 12
        }
        y -= 6
      }
    }
    y -= 10
  }

  // Footer on every page; the Instroom line links to the site.
  const pages = doc.getPages()
  pages.forEach((p, i) => {
    const label = `${report.brandName} · Page ${i + 1} of ${pages.length}`
    p.drawText(clean(label), { x: M, y: 24, size: 8, font: fonts.body, color: MUTED })
    if (!report.footer) return
    const line = clean(report.footer.text)
    const w = fonts.body.widthOfTextAtSize(line, 8)
    const x = W - M - w
    p.drawText(line, { x, y: 24, size: 8, font: fonts.body, color: MUTED })
    const annot = doc.context.register(
      doc.context.obj({
        Type: "Annot",
        Subtype: "Link",
        Rect: [x, 20, x + w, 34],
        Border: [0, 0, 0],
        A: { Type: "Action", S: "URI", URI: PDFString.of(report.footer.url) },
      })
    )
    p.node.addAnnot(annot)
  })

  const bytes = await doc.save()
  return new Blob([bytes as BlobPart], { type: "application/pdf" })
}
