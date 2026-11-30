/**
 * The one thing on the summary page that a rendered document cannot be asked
 * about: the wording of the note that says the report is a partial one.
 *
 * Text drawn into a PDF lives in a compressed content stream, and the fonts
 * are embedded as subsets, so its bytes are glyph ids rather than characters
 * (see document.test.js). The sentence is therefore built by a pure function
 * and read here; document.test.js checks it reaches the page as a tagged
 * paragraph.
 */

import { describe, expect, test } from 'vitest'

import { cappedNoteText, siteMapEnvelope } from './summary-page.js'

describe('#cappedNoteText', () => {
  test('says nothing when the whole site is shown', () => {
    expect(cappedNoteText({ capped: [] }, null)).toBeNull()
  })

  test('names the layer, how much is shown and how much exists', () => {
    const note = cappedNoteText(
      { capped: [{ layer: 'habitats', shown: 500, total: 1240 }] },
      null
    )

    expect(note).toContain(
      'This report shows the first 500 of 1240 baseline habitat parcels.'
    )
    // Why, not just what: a reader who finds a parcel missing needs to know
    // the service still holds it.
    expect(note).toContain('its own screens list them all')
  })

  test('accounts for each side separately', () => {
    const note = cappedNoteText(
      { capped: [{ layer: 'habitats', shown: 2, total: 9 }] },
      { capped: [{ layer: 'hedgerows', shown: 2, total: 4 }] }
    )

    expect(note).toContain('2 of 9 baseline habitat parcels')
    expect(note).toContain('2 of 4 post-intervention hedgerows')
  })

  test('still says so when the document cannot supply a total', () => {
    // A layer with geometry rows but no matching document array should not
    // happen — they are written together — but "the first 500 of null" would
    // be a worse answer than dropping the denominator.
    const note = cappedNoteText(
      { capped: [{ layer: 'trees', shown: 500, total: null }] },
      null
    )

    expect(note).toContain(
      'This report shows only the first 500 baseline individual trees.'
    )
  })
})

// BMD-1109: a watercourse may lie outside the red line, and the map is
// clipped to its frame, so the frame has to take the watercourses in.
describe('#siteMapEnvelope', () => {
  const square = (x, y, edge) => ({
    type: 'Polygon',
    coordinates: [
      [
        [x, y],
        [x + edge, y],
        [x + edge, y + edge],
        [x, y + edge],
        [x, y]
      ]
    ]
  })
  const line = (...coordinates) => ({ type: 'LineString', coordinates })
  const site = (redLine, watercourses = []) => ({
    redLine: { geometry: redLine },
    layers: { watercourses: watercourses.map((geometry) => ({ geometry })) }
  })

  test('is the red line where every watercourse is inside it', () => {
    const baseline = site(square(0, 0, 10), [line([2, 2], [8, 8])])

    expect(siteMapEnvelope([baseline, null])).toEqual({
      minX: 0,
      minY: 0,
      maxX: 10,
      maxY: 10
    })
  })

  test('takes in a canal accepted 8 m outside a small site', () => {
    const baseline = site(square(0, 0, 10), [line([18, 2], [18, 8])])

    expect(siteMapEnvelope([baseline]).maxX).toBe(18)
  })

  test('takes in a watercourse outside the red line at either stage', () => {
    const baseline = site(square(0, 0, 10))
    const postIntervention = site(square(0, 0, 10), [line([5, -4], [5, 5])])

    expect(siteMapEnvelope([baseline, postIntervention])).toEqual({
      minX: 0,
      minY: -4,
      maxX: 10,
      maxY: 10
    })
  })

  test('copes with a site that has no red line or no layers', () => {
    expect(
      siteMapEnvelope([{ redLine: null }, site(square(0, 0, 10))])
    ).toEqual({ minX: 0, minY: 0, maxX: 10, maxY: 10 })
  })
})
