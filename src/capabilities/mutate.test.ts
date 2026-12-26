import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Map as MapLibreMap, StyleSpecification } from 'maplibre-gl';
import type { CapabilityResult, ApplyStyleDocumentInput, ApplyStyleTransactionInput, MapToolContext, StyleMutationReceipt } from './contracts.js';
import { executeApplyStyleDocument, executeApplyStyleTransaction } from './mutate.js';
import { MapStyleAuthority } from './map-authority.js';

const authorityFor = (options: {
  getMap: () => MapLibreMap | null;
  getContext?: () => MapToolContext;
}) => () => {
  const map = options.getMap();
  return map === null ? null : new MapStyleAuthority(map, {
    ...(options.getContext === undefined ? {} : { getContext: options.getContext }),
  });
};
const createApplyStyleTransactionTool = (options: {
  getMap: () => MapLibreMap | null;
  getContext?: () => MapToolContext;
}) => ({
  execute: (input: unknown, execution?: { abortSignal?: AbortSignal }) =>
    executeApplyStyleTransaction(authorityFor(options), input, execution),
});
const createApplyStyleDocumentTool = (options: {
  getMap: () => MapLibreMap | null;
  getContext?: () => MapToolContext;
}) => ({
  execute: (input: unknown, execution?: { abortSignal?: AbortSignal }) =>
    executeApplyStyleDocument(authorityFor(options), input, execution),
});

type EventName = 'style.load' | 'error';
type Listener = (event: { type: EventName; error?: Error }) => void;

class FakeMap {
  loaded = false;
  getStyleCalls = 0;
  setStyleCalls: Array<{ style: StyleSpecification | string; options: { diff?: boolean } | undefined }> = [];
  style: StyleSpecification;
  onSetStyle?: (style: StyleSpecification | string) => void;
  private readonly listeners = new Map<EventName, Set<Listener>>();

  constructor(style: StyleSpecification, readonly throwOnGet = false) { this.style = style; }
  getStyle(): StyleSpecification {
    this.getStyleCalls += 1;
    if (this.throwOnGet) throw new Error('unavailable');
    return this.style;
  }

  isStyleLoaded(): boolean { return this.loaded; }
  on(type: EventName, listener: Listener): { unsubscribe(): void } {
    const listeners = this.listeners.get(type) ?? new Set<Listener>();
    listeners.add(listener); this.listeners.set(type, listeners);
    return { unsubscribe: () => listeners.delete(listener) };
  }
  off(type: EventName, listener: Listener): this { this.listeners.get(type)?.delete(listener); return this; }
  emit(type: EventName, error?: Error): void {
    for (const listener of this.listeners.get(type) ?? []) listener({ type, error });
  }
  setStyle(style: StyleSpecification | string, options?: { diff?: boolean }): this {
    this.setStyleCalls.push({ style, options });
    this.loaded = false;
    if (this.onSetStyle !== undefined) {
      this.onSetStyle(style);
      return this;
    }
    if (typeof style !== 'string') this.style = style;
    this.loaded = true;
    for (const listener of this.listeners.get('style.load') ?? []) listener({ type: 'style.load' });
    return this;
  }
  asMap(): MapLibreMap { return this as unknown as MapLibreMap; }
}

const style = (): StyleSpecification => ({
  version: 8,
  sources: {
    base: { type: 'vector', tiles: ['https://example.test/{z}/{x}/{y}.pbf'] },
    geo: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
  },
  layers: [{ id: 'roads', type: 'line', source: 'base', 'source-layer': 'roads', paint: { 'line-color': '#000' } }],
});

const transaction = (color = '#f00'): ApplyStyleTransactionInput => ({
  transaction: { operations: [{ op: 'setLayerProperties', layerId: 'roads', paint: { 'line-color': color } }] },
});

const receipt = (result: CapabilityResult<StyleMutationReceipt>): StyleMutationReceipt => {
  assert.equal(result.success, true);
  if (!result.success) throw new Error('Expected mutation success.');
  return result.data;
};

