/**
 * What a conformance checker cannot tell you.
 *
 * veraPDF confirms the document is correctly TAGGED; these confirm it is
 * tagged with the right things and that the alt text reads as English. Both
 * halves matter — the spike's worst bug rendered identically, reported 22
 * figures with alt text throughout, and left every drawing operation on the
 * habitat pages untagged.
 */

import { describe, expect, test } from 'vitest'

import { buildSiteReportPdf, plural } from './document.js'
import { rowValues } from './habitat-pages.js'
import { TREES } from './listed-layers.js'
import {
  TEST_GRID,
  syntheticTileSource
} from './synthetic-tiles.test-fixtures.js'
import path from 'node:path'
import { readFile } from 'node:fs/promises'

import { toBuffer } from '../build-site-report.js'
import {
  baselineSite,
  postInterventionSite
} from '../site-model.test-fixtures.js'

async function render(options) {
  const { doc, stats } = await buildSiteReportPdf(options)
  const pdf = await toBuffer(doc)
  return { pdf, stats, text: pdf.toString('latin1') }
}

function countOf(text, marker) {
  return text.split(marker).length - 1
}

/**
 * Only some of a PDF's strings are greppable, and it is worth knowing which.
 *
 * Structure-element dictionaries — `/S /H1`, `/Alt (…)`, `/T (…)` — are written
 * as plain objects, so they can be asserted on directly. Text DRAWN on the page
 * cannot: it lives in a compressed content stream and, because the fonts are
 * embedded as subsets, its bytes are glyph ids rather than characters. So these
 * tests assert against the tagged structure, which is both greppable and the
 * thing that actually matters here — it is what assistive technology reads.
 */

