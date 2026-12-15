// Keys the project document no longer has, which a document stored before
// the service read only the BNG Service template can still carry.
//
// While the legacy Natural England template was still accepted, every
// document, a BNG Service template one included, was written with the legacy
// template's attribute fields, null when the file had no such column. The
// schema no longer declares them, so a stored feature that still has them
// would fail the check every write makes. Each write removes them first, so a
// document heals on its next write; nothing reads them.

const BASELINE_DOCUMENT_KEY = 'baseline'

const FEATURE_LAYERS = Object.freeze([
  'habitats',
  'verticalHabitats',
  'hedgerows',
  'watercourses',
  'trees'
])

/** Retired from every feature, in either document. */
const RETIRED_FEATURE_KEYS = Object.freeze(['count'])

/**
 * Retired from a baseline feature only. A post-intervention feature keeps its
 * own `retentionCategory`, which the schema requires.
 */
const RETIRED_BASELINE_FEATURE_KEYS = Object.freeze([
  'retentionCategory',
  'rawDistinctiveness',
  'siteName',
  'surveyDate',
  'surveyDetails',
  'mappedBy',
  'company',
  'baseMap',
  'location',
  'spatialRiskCategory',
  'habitatCreatedInAdvanceYears',
  'delayInStartingHabitatCreationYears'
])

/** Retired from the red line of either document. */
const RETIRED_RED_LINE_KEYS = Object.freeze(['siteName', 'area'])

function without(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return value
  }
  if (!keys.some((key) => Object.hasOwn(value, key))) {
    return value
  }
  const kept = { ...value }
  for (const key of keys) {
    delete kept[key]
  }
  return kept
}

function retiredFeatureKeys(documentKey) {
  return documentKey === BASELINE_DOCUMENT_KEY
    ? [...RETIRED_FEATURE_KEYS, ...RETIRED_BASELINE_FEATURE_KEYS]
    : RETIRED_FEATURE_KEYS
}

/**
 * A feature without the keys retired from its document. The feature itself
 * is not changed; one with none of them is returned as it is.
 *
 * @param {string} documentKey 'baseline' or 'postIntervention'
 * @param {object} feature
 * @returns {object}
 */
export function featureWithoutRetiredKeys(documentKey, feature) {
  return without(feature, retiredFeatureKeys(documentKey))
}

/**
 * A baseline or post-intervention document without the retired keys on any of
 * its features or its red line. The document itself is not changed.
 *
 * @param {string} documentKey 'baseline' or 'postIntervention'
 * @param {object | null | undefined} document
 * @returns {object | null | undefined}
 */
export function documentWithoutRetiredKeys(documentKey, document) {
  if (!document || typeof document !== 'object') {
    return document
  }
  const cleaned = { ...document }
  for (const layer of FEATURE_LAYERS) {
    if (Array.isArray(document[layer])) {
      cleaned[layer] = document[layer].map((feature) =>
        featureWithoutRetiredKeys(documentKey, feature)
      )
    }
  }
  if (Object.hasOwn(document, 'redLine')) {
    cleaned.redLine = without(document.redLine, RETIRED_RED_LINE_KEYS)
  }
  return cleaned
}

export {
  RETIRED_BASELINE_FEATURE_KEYS,
  RETIRED_FEATURE_KEYS,
  RETIRED_RED_LINE_KEYS
}

/**
 * A stored project with the retired keys dropped from both its documents,
 * as an edit reads it, so what the edit hands back is what it writes.
 *
 * @param {object | null | undefined} project the `project` JSONB
 * @returns {object | null | undefined}
 */
export function projectWithoutRetiredKeys(project) {
  if (!project || typeof project !== 'object') {
    return project
  }
  const cleaned = { ...project }
  for (const documentKey of [BASELINE_DOCUMENT_KEY, 'postIntervention']) {
    if (project[documentKey]) {
      cleaned[documentKey] = documentWithoutRetiredKeys(
        documentKey,
        project[documentKey]
      )
    }
  }
  return cleaned
}
