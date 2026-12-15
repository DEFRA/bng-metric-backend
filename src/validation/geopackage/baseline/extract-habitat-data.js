import { randomUUID } from 'node:crypto'

import { normaliseEncroachmentLabel } from 'bng-library/metric'

import {
  BASELINE_STRATEGIC_SIGNIFICANCE,
  EXTRACT_VARIANT,
  PROP_KEYS,
  featureKeysForVariant,
  pickProp
} from '../properties.js'
import { importedComment } from '../comment-check.js'
import { cleanHabitatRef } from '../habitat-ref-check.js'
import {
  areaStatus,
  hedgerowStatus,
  watercourseStatus
} from '../../../services/baseline/calculate-baseline-statuses.js'
import {
  INDIVIDUAL_TREES_BROAD_HABITAT,
  treeHabitatTypeFromRuralUrban
} from '../tree-constants.js'
import { treeAreaFields } from '../tree-sizes.js'
import {
  splitFeatures,
  embedBaselineHabitatSizes,
  buildExtractResult,
  verticalAreaFields
} from '../extract-shared.js'
import { stripConditionPrefix } from '../../../utilities/enrichment/shared/condition.js'
import { irreplaceableField } from '../irreplaceable.js'
import { featureUuidField } from '../service-template/template-ids.js'

function buildHabitat(feature, keys, readStrategicSignificance) {
  const featureId = feature.featureId ?? randomUUID()
  const props = feature.properties ?? {}
  const habitatType = pickProp(props, keys.habitatType)
  const ref = cleanHabitatRef(pickProp(props, keys.parcelRef))

  // NOTE: distinctiveness and distinctivenessScore are not included here because
  // they are calculated separately by the metric engine.
  // NOTE2: area is set from the measured habitatSizes (sizeSquareMetres) in
  // extractHabitatData.

  const document = {
    featureId,
    ...featureUuidField(props),
    ref,
    type: habitatType,
    broadType: pickProp(props, keys.broadHabitat),
    condition: stripConditionPrefix(pickProp(props, keys.condition)),
    strategicSignificance: readStrategicSignificance(props),
    ...irreplaceableField(props),
    comment: importedComment(props),
    properties: props
  }
  document.status = areaStatus(document)
  const geometryRow = {
    featureId,
    ref,
    geometry: feature.nativeGeometry,
    geometryJson: feature.geometryJson,
    srid: feature.nativeSrid
  }
  return { document, geometryRow }
}

/**
 * A vertical area habitat: a green wall or an intertidal hard structure, drawn
 * as a line along its base. It is an area habitat in every respect but its
 * size, which is the Area the surveyor typed in, in hectares, stored in square
 * metres.
 */
function buildVerticalHabitat(feature, keys, readStrategicSignificance) {
  const built = buildHabitat(feature, keys, readStrategicSignificance)
  Object.assign(built.document, verticalAreaFields(feature.properties))
  return built
}

function buildTree(feature, keys, readStrategicSignificance) {
  const featureId = feature.featureId ?? randomUUID()
  const props = feature.properties ?? {}
  const ref = pickProp(props, keys.treeRef)
  const treeSize = pickProp(props, keys.treeSize)
  const ruralOrUrban = pickProp(props, keys.ruralOrUrbanTree)

  const document = {
    featureId,
    ...featureUuidField(props),
    ref,
    // Trees are treated as an area habitat: broad "Individual trees" with an
    // urban/rural habitat type that the engine reference data is keyed on.
    type: treeHabitatTypeFromRuralUrban(ruralOrUrban),
    broadType: INDIVIDUAL_TREES_BROAD_HABITAT,
    treeSize,
    treeSpecies: pickProp(props, keys.treeType),
    ruralOrUrban,
    condition: stripConditionPrefix(pickProp(props, keys.condition)),
    strategicSignificance: readStrategicSignificance(props),
    ...irreplaceableField(props),
    comment: importedComment(props),
    properties: props
  }
  const { sizeSquareMetres, area } = treeAreaFields(treeSize)
  document.sizeSquareMetres = sizeSquareMetres
  document.area = area
  document.status = areaStatus(document)

  const geometryRow = {
    featureId,
    ref,
    geometry: feature.nativeGeometry,
    geometryJson: feature.geometryJson,
    srid: feature.nativeSrid
  }
  return { document, geometryRow }
}

function buildLinearFeature(
  feature,
  keys,
  readStrategicSignificance,
  typeKey,
  statusForDocument,
  extraFields = {}
) {
  const featureId = feature.featureId ?? randomUUID()
  const props = feature.properties ?? {}
  const ref = cleanHabitatRef(pickProp(props, keys.parcelRef))

  const document = {
    featureId,
    ...featureUuidField(props),
    ref,
    type: pickProp(props, typeKey),
    condition: stripConditionPrefix(pickProp(props, keys.condition)),
    strategicSignificance: readStrategicSignificance(props),
    ...extraFields,
    comment: importedComment(props),
    properties: props
  }
  document.status = statusForDocument(document)
  const geometryRow = {
    featureId,
    ref,
    geometry: feature.nativeGeometry,
    geometryJson: feature.geometryJson,
    srid: feature.nativeSrid
  }
  return { document, geometryRow }
}

