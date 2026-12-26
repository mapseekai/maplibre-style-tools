import { z } from 'zod';
import {
  expressionFilterSchema,
  geoJsonAnalysisInputSchema,
  geoJsonAnalysisOptionsSchema,
  jsonValueSchema,
  styleDocumentSchema,
  styleTransactionSchema,
} from '../core/index.js';
import { runtimeGeoJsonSourceDiffSchema } from '../adapters/maplibre/geojson-diff.js';
import {
  cameraBearingSchema,
  cameraBoundsSchema,
  cameraDurationSchema,
  cameraLngLatSchema,
  cameraPaddingSchema,
  cameraPitchSchema,
  cameraZoomSchema,
  hasCameraTarget,
} from '../adapters/maplibre/schemas.js';
import type {
  ApplyStyleDocumentInput,
  ApplyStyleTransactionInput,
  InspectStyleInput,
  QueryMapFeaturesInput,
  RunMapCommandInput,
} from './contracts.js';

const jsonObjectSchema = z.record(z.string(), jsonValueSchema);
function descriptorSafeInputSchema<Schema extends z.ZodType>(
  schema: Schema,
): z.ZodType<z.output<Schema>> {
  return jsonValueSchema.pipe(schema as never) as z.ZodType<z.output<Schema>>;
}



const nonBlankString = z.string().trim().min(1);
const limit100Schema = z.number().int().safe().positive().max(100);
const byteLimitSchema = z.number().int().safe().positive().max(1_048_576);
const absoluteUrlSchema = z.string().url();
const imageOptionsSchema = z.object({
  pixelRatio: z.number().finite().positive().optional(),
  sdf: z.boolean().optional(),
  content: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
  stretchX: z.array(z.tuple([z.number(), z.number()])).optional(),
  stretchY: z.array(z.tuple([z.number(), z.number()])).optional(),
}).strict();
const uniqueNonBlankStringArray = z.array(nonBlankString).refine(
  (values) => new Set(values).size === values.length,
  'Values must not contain duplicates.',
);
const nonBlankStringArray = z.array(nonBlankString);
const inspectionFieldSchema = z.enum(['paint', 'layout', 'filter', 'zoom']);
const nonEmptyTransactionSchema = styleTransactionSchema;

const emptyTransactionSchema = z.object({
  operations: z.tuple([]),
  validate: z.boolean().optional(),
}).strict();
const transactionToolEnvelopeSchema = z.object({
  operations: z.array(jsonValueSchema),
  validate: z.boolean().optional(),
}).strict();

export const GEOJSON_OBJECT_TYPES = [
  'FeatureCollection', 'Feature', 'Point', 'MultiPoint',
  'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon', 'GeometryCollection',
] as const;

const modelGeoJsonObjectSchema = z.object({
  type: z.enum(GEOJSON_OBJECT_TYPES),
}).describe('Inline GeoJSON FeatureCollection, Feature, or Geometry.');

export const modelGeoJsonInputSchema = z.union([
  z.string().min(1),
  modelGeoJsonObjectSchema,
]).describe('GeoJSON URL or inline GeoJSON object.');

const modelCompactTransactionSchema = z.object({
  operations: z.array(
    z.object({ op: z.string().min(1) }).passthrough(),
  ).min(1),
  validate: z.boolean().optional(),
}).strict().describe('Transaction to validate (prefer applyStyleTransaction with dryRun: true for full op schemas).');

