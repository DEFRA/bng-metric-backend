import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

import { describe, expect, test } from 'vitest'

import { IRREPLACEABLE_HABITAT_TYPES } from './irreplaceable-habitats.js'
import { VERTICAL_HABITATS } from './vertical-habitats.js'

// bng-library's copy of the template's list of Irreplaceable Habitat answers,
// one row per habitat type and answer.
const LIST = path.join(
  path.dirname(
    createRequire(import.meta.url).resolve('bng-library/bng-service')
  ),
  'template/reference/Habitats/Habitat Irreplaceable.csv'
)

// A row of the list: a habitat type, quoted when it holds a comma, and an
// answer.
const ROW = /^(?:"((?:[^"]|"")*)"|([^,]*)),(.*)$/

function answersByHabitatType() {
  const [, ...lines] = readFileSync(LIST, 'utf8').split(/\r?\n/).filter(Boolean)
  const answers = new Map()
  for (const line of lines) {
    const [, quoted, plain, answer] = ROW.exec(line)
    const habitatType = quoted?.replaceAll('""', '"') ?? plain
    answers.set(habitatType, [...(answers.get(habitatType) ?? []), answer])
  }
  return answers
}

const TREES = new Set(['Urban tree', 'Rural tree'])

describe('IRREPLACEABLE_HABITAT_TYPES', () => {
  test('names every area habitat the template offers "Yes" for, and no other', () => {
    const offeredYes = [...answersByHabitatType()]
      .filter(([type, answers]) => answers.includes('Yes') && !TREES.has(type))
      .map(([type]) => type)

    expect([...IRREPLACEABLE_HABITAT_TYPES].sort()).toEqual(offeredYes.sort())
  })

  test('names no vertical area habitat, as the template offers none "Yes"', () => {
    const answers = answersByHabitatType()
    for (const { habitatType } of VERTICAL_HABITATS) {
      expect(answers.get(habitatType) ?? [], habitatType).not.toContain('Yes')
      expect(IRREPLACEABLE_HABITAT_TYPES).not.toContain(habitatType)
    }
  })
})
