// Property keys as the pipeline reads them: the BNG Service template's columns
// under the names its mapping carries them by (template-mapping.js). Lookups
// are case-insensitive (see pickProp).
export const PROPOSED_PROP_KEYS = {
  habitatType: ['Proposed Habitat Type'],
  broadHabitat: ['Proposed Broad Habitat Type'],
  hedgerowType: ['Proposed Hedge Type'],
  riverType: ['Proposed River Type'],
  condition: ['Proposed Condition'],
  strategicSignificance: ['Proposed Strategic Significance'],
  watercourseEncroachment: ['Proposed Encroachment into Watercourse'],
  riparianEncroachment: ['Proposed Encroachment into riparian zone'],
  advanceYears: ['Habitat created in advance/years'],
  delayYears: ['Delay in starting habitat creation/years']
}

// The Individual Trees tables name their advance/delay columns differently
// from the other habitat tables, so trees read these instead of
// PROPOSED_PROP_KEYS.advanceYears/delayYears.
export const TREE_ADVANCE_DELAY_KEYS = {
  advanceYears: ['Habitat Created/Enhanced in advance/years'],
  delayYears: ['Delay in starting habitat creation/enhancement in years']
}

export const PROP_KEYS = {
  // A habitat's reference: the template's Habitat Ref, read by this name
  // (template-mapping.js).
  parcelRef: ['Parcel Ref'],
  habitatType: ['Baseline Habitat Type'],
  broadHabitat: ['Baseline Broad Habitat Type'],
  hedgerowType: ['Baseline Hedge Type'],
  riverType: ['Baseline River Type'],
  condition: ['Baseline Condition'],
  strategicSignificance: ['Baseline Strategic Significance'],
  watercourseEncroachment: ['Baseline Encroachment into Watercourse'],
  riparianEncroachment: ['Baseline Encroachment into riparian zone'],
  retentionCategory: ['Retention Category'],
  // Area habitats, vertical area habitats and trees.
  irreplaceable: ['Irreplaceable Habitat'],
  // A vertical area habitat's typed Area, in hectares.
  verticalArea: ['Area'],
  comment: ['Comment'],
  // Watercourses only.
  enhancementType: ['Enhancement Type'],
  // Individual trees. `ref` is the template's Habitat Ref, read by this
  // name; condition, strategic significance and retention reuse the shared
  // keys above.
  treeRef: ['Tree Ref'],
  treeSize: ['Baseline Tree Size'],
  treeType: ['Baseline Tree Type'],
  ruralOrUrbanTree: ['Baseline Rural or Urban Tree'],
  proposedTreeSize: ['Proposed Tree Size'],
  proposedTreeType: ['Proposed Tree Type'],
  proposedRuralOrUrbanTree: ['Proposed Rural or Urban Tree'],
  // Proposed (post-intervention) counterparts of the baseline columns, which
  // the post-intervention save path reads instead (see featureKeysForVariant).
  proposedHabitatType: ['Proposed Habitat Type'],
  proposedBroadHabitat: ['Proposed Broad Habitat Type'],
  proposedHedgerowType: ['Proposed Hedge Type'],
  proposedRiverType: ['Proposed River Type'],
  proposedCondition: ['Proposed Condition'],
  proposedStrategicSignificance: ['Proposed Strategic Significance'],
  proposedWatercourseEncroachment: ['Proposed Encroachment into Watercourse'],
  proposedRiparianEncroachment: ['Proposed Encroachment into riparian zone'],
  // The GeoPackage primary key.
  fid: ['fid']
}

/** Document variants that select which set of attribute columns to read. */
export const EXTRACT_VARIANT = {
  BASELINE: 'baseline',
  POST_INTERVENTION: 'postIntervention'
}

// Logical fields read from a single shared column regardless of variant.
const SHARED_FEATURE_KEYS = ['parcelRef', 'treeRef']

// Logical fields whose source column differs between the baseline and
// post-intervention (proposed) documents, mapped to their [baseline, proposed]
// PROP_KEYS entries.
const VARIANT_FEATURE_KEYS = {
  habitatType: ['habitatType', 'proposedHabitatType'],
  broadHabitat: ['broadHabitat', 'proposedBroadHabitat'],
  hedgerowType: ['hedgerowType', 'proposedHedgerowType'],
  riverType: ['riverType', 'proposedRiverType'],
  condition: ['condition', 'proposedCondition'],
  strategicSignificance: [
    'strategicSignificance',
    'proposedStrategicSignificance'
  ],
  watercourseEncroachment: [
    'watercourseEncroachment',
    'proposedWatercourseEncroachment'
  ],
  riparianEncroachment: [
    'riparianEncroachment',
    'proposedRiparianEncroachment'
  ],
  treeSize: ['treeSize', 'proposedTreeSize'],
  treeType: ['treeType', 'proposedTreeType'],
  ruralOrUrbanTree: ['ruralOrUrbanTree', 'proposedRuralOrUrbanTree']
}

