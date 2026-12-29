import { BaselineLookupError, MAX_YEARS } from 'bng-library/metric'

// The applied difficulty of a target condition at each advance an edit page
// offers, so the page can show it as the user changes Advance without pricing
// the habitat. An advance can lower the band the units are priced on: to Low
// once it covers the time to target, or, for an area creation, to the
// habitat's Enhancement band once it reaches Poor, except for the habitats the
// metric exempts. Rather than restate those rules here, the engine prices the
// condition at every advance and the bands it gives are kept where they
// change, so the page shows what Save would.

/**
 * @typedef {object} DifficultyStep
 * @property {number} fromAdvanceYears the smallest advance this band applies from
 * @property {string} difficulty the applied difficulty band, e.g. Low
 * @property {number} difficultyMultiplier its multiplier
 */

function metricsOrNull(price, advanceYears) {
  try {
    return price(advanceYears)
  } catch (error) {
    if (error instanceof BaselineLookupError) {
      return null
    }
    throw error
  }
}

/**
 * The applied difficulty from no advance to the most the edit page offers,
 * one step where the band changes. Delay never changes it.
 *
 * @param {(advanceYears: number) => { difficulty?: string, difficultyMultiplier?: number }} price
 *   the engine's result for the condition created or enhanced that many years
 *   in advance, throwing BaselineLookupError where the metric refuses it
 * @returns {DifficultyStep[]} empty when the engine gives no difficulty
 */
export function difficultySteps(price) {
  const steps = []
  for (let advanceYears = 0; advanceYears <= MAX_YEARS; advanceYears++) {
    const metrics = metricsOrNull(price, advanceYears)
    const difficulty = metrics?.difficulty
    if (difficulty && difficulty !== steps.at(-1)?.difficulty) {
      steps.push({
        fromAdvanceYears: advanceYears,
        difficulty,
        difficultyMultiplier: metrics.difficultyMultiplier
      })
    }
  }
  return steps
}