const sharedInspectBranches = [
  z.object({
    action: z.literal('listLayers').describe('Inspection action to run.'),
    query: z.string().optional().describe('Case-insensitive substring filter across layer id, type, source, and source-layer (listLayers).'),
    type: z.string().optional().describe('Exact MapLibre layer type filter, e.g. fill, line, symbol, circle (listLayers).'),
    source: nonBlankString.optional().describe('Exact source ID filter (listLayers).'),
    sourceLayer: nonBlankString.optional().describe('Substring filter on source-layer name (listLayers).'),
    limit: limit100Schema.optional().describe('Maximum items to return, 1-100 (listLayers, listSources, inspectLayers).'),
  }).strict(),
  z.object({
    action: z.literal('listSources'),
    limit: limit100Schema.optional(),
  }).strict(),
  z.object({
    action: z.literal('getLayer'),
    layerId: nonBlankString.describe('Exact layer ID to inspect (getLayer).'),
    fields: z.array(inspectionFieldSchema).optional().describe('Subset of layer fields to return: paint, layout, filter, zoom (getLayer, inspectLayers).'),
  }).strict(),
  z.object({
    action: z.literal('getSource'),
    sourceId: nonBlankString.describe('Exact source ID to inspect (getSource, listSourceLayers).'),
  }).strict(),
  z.object({ action: z.literal('getRoot') }).strict(),
  z.object({
    action: z.literal('getContext'),
    layerLimit: limit100Schema.optional().describe('Maximum layer summaries included in context, 1-100 (getContext).'),
  }).strict(),
  z.object({
    action: z.literal('inspectLayers'),
    layerIds: nonBlankStringArray.optional().describe('Specific layer IDs to inspect; omit to inspect leading layers up to limit (inspectLayers).'),
    fields: z.array(inspectionFieldSchema).optional(),
    limit: limit100Schema.optional(),
  }).strict(),
  z.object({ action: z.literal('getLayerCount') }).strict(),
  z.object({
    action: z.literal('validateDocument'),
    style: styleDocumentSchema.describe('Complete MapLibre style JSON document (version 8, sources, layers) to validate (validateDocument).'),
  }).strict(),
  z.object({ action: z.literal('validateCurrentMap') }).strict(),
  z.object({
    action: z.literal('listSourceLayers'),
    sourceId: nonBlankString.optional(),
  }).strict(),
] as const;

export const inspectStyleInputSchema: z.ZodType<InspectStyleInput> =
  descriptorSafeInputSchema(z.discriminatedUnion('action', [
    ...sharedInspectBranches,
    z.object({ action: z.literal('validateTransaction'), transaction: nonEmptyTransactionSchema }).strict(),
    z.object({ action: z.literal('analyzeGeoJson'), data: geoJsonAnalysisInputSchema, options: geoJsonAnalysisOptionsSchema.optional() }).strict(),
  ])) as z.ZodType<InspectStyleInput>;

export const inspectStyleModelInputSchema = z.discriminatedUnion('action', [
  ...sharedInspectBranches,
  z.object({
    action: z.literal('validateTransaction'),
    transaction: modelCompactTransactionSchema,
  }).strict(),
  z.object({
    action: z.literal('analyzeGeoJson'),
    data: modelGeoJsonInputSchema,
    options: geoJsonAnalysisOptionsSchema.optional().describe('Optional GeoJSON analysis limits and topValueLimit (analyzeGeoJson).'),
  }).strict(),
]);

const diffModeSchema = z.enum(['full', 'summary', 'none'])
  .describe('Diff detail: full (default), summary (folds large GeoJSON/source payloads), or none.');

export const applyStyleTransactionToolInputSchema: z.ZodType<ApplyStyleTransactionInput> =
  descriptorSafeInputSchema(z.object({
    transaction: transactionToolEnvelopeSchema,
    dryRun: z.boolean().optional(),
    diff: z.boolean().optional(),
    diffMode: diffModeSchema.optional(),
  }).strict()) as z.ZodType<ApplyStyleTransactionInput>;

export const applyStyleTransactionInputSchema: z.ZodType<ApplyStyleTransactionInput> =
  descriptorSafeInputSchema(z.object({
    transaction: z.union([emptyTransactionSchema, nonEmptyTransactionSchema]),
    dryRun: z.boolean().optional(),
    diff: z.boolean().optional(),
    diffMode: diffModeSchema.optional(),
  }).strict()) as z.ZodType<ApplyStyleTransactionInput>;

export const applyStyleTransactionModelInputSchema: z.ZodType<ApplyStyleTransactionInput> =
  descriptorSafeInputSchema(z.object({
    transaction: nonEmptyTransactionSchema.describe('Atomic list of style operations to apply in order.'),
    dryRun: z.boolean().optional().describe('Validate and preview diff without applying to the live map (default false).'),
    diff: z.boolean().optional().describe('Include style diff entries in the receipt (default true).'),
    diffMode: diffModeSchema.optional(),
  }).strict()) as z.ZodType<ApplyStyleTransactionInput>;

export const applyStyleDocumentInputSchema: z.ZodType<ApplyStyleDocumentInput> =
  descriptorSafeInputSchema(z.object({
    source: z.discriminatedUnion('kind', [
      z.object({
        kind: z.literal('style').describe('Source kind: inline style document or remote style URL.'),
        style: styleDocumentSchema.describe('Complete validated MapLibre style JSON object (version 8).'),
      }).strict(),
      z.object({
        kind: z.literal('url'),
        url: absoluteUrlSchema.describe('Absolute http(s) URL pointing to a MapLibre style JSON document.'),
      }).strict(),
    ]).describe('Inline MapLibre style JSON or absolute style URL to apply.'),
    diff: z.boolean().optional().describe('Include style diff entries in the receipt (default true).'),
    diffMode: diffModeSchema.optional(),
  }).strict()) as z.ZodType<ApplyStyleDocumentInput>;

