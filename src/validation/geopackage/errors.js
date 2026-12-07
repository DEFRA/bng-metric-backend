export const ERROR_CODES = Object.freeze({
  GPKG_INVALID_FILE: 'GPKG_INVALID_FILE',
  GPKG_NOT_A_GEOPACKAGE: 'GPKG_NOT_A_GEOPACKAGE',
  GPKG_MISSING_SYSTEM_TABLE: 'GPKG_MISSING_SYSTEM_TABLE',
  GPKG_MISSING_LAYER: 'GPKG_MISSING_LAYER',
  GPKG_RLB_NO_GEOMETRY_COLUMN: 'GPKG_RLB_NO_GEOMETRY_COLUMN',
  GPKG_RLB_UNREADABLE_GEOMETRY: 'GPKG_RLB_UNREADABLE_GEOMETRY',
  GPKG_RLB_NO_POLYGON: 'GPKG_RLB_NO_POLYGON',
  GPKG_RLB_TOO_MANY_POLYGONS: 'GPKG_RLB_TOO_MANY_POLYGONS',
  GPKG_UNEXPECTED_FEATURE_LAYER: 'GPKG_UNEXPECTED_FEATURE_LAYER',
  GPKG_BASELINE_CONTENTS_DATA_TYPE: 'GPKG_BASELINE_CONTENTS_DATA_TYPE',
  GPKG_BASELINE_SRS_ID: 'GPKG_BASELINE_SRS_ID',
  GPKG_BASELINE_GPKG_SRS_INCONSISTENT: 'GPKG_BASELINE_GPKG_SRS_INCONSISTENT',
  GPKG_BASELINE_INVALID_GEOMETRY_COLUMN_NAME:
    'GPKG_BASELINE_INVALID_GEOMETRY_COLUMN_NAME',
  GPKG_BASELINE_MULTIPLE_GEOMETRY_COLUMNS:
    'GPKG_BASELINE_MULTIPLE_GEOMETRY_COLUMNS',
  GPKG_BASELINE_GEOMETRY_TYPE_NAME: 'GPKG_BASELINE_GEOMETRY_TYPE_NAME',
  GPKG_BASELINE_MISSING_COLUMN: 'GPKG_BASELINE_MISSING_COLUMN',
  GPKG_BASELINE_COLUMN_SQLITE_TYPE: 'GPKG_BASELINE_COLUMN_SQLITE_TYPE',
  GPKG_BASELINE_COLUMN_NOT_NULL: 'GPKG_BASELINE_COLUMN_NOT_NULL',
  GPKG_BASELINE_COLUMN_PRIMARY_KEY: 'GPKG_BASELINE_COLUMN_PRIMARY_KEY',
  GPKG_BASELINE_GEOMETRY_REGISTRATION_MISSING:
    'GPKG_BASELINE_GEOMETRY_REGISTRATION_MISSING',
  /**
   * More features than the synchronous validation pipeline can finish inside
   * its timeout ladder. Sized by VALIDATION_MAX_FEATURE_COUNT.
   */
  GPKG_TOO_MANY_FEATURES: 'GPKG_TOO_MANY_FEATURES',

  NO_REDLINE: 'NO_REDLINE',
  GPKG_HABITATS_NO_GEOMETRY_COLUMN: 'GPKG_HABITATS_NO_GEOMETRY_COLUMN',
  GPKG_HABITATS_UNREADABLE_GEOMETRY: 'GPKG_HABITATS_UNREADABLE_GEOMETRY',
  GPKG_HABITATS_WRONG_GEOMETRY_TYPE: 'GPKG_HABITATS_WRONG_GEOMETRY_TYPE',
  GPKG_HEDGEROWS_UNREADABLE_GEOMETRY: 'GPKG_HEDGEROWS_UNREADABLE_GEOMETRY',
  GPKG_HEDGEROWS_NO_LINESTRING_GEOMETRY:
    'GPKG_HEDGEROWS_NO_LINESTRING_GEOMETRY',
  GPKG_HEDGEROWS_WRONG_GEOMETRY_TYPE: 'GPKG_HEDGEROWS_WRONG_GEOMETRY_TYPE',
  GPKG_RIVERS_UNREADABLE_GEOMETRY: 'GPKG_RIVERS_UNREADABLE_GEOMETRY',
  GPKG_RIVERS_NO_LINESTRING_GEOMETRY: 'GPKG_RIVERS_NO_LINESTRING_GEOMETRY',
  GPKG_RIVERS_WRONG_GEOMETRY_TYPE: 'GPKG_RIVERS_WRONG_GEOMETRY_TYPE',
  REDLINE_OUTSIDE_ENGLAND: 'REDLINE_OUTSIDE_ENGLAND',
  REDLINE_AREA_TOO_LARGE: 'REDLINE_AREA_TOO_LARGE',
  NO_HABITAT_AREAS: 'NO_HABITAT_AREAS',
  REDLINE_INVALID_GEOMETRY: 'REDLINE_INVALID_GEOMETRY',
  AREA_PARCELS_INVALID_GEOMETRY: 'AREA_PARCELS_INVALID_GEOMETRY',
  PARCEL_OVERLAPS: 'PARCEL_OVERLAPS',
  AREA_PARCELS_TOO_SMALL: 'AREA_PARCELS_TOO_SMALL',
  SLIVERS_OUTSIDE_REDLINE: 'SLIVERS_OUTSIDE_REDLINE',
  AREA_PARCELS_OUTSIDE_REDLINE: 'AREA_PARCELS_OUTSIDE_REDLINE',
  HEDGEROWS_OUTSIDE_REDLINE: 'HEDGEROWS_OUTSIDE_REDLINE',
  WATERCOURSES_OUTSIDE_REDLINE: 'WATERCOURSES_OUTSIDE_REDLINE',
  IGGIS_OUTSIDE_REDLINE: 'IGGIS_OUTSIDE_REDLINE',
  TREES_OUTSIDE_REDLINE: 'TREES_OUTSIDE_REDLINE',
  VERTICAL_HABITATS_OUTSIDE_REDLINE: 'VERTICAL_HABITATS_OUTSIDE_REDLINE',
  AREA_SUM_MISMATCH: 'AREA_SUM_MISMATCH',
  HABITAT_DISTINCTIVENESS_NOT_IN_SCOPE: 'HABITAT_DISTINCTIVENESS_NOT_IN_SCOPE',

  /** One or more area, hedgerow or watercourse habitats have no Parcel Ref, or only spaces (BMD-1058). One error for them all. */
  HABITAT_REF_MISSING: 'HABITAT_REF_MISSING',

  /** One or more Parcel Refs hold characters that are not valid UTF-8 (BMD-1058). One error for them all. */
  HABITAT_REF_INVALID_CHARACTERS: 'HABITAT_REF_INVALID_CHARACTERS',

  /**
   * An edit would rename a habitat to a reference another baseline habitat in
   * the same layer already carries (hedgerows and watercourses count as one
   * layer). The reference joins each post-intervention row to its baseline
   * parcel, so the rename would merge two parcels' rows. Imports may still
   * repeat a reference (BMD-1058).
   */
  HABITAT_REF_IN_USE: 'HABITAT_REF_IN_USE',

  /** An edit would leave an enhanced habitat that is not a valid enhancement of its baseline. */
  ENHANCEMENT_NOT_VALID: 'ENHANCEMENT_NOT_VALID',

  /**
   * An edit would leave an Existing tree Created over its baseline tree, with
   * no delay, not in a lower condition or not created 30+ years in advance,
   * as the upload refuses one (STAGED_TREE_DEGRADE_NOT_VALID). `rule` names
   * which (edit-degrade-rule.js, DEGRADE_RULE).
   */
  TREE_DEGRADE_NOT_VALID: 'TREE_DEGRADE_NOT_VALID',

  /**
   * An edit would leave an area habitat, vertical area habitat or hedgerow
   * Created in its parent's own type, with no delay, not in a lower condition
   * or not created 30+ years in advance, as the upload refuses one
   * (STAGED_HABITAT_DEGRADE_NOT_VALID). `rule` names which
   * (edit-degrade-rule.js, DEGRADE_RULE).
   */
  HABITAT_DEGRADE_NOT_VALID: 'HABITAT_DEGRADE_NOT_VALID',

  /**
   * An edit to a habitat saved before the service checked text limits and
   * lists (BMD-1175): the habitat, or its post-intervention document, holds a
   * value longer than its limit or outside its list. The edit is refused, not
   * saved with the old value cut or cleared; uploading the file again, with
   * the value corrected, updates it.
   */
  STORED_VALUE_NOT_ALLOWED: 'STORED_VALUE_NOT_ALLOWED',

  /**
   * An edit the endpoint cannot carry out on this feature, as against a value
   * it will not accept: the feature is of a kind it does not edit, such as a
   * Retained post-intervention tree, or the edit would make the feature
   * something its kind cannot become — a tree that is no longer a tree
   * (keepsTreeATree, post-intervention-tree-edit.js), an Enhanced tree in
   * another setting from its baseline tree, or a vertical area habitat that is
   * no longer vertical.
   *
   * No one field the page can edit is to blame, and the refusal is not the
   * reference the edit routes answer a bare 400 for, so the edit pages show
   * it in the error summary only and keep what the user typed, rather than
   * blaming a valid reference or dropping the user on an error page
   * (BMD-1112).
   */
  FEATURE_NOT_EDITABLE: 'FEATURE_NOT_EDITABLE',

  /**
   * One or more Enhanced rows enhance a baseline habitat the service cannot
   * enhance at all, such as a Medium habitat in Good condition (BMD-1182). The
   * file is refused rather than the enhancement nulled. One error for them
   * all; `details.sample` lists each row's layer, Habitat Ref, baseline
   * habitat, condition and distinctiveness, and the rule it breaks. The
   * frontend sends the user to the drop-out page.
   */
  BASELINE_NOT_ENHANCEABLE: 'BASELINE_NOT_ENHANCEABLE',

  /**
   * One or more Enhanced individual trees enhance a baseline tree in Good
   * condition. A tree has no better condition than Good, and an Urban and a
   * Rural tree are both Medium, so a Good tree cannot be enhanced at all: it
   * is Retained, or lost and Created in a lower condition. The file is
   * refused, as for BASELINE_NOT_ENHANCEABLE, which names the other habitats;
   * a file with both is refused with both. `details.sample` lists each tree as
   * BASELINE_NOT_ENHANCEABLE's does. The frontend sends the user to the
   * drop-out page.
   */
  TREE_NOT_ENHANCEABLE: 'TREE_NOT_ENHANCEABLE',

  /**
   * A tree point's "Count" is filled in but is not a whole number of trees
   * (1 or more). The template declares the column an integer, so there is no
   * right way to price 2.5 trees; the user corrects the file instead.
   */
  TREE_COUNT_NOT_WHOLE: 'TREE_COUNT_NOT_WHOLE',

  /**
   * One or more habitat comments hold characters that are not valid UTF-8.
   * The column is Comment on area and tree habitats and Comments on hedgerows
   * and watercourses. One error for every such comment. The file is refused
   * and nothing from it is saved.
   */
  COMMENT_INVALID_CHARACTERS: 'COMMENT_INVALID_CHARACTERS',

  /**
   * A text value is longer than its column's limit, counted in characters
   * once leading and trailing whitespace is removed (BMD-1175): 99 for a
   * reference, Location and every drop-down or filled-in column, 255 for
   * Spatial risk category, and 999 for a comment and the other Red Line
   * Boundary details. One error for each value, naming the table, the
   * feature, the column, the limit and the length. Checked before any other
   * check reads a value.
   */
  TEXT_TOO_LONG: 'TEXT_TOO_LONG',

  /**
   * A drop-down or filled-in column holds a value that none of its lists
   * offers, in either template (BMD-1175). A blank value is not this error.
   * One error for each value; the value is shown cut to 99 characters.
   */
  VALUE_NOT_ALLOWED: 'VALUE_NOT_ALLOWED',

  /** A BNG Service template baseline feature's feature_uuid is not blank and not a UUID (BMD-1175). */
  FEATURE_UUID_INVALID: 'FEATURE_UUID_INVALID',

  /** A post-intervention feature's parent_uuid is not blank and not a UUID (BMD-1175). */
  PARENT_UUID_INVALID: 'PARENT_UUID_INVALID',

  /**
   * A post-intervention feature's parent_geom is not blank and is not WKT of
   * its table's shape, or its multi form (BMD-1175).
   */
  PARENT_GEOM_INVALID: 'PARENT_GEOM_INVALID',

  /**
   * A BNG Service template vertical area habitat's Area is blank, zero,
   * negative or not a number. The surveyor types it in, in hectares, as the
   * area they estimated on site; a line cannot give it, so there is
   * nothing to price the habitat on. One error for them all; `details.sample`
   * lists each row's table, Habitat Ref and Area.
   */
  VERTICAL_HABITAT_AREA_NOT_POSITIVE: 'VERTICAL_HABITAT_AREA_NOT_POSITIVE',

  /**
   * One or more BNG Service template area habitats, vertical area habitats
   * or individual trees, at baseline or post-intervention, are or may be
   * irreplaceable: their Irreplaceable Habitat says "Yes", or they are a
   * habitat the template lets be irreplaceable, such as a woodland or any
   * tree, and it does not say "No". The service does not accept irreplaceable
   * habitats. One error for them all, per stage; `details.sample` lists each
   * one's layer, table, Habitat Ref, fid and habitat type (a tree's Rural or
   * Urban Tree). The frontend sends the user to the drop-out page.
   */
  IRREPLACEABLE_HABITAT: 'IRREPLACEABLE_HABITAT',

  /** Habitat sizes were not measured during validation, so the document cannot be built. */
  SIZING_FAILED: 'SIZING_FAILED',

  /**
   * The baseline derived from a post-intervention file has no area habitats.
   * Persisting it would replace the stored baseline, including any feature
   * edits, with an empty one. A file whose Baseline columns are blank or
   * placeholders does this. For a BNG Service template file, whose baseline
   * is read from its own tables, the message names the empty Area Habitats
   * Baseline table instead; the code is the same, as the frontend's answer is.
   */
  NO_DERIVED_BASELINE_HABITATS: 'NO_DERIVED_BASELINE_HABITATS',

  /**
   * A Retained or Enhanced row has no Baseline type. That habitat belongs in
   * the derived baseline; dropping it would understate the baseline and
   * overstate the net change, so the upload is rejected.
   */
  BASELINE_TYPE_MISSING: 'BASELINE_TYPE_MISSING',

  /**
   * One or more post-intervention habitats, hedgerows, watercourses, trees or
   * vertical area habitats have no intervention type, or one that is not
   * Retained, Created, Enhanced or Lost, whether or not the value is in a
   * drop-down list (BMD-847). The file is refused before it is priced, with
   * one error for them all; `details.sample` lists each one's layer, position,
   * fid and Habitat Ref. Without it the schema refused the file as
   * INVALID_FILE_METADATA, which names no habitat. The frontend sends the
   * user to the drop-out page.
   */
  INTERVENTION_TYPE_INVALID: 'INTERVENTION_TYPE_INVALID',

  /**
   * One or more area habitats, hedgerows or watercourses in the baseline a
   * post-intervention file is saved with are Incomplete: an attribute their
   * units need is missing, or their units cannot be calculated (BMD-1195).
   * The baseline cannot be edited once a post-intervention file is uploaded,
   * so the file is refused and nothing from it is saved. A baseline-only
   * upload is not refused. One error for them all; `details.sample` lists
   * each habitat's layer, Feature Ref and habitat type. The frontend sends
   * the user to the drop-out page.
   */
  BASELINE_HABITATS_INCOMPLETE: 'BASELINE_HABITATS_INCOMPLETE',

  /**
   * The file has no BNG Service template version record, and is not a legacy
   * file either, so there is nothing to say which template it is.
   */
  TEMPLATE_VERSION_MISSING: 'TEMPLATE_VERSION_MISSING',

  /** The file has more than one template version record, so its version is ambiguous. */
  TEMPLATE_VERSION_DUPLICATED: 'TEMPLATE_VERSION_DUPLICATED',

  /**
   * The file's template version record cannot be read: it is not referenced to
   * the whole GeoPackage, is not JSON, or does not name the bng-service format
   * and a version.
   */
  TEMPLATE_VERSION_INVALID: 'TEMPLATE_VERSION_INVALID',

  /** The file's template version is not one the service reads. `details.version` names it. */
  TEMPLATE_VERSION_UNSUPPORTED: 'TEMPLATE_VERSION_UNSUPPORTED',

  /**
   * A legacy (Natural England) template file, uploaded while the service takes
   * the BNG Service template. The user converts it with the QGIS plugin.
   */
  LEGACY_TEMPLATE_NOT_ACCEPTED: 'LEGACY_TEMPLATE_NOT_ACCEPTED',

  /**
   * A BNG Service template file uploaded at the baseline + post-intervention
   * endpoint whose Post-Intervention tables are all empty, so it has no
   * post-intervention stage to save. `details.template` names the template and
   * version. The frontend sends the user to the drop-out page.
   */
  POST_INTERVENTION_TABLES_EMPTY: 'POST_INTERVENTION_TABLES_EMPTY',

  /**
   * BNG Service template Retained or Enhanced rows with no `parent_uuid`, so
   * the baseline habitat they continue is not known (BMD-1083). The service
   * does not infer it: the user links the row in the template. `details.sample`
   * lists each row's table, Habitat Ref and habitat type. The frontend sends
   * the user to the drop-out page.
   */
  STAGED_PARENT_LINK_MISSING: 'STAGED_PARENT_LINK_MISSING',

  /**
   * BNG Service template rows whose `parent_uuid` names no baseline feature of
   * their layer, so their parent is missing (BMD-1083). `details.sample` lists
   * each row's table, Habitat Ref and habitat type. The frontend sends the user
   * to the drop-out page.
   */
  STAGED_UNKNOWN_PARENT_REF: 'STAGED_UNKNOWN_PARENT_REF',

  /**
   * BNG Service template rows whose `parent_uuid` names a `feature_uuid` that
   * more than one baseline feature of their layer has (a pasted copy can), so
   * which one each row continues is not known (BMD-1083). `details.sample`
   * lists each uuid's baseline table and Habitat Refs, and the Habitat Ref of
   * each row that names it. The frontend sends the user to the drop-out page.
   */
  STAGED_AMBIGUOUS_PARENT: 'STAGED_AMBIGUOUS_PARENT',

  /**
   * BNG Service template baseline features whose shape is not the one their
   * linked post-intervention rows recorded in `parent_geom`: the baseline was
   * edited after the copy, or a row's `parent_geom` is missing or cannot be
   * read, so the link cannot be checked (BMD-1083). `details.sample` lists
   * each parent's table, Habitat Ref and habitat type, and the Habitat Ref of
   * each affected post-intervention row. The frontend sends the user to the
   * drop-out page.
   */
  STAGED_BASELINE_DRIFTED: 'STAGED_BASELINE_DRIFTED',

  /**
   * BNG Service template post-intervention area habitats that do not lie
   * within the baseline parent they name, though its shape is the one they
   * recorded: each names the wrong parent (BMD-1083). `details.sample` lists
   * each parent's table, Habitat Ref and habitat type, and the Habitat Ref of
   * each row that names it. The frontend sends the user to the drop-out page.
   */
  STAGED_OUTSIDE_PARENT: 'STAGED_OUTSIDE_PARENT',

  /**
   * BNG Service template baseline hedgerows shorter than the post-intervention
   * hedgerows linked to them together, Created ones included (BMD-1083).
   * `details.sample` lists each parent's table, Habitat Ref and hedge type, the
   * Habitat Ref of each linked row, and both lengths in metres. The frontend
   * sends the user to the drop-out page.
   */
  STAGED_HEDGEROW_CHILDREN_TOO_LONG: 'STAGED_HEDGEROW_CHILDREN_TOO_LONG',

  /**
   * BNG Service template baseline vertical area habitats smaller than the
   * post-intervention vertical area habitats linked to them together, Created
   * ones included. `details.sample` lists each parent's table,
   * Habitat Ref and habitat type, the Habitat Ref of each linked row, and both
   * areas in square metres. The frontend sends the user to the drop-out page.
   */
  STAGED_VERTICAL_CHILDREN_TOO_LARGE: 'STAGED_VERTICAL_CHILDREN_TOO_LARGE',

  /**
   * BNG Service template baseline trees with more than one Retained or
   * Enhanced post-intervention tree linked to them: each point is one tree,
   * and a tree that is kept cannot multiply. Created trees are not counted.
   * `details.sample` lists each parent's table, Habitat Ref and setting, and
   * the Habitat Ref of each kept tree. The frontend sends the user to the
   * drop-out page.
   */
  STAGED_TREE_CHILDREN_TOO_MANY: 'STAGED_TREE_CHILDREN_TOO_MANY',

  /**
   * BNG Service template baseline trees with an Existing tree Created linked
   * to them and another Retained, Enhanced or Existing Created tree linked to
   * them too: an Existing tree Created is its baseline tree, lost and created
   * again, so the tree would be scored twice, kept and created or created
   * twice. Newly Planted trees are not counted. `details.sample` lists each
   * parent's table, Habitat Ref and setting, and the Habitat Ref of each tree
   * that records it. The frontend sends the user to the drop-out page.
   */
  STAGED_TREE_RECORDED_TWICE: 'STAGED_TREE_RECORDED_TWICE',

  /**
   * BNG Service template baseline watercourses with both a Retained or Enhanced
   * post-intervention part and a Created part (BMD-1083): the service cannot
   * split a watercourse's length between continuation and loss.
   * `details.sample` lists each parent's table, Habitat Ref and River Type, and
   * the Habitat Ref of each part. The drop-out page tells the user to draw the
   * baseline watercourse as two features, one for each part.
   */
  STAGED_WATERCOURSE_RETAINED_AND_CREATED:
    'STAGED_WATERCOURSE_RETAINED_AND_CREATED',

  /**
   * BNG Service template baseline watercourses that are not a canal or a ditch
   * and have no post-intervention habitat (BMD-1083): the Metric guide lets
   * only a canal or a ditch be permanently lost. `details.sample` lists each
   * one's table, Habitat Ref and River Type. The drop-out page tells the user
   * to record each as Retained, Enhanced or Created.
   */
  STAGED_NATURAL_WATERCOURSE_LOST: 'STAGED_NATURAL_WATERCOURSE_LOST',

  /**
   * BNG Service template Existing individual trees Created and linked to their
   * baseline tree, with no delay, that are not in a lower condition than it or
   * not created 30+ years in advance: the Metric guide's steps for a tree
   * whose condition gets worse ("Habitat retention"). `details.sample` lists
   * each tree's table, Habitat Ref and setting, and its baseline tree's
   * Habitat Ref as `parentRef`. The drop-out page tells the user to lower its
   * condition and set 30+ years in advance, or, if it is a new tree planted
   * in its place, to set its Category to Newly Planted.
   */
  STAGED_TREE_DEGRADE_NOT_VALID: 'STAGED_TREE_DEGRADE_NOT_VALID',

  /**
   * BNG Service template area habitats, vertical area habitats or hedgerows
   * Created in the habitat type of the baseline parent they are linked to,
   * with no delay, that are not in a lower condition than it or not created
   * 30+ years in advance: the Metric guide's steps for a habitat whose
   * condition gets worse ("Habitat retention"). Linked to its parent, the row
   * is on the parent's land, where a habitat cleared and put back gives a
   * delay ("Advance and delay"). A condition the Metric does not score, such
   * as "N/A - Other", is not judged. `details.sample` lists each row's table,
   * Habitat Ref and habitat type, and its parent's Habitat Ref as
   * `parentRef`. The drop-out page tells the user to lower its condition and
   * set 30+ years in advance, or, if it is cleared and put back, to enter its
   * delay.
   */
  STAGED_HABITAT_DEGRADE_NOT_VALID: 'STAGED_HABITAT_DEGRADE_NOT_VALID',

  /** Extracted document fails habitatDataSchema — e.g. a feature is missing its featureId or status. */
  INVALID_FILE_METADATA: 'INVALID_FILE_METADATA',

  /** The uploaded file's own name fails SAFE_FILENAME_RE. The user fixes this by renaming the file, so it is reported apart from a malformed document. */
  INVALID_FILENAME: 'INVALID_FILENAME',

  /** The uploaded file's own name is longer than MAX_FILENAME_LENGTH. */
  FILENAME_TOO_LONG: 'FILENAME_TOO_LONG',

  /** Non-GeoPackage failure while running the baseline validation pipeline (e.g. unexpected exception). */
  VALIDATION_FAILED: 'VALIDATION_FAILED',

  /**
   * Every geometry-validation worker was busy and the queue was full, so the
   * file was never looked at.
   *
   * Deliberately NOT a validation error: there is nothing wrong with the user's
   * file and nothing for them to fix. It is capacity, it is temporary, and the
   * only sensible instruction is to try again — which is why the route answers
   * it with a 503 and a Retry-After rather than the usual 200-with-errors.
   */
  VALIDATION_BUSY: 'VALIDATION_BUSY',

  /**
   * Geometry validation is permanently down on this instance — its workers
   * cannot start, and the pool has given up replacing them.
   *
   * Kept apart from VALIDATION_BUSY on purpose: busy is temporary and answered
   * with "come back", and the frontend re-polls on exactly that code. This one
   * must do the opposite — a retry meets the same wall — so the route answers
   * 503 WITHOUT a Retry-After and with this code, which drops the caller out
   * of the polling loop and onto an honest error page.
   */
  VALIDATION_UNAVAILABLE: 'VALIDATION_UNAVAILABLE'
})