describe('unified mutation tools', () => {
  it('returns the empty transaction wrapper no-op before Map or context access', async () => {
    let getMapCalls = 0;
    let getContextCalls = 0;
    const empty = await createApplyStyleTransactionTool({
      getMap: () => { getMapCalls += 1; return null; },
      getContext: () => { getContextCalls += 1; return {}; },
    }).execute({ transaction: { operations: [] } });
    assert.deepEqual(empty, {
      success: true,
      message: 'Style transaction completed without changes.',
      data: { applied: false, noOp: true, changedLayers: [], changedSources: [], diff: [], warnings: [], truncated: false, styleAuthority: 'not-checked' },
    });
    assert.equal(getMapCalls, 0); assert.equal(getContextCalls, 0);
  });
  it('preserves the strict core unknown-operation error before Map or context access', async () => {
    let getMapCalls = 0;
    let getContextCalls = 0;
    const input = { transaction: { operations: [{ op: 'unknownOp' }] } };
    const result = await createApplyStyleTransactionTool({
      getMap: () => { getMapCalls += 1; return null; },
      getContext: () => { getContextCalls += 1; return {}; },
    }).execute(input as never);
    assert.equal(result.success, false);
    if (!result.success) {
      assert.equal(result.error.code, 'INVALID_INPUT');
      assert.equal(result.error.message, "Invalid discriminator value. Expected 'setLayerProperties' | 'setStyleRootProperties' | 'setLayerFilter' | 'setGeoJsonSourceFilter' | 'addSource' | 'duplicateSource' | 'renameSource' | 'removeSource' | 'patchSource' | 'setGeoJsonData' | 'duplicateLayer' | 'moveLayer' | 'reorderLayers' | 'removeLayer' | 'addLayerFromSource' | 'addGeoJsonLayer' | 'addLayerDefinition' | 'deepMergeLayerDefinition' | 'replaceLayerDefinition' | 'deepMergeSourceDefinition' | 'replaceSourceDefinition' | 'replaceRootProperty' | 'shallowPatchRootProperty'");
      assert.equal(result.error.path, '/transaction/operations/0/op');
    }
    assert.equal(getMapCalls, 0); assert.equal(getContextCalls, 0);
  });

  it('preserves the strict core operation-limit error before Map or context access', async () => {
    let getMapCalls = 0;
    let getContextCalls = 0;
    const result = await createApplyStyleTransactionTool({
      getMap: () => { getMapCalls += 1; return null; },
      getContext: () => { getContextCalls += 1; return {}; },
    }).execute({
      transaction: {
        operations: Array.from(
          { length: 101 },
          () => ({ op: 'setStyleRootProperties', properties: {} }),
        ),
      },
    } as never);
    assert.equal(result.success, false);
    if (!result.success) {
      assert.equal(result.error.code, 'INVALID_INPUT');
      assert.equal(result.error.message, 'Too many operations');
      assert.equal(result.error.path, '/transaction/operations');
    }
    assert.equal(getMapCalls, 0); assert.equal(getContextCalls, 0);
  });

  it('runs dry transactions against the validated current style without applying it', async () => {
    const map = new FakeMap(style());
    const result = await createApplyStyleTransactionTool({ getMap: () => map.asMap() }).execute({ ...transaction(), dryRun: true });
    const data = receipt(result);
    assert.equal(data.applied, false); assert.equal(data.noOp, false); assert.equal(data.styleAuthority, 'not-checked');
    assert.deepEqual(data.changedLayers, ['roads']); assert.equal(map.setStyleCalls.length, 0);
    assert.equal('style' in data, false);
  });

  it('applies nonempty transactions with requested diff behavior and ordered receipt IDs', async () => {
    const map = new FakeMap(style());
    const result = await createApplyStyleTransactionTool({ getMap: () => map.asMap() }).execute({ ...transaction(), diff: false });
    const data = receipt(result);
    assert.equal(data.applied, true); assert.equal(data.noOp, false); assert.equal(data.styleAuthority, 'current');
    assert.deepEqual(data.changedLayers, ['roads']); assert.equal('diff' in data, false);
    assert.equal(map.setStyleCalls[0]?.options?.diff, false); assert.equal('style' in data, false);
  });

  it('keeps successful nonempty no-change transactions distinct from the wrapper no-op', async () => {
    const map = new FakeMap(style());
    const result = await createApplyStyleTransactionTool({ getMap: () => map.asMap() }).execute({
      transaction: { operations: [{ op: 'setStyleRootProperties', properties: {} }] },
    });
    const data = receipt(result);
    assert.equal(data.noOp, false); assert.equal(data.applied, false); assert.deepEqual(data.diff, []);
  });

  it('accepts native GeoJSON and scalar URLs for setGeoJsonData unchanged', async () => {
    const geoJson = { type: 'FeatureCollection' as const, features: [{ type: 'Feature' as const, properties: { n: 1 }, geometry: { type: 'Point' as const, coordinates: [0, 0] as [number, number] } }] };
    for (const data of [geoJson, 'https://example.test/data.geojson']) {
      const map = new FakeMap(style());
      const result = await createApplyStyleTransactionTool({ getMap: () => map.asMap() }).execute({
        transaction: { operations: [{ op: 'setGeoJsonData', sourceId: 'geo', data }] },
      });
      assert.equal(receipt(result).applied, true);
    }
  });

  it('returns strict validation and map authority failures without success leakage', async () => {
    const invalid = await createApplyStyleTransactionTool({ getMap: () => null }).execute({ transaction: { operations: [{ op: 'removeLayer', layerId: '' }] } } as never);
    assert.equal(invalid.success, false); if (!invalid.success) assert.equal(invalid.error.code, 'INVALID_INPUT');
    const unavailable = await createApplyStyleTransactionTool({ getMap: () => null }).execute(transaction());
    assert.equal(unavailable.success, false); if (!unavailable.success) assert.equal(unavailable.error.code, 'MAP_NOT_READY');
  });

  it('applies native documents and absolute URLs, rejects relative URLs before Map access, and omits styles', async () => {
    const document: ApplyStyleDocumentInput = { source: { kind: 'style', style: style() as never } };
    const map = new FakeMap(style());
    const documentResult = await createApplyStyleDocumentTool({ getMap: () => map.asMap() }).execute(document);
    assert.equal(documentResult.success, true); if (documentResult.success) assert.equal('style' in documentResult.data, false);
    const urlMap = new FakeMap(style());
    const urlResult = await createApplyStyleDocumentTool({ getMap: () => urlMap.asMap() }).execute({ source: { kind: 'url', url: 'https://example.test/style.json' }, diff: false });
    assert.equal(urlResult.success, true); assert.equal(urlMap.setStyleCalls[0]?.style, 'https://example.test/style.json');
    let calls = 0;
    const relative = await createApplyStyleDocumentTool({ getMap: () => { calls += 1; return map.asMap(); } }).execute({ source: { kind: 'url', url: '/style.json' } } as never);
    assert.equal(relative.success, false); if (!relative.success) assert.equal(relative.error.code, 'INVALID_INPUT');
    assert.equal(calls, 0);
    const invalid = await createApplyStyleDocumentTool({
      getMap: () => new FakeMap(style()).asMap(),
    }).execute({
      source: { kind: 'style', style: { version: 8, sources: {}, layers: [{ id: 'broken', type: 'line' }] } },
    } as never);
    assert.equal(invalid.success, false);
    if (!invalid.success) assert.equal(invalid.error.code, 'STYLE_INVALID');
  });
  it('keeps rollback failure information in failure details and never in successful receipts', async () => {
    const map = new FakeMap(style());
    map.onSetStyle = () => map.emit('error', new Error('install failed'));
    const result = await createApplyStyleTransactionTool({ getMap: () => map.asMap() }).execute(transaction());
    assert.equal(result.success, false);
    if (!result.success) assert.equal('rollback' in (result.error.details ?? {}), true);
  });

  it('aborts before any mutation when the execution signal is already aborted', async () => {
    const map = new FakeMap(style());
    const controller = new AbortController();
    controller.abort();
    const result = await createApplyStyleTransactionTool({
      getMap: () => map.asMap(),
    }).execute(transaction(), { abortSignal: controller.signal });
    assert.equal(result.success, false);
    if (result.success) throw new Error('Expected abort failure.');
    assert.equal(result.error.code, 'TIMEOUT');
    assert.deepEqual(result.error.details, { reason: 'aborted' });
    assert.deepEqual(map.setStyleCalls, []);
  });

  it('folds large GeoJSON diff entries when diffMode is summary and omits diff when none', async () => {
    const map = new FakeMap(style());
    const features = Array.from({ length: 40 }, (_, index) => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [100 + index * 0.1, 30 + index * 0.1] },
      properties: { id: index, name: `point-${index}` },
    }));
    const summaryResult = await createApplyStyleTransactionTool({ getMap: () => map.asMap() }).execute({
      transaction: {
        operations: [{
          op: 'addGeoJsonLayer',
          sourceId: 'pts',
          layerId: 'pts-circle',
          type: 'circle',
          data: { type: 'FeatureCollection', features },
        }],
      },
      diffMode: 'summary',
    });
    assert.equal(summaryResult.success, true);
    if (!summaryResult.success) throw new Error('Expected summary mutation success.');
    const sourceEntry = summaryResult.data.diff?.find((entry) => entry.target.kind === 'source');
    const after = sourceEntry?.after as { data?: { summarized?: boolean; featureCount?: number } } | undefined;
    assert.equal(after?.data?.summarized, true);
    assert.equal(after?.data?.featureCount, 40);

    const noneResult = await createApplyStyleTransactionTool({ getMap: () => map.asMap() }).execute({
      transaction: {
        operations: [{ op: 'setLayerProperties', layerId: 'roads', paint: { 'line-width': 3 } }],
      },
      diffMode: 'none',
    });
    assert.equal(noneResult.success, true);
    if (!noneResult.success) throw new Error('Expected none mutation success.');
    assert.equal(noneResult.data.diff, undefined);
  });
});
