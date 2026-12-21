import { CURRENT_TEMPLATE_VERSION } from 'bng-library/bng-service'
import { describe, expect, it } from 'vitest'

import {
  mutateSerializedBuffer,
  withTempGpkgFile
} from '../../../test/helpers/gpkg.js'
import {
  buildServiceTemplateBuffer,
  populatedBaselineRows
} from '../../../test/helpers/service-template-gpkg.js'
import { templateReadSource } from './service-template/template-tables.js'
import {
  checkHabitatComments,
  cleanComment,
  commentLength,
  MAX_COMMENT_LENGTH
} from './comment-check.js'
import { ERROR_CODES } from './errors.js'
import { readGeoPackage } from './geopackage.js'
import { FEATURE_READ_MODE } from './read-feature-tables.js'
import { runDataQualityChecks } from './index.js'

// Length is the format gate's to check (text-values-gate.js), so a long
// comment passes here.
const LONG_COMMENT = 'a'.repeat(5000)

function feature(comment, extra = {}) {
  return { properties: { Comment: comment, ...extra } }
}

function codesOf(errors) {
  return errors.map((error) => error.code)
}

describe('commentLength', () => {
  it('counts code points after trimming, so an emoji is one character', () => {
    expect(commentLength(`  ${'🌳'.repeat(MAX_COMMENT_LENGTH)}  `)).toBe(
      MAX_COMMENT_LENGTH
    )
    expect(commentLength('a'.repeat(MAX_COMMENT_LENGTH))).toBe(
      MAX_COMMENT_LENGTH
    )
  })

  it('counts a CRLF line break as the one character it is stored as', () => {
    const withBreak = `${'a'.repeat(MAX_COMMENT_LENGTH - 2)}\r\na`
    expect(commentLength(withBreak)).toBe(MAX_COMMENT_LENGTH)
    expect(cleanComment(withBreak)).toHaveLength(MAX_COMMENT_LENGTH)
  })
})

describe('cleanComment', () => {
  it('trims the ends and keeps spaces inside the text', () => {
    expect(cleanComment('  kept  note \n')).toBe('kept  note')
  })

  // A browser newline-normalises a textarea's value to CRLF when it submits
  // the form, so the feature edit route would otherwise store the same text
  // an upload stores with LF line breaks.
  it('stores a CRLF or CR line break as LF', () => {
    expect(cleanComment(' one\r\ntwo\rthree\nfour ')).toBe(
      'one\ntwo\nthree\nfour'
    )
  })

  it('turns a blank comment into null', () => {
    expect(cleanComment(' \t\n ')).toBeNull()
    expect(cleanComment('')).toBeNull()
    expect(cleanComment(null)).toBeNull()
    expect(cleanComment(undefined)).toBeNull()
  })

  it('turns a number into its text and ignores other values', () => {
    expect(cleanComment(12)).toBe('12')
    expect(cleanComment(Buffer.from([0xff]))).toBeNull()
  })
})

describe('checkHabitatComments', () => {
  it('leaves the length of a comment to the format gate', () => {
    const layers = {
      areas: [feature(`  ${LONG_COMMENT}  `)],
      hedgerows: [feature(LONG_COMMENT)]
    }
    expect(checkHabitatComments(layers)).toEqual([])
  })

  it('accepts valid non-ASCII text, and a missing comment column', () => {
    const layers = {
      areas: [feature('Côte-ŷ 草地')],
      watercourses: [{ properties: { 'Habitat Ref': 'R1' } }]
    }
    expect(checkHabitatComments(layers)).toEqual([])
    expect(checkHabitatComments(null)).toEqual([])
  })

  it('ignores a null, empty or whitespace-only comment', () => {
    const layers = {
      areas: [feature(null), feature(''), feature(' \n\t ')],
      hedgerows: [feature('   ')]
    }
    expect(checkHabitatComments(layers)).toEqual([])
  })

  it('collates comments that are not valid UTF-8, on every layer', () => {
    const layers = {
      areas: [feature('H�01', { fid: 1 })],
      hedgerows: [feature(Buffer.from([0xff]), { fid: 3 })],
      trees: [feature('fine', { fid: 4 })]
    }
    const [error] = checkHabitatComments(layers)
    expect(error.code).toBe(ERROR_CODES.COMMENT_INVALID_CHARACTERS)
    expect(error.details.sample).toEqual([
      { layer: 'areas', idx: 0, fid: 1 },
      { layer: 'hedgerows', idx: 0, fid: 3 }
    ])
  })

  it('catches bytes that are not UTF-8 in a real GeoPackage, as the upload reads it', async () => {
    const buffer = mutateSerializedBuffer(
      buildServiceTemplateBuffer({ rows: populatedBaselineRows() }),
      (db) => {
        db.exec(
          `UPDATE "Area Habitats Baseline" SET "Comment" = CAST(X'48FF3031' AS TEXT)`
        )
      }
    )
    await withTempGpkgFile(buffer, (filePath) => {
      const layers = readGeoPackage(
        filePath,
        FEATURE_READ_MODE.properties,
        templateReadSource(CURRENT_TEMPLATE_VERSION, 'baseline')
      )
      expect(codesOf(checkHabitatComments(layers))).toEqual([
        ERROR_CODES.COMMENT_INVALID_CHARACTERS
      ])
    })
  })

  it('is one of the data-quality checks, so it refuses the file', () => {
    const errors = runDataQualityChecks({
      areas: [feature('H�01', { 'Habitat Ref': 'H1', fid: 1 })]
    })
    expect(codesOf(errors)).toContain(ERROR_CODES.COMMENT_INVALID_CHARACTERS)
  })
})