const featureStateTargetSchema = z.object({
  source: nonBlankString.describe('Source ID containing the feature.'),
  sourceLayer: nonBlankString.optional().describe('Vector source-layer name (required for vector tile sources).'),
  id: z.union([nonBlankString, z.number().finite()]).describe('Feature ID (string or finite number).'),
}).strict().describe('Target feature identifier.');

const modelGeoJsonSourceDiffSchema = z.object({
  removeAll: z.boolean().optional().describe('Clear existing features first.'),
  remove: z.array(z.union([z.string(), z.number().finite()])).optional().describe('Feature IDs to remove.'),
  add: z.array(z.record(z.string(), z.unknown())).optional().describe('GeoJSON Feature objects to add.'),
  update: z.array(z.object({
    id: z.union([z.string(), z.number().finite()]),
    newGeometry: z.record(z.string(), z.unknown()).optional(),
    removeAllProperties: z.boolean().optional(),
    removeProperties: z.array(z.string()).optional(),
    addOrUpdateProperties: z.array(z.object({
      key: z.string(),
      value: z.unknown(),
    }).strict()).optional(),
  }).strict()).optional().describe('Per-feature geometry/property updates.'),
}).strict().describe('Incremental GeoJSON diff (updateGeoJsonData).');

const sharedRunMapCommandBranches = [
  z.object({
    action: z.literal('setSourceTileLodParams'),
    maxZoomLevelsOnScreen: z.number().finite().positive().describe('Maximum zoom levels visible simultaneously (setSourceTileLodParams).'),
    tileCountMaxMinRatio: z.number().finite().positive().describe('Max-to-min tile count ratio (setSourceTileLodParams).'),
    sourceId: nonBlankString.optional(),
  }).strict(),
  z.object({
    action: z.literal('removeFeatureState'),
    target: featureStateTargetSchema,
    key: nonBlankString.optional().describe('Specific feature-state key to remove; omit to clear all keys (removeFeatureState).'),
  }).strict(),
  z.object({
    action: z.literal('listImages'),
    limit: limit100Schema.optional().describe('Maximum items to return, 1-100 (listImages, listSprites).'),
  }).strict(),
  z.object({
    action: z.literal('addImageFromUrl'),
    imageId: nonBlankString.describe('Style image identifier (addImageFromUrl, removeImage).'),
    url: nonBlankString.describe('Image or sprite URL to load (addImageFromUrl, addSprite).'),
    options: imageOptionsSchema.optional().describe('Optional pixelRatio, sdf, content, stretchX, stretchY (addImageFromUrl).'),
    overwrite: z.boolean().optional().describe('Replace an existing image or sprite with the same ID (addImageFromUrl, addSprite).'),
  }).strict(),
  z.object({
    action: z.literal('removeImage'),
    imageId: nonBlankString,
  }).strict(),
  z.object({
    action: z.literal('listSprites'),
    limit: limit100Schema.optional(),
  }).strict(),
  z.object({
    action: z.literal('addSprite'),
    spriteId: nonBlankString.describe('Style sprite identifier (addSprite, removeSprite).'),
    url: nonBlankString,
    overwrite: z.boolean().optional(),
  }).strict(),
  z.object({
    action: z.literal('removeSprite'),
    spriteId: nonBlankString,
  }).strict(),
  z.object({
    action: z.literal('getViewport'),
  }).strict(),
  z.object({
    action: z.literal('jumpTo'),
    center: cameraLngLatSchema.optional().describe('Target map center [lng, lat] (jumpTo, flyTo).'),
    zoom: cameraZoomSchema.optional().describe('Target zoom level 0-24 (jumpTo, flyTo).'),
    bearing: cameraBearingSchema.optional().describe('Target bearing in degrees -360..360 (jumpTo, flyTo, fitBounds).'),
    pitch: cameraPitchSchema.optional().describe('Target pitch in degrees 0-85 (jumpTo, flyTo, fitBounds).'),
  }).strict().refine(hasCameraTarget, 'At least one of center, zoom, bearing, or pitch must be provided.'),
  z.object({
    action: z.literal('flyTo'),
    center: cameraLngLatSchema.optional(),
    zoom: cameraZoomSchema.optional(),
    bearing: cameraBearingSchema.optional(),
    pitch: cameraPitchSchema.optional(),
    duration: cameraDurationSchema.optional().describe('Animation duration in ms, 0-10000 (flyTo, fitBounds).'),
  }).strict().refine(hasCameraTarget, 'At least one of center, zoom, bearing, or pitch must be provided.'),
  z.object({
    action: z.literal('fitBounds'),
    bounds: cameraBoundsSchema.describe('Geographic bounding box [[west, south], [east, north]] (fitBounds).'),
    padding: cameraPaddingSchema.optional().describe('Viewport padding in pixels or { top, bottom, left, right } (fitBounds).'),
    maxZoom: cameraZoomSchema.optional().describe('Maximum zoom level when fitting bounds, 0-24 (fitBounds).'),
    bearing: cameraBearingSchema.optional(),
    pitch: cameraPitchSchema.optional(),
    duration: cameraDurationSchema.optional(),
  }).strict(),
] as const;

