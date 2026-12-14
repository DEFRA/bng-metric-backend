import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { writeMetricWorkbook } from 'bng-library/workbook-writer'

import { metricRowsFromProject } from './project-rows.js'

/**
 * A project as a filled-in copy of the Statutory Biodiversity Metric
 * (BMD-1141), in either of the two forms Defra publishes it: the
 * macro-enabled workbook or the macro-free one, both release 1.1.1, kept in
 * ./templates exactly as GOV.UK serves them.
 *
 * Each download writes into a fresh copy of the template's bytes; the
 * template itself is never changed. Only input cells are written: the
 * metric's formulas, macros and sheet protection are left as Defra published
 * them (no corrections), and Excel is told to recalculate everything when the
 * file is opened, so the results it shows are the metric's own.
 */

const TEMPLATES_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  'templates'
)

export const METRIC_RELEASE = '1.1.1'

export const METRIC_FORMATS = Object.freeze({
  xlsm: Object.freeze({
    fileName: 'The_Statutory_Metric_Macro_Enabled_1.1.1.xlsm',
    contentType: 'application/vnd.ms-excel.sheet.macroEnabled.12',
    sha256: 'dae2d78daceba3a01b3fddf47c4990b59252665b86c76edf078e37725d23fedc'
  }),
  xlsx: Object.freeze({
    fileName: 'The_Statutory_Metric_Macro_Disabled_1.1.1.xlsx',
    contentType:
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    sha256: '2ee1413bf5fb81537867d01de96c94e37be8f00d6d95da47f56656fedd1415a2'
  })
})

// Each template is read once and kept: a download copies it in memory, and
// the writer never changes the buffer it is given.
const templateReads = new Map()

/**
 * @param {keyof typeof METRIC_FORMATS} format
 * @returns {Promise<Buffer>}
 */
export function metricTemplate(format) {
  if (!templateReads.has(format)) {
    const read = readFile(
      path.join(TEMPLATES_DIR, METRIC_FORMATS[format].fileName)
    )
    // A failed read is not kept, so the next download tries again.
    read.catch(() => templateReads.delete(format))
    templateReads.set(format, read)
  }
  return templateReads.get(format)
}

// en-CA formats a date as YYYY-MM-DD. The day is the user's, so it is
// London's: a download at 23:30 UTC in British Summer Time is the next day.
const LONDON_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/London',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit'
})

/**
 * The name of the person downloading the metric, from their verified Defra
 * ID token, for the Start sheet's "Completed by": their first and last
 * names, or whichever of them the token has. Null when it has neither.
 *
 * @param {object | null | undefined} claims the token's verified payload
 * @returns {string | null}
 */
export function completedByName(claims) {
  const name = [
    claims?.firstName ?? claims?.given_name,
    claims?.lastName ?? claims?.family_name
  ]
    .filter((part) => typeof part === 'string')
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' ')
  return name || null
}

/**
 * The Start sheet's project details. "Completed by" is the person who
 * downloads the metric.
 *
 * @param {object} project the project document
 * @param {Date} completedOn when the project was last updated
 * @param {string | null} completedBy
 */
function projectDetails(project, completedOn, completedBy) {
  const details = project.details ?? {}
  return {
    planningAuthority: details.localPlanningAuthority ?? null,
    projectName: project.name ?? null,
    applicant: details.applicant ?? null,
    applicationType: details.planningApplicationType ?? null,
    planningApplicationReference: details.planningApplicationReference ?? null,
    completedBy,
    completionDate: LONDON_DAY.format(completedOn)
  }
}

/**
 * @param {object} project the project document, as stored in
 *   `projects.project`
 * @param {object} options
 * @param {keyof typeof METRIC_FORMATS} options.format
 * @param {Date} [options.completedOn] when the project was last updated,
 *   written as the date of metric completion
 * @param {string | null} [options.completedBy] the name of the person
 *   downloading it, written as who completed the metric
 * @returns {Promise<Buffer>} the workbook's bytes
 */
export async function buildMetricWorkbook(
  project,
  { format, completedOn = new Date(), completedBy = null }
) {
  if (!Object.hasOwn(METRIC_FORMATS, format)) {
    throw new Error(`Unknown metric format: ${format}`)
  }
  return writeMetricWorkbook({
    templateBuffer: await metricTemplate(format),
    rows: metricRowsFromProject(project),
    corrections: [],
    details: projectDetails(project, completedOn, completedBy)
  })
}
