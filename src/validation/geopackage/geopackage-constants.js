/**
 * GeoPackage application IDs per OGC — GP10 covers v1.0; GPKG covers v1.2.1+.
 */
export const GPKG_APP_ID_GP10 = 0x47503130
export const GPKG_APP_ID_GPKG = 0x47504b47

export const GPKG_APPLICATION_IDS = new Set([
  GPKG_APP_ID_GP10,
  GPKG_APP_ID_GPKG
])

/** EPSG:4326 */
export const EPSG_WGS84 = 4326
/** EPSG:27700 — British National Grid */
export const EPSG_BNG = 27700
/** EPSG:3857 — Web Mercator (negative tests only) */
export const EPSG_WEB_MERCATOR = 3857

/** Magic bytes prefix of GeoPackageBinary ('G', 'P'). OGC GeoPackage 1.2 §2.1.3 */
export const GPKG_MAGIC_BYTE_G = 0x47
export const GPKG_MAGIC_BYTE_P = 0x50

/** Header size before optional envelope / WKB: magic + version + flags + srs_id */
export const GPKG_HEADER_BYTES = 8

/** Byte offset of the flags octet within the GeoPackageBinary header */
export const GPKG_FLAGS_BYTE_INDEX = 3

/** Low 3 bits of (flags >> 1): envelope indicator */
export const GPKG_ENVELOPE_INDICATOR_MASK = 0x07

/** After header + envelope: endian marker + geometry type integer */
export const WKB_MIN_BYTES = 5

/** Byte offset from the WKB slice start to the 32-bit geometry type code. */
export const WKB_TYPE_CODE_OFFSET = 1

/** Right-shift applied to the flags byte to read the envelope indicator. */
export const GPKG_FLAGS_ENVELOPE_SHIFT = 1

/** Envelope sizes by indicator — OGC gpb_format */
export const GPKG_ENVELOPE_XY_BYTES = 32
export const GPKG_ENVELOPE_XYZ_BYTES = 48
export const GPKG_ENVELOPE_XYZM_BYTES = 64

export const GPKG_ENVELOPE_SIZES = [
  0,
  GPKG_ENVELOPE_XY_BYTES,
  GPKG_ENVELOPE_XYZ_BYTES,
  GPKG_ENVELOPE_XYZ_BYTES,
  GPKG_ENVELOPE_XYZM_BYTES
]

/**
 * WKB geometry type codes (OGC SF).
 * https://www.geopackage.org/spec/#geometry_types
 */
export const WKB_POLYGON = 3
export const WKB_LINE_STRING = 2
export const WKB_POINT = 1

/** Lower-case `gpkg_contents.table_name` key for the Red Line Boundary layer */
export const RLB_LYR = 'red line boundary'

/** Lower-case string stored in `gpkg_contents.data_type` for spatial feature layers. */
export const GPKG_CONTENTS_FEATURES_DATA_TYPE = 'features'

/** GeoPackage feature tables and gpkg_geometry_columns declare exactly one geometry column. */
export const EXPECTED_GEOMETRY_COLUMN_COUNT = 1

/**
 * Uppercase GeoPackage Annex G geometry type names (Tables 30–31).
 * @see https://www.geopackage.org/spec/#geometry_types
 */
export const GEOPACKAGE_GEOMETRY_TYPE_NAMES = Object.freeze([
  'GEOMETRY',
  'POINT',
  'LINESTRING',
  'POLYGON',
  'MULTIPOINT',
  'MULTILINESTRING',
  'MULTIPOLYGON',
  'GEOMETRYCOLLECTION',
  'CIRCULARSTRING',
  'COMPOUNDCURVE',
  'CURVEPOLYGON',
  'MULTICURVE',
  'MULTISURFACE',
  'CURVE',
  'SURFACE'
])
