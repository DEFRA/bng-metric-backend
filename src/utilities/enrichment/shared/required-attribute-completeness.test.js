import { describe, test, expect } from 'vitest'

import { enforceRequiredAttributeCompleteness } from './required-attribute-completeness.js'

const pricedTree = (overrides = {}) => ({
  type: 'Urban tree',
  condition: 'Moderate',
  treeSize: 'Medium',
  sizeSquareMetres: 163,
  units: 0.1304,
  status: 'Complete',
  ...overrides
})

describe('enforceRequiredAttributeCompleteness — individual trees', () => {
  test('leaves a baseline tree with a size class Complete', () => {
    const document = { trees: [pricedTree()] }

    enforceRequiredAttributeCompleteness(document)

    expect(document.trees[0]).toMatchObject({
      units: 0.1304,
      status: 'Complete'
    })
  })

  // BMD-1117: a tree saved without a size class keeps its area but has no
  // units, so a re-derive cannot price it again from that area.
  test('marks a baseline tree with no size class Incomplete, keeping its area', () => {
    const document = { trees: [pricedTree({ treeSize: null })] }

    enforceRequiredAttributeCompleteness(document)

    expect(document.trees[0]).toMatchObject({
      sizeSquareMetres: 163,
      units: null,
      status: 'Incomplete'
    })
  })

  // BMD-1129: a post-intervention tree's size class is its proposed one.
  test('marks a post-intervention tree with no proposed size class Incomplete', () => {
    const document = {
      trees: [
        {
          sizeSquareMetres: 41,
          units: 0.01,
          status: 'Complete',
          proposed: pricedTree({ treeSize: null })
        }
      ]
    }

    enforceRequiredAttributeCompleteness(document, true)

    expect(document.trees[0]).toMatchObject({
      sizeSquareMetres: 41,
      units: null,
      status: 'Incomplete'
    })
  })
})