/**
 * Where a customer can meet an error code: an upload code is shown on the
 * drop-out page after a file is refused; an edit code on the page where a
 * habitat is changed, after the file was accepted.
 *
 * Nothing in the service reads this at run time. It says which section of the
 * frontend's error text (src/server/common/error-text/error-text.yaml) must
 * word each code, and bng-metric-harness's check (npm run check:dropout-copy)
 * loads this file to hold the frontend to it. So this file must keep
 * importing nothing: the check loads it with no install.
 */
export const ERROR_SURFACES = Object.freeze({
  UPLOAD: 'upload',
  EDIT: 'edit'
})

// Every code is an upload code unless it is listed here. A new code raised
// when a habitat is edited on screen must be added, or the frontend is asked
// for drop-out page wording for an error that page never shows.
const EDIT_ONLY_CODES = new Set([
  ERROR_CODES.HABITAT_REF_IN_USE,
  ERROR_CODES.ENHANCEMENT_NOT_VALID,
  ERROR_CODES.TREE_DEGRADE_NOT_VALID,
  ERROR_CODES.HABITAT_DEGRADE_NOT_VALID,
  ERROR_CODES.STORED_VALUE_NOT_ALLOWED,
  ERROR_CODES.FEATURE_NOT_EDITABLE
])
const UPLOAD_AND_EDIT_CODES = new Set([
  // The upload check refuses one in a file; an edit refuses one chosen on screen.
  ERROR_CODES.HABITAT_DISTINCTIVENESS_NOT_IN_SCOPE
])

