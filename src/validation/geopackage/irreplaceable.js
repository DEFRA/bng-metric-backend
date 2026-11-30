import { pickProp, PROP_KEYS } from './properties.js'

/**
 * A habitat's irreplaceable status, from the BNG Service template's
 * "Irreplaceable Habitat" column (BMD-1083): true for "Yes", and false for
 * "No" or a blank cell. A blank is not taken as "No" for a habitat that can be
 * irreplaceable: the upload checks refuse one (irreplaceable-habitat-check.js,
 * irreplaceable-tree-check.js), so no habitat uploaded since is stored as
 * irreplaceable; one stored before those checks can still be.
 * Undefined for a file with no such column, as a legacy file has none.
 *
 * @param {object} props a feature's attributes, as the pipeline reads them
 * @returns {boolean | undefined}
 */
export function irreplaceableFromProps(props) {
  const column = PROP_KEYS.irreplaceable.find((key) => key in (props ?? {}))
  if (column === undefined) {
    return undefined
  }
  const value = pickProp(props, PROP_KEYS.irreplaceable)
  return typeof value === 'string' && value.trim().toLowerCase() === 'yes'
}

/**
 * Whether a habitat's "Irreplaceable Habitat" column says "No", the only value
 * that asserts it is not irreplaceable. False for "Yes", a blank cell or any
 * other value. Undefined for a file with no such column, as a legacy file has
 * none.
 *
 * @param {object} props a feature's attributes, as the pipeline reads them
 * @returns {boolean | undefined}
 */
export function markedNotIrreplaceable(props) {
  const column = PROP_KEYS.irreplaceable.find((key) => key in (props ?? {}))
  if (column === undefined) {
    return undefined
  }
  const value = pickProp(props, PROP_KEYS.irreplaceable)
  return typeof value === 'string' && value.trim().toLowerCase() === 'no'
}

/** `{ irreplaceable }` when the file records it, else nothing to spread. */
export function irreplaceableField(props) {
  const irreplaceable = irreplaceableFromProps(props)
  return irreplaceable === undefined ? {} : { irreplaceable }
}
