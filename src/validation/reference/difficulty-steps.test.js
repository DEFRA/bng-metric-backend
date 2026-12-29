import { describe, expect, test } from 'vitest'
import {
  BaselineLookupError,
  calculateCreatedAreaHabitatPostIntervention,
  MAX_YEARS
} from 'bng-library/metric'

import { difficultySteps } from './difficulty-steps.js'
import {
  getAreaCreationReference,
  getTreeEnhancementReference
} from './area-creation.js'
import { getAreaEnhancementReference } from './area-enhancement.js'
import { getHedgerowCreationReference } from './hedgerow-creation.js'
import { getHedgerowEnhancementReference } from './hedgerow-enhancement.js'
import { getWatercourseCreationReference } from './watercourse-creation.js'
import { getWatercourseEnhancementReference } from './watercourse-enhancement.js'

const MEDIUM = { difficulty: 'Medium', difficultyMultiplier: 0.67 }
const LOW = { difficulty: 'Low', difficultyMultiplier: 1 }

// The band the steps give for an advance: the last one it has reached.
function bandAt(steps, advanceYears) {
  return steps.findLast((step) => step.fromAdvanceYears <= advanceYears)
}

function typeNamed(reference, name) {
  return reference.habitatTypes.find((type) => type.name === name)
}

function conditionOf(type, condition) {
  return type.conditions.find((c) => c.condition === condition)
}

describe('difficultySteps', () => {
  test('keeps a band from the advance it starts at', () => {
    const steps = difficultySteps((advanceYears) =>
      advanceYears >= 4 ? LOW : MEDIUM
    )
    expect(steps).toEqual([
      { fromAdvanceYears: 0, ...MEDIUM },
      { fromAdvanceYears: 4, ...LOW }
    ])
  })

  test('has one step for a band no advance changes', () => {
    expect(difficultySteps(() => LOW)).toEqual([
      { fromAdvanceYears: 0, ...LOW }
    ])
  })

  test('skips an advance the metric refuses', () => {
    const steps = difficultySteps((advanceYears) => {
      if (advanceYears === 0) {
        throw new BaselineLookupError('refused')
      }
      return MEDIUM
    })
    expect(steps).toEqual([{ fromAdvanceYears: 1, ...MEDIUM }])
  })

  test('is empty when the engine gives no difficulty', () => {
    expect(difficultySteps(() => ({}))).toEqual([])
  })

  test('does not hide an error that is not a lookup failure', () => {
    expect(() =>
      difficultySteps(() => {
        throw new TypeError('broken')
      })
    ).toThrow(TypeError)
  })
})

describe('the applied difficulty the edit references give by advance', () => {
  test('Hazel scrub is Medium to create until 5 years in advance, then Low', () => {
    const hazelScrub = typeNamed(getAreaCreationReference(), 'Hazel scrub')
    expect(hazelScrub.difficulty).toBe('Medium')
    expect(conditionOf(hazelScrub, 'Moderate').difficultySteps).toEqual([
      { fromAdvanceYears: 0, ...MEDIUM },
      { fromAdvanceYears: 5, ...LOW }
    ])
  })

  test('matches the engine at every advance for every area creation', () => {
    for (const type of getAreaCreationReference().habitatTypes) {
      const key = `${type.broad} - ${type.name}`
      for (const condition of type.conditions) {
        for (let advance = 0; advance <= MAX_YEARS; advance++) {
          const priced = calculateCreatedAreaHabitatPostIntervention(
            1,
            key,
            condition.condition,
            advance,
            0
          )
          expect(
            bandAt(condition.difficultySteps, advance)?.difficulty,
            `${key} ${condition.condition} at ${advance}`
          ).toBe(priced.difficulty)
        }
      }
    }
  })

  test('an area enhancement drops to Low once the advance covers its time to target', () => {
    const reference = getAreaEnhancementReference({
      broadType: 'Grassland',
      type: 'Modified grassland',
      condition: 'Poor'
    })
    const modified = typeNamed(reference, 'Modified grassland')
    const moderate = conditionOf(modified, 'Moderate')
    expect(bandAt(moderate.difficultySteps, 0).difficulty).toBe(
      modified.difficulty
    )
    expect(bandAt(moderate.difficultySteps, moderate.years).difficulty).toBe(
      'Low'
    )
  })

  test('a tree enhancement carries its steps by baseline condition', () => {
    const [tree] = getTreeEnhancementReference().habitatTypes
    const [target] = tree.enhancements.Poor
    expect(target.difficultySteps[0]).toMatchObject({
      fromAdvanceYears: 0,
      difficulty: tree.difficulty
    })
  })

  test('a created Ditch is Medium until the advance covers its time to target', () => {
    const ditches = typeNamed(getWatercourseCreationReference(), 'Ditches')
    expect(conditionOf(ditches, 'Moderate')).toMatchObject({
      years: 5,
      difficultySteps: [
        { fromAdvanceYears: 0, ...MEDIUM },
        { fromAdvanceYears: 5, ...LOW }
      ]
    })
  })

  test('a watercourse enhancement carries its steps', () => {
    const [canals] = getWatercourseEnhancementReference({
      type: 'Canals',
      condition: 'Poor'
    }).habitatTypes
    expect(canals.conditions[0].difficultySteps).toEqual([
      { fromAdvanceYears: 0, ...LOW }
    ])
  })

  test('hedgerows are Low at every advance', () => {
    const [created] = getHedgerowCreationReference().habitatTypes
    const [enhanced] = getHedgerowEnhancementReference({
      type: 'Native hedgerow',
      condition: 'Poor'
    }).habitatTypes
    for (const condition of [...created.conditions, ...enhanced.conditions]) {
      expect(condition.difficultySteps).toEqual([
        { fromAdvanceYears: 0, ...LOW }
      ])
    }
  })
})
