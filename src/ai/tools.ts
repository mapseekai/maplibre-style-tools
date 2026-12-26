import { tool, type Tool, type ToolExecutionOptions } from 'ai';
import type { Map as MapLibreMap } from 'maplibre-gl';

import { MapStyleAuthority } from '../capabilities/map-authority.js';
import { capabilityModelJsonSchemaZod } from '../capabilities/model-schema.js';
import { capabilityRegistry } from '../capabilities/registry.js';
import type {
  AuthoritySource,
  RuntimeAuthority,
  StyleAuthority,
} from '../capabilities/authority.js';
import type {
  ApplyStyleDocumentInput,
  ApplyStyleTransactionInput,
  CapabilityResult,
  FeatureQueryProjection,
  InspectStyleInput,
  InspectionProjection,
  MapCommandReceipt,
  MapToolContext,
  QueryMapFeaturesInput,
  RunMapCommandInput,
  StyleMutationReceipt,
} from '../capabilities/index.js';
import type { RuntimeImageLoader } from '../adapters/maplibre/index.js';

export type MapAccessor = () => MapLibreMap | null;
export interface CreateMapLibreStyleToolsOptions {
  getMap: MapAccessor;
  getContext?: () => MapToolContext;
  imageLoader?: RuntimeImageLoader;
  needsApproval?: boolean | Partial<Record<keyof MapLibreStyleTools, boolean>>;
}

export type MapLibreAiTool<TInput, TData> =
  Tool<TInput, CapabilityResult<TData>> & {
    execute(input: TInput, options?: ToolExecutionOptions<unknown>): Promise<CapabilityResult<TData>>;
  };
export type MapLibreStyleTools = {
  inspectStyle: MapLibreAiTool<InspectStyleInput, InspectionProjection>;
  applyStyleTransaction: MapLibreAiTool<ApplyStyleTransactionInput, StyleMutationReceipt>;
  applyStyleDocument: MapLibreAiTool<ApplyStyleDocumentInput, StyleMutationReceipt>;
  runMapCommand: MapLibreAiTool<RunMapCommandInput, MapCommandReceipt>;
  queryMapFeatures: MapLibreAiTool<QueryMapFeaturesInput, FeatureQueryProjection>;
};

const TOOL_TITLES: Readonly<Record<keyof MapLibreStyleTools, string>> = Object.freeze({
  inspectStyle: 'Inspect MapLibre style',
  applyStyleTransaction: 'Apply MapLibre style transaction',
  applyStyleDocument: 'Apply MapLibre style document',
  runMapCommand: 'Run MapLibre map command',
  queryMapFeatures: 'Query MapLibre features',
});

const TOOL_INPUT_EXAMPLES: Readonly<Record<keyof MapLibreStyleTools, Array<{ input: Record<string, unknown> }>>> = Object.freeze({
  inspectStyle: [
    { input: { action: 'getContext' } },
    { input: { action: 'getLayer', layerId: 'roads', fields: ['paint', 'layout', 'filter'] } },
  ],
  applyStyleTransaction: [
    {
      input: {
        transaction: {
          operations: [
            { op: 'setLayerProperties', layerId: 'roads', paint: { 'line-color': '#ef4444', 'line-width': 2 } },
            { op: 'setLayerFilter', layerId: 'roads', mode: 'replace', filter: ['==', ['get', 'class'], 'primary'] },
          ],
        },
        diffMode: 'summary',
      },
    },
  ],
  applyStyleDocument: [
    { input: { source: { kind: 'url', url: 'https://demotiles.maplibre.org/style.json' }, diffMode: 'none' } },
  ],
  runMapCommand: [
    { input: { action: 'getViewport' } },
    { input: { action: 'flyTo', center: [116.4, 39.9], zoom: 10, duration: 800 } },
  ],
  queryMapFeatures: [
    { input: { target: 'rendered', layerIds: ['roads'], propertyAllowlist: ['name', 'class'], limit: 20 } },
  ],
});

const resolveNeedsApproval = (
  option: CreateMapLibreStyleToolsOptions['needsApproval'],
  name: keyof MapLibreStyleTools,
): boolean | undefined => {
  if (typeof option === 'boolean') return option;
  return option?.[name];
};

const wrap = <TData>(
  name: keyof MapLibreStyleTools,
  needsApprovalOption: CreateMapLibreStyleToolsOptions['needsApproval'],
  execute: (
    rawInput: unknown,
    execution: { abortSignal?: AbortSignal },
  ) => Promise<CapabilityResult<TData>> | CapabilityResult<TData>,
) => {
  const needsApproval = resolveNeedsApproval(needsApprovalOption, name);
  return tool({
    title: TOOL_TITLES[name],
    description: capabilityRegistry[name].description,
    inputSchema: capabilityModelJsonSchemaZod(name),
    inputExamples: TOOL_INPUT_EXAMPLES[name],
    ...(needsApproval === undefined ? {} : { needsApproval }),
    execute: async (rawInput, execution) => execute(rawInput, {
      ...(execution?.abortSignal === undefined
        ? {} : { abortSignal: execution.abortSignal }),
    }),
  });
};

export function createMapLibreStyleTools(
  options: CreateMapLibreStyleToolsOptions,
): MapLibreStyleTools {
  const authority: AuthoritySource<StyleAuthority & RuntimeAuthority> = () => {
    let map: MapLibreMap | null;
    try {
      map = options.getMap();
    } catch {
      map = null;
    }
    return map === null
      ? null
      : new MapStyleAuthority(map, {
        ...(options.getContext === undefined ? {} : { getContext: options.getContext }),
        ...(options.imageLoader === undefined ? {} : { imageLoader: options.imageLoader }),
      });
  };
  return {
    inspectStyle: wrap(
      'inspectStyle',
      options.needsApproval,
      (input) => capabilityRegistry.inspectStyle.execute(authority, input),
    ) as unknown as MapLibreAiTool<InspectStyleInput, InspectionProjection>,
    applyStyleTransaction: wrap(
      'applyStyleTransaction',
      options.needsApproval,
      (input, execution) => capabilityRegistry.applyStyleTransaction.execute(authority, input, execution),
    ) as unknown as MapLibreAiTool<ApplyStyleTransactionInput, StyleMutationReceipt>,
    applyStyleDocument: wrap(
      'applyStyleDocument',
      options.needsApproval,
      (input, execution) => capabilityRegistry.applyStyleDocument.execute(authority, input, execution),
    ) as unknown as MapLibreAiTool<ApplyStyleDocumentInput, StyleMutationReceipt>,
    runMapCommand: wrap(
      'runMapCommand',
      options.needsApproval,
      (input, execution) => capabilityRegistry.runMapCommand.execute(authority, input, execution),
    ) as unknown as MapLibreAiTool<RunMapCommandInput, MapCommandReceipt>,
    queryMapFeatures: wrap(
      'queryMapFeatures',
      options.needsApproval,
      (input) => capabilityRegistry.queryMapFeatures.execute(authority, input),
    ) as unknown as MapLibreAiTool<QueryMapFeaturesInput, FeatureQueryProjection>,
  };
}
