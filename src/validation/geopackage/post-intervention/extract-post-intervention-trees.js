import {
  BASELINE_STRATEGIC_SIGNIFICANCE,
  PROP_KEYS,
  PROPOSED_PROP_KEYS,
  TREE_ADVANCE_DELAY_KEYS,
  pickProp
} from '../properties.js'
import { postInterventionAreaStatus } from '../../../services/post-intervention/calculate-post-intervention-statuses.js'
import { importedComment } from '../comment-check.js'
import { irreplaceableField } from '../irreplaceable.js'
import { parentUuidField } from '../service-template/template-ids.js'
import {
  INDIVIDUAL_TREES_BROAD_HABITAT,
  treeHabitatTypeFromRuralUrban
} from '../tree-constants.js'
import { treeAreaFields } from '../tree-sizes.js'
import { stripConditionPrefix } from '../../../utilities/enrichment/shared/condition.js'
import {
  copyRetainedProposedFromBaseline,
  RETAINED_TREE_EMPTINESS_FIELDS,
  RETAINED_TREE_PROPOSED_FIELDS
} from '../../../utilities/enrichment/post-intervention/copy-retained-proposed-from-baseline.js'
import {
  buildAdvanceDelayFields,
  emptyHabitatScoreFields,
  retentionCategoryFromProps
} from './extract-post-intervention-sub-objects.js'

const BASELINE_TREE_KEYS = {
  treeSize: PROP_KEYS.treeSize,
  treeType: PROP_KEYS.treeType,
  ruralOrUrbanTree: PROP_KEYS.ruralOrUrbanTree,
  condition: PROP_KEYS.condition
}

const PROPOSED_TREE_KEYS = {
  treeSize: PROP_KEYS.proposedTreeSize,
  treeType: PROP_KEYS.proposedTreeType,
  ruralOrUrbanTree: PROP_KEYS.proposedRuralOrUrbanTree,
  condition: PROPOSED_PROP_KEYS.condition
}

/**
 * @param {object} props
 * @param {{ treeSize: string[], treeType: string[], ruralOrUrbanTree: string[], condition: string[] }} keys
 * @returns {object}
 */
function buildTreeSide(props, keys) {
  const treeSize = pickProp(props, keys.treeSize)
  const ruralOrUrban = pickProp(props, keys.ruralOrUrbanTree)
  const { sizeSquareMetres, area } = treeAreaFields(treeSize)
  return {
    type: treeHabitatTypeFromRuralUrban(ruralOrUrban),
    broadType: INDIVIDUAL_TREES_BROAD_HABITAT,
    condition: stripConditionPrefix(pickProp(props, keys.condition)),
    ...emptyHabitatScoreFields(),
    treeSize,
    treeSpecies: pickProp(props, keys.treeType),
    ruralOrUrban,
    sizeSquareMetres,
    area
  }
}

function buildTreeBaselineSubObject(props) {
  return {
    ...buildTreeSide(props, BASELINE_TREE_KEYS),
    strategicSignificance: BASELINE_STRATEGIC_SIGNIFICANCE
  }
}

function buildTreeProposedSubObject(props) {
  return {
    ...buildTreeSide(props, PROPOSED_TREE_KEYS),
    strategicSignificance: pickProp(
      props,
      PROPOSED_PROP_KEYS.strategicSignificance
    ),
    ...buildAdvanceDelayFields(props, TREE_ADVANCE_DELAY_KEYS)
  }
}

/**
 * @param {object} feature
 * @param {(feature: object) => { featureId: string, props: object, ref: string | null }} initParsedFeature
 * @param {(feature: object, featureId: string, ref: string | null) => object} buildGeometryRow
 * @returns {{ document: object, geometryRow: object }}
 */
export function buildPostInterventionTree(
  feature,
  initParsedFeature,
  buildGeometryRow
) {
  const { featureId, props } = initParsedFeature(feature)
  const ref = pickProp(props, PROP_KEYS.treeRef)
  const proposed = buildTreeProposedSubObject(props)
  const baseline = buildTreeBaselineSubObject(props)
  const document = {
    featureId,
    ref,
    ...parentUuidField(props),
    retentionCategory: retentionCategoryFromProps(props),
    comment: importedComment(props),
    area: proposed.area,
    sizeSquareMetres: proposed.sizeSquareMetres,
    units: null,
    status: null,
    ...irreplaceableField(props),
    baseline,
    proposed,
    properties: props
  }
  copyRetainedProposedFromBaseline(document, {
    copyFields: RETAINED_TREE_PROPOSED_FIELDS,
    emptinessFields: RETAINED_TREE_EMPTINESS_FIELDS
  })
  document.area = document.proposed.area
  document.sizeSquareMetres = document.proposed.sizeSquareMetres
  document.status = postInterventionAreaStatus(document)
  return {
    document,
    geometryRow: buildGeometryRow(feature, featureId, ref)
  }
}