export const runMapCommandInputSchema: z.ZodType<RunMapCommandInput> =
  descriptorSafeInputSchema(z.discriminatedUnion('action', [
    z.object({ action: z.literal('updateGeoJsonData'), sourceId: nonBlankString, diff: runtimeGeoJsonSourceDiffSchema }).strict(),
    z.object({ action: z.literal('setFeatureState'), target: featureStateTargetSchema, state: jsonObjectSchema }).strict(),
    z.object({ action: z.literal('setGlobalState'), propertyName: nonBlankString, value: jsonValueSchema }).strict(),
    ...sharedRunMapCommandBranches,
  ])) as z.ZodType<RunMapCommandInput>;

export const runMapCommandModelInputSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('updateGeoJsonData').describe('Runtime map command action to execute.'),
    sourceId: nonBlankString.describe('Target source ID (updateGeoJsonData, optional for setSourceTileLodParams).'),
    diff: modelGeoJsonSourceDiffSchema,
  }).strict(),
  z.object({
    action: z.literal('setFeatureState'),
    target: featureStateTargetSchema,
    state: z.record(z.string(), z.unknown()).describe('Key/value feature state object to merge (setFeatureState).'),
  }).strict(),
  z.object({
    action: z.literal('setGlobalState'),
    propertyName: nonBlankString.describe('Global style state property name (setGlobalState).'),
    value: z.unknown().describe('JSON value to assign to the global state property (setGlobalState).'),
  }).strict(),
  ...sharedRunMapCommandBranches,
]);

const featureGeometrySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('viewport').describe('Query geometry kind: viewport, point, or bounds.') }).strict(),
  z.object({ kind: z.literal('point'), point: z.tuple([z.number(), z.number()]).describe('Screen pixel coordinates [x, y].') }).strict(),
  z.object({
    kind: z.literal('bounds'),
    bounds: z.tuple([
      z.tuple([z.number(), z.number()]),
      z.tuple([z.number(), z.number()]),
    ]).describe('Screen pixel bounding box [[x1, y1], [x2, y2]].'),
  }).strict(),
]).describe('Screen-space query geometry for rendered features (default viewport).');
const featureProjectionShape = {
  filter: expressionFilterSchema.optional().describe('MapLibre expression-syntax filter array, e.g. ["==", ["get", "kind"], "road"].'),
  propertyAllowlist: uniqueNonBlankStringArray.optional().describe('Only include these feature property keys in returned GeoJSON.'),
  limit: limit100Schema.optional().describe('Maximum number of features to return, 1-100.'),
  maxSerializedBytes: byteLimitSchema.optional().describe('Maximum UTF-8 JSON bytes for the result payload.'),
};

export const queryMapFeaturesInputSchema: z.ZodType<QueryMapFeaturesInput> =
  descriptorSafeInputSchema(z.discriminatedUnion('target', [
    z.object({
      target: z.literal('source').describe('Query target: source (loaded tile data) or rendered (visible screen features).'),
      sourceId: nonBlankString.describe('Source ID to query (required when target is source).'),
      sourceLayer: nonBlankString.optional().describe('Vector tile source-layer name (target: source).'),
      ...featureProjectionShape,
    }).strict(),
    z.object({
      target: z.literal('rendered'),
      geometry: featureGeometrySchema.optional(),
      layerIds: uniqueNonBlankStringArray.optional().describe('Restrict rendered query to these style layer IDs (target: rendered).'),
      ...featureProjectionShape,
    }).strict(),
  ])) as z.ZodType<QueryMapFeaturesInput>;