function surfacesOf(code) {
  if (EDIT_ONLY_CODES.has(code)) {
    return Object.freeze([ERROR_SURFACES.EDIT])
  }
  if (UPLOAD_AND_EDIT_CODES.has(code)) {
    return Object.freeze([ERROR_SURFACES.UPLOAD, ERROR_SURFACES.EDIT])
  }
  return Object.freeze([ERROR_SURFACES.UPLOAD])
}

/** Each code's surfaces: where a customer can meet it. */
export const ERROR_CODE_SURFACES = Object.freeze(
  Object.fromEntries(
    Object.values(ERROR_CODES).map((code) => [code, surfacesOf(code)])
  )
)

/**
 * The variant of a message the BNG Service template's gate puts in its own
 * terms (service-template/service-template-gate.js).
 */
export const TEMPLATE_VARIANT = 'bng-service'

/**
 * The values, and the variants, that each code's `details` carry so the
 * frontend can word the error itself.
 *
 * The frontend's error text (src/server/common/error-text/error-text.yaml)
 * holds every sentence a customer sees; `message` is for logs. A message that
 * names a value from the file, such as a layer name or an area, sends that
 * value in `details` under the name given here, and the error text fills it
 * into a {placeholder}. A code that words the same problem more than one way
 * names the way in `details.variants`, and the error text words each one.
 *
 * Values are sent raw: a number as a number, so the frontend formats it,
 * and a value the file does not have as null. A code not listed sends
 * nothing the wording needs beyond its `count` and `sample`. The keys of a
 * `sample` entry, one for each feature an error lists, are out of this
 * table's scope: the frontend reads them for each bullet (error-file
 * controller, SAMPLE_VALUES), and its own test holds each bullet's wording
 * to the keys it reads. The text-value checks' entries, for example, are
 * built by `offender` in text-values-gate.js. A comment beside
 * an entry says how its message writes a value, where that is not plain.
 * bng-metric-harness's check (npm run check:dropout-copy, added by
 * DEFRA/bng-metric-harness#225) loads it to hold the error text to it, so the
 * error text names only values a code sends and words every variant it can
 * name.
 *
 * Unlike ERROR_CODE_SURFACES, this is also read at run time: the BNG Service
 * template's gate (service-template/service-template-gate.js) tags an error
 * with the bng-service variant when its entry here declares it. So removing
 * TEMPLATE_VARIANT from an entry also stops the gate sending it, and the
 * frontend words that error in the legacy template's terms.
 */
