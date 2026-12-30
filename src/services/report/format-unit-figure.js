// The one rule for showing a unit figure in the site report (BMD-1269 BR1).
// It is the frontend's `src/server/common/helpers/format-unit-figure.js`,
// copied on purpose for the reason `unit-summary.js` gives: the report has to
// show every figure exactly as the screen does, and the screen as the metric
// does. Change both copies together.
//
// A unit figure carries tiny calculation errors: a 1km hedgerow drawn as
// 1000.00000000009m prices at 0.96500000000008601 units, and a net change
// can come out at -0.034999999999983933. Plain `toFixed(2)` rounds the binary
// value, so 0.965 (held as 0.96499999...) shows as 0.96 where the metric,
// like Excel, shows 0.97.
//
// So the figure is first taken to 8 decimal places, which drops the error and
// leaves the decimal the calculation intended (6 places past the hundredths,
// at any size of figure), and then rounded to 2 decimal places with a 5
// rounding away from zero. `Intl.NumberFormat` rounds the shortest decimal
// form of a number, not its binary expansion, so 0.965 is rounded as 0.965.

const NOISE_DECIMAL_PLACES = 8
const UNIT_DECIMAL_PLACES = 2

const unitFigureFormatter = new Intl.NumberFormat('en-GB', {
  minimumFractionDigits: UNIT_DECIMAL_PLACES,
  maximumFractionDigits: UNIT_DECIMAL_PLACES,
  roundingMode: 'halfExpand',
  // A figure that rounds to nothing is shown as 0.00, never -0.00: a net
  // change of nothing is not a loss.
  signDisplay: 'negative',
  useGrouping: false
})

/**
 * A unit figure to 2 decimal places, as the metric shows it: 0.965 → "0.97",
 * -0.035 → "-0.04", 0.964 → "0.96", -0.004 → "0.00". The caller decides what
 * a missing figure shows; this expects a finite number.
 *
 * @param {number} units
 * @returns {string}
 */
function formatUnitFigure(units) {
  const intended = Number(units.toFixed(NOISE_DECIMAL_PLACES))
  return unitFigureFormatter.format(intended)
}

export { formatUnitFigure }
