// The hedgerow trading-rules Met / Not-met statuses, derived on read.
//
// Same arrangement as the area-habitat and watercourse statuses: a pure
// function of figures the document already carries, so they are not persisted.
// The band rules and the aggregate use the library primitives, so a consumer
// cannot read one band on its own and report a site compliant that another
// band fails.
//
// Hedgerows trade three bands — Medium, Low and Very Low — and the figures
// cascade: availability carries down from Medium to Low, and from Low to Very
// Low, only while it is positive.

import {
  TRADING_RULE_NOT_MET,
  combineTradingRuleStatuses,
  tradingRuleStatus
} from 'bng-library/metric'

import { noTradingRuleVerdict } from './trading-rule-verdict.js'

const DEFICIT_THRESHOLD = 0

/** Every band underived, and no verdict to give. */
function noHedgerowVerdict() {
  return { ...noTradingRuleVerdict(), veryLow: null }
}

/**
 * Whether the baseline has a hedgerow, of any band. A stored document lists
 * them; a report site model only has a count.
 *
 * @param {object | null | undefined} baselineDocument
 * @returns {boolean}
 */
function hasBaselineHedgerows(baselineDocument) {
  if (Array.isArray(baselineDocument?.hedgerows)) {
    return baselineDocument.hedgerows.length > 0
  }
  return (baselineDocument?.documentCounts?.hedgerows ?? 0) > 0
}

/**
 * @param {number | null | undefined} figure
 * @returns {string} Met unless the figure is in deficit
 */
function statusOf(figure) {
  return tradingRuleStatus((figure ?? 0) >= DEFICIT_THRESHOLD)
}

/**
 * Both files uploaded, the baseline with a hedgerow, and the figures
 * calculated.
 *
 *  - Medium is Not met when the Medium net unit change is below zero.
 *  - Low is Not met when Low cumulative availability is below zero.
 *  - Very Low is Not met when Very Low cumulative availability is below zero.
 *  - Overall is Not met when any band is.
 *
 * Every band is derived, whichever side its hedgerows are on (BMD-1242 AC1,
 * which supersedes the band-by-band presence conditions of BMD-1003 AC1 to
 * AC3). A band with no hedgerow on either side cannot be in deficit, so it
 * reads Met; the trading summary lists a band only where it has a hedgerow.
 *
 * @param {object} figures `tradingRules.hedgerows`
 * @returns {{ medium: string, low: string, veryLow: string, overall: string }}
 */
function statusesFromFigures(figures) {
  const medium = statusOf(figures?.medium?.netUnitChange)
  const low = statusOf(figures?.low?.cumulativeAvailability)
  const veryLow = statusOf(figures?.veryLow?.cumulativeAvailability)

  return {
    medium,
    low,
    veryLow,
    overall: combineTradingRuleStatuses([medium, low, veryLow])
  }
}

/**
 * The statuses for a project's hedgerows.
 *
 *  - **No post-intervention document, and the baseline has a hedgerow.**
 *    Overall is Not met: nothing has been delivered to trade against. No band
 *    is derived, each band rule needing both files.
 *  - **No hedgerows on the baseline.** Trading rules do not apply, whether or
 *    not the post-intervention file adds any, so every status is null.
 *  - **A post-intervention document with trading-rules figures.** The band
 *    rules decide.
 *  - **A post-intervention document without them.** Every status is null:
 *    unknown, which is not the same as failed.
 *
 * @param {object | null | undefined} postInterventionDocument
 * @param {object | null | undefined} [baselineDocument]
 * @returns {{ medium: string|null, low: string|null, veryLow: string|null, overall: string|null }}
 */
export function hedgerowTradingRuleStatuses(
  postInterventionDocument,
  baselineDocument
) {
  if (!hasBaselineHedgerows(baselineDocument)) {
    return noHedgerowVerdict()
  }

  if (!postInterventionDocument) {
    return { ...noHedgerowVerdict(), overall: TRADING_RULE_NOT_MET }
  }

  const figures = postInterventionDocument.tradingRules?.hedgerows
  if (!figures) {
    return noHedgerowVerdict()
  }

  return statusesFromFigures(figures)
}
