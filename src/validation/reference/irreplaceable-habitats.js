/**
 * The area habitats the BNG Service template lets a surveyor mark
 * irreplaceable: those its `CSV References/Habitats/Habitat Irreplaceable.csv`
 * list offers "Yes" for, by their Habitat Type. Most are offered "Yes" or
 * "No", so whether one is irreplaceable is the surveyor's to say; coastal sand
 * dunes, limestone pavement and blanket bog are offered "Yes" alone. Every
 * other area habitat, and every vertical area habitat, is offered "No" alone.
 * Individual trees, offered "Yes" or "No" whatever their type, are each
 * taken as one that can be irreplaceable (irreplaceable-habitat-check.js).
 *
 * The test holds this list to bng-library's copy of the template's list.
 */
export const IRREPLACEABLE_HABITAT_TYPES = Object.freeze([
  'Artificial saltmarshes and saline reedbeds',
  'Blanket bog',
  'Coastal sand dunes',
  'Felled',
  'Fens (upland and lowland)',
  'Limestone pavement',
  'Lowland beech and yew woodland',
  'Lowland mixed deciduous woodland',
  'Lowland raised bog',
  'Native pine woodlands',
  "Other Scot's pine woodland",
  'Other coniferous woodland',
  'Other woodland; broadleaved',
  'Other woodland; mixed',
  'Replacement for felled woodland',
  'Saltmarshes and saline reedbeds',
  'Upland birchwoods',
  'Upland mixed ashwoods',
  'Upland oakwood',
  'Wet woodland',
  'Wood-pasture and parkland'
])