export const ERROR_CODE_DETAILS = Object.freeze({
  // applicationId is the number; the message writes it in upper-case hex.
  [ERROR_CODES.GPKG_NOT_A_GEOPACKAGE]: { values: ['applicationId'] },
  [ERROR_CODES.GPKG_MISSING_SYSTEM_TABLE]: { values: ['table'] },
  [ERROR_CODES.GPKG_MISSING_LAYER]: { values: ['layer'] },
  [ERROR_CODES.GPKG_RLB_NO_GEOMETRY_COLUMN]: { variants: [TEMPLATE_VARIANT] },
  [ERROR_CODES.GPKG_UNEXPECTED_FEATURE_LAYER]: {
    values: ['layer'],
    variants: [TEMPLATE_VARIANT]
  },
  [ERROR_CODES.GPKG_BASELINE_CONTENTS_DATA_TYPE]: {
    values: ['layer', 'expected', 'found'],
    variants: [TEMPLATE_VARIANT]
  },
  // Each srs_id is a number or text as the file holds it, null when unset
  // (the message says "unset"), or a blob as text.
  [ERROR_CODES.GPKG_BASELINE_SRS_ID]: {
    values: [
      'layer',
      'expectedSrsId',
      'foundSrsId',
      'contentsSrsId',
      'geometryColumnsSrsId'
    ],
    variants: [TEMPLATE_VARIANT, 'contents', 'unreadable']
  },
  [ERROR_CODES.GPKG_BASELINE_GPKG_SRS_INCONSISTENT]: {
    values: ['layer', 'contentsSrsId', 'geometryColumnsSrsId']
  },
  [ERROR_CODES.GPKG_BASELINE_INVALID_GEOMETRY_COLUMN_NAME]: {
    values: ['layer', 'column', 'expected'],
    variants: ['named']
  },
  [ERROR_CODES.GPKG_BASELINE_MULTIPLE_GEOMETRY_COLUMNS]: {
    values: ['layer', 'found'],
    variants: [TEMPLATE_VARIANT, 'registered']
  },
  [ERROR_CODES.GPKG_BASELINE_GEOMETRY_TYPE_NAME]: {
    values: ['layer', 'expected', 'found'],
    variants: [TEMPLATE_VARIANT]
  },
  [ERROR_CODES.GPKG_BASELINE_MISSING_COLUMN]: {
    values: ['layer', 'column'],
    variants: [TEMPLATE_VARIANT, 'geometry']
  },
  // The message writes actualType with its article: "a Text", "an Integer".
  [ERROR_CODES.GPKG_BASELINE_COLUMN_SQLITE_TYPE]: {
    values: ['layer', 'column', 'expectedType', 'actualType'],
    variants: [TEMPLATE_VARIANT, 'undeclared', 'not-scalar']
  },
  [ERROR_CODES.GPKG_BASELINE_COLUMN_NOT_NULL]: {
    values: ['layer', 'column'],
    variants: [TEMPLATE_VARIANT, 'optional']
  },
  [ERROR_CODES.GPKG_BASELINE_COLUMN_PRIMARY_KEY]: {
    values: ['layer', 'column'],
    variants: [TEMPLATE_VARIANT]
  },
  [ERROR_CODES.GPKG_BASELINE_GEOMETRY_REGISTRATION_MISSING]: {
    values: ['layer'],
    variants: [TEMPLATE_VARIANT]
  },
  // The message writes the counts with en-GB thousands separators.
  [ERROR_CODES.GPKG_TOO_MANY_FEATURES]: {
    values: ['featureCount', 'maxFeatureCount']
  },
  [ERROR_CODES.TEMPLATE_VERSION_DUPLICATED]: { values: ['recordCount'] },
  // allowedBands is the list of distinctiveness bands the service takes, in
  // the order the note names them. Only the upload check sends it; an edit's
  // error sends no details.
  [ERROR_CODES.HABITAT_DISTINCTIVENESS_NOT_IN_SCOPE]: {
    values: ['allowedBands']
  },
  [ERROR_CODES.TEMPLATE_VERSION_UNSUPPORTED]: {
    values: ['version', 'supportedVersions']
  },
  // The message writes each area to the units its sentence uses: this one
  // to the whole square metre, AREA_SUM_MISMATCH's to two places.
  [ERROR_CODES.REDLINE_AREA_TOO_LARGE]: { values: ['areaSqM'] },
  [ERROR_CODES.REDLINE_INVALID_GEOMETRY]: { values: ['reason', 'location'] },
  [ERROR_CODES.NO_HABITAT_AREAS]: { variants: ['structure'] },
  [ERROR_CODES.AREA_SUM_MISMATCH]: {
    values: ['habitatsAreaSqM', 'redlineAreaSqM']
  },
  [ERROR_CODES.NO_DERIVED_BASELINE_HABITATS]: { variants: ['read'] },
  [ERROR_CODES.BASELINE_TYPE_MISSING]: { values: ['rowCount'] }
})

