import { calculateCreatedWatercoursePostIntervention } from 'bng-library/metric'
import {
  getWatercourseHabitatTypes,
  getConditionsForWatercourseType,
  getWatercourseEncroachmentOptions,
  getRiparianEncroachmentOptions
} from './habitat-reference.js'
import { buildLinearCreationReference } from './linear-creation.js'

const reference = buildLinearCreationReference({
  featureType: 'watercourse',
  types: getWatercourseHabitatTypes(),
  conditions: getConditionsForWatercourseType,
  calculate: (name, condition, advanceYears = 0) =>
    calculateCreatedWatercoursePostIntervention(
      1,
      name,
      condition,
      'No Encroachment',
      'No Encroachment/No Encroachment',
      advanceYears,
      0,
      'Low'
    ),
  extra: {
    watercourseEncroachment: getWatercourseEncroachmentOptions(),
    riparianEncroachment: getRiparianEncroachmentOptions()
  }
})

export function getWatercourseCreationReference() {
  return structuredClone(reference)
}