function buildHedgerow(feature, keys, readStrategicSignificance) {
  return buildLinearFeature(
    feature,
    keys,
    readStrategicSignificance,
    keys.hedgerowType,
    hedgerowStatus
  )
}

/** An encroachment as the engine reads it, or the value as it is. */
function encroachment(value) {
  return typeof value === 'string' ? normaliseEncroachmentLabel(value) : value
}

function buildWatercourse(feature, keys, readStrategicSignificance) {
  const props = feature.properties ?? {}
  return buildLinearFeature(
    feature,
    keys,
    readStrategicSignificance,
    keys.riverType,
    watercourseStatus,
    {
      riparianEncroachment: encroachment(
        pickProp(props, keys.riparianEncroachment)
      ),
      watercourseEncroachment: encroachment(
        pickProp(props, keys.watercourseEncroachment)
      ),
      enhancementType: pickProp(props, PROP_KEYS.enhancementType)
    }
  )
}

/**
 * How this document reads a feature's strategic significance. Baseline is
 * stored as Low whatever the file says (BMD-1086), since the metric fixes it
 * there; the file's value stays in `properties`. The post-intervention variant
 * reads its Proposed column, which enrichment validates.
 *
 * @param {string | undefined} variant one of EXTRACT_VARIANT; defaults to baseline
 * @param {Record<string, string[]>} keys from featureKeysForVariant
 * @returns {(props: object) => unknown}
 */
function strategicSignificanceReader(variant, keys) {
  if (variant === EXTRACT_VARIANT.POST_INTERVENTION) {
    return (props) => pickProp(props, keys.strategicSignificance)
  }
  return () => BASELINE_STRATEGIC_SIGNIFICANCE
}

function buildRedLine(features) {
  const feature = features?.[0]
  if (!feature) {
    return { document: null, geometryRow: null }
  }
  const featureId = feature.featureId ?? randomUUID()
  return {
    document: {
      featureId,
      properties: feature.properties ?? {}
    },
    geometryRow: {
      featureId,
      geometry: feature.nativeGeometry,
      geometryJson: feature.geometryJson,
      srid: feature.nativeSrid
    }
  }
}

/**
 * Shape an already-parsed `layers` object (from readGeoPackage) into
 * (a) the JSONB document persisted onto bng.projects.project.baseline (attribute
 * data only, no geometry), and (b) the parallel geometry rows for the four
 * bng.baseline_* PostGIS tables.
 *
 * Each feature carries a UUID `featureId` that appears in both halves; it is
 * the join key between the JSONB document and the geometry tables. It is
 * stamped upstream by assign-feature-ids.js, which reuses the id already stored
 * for a matching `ref` so a re-upload does not re-key the whole site.
 *
 * @param {object} layers
 * @param {object[]} layers.redline
 * @param {object[]} layers.areas
 * @param {object[]} layers.hedgerows
 * @param {object[]} layers.watercourses
 * @param {object[]} [layers.verticalHabitats]
 * @param {object} [meta]
 * @param {string} [meta.uploadId]
 * @param {string} [meta.filename]
 * @param {number} [meta.fileSize]
 * @param {string} [meta.importedAt] ISO timestamp; defaults to now
 * @param {object} [meta.habitatSizes] pre-calculated habitat sizes from calculateHabitatSizes
 * @returns {{
 *   document: object,
 *   geometries: {
 *     redLine: object|null,
 *     habitats: object[],
 *     hedgerows: object[],
 *     watercourses: object[],
 *     trees: object[],
 *     verticalHabitats: object[]
 *   }
 * }}
 */
export function extractHabitatData(layers, meta = {}) {
  // `meta.variant` selects which attribute columns to read: the baseline
  // document reads the Baseline* columns, the post-intervention document reads
  // the Proposed* columns. Shared columns (ref, comment) are read the same way
  // for both.
  const keys = featureKeysForVariant(meta.variant)
  const readStrategicSignificance = strategicSignificanceReader(
    meta.variant,
    keys
  )
  const redLine = buildRedLine(layers.redline)
  const habitats = splitFeatures(
    layers.areas ?? [],
    buildHabitat,
    keys,
    readStrategicSignificance
  )
  const hedgerows = splitFeatures(
    layers.hedgerows ?? [],
    buildHedgerow,
    keys,
    readStrategicSignificance
  )
  const watercourses = splitFeatures(
    layers.watercourses ?? [],
    buildWatercourse,
    keys,
    readStrategicSignificance
  )
  const trees = splitFeatures(
    layers.trees ?? [],
    buildTree,
    keys,
    readStrategicSignificance
  )
  const verticalHabitats = splitFeatures(
    layers.verticalHabitats ?? [],
    buildVerticalHabitat,
    keys,
    readStrategicSignificance
  )

  // Embed the PostGIS-calculated size directly onto each feature document so
  // consumers (e.g. the frontend) can read habitat.sizeSquareMetres without a
  // secondary join. featureId is the join key between the sizes result and the documents.
  let habitatSizesSummary = null
  if (meta.habitatSizes) {
    habitatSizesSummary = embedBaselineHabitatSizes(
      { habitats, hedgerows, watercourses, trees, verticalHabitats },
      meta.habitatSizes
    )
  }

  return buildExtractResult(
    meta,
    { redLine, habitats, hedgerows, watercourses, trees, verticalHabitats },
    habitatSizesSummary
  )
}