export function makeError(code, message, details) {
  return details === undefined ? { code, message } : { code, message, details }
}

/**
 * `error` with `variant` added to its `details.variants` (ERROR_CODE_DETAILS):
 * the way its message words the problem, when its code has more than one.
 */
export function withVariant(error, variant) {
  const details = error.details ?? {}
  return {
    ...error,
    details: { ...details, variants: [...(details.variants ?? []), variant] }
  }
}

/** Top-level key holding the uploaded file's own name, on both the metadata probe and the extracted document. */
const FILENAME_KEY = 'filename'
/** Joi `path[0]` is the document root; only that slot is the uploaded file's name. */
const PATH_ROOT_INDEX = 0
/** Joi reports `.max()` failures with this `details[].type`. */
const JOI_STRING_MAX = 'string.max'

/**
 * Choose the error code for a Joi rejection of upload metadata or of the
 * extracted document. A rejected file name is the only one of these the user
 * can act on — they rename the file — so it is reported separately from a
 * document whose structure is wrong. Length and character-set failures are
 * separate codes because they need different messages on the upload page.
 *
 * @param {{message: string, details?: Array<{path?: Array<string|number>, type?: string}>}} joiError
 * @returns {{code: string, message: string}}
 */
export function makeMetadataError(joiError) {
  const details = joiError?.details
  const filenameTooLong = details?.some(
    (detail) =>
      detail?.path?.[PATH_ROOT_INDEX] === FILENAME_KEY &&
      detail?.type === JOI_STRING_MAX
  )
  const rejectedFilename = details?.some(
    (detail) => detail?.path?.[PATH_ROOT_INDEX] === FILENAME_KEY
  )

  let code
  if (filenameTooLong) {
    code = ERROR_CODES.FILENAME_TOO_LONG
  } else if (rejectedFilename) {
    code = ERROR_CODES.INVALID_FILENAME
  } else {
    code = ERROR_CODES.INVALID_FILE_METADATA
  }

  return makeError(code, joiError.message)
}