/**
 * Resolve the logical attribute fields whose source column differs between the
 * baseline and post-intervention (proposed) documents. Fields not listed here
 * (parcel ref, retention category, enhancement type) come from a single
 * shared column regardless of variant and are read with PROP_KEYS directly.
 *
 * @param {string} [variant] one of EXTRACT_VARIANT; defaults to baseline
 * @returns {Record<string, string[]>}
 */
export function featureKeysForVariant(variant = EXTRACT_VARIANT.BASELINE) {
  const proposed = variant === EXTRACT_VARIANT.POST_INTERVENTION
  const keys = {}
  for (const field of SHARED_FEATURE_KEYS) {
    keys[field] = PROP_KEYS[field]
  }
  for (const [field, [baselineKey, proposedKey]] of Object.entries(
    VARIANT_FEATURE_KEYS
  )) {
    keys[field] = PROP_KEYS[proposed ? proposedKey : baselineKey]
  }
  return keys
}

/**
 * lowercased key -> original key, per properties bag.
 *
 * The case-insensitive fallback below used to rebuild this index on every call.
 * pickProp runs ~17 times per feature (six named columns plus the shared
 * metadata block) and most of those miss the exact-match pass on a real file,
 * so a large upload rebuilt the index tens of thousands of times — profiling a
 * 40k-parcel extract put pickProp at 50% of all CPU. Building it once per bag
 * costs one Map per feature and took that extract from ~1425ms to ~370ms.
 *
 * Keyed on the properties object itself and holding no strong reference, so an
 * entry lives exactly as long as the feature it belongs to. Safe because
 * nothing in the pipeline mutates a properties bag after parsing — the index
 * describes which keys exist, not their values.
 */
const loweredKeysByProperties = new WeakMap()

function loweredKeys(properties) {
  const cached = loweredKeysByProperties.get(properties)
  if (cached) {
    return cached
  }
  const lowered = new Map(
    Object.keys(properties).map((k) => [k.toLowerCase(), k])
  )
  // Always an object by this point: the exact-match pass above uses `in`,
  // which throws on a primitive, so a non-object bag never reaches here.
  loweredKeysByProperties.set(properties, lowered)
  return lowered
}

export function pickProp(properties, candidates) {
  if (!properties) {
    return null
  }
  for (const key of candidates) {
    if (key in properties && properties[key] != null) {
      return properties[key]
    }
  }
  const lowered = loweredKeys(properties)
  for (const key of candidates) {
    const hit = lowered.get(key.toLowerCase())
    if (hit && properties[hit] != null) {
      return properties[hit]
    }
  }
  return null
}

/**
 * The strategic significance every baseline habitat is stored at. The Metric
 * guide fixes baseline at Low, and the service already prices baseline at 1
 * and shows "Low (1)" whatever the file says, so the stored value says the
 * same rather than repeating a High (or a blank) from the file (BMD-1086). The
 * file's own value stays in the feature's raw `properties`.
 */
export const BASELINE_STRATEGIC_SIGNIFICANCE = 'Low'

const BROAD_TYPE_SEPARATOR = ' - '

/**
 * Build the habitat lookup key used by getDistinctiveness — the full
 * "<broad> - <type>" string the reference table is keyed on. Real
 * QGIS-authored GeoPackages split this across two columns (broad habitat +
 * habitat type), so we read both and concatenate. A habitat-type value that
 * already holds the full name is passed through unchanged so the lookup
 * still works.
 *
 * `keys` selects which columns to read (Baseline* vs Proposed*) so the same
 * lookup works for both the baseline and post-intervention documents; it
 * defaults to the baseline columns.
 *
 * Returns null when neither column carries a usable value.
 *
 * @param {object} properties
 * @param {{ habitatType: string[], broadHabitat: string[] }} [keys]
 */
export function buildHabitatLookupKey(
  properties,
  keys = featureKeysForVariant()
) {
  const habitatType = pickProp(properties, keys.habitatType)
  if (!habitatType || typeof habitatType !== 'string') {
    return null
  }
  if (habitatType.includes(BROAD_TYPE_SEPARATOR)) {
    return habitatType
  }
  const broad = pickProp(properties, keys.broadHabitat)
  if (!broad || typeof broad !== 'string') {
    return habitatType
  }
  return `${broad}${BROAD_TYPE_SEPARATOR}${habitatType}`
}
