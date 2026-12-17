import { pickProp, PROP_KEYS } from './properties.js'

/**
 * A habitat's irreplaceable status, from the BNG Service template's
 * "Irreplaceable Habitat" column (BMD-1083): true for "Yes", and false for
 * "No" or a blank cell. A blank is not taken as "No" for a habitat that can be
 * irreplaceable, or for any tree: the upload check refuses one
 * (irreplaceable-habitat-check.js), so no habitat uploaded since is stored as
 * irreplaceable; one stored before that check can still be.
 *
 * @param {object} props a feature's attributes, as the pipeline reads them
 * @returns {boolean}
 */
export function irreplaceableFromProps(props) {
  const value = pickProp(props, PROP_KEYS.irreplaceable)
  return typeof value === 'string' && value.trim().toLowerCase() === 'yes'
}

/**
 * Whether a habitat's "Irreplaceable Habitat" column says "No", the only value
 * that asserts it is not irreplaceable. False for "Yes", a blank cell or any
 * other value.
 *
 * @param {object} props a feature's attributes, as the pipeline reads them
 * @returns {boolean}
 */
export function markedNotIrreplaceable(props) {
  const value = pickProp(props, PROP_KEYS.irreplaceable)
  return typeof value === 'string' && value.trim().toLowerCase() === 'no'
}

/**
 * `{ irreplaceable }`, for a feature from a table with an Irreplaceable
 * Habitat column: area habitats, vertical area habitats and trees. The format
 * gate refuses a file whose table lacks the column.
 */
export function irreplaceableField(props) {
  return { irreplaceable: irreplaceableFromProps(props) }
}