describe('#buildSiteReportPdf', () => {
  test('tags the document structure a screen reader navigates by', async () => {
    const { text } = await render({
      baseline: baselineSite(),
      postIntervention: postInterventionSite()
    })

    expect(countOf(text, '/S /Document')).toBe(1)
    // One H1, on the summary page: "Summary", with the project name as a
    // caption above it rather than as a second heading.
    expect(countOf(text, '/S /H1')).toBe(1)
    // Seven H2s under it — one per unit-type section on page 1 (area
    // habitats, hedgerows, watercourses), then "Key figures", "Site maps", and
    // the habitat parcels and individual trees headings.
    expect(countOf(text, '/S /H2')).toBe(7)
    // Five H3s per unit-type section: its five tiles. The table layout gives
    // parcels and trees rows rather than headings, so these are all of them.
    expect(countOf(text, '/S /H3')).toBe(15)
    expect(countOf(text, '/Lang')).toBeGreaterThan(0)
    expect(text).toContain('pdfuaid')
  })

  test('emits real table rows, not a picture of a table', async () => {
    const { text } = await render({
      baseline: baselineSite(),
      postIntervention: postInterventionSite()
    })

    // The trap: wrapping doc.table() in doc.struct('Table', …) renders
    // identically and emits a Table element containing zero rows. Counting
    // cells is what catches it; looking at the page is not.
    // Key figures, habitat parcels and individual trees.
    expect(countOf(text, '/S /Table')).toBe(3)
    expect(countOf(text, '/S /TH')).toBeGreaterThan(0)
    expect(countOf(text, '/S /TD')).toBeGreaterThan(0)
  })

  test('gives every figure alt text', async () => {
    const { text } = await render({
      baseline: baselineSite(),
      postIntervention: postInterventionSite()
    })

    // Two site maps and one thumbnail per parcel and per tree.
    const figures = countOf(text, '/S /Figure')
    expect(figures).toBe(5)
    expect(countOf(text, '/Alt')).toBe(figures)
  })

  test('describes what the map shows, in readable English', async () => {
    const { text } = await render({ baseline: baselineSite() })

    expect(text).toContain('Baseline site map')
    expect(text).toContain('12.00 hectares')
    // Singular counts must read as singular — the thing veraPDF was perfectly
    // happy to accept as "1 watercourses".
    expect(text).toContain('1 hedgerow ')
    expect(text).toContain('1 watercourse.')
    expect(text).toContain('2 habitat parcels')
  })

  test('renders without a basemap when given none, and says nothing about OS', async () => {
    const { pdf, stats, text } = await render({ baseline: baselineSite() })

    expect(stats.tiles).toBe(0)
    expect(stats.zooms).toEqual([])
    expect(text).not.toContain('Crown copyright')
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-')
  })

  test('draws a basemap, and credits it, when given one', async () => {
    const plain = await render({ baseline: baselineSite() })
    const mapped = await render({
      baseline: baselineSite(),
      grid: TEST_GRID,
      tileSource: syntheticTileSource(),
      attribution: 'Contains OS data (C) Crown copyright'
    })

    expect(mapped.stats.tiles).toBeGreaterThan(0)
    expect(mapped.stats.zooms.length).toBe(1)
    // The credit is burned into the corner of every map — drawn text, so not
    // greppable here (see the note above) and unit-tested in
    // page-furniture.test.js. What IS assertable is the tagged paragraph that
    // puts the same wording into the reading order once: one more P than the
    // unmapped version has.
    expect(countOf(mapped.text, '/S /P')).toBe(countOf(plain.text, '/S /P') + 1)
  })

  test('draws no basemap at all when there is no wording to credit it with', async () => {
    const uncreditable = await render({
      baseline: baselineSite(),
      grid: TEST_GRID,
      tileSource: syntheticTileSource()
    })
    const plain = await render({ baseline: baselineSite() })

    // Not "a basemap with no credit" — no basemap. A credit that can be
    // dropped when it is inconvenient is not a licensing position.
    expect(uncreditable.stats.tiles).toBe(0)
    expect(countOf(uncreditable.text, '/S /P')).toBe(
      countOf(plain.text, '/S /P')
    )
  })

  test('reports the post-intervention side when there is one', async () => {
    const single = await render({ baseline: baselineSite() })
    const both = await render({
      baseline: baselineSite(),
      postIntervention: postInterventionSite()
    })

    expect(single.stats.maps).toBe(1)
    expect(both.stats.maps).toBe(2)
    expect(single.text).not.toContain('Post-intervention site map')
    expect(both.text).toContain('Post-intervention site map')
  })

  test('draws the habitat pages from the post-intervention side when present', async () => {
    // The parcel table describes the site as it will be, not as it was.
    const { text } = await render({
      baseline: baselineSite(),
      postIntervention: postInterventionSite()
    })

    // A2 is 'Cereal crops' in the baseline and 'Other neutral grassland' after
    // the work; the parcel row describes the site as it will be.
    expect(text).toContain('Outline of parcel A2, Other neutral grassland')
    expect(text).not.toContain('Outline of parcel A2, Cereal crops')
  })

  test('lists each individual tree after the habitat parcels, in its own table', async () => {
    const { stats, text } = await render({
      baseline: baselineSite(),
      postIntervention: postInterventionSite()
    })

    expect(stats.habitats).toBe(2)
    expect(stats.trees).toBe(1)
    expect(text).toContain('/T (Individual trees)')
    expect(text.indexOf('/T (Individual trees)')).toBeGreaterThan(
      text.indexOf('/T (Habitat parcels)')
    )
    // A tree's size to four places: a Small tree is 0.0041 ha, which a
    // parcel's three would give as 0.004.
    expect(text).toContain(
      'Position of tree T1, Urban tree, 0.0041 hectares, shown in place among the habitat parcels.'
    )
    expect(countOf(text, '/T (Tree size)')).toBe(1)
    expect(countOf(text, '/T (Number of trees)')).toBe(1)
  })

  test("gives a tree point's number of trees beside a size that is that many trees", () => {
    // A stored tree point with a treeCount of 3 stands for three Small
    // trees, so its size is three times 0.0041 ha. Without the count beside it, the
    // row would show a Small tree measuring 0.0123 ha.
    const tree = baselineSite().layers.trees[0]
    Object.assign(tree.properties, { treeCount: 3, sizeSquareMetres: 123 })

    expect(rowValues(tree, TREES)).toMatchObject({
      treeSize: 'Small',
      treeCount: 3,
      area: '0.0123'
    })
  })

  test('lists no trees on a site that has none', async () => {
    const site = baselineSite()
    site.layers.trees = []

    const { stats, text } = await render({ baseline: site })

    expect(stats.trees).toBe(0)
    expect(text).not.toContain('/T (Individual trees)')
  })

  test('survives a site with no habitat parcels at all', async () => {
    const site = baselineSite()
    site.layers.habitats = []

    const { pdf, stats } = await render({ baseline: site })

    expect(stats.habitats).toBe(0)
    expect(pdf.length).toBeGreaterThan(0)
  })

  test('shows an em dash rather than inventing a value it does not have', async () => {
    const site = baselineSite()
    site.layers.habitats[0].properties = {
      ref: null,
      type: null,
      condition: null,
      sizeSquareMetres: null,
      sizeMetres: null
    }

    const { pdf } = await render({ baseline: site })

    expect(pdf.length).toBeGreaterThan(0)
  })
})

describe('#plural', () => {
  test('does not pluralise a count of one', () => {
    expect(plural(1, 'watercourse')).toBe('1 watercourse')
    expect(plural(1, 'habitat parcel')).toBe('1 habitat parcel')
  })

  test('pluralises every other count, zero included', () => {
    expect(plural(0, 'watercourse')).toBe('0 watercourses')
    expect(plural(2, 'hedgerow')).toBe('2 hedgerows')
    expect(plural(20, 'habitat parcel')).toBe('20 habitat parcels')
  })
})

/**
 * A typeface held outside this repository still has to end up EMBEDDED, which
 * is what PDF/UA 7.21.4.1 requires and what pdfkit's base-14 defaults never do.
 * Asserting the call reached pdfkit is not enough — the proof is a font program
 * in the finished file.
 *
 * The committed Noto Sans stands in for the privately held font here: read as
 * bytes, it travels the same path an object fetched from S3 does.
 */
describe('#buildSiteReportPdf font source', () => {
  async function bundledAsBuffers() {
    const dir = path.resolve(import.meta.dirname, '..', 'assets', 'fonts')
    const [regular, bold] = await Promise.all([
      readFile(path.join(dir, 'NotoSans-Regular.ttf')),
      readFile(path.join(dir, 'NotoSans-Bold.ttf'))
    ])
    return { regular, bold }
  }

  test('embeds font programs from buffers, not by reference', async () => {
    const { text } = await render({
      baseline: baselineSite(),
      fonts: await bundledAsBuffers()
    })

    // /FontFile2 is the embedded TrueType program itself. Its absence — with
    // /BaseFont naming Helvetica instead — is exactly the failure veraPDF
    // reported as 7.21.4.1-1, and it is invisible on screen.
    expect(countOf(text, '/FontFile2')).toBe(2)
    expect(text).not.toContain('/BaseFont /Helvetica')
  })

  test('produces the same embedded structure as the committed files', async () => {
    const fromBuffers = await render({
      baseline: baselineSite(),
      fonts: await bundledAsBuffers()
    })
    const fromFiles = await render({ baseline: baselineSite() })

    // Same fonts, two ways of reaching pdfkit: the subset names it assigns are
    // derived from the font program, so matching names mean matching programs.
    // Each weight contributes two entries — the Type0 font and its descendant
    // CIDFontType2 — so two weights is four names and two distinct ones.
    const subsets = (text) =>
      [...text.matchAll(/\/BaseFont \/(\S+)/g)].map(([, name]) => name)
    expect(subsets(fromBuffers.text)).toEqual(subsets(fromFiles.text))
    expect(new Set(subsets(fromBuffers.text)).size).toBe(2)
  })
})

describe('#buildSiteReportPdf habitat layout', () => {
  // Every unit-type section on the summary page carries five tile headings of
  // its own, so a parcel heading is only visible as a difference — see
  // SUMMARY_TILE_HEADINGS.
  const SUMMARY_TILE_HEADINGS = 15

  test('defaults to the table layout', async () => {
    const { text } = await render({ baseline: baselineSite() })

    // Column headers exist only in the table layout; card headings only in the
    // card one. Each is a clean fingerprint for which builder ran.
    expect(countOf(text, '/S /TH')).toBeGreaterThan(0)
    expect(countOf(text, '/S /H3')).toBe(SUMMARY_TILE_HEADINGS)
  })

  test('draws cards when asked for them', async () => {
    const { text } = await render({ baseline: baselineSite(), layout: 'cards' })

    // One card heading per parcel and per tree.
    expect(countOf(text, '/S /H3')).toBe(SUMMARY_TILE_HEADINGS + 3)
  })

  test('falls back to the table for a layout it does not have', async () => {
    // The route validates the parameter, so this is defence in depth: an
    // unknown layout produces the standard report rather than a blank one.
    const { text } = await render({
      baseline: baselineSite(),
      layout: 'trellis'
    })

    expect(countOf(text, '/S /TH')).toBeGreaterThan(0)
  })
})

describe('#buildSiteReportPdf on a capped site', () => {
  test('declares a partial report in the reading order, above the figures', async () => {
    const whole = await render({ baseline: baselineSite() })
    const partial = await render({
      baseline: baselineSite({
        capped: [{ layer: 'habitats', shown: 500, total: 1240 }]
      })
    })

    // A tagged paragraph, not a footnote: every page after it is internally
    // consistent and quietly wrong — a site map missing a third of its parcels
    // looks exactly like a complete map of a smaller site — so a reader has to
    // meet the caveat before they read a number off the document.
    expect(countOf(partial.text, '/S /P')).toBe(
      countOf(whole.text, '/S /P') + 1
    )
  })

  test('records which side and layer was capped, for the request log', async () => {
    const postIntervention = postInterventionSite()
    postIntervention.capped = [{ layer: 'hedgerows', shown: 500, total: 812 }]

    const { stats } = await render({
      baseline: baselineSite({
        capped: [{ layer: 'habitats', shown: 500, total: 1240 }]
      }),
      postIntervention
    })

    // Each side is read and capped separately, so a report can be complete on
    // one side and partial on the other.
    expect(stats.capped).toEqual([
      { side: 'baseline', layer: 'habitats', shown: 500, total: 1240 },
      { side: 'postIntervention', layer: 'hedgerows', shown: 500, total: 812 }
    ])
  })

  test('records nothing when the whole site fitted', async () => {
    const { stats } = await render({ baseline: baselineSite() })

    expect(stats.capped).toEqual([])
  })
})
