import type { MapStyleApplyResult } from '../adapters/maplibre/types.js';
import { applyStyleTransaction, createStyleToolError, styleTransactionSchema } from '../core/index.js';
import type { JsonValue, StyleDiffEntry, StyleDocument, StyleToolError, StyleWarning } from '../core/index.js';
import { boundStyleMutationReceipt, invalidInputFailure, jsonUtf8ByteLength, toFailure } from './boundary.js';
import { rankSuggestions } from '../core/validation.js';
import type { AuthoritySource, StyleAuthority } from './authority.js';
import { authorityNotReadyError } from './authority.js';
import type {
  CapabilityResult,
  DiffMode,
  StyleMutationReceipt,
} from './contracts.js';
import { applyStyleDocumentInputSchema, applyStyleTransactionToolInputSchema } from './schemas.js';

export const APPLY_STYLE_TRANSACTION_DESCRIPTION =
  'Apply an atomic list of MapLibre style operations (setLayerProperties, setLayerFilter, addGeoJsonLayer, duplicateLayer, moveLayer, sources, root). Filters must use expression syntax such as ["==", ["get", "kind"], "road"]; set paint/layout properties to null to clear them; use dryRun: true to validate without mutating.';
export const APPLY_STYLE_DOCUMENT_DESCRIPTION =
  'Replace the current MapLibre map style with a validated style JSON document or an absolute style URL.';

const EMPTY_TRANSACTION_MESSAGE = 'Style transaction completed without changes.';
export const TRANSACTION_MESSAGE = 'Style transaction completed.';
export const DOCUMENT_MESSAGE = 'Style document completed.';

const transactionIssuePath = (path: PropertyKey[]): string =>
  `/transaction${path.length === 0 ? '' : `/${path.map((part) => String(part).replace(/~/g, '~0').replace(/\//g, '~1')).join('/')}`}`;

type MutationResult = {
  applied: boolean;
  changedLayers: string[];
  changedSources: string[];
  diff: StyleDiffEntry[];
  warnings: StyleWarning[];
  styleAuthority: 'current' | 'not-checked';
};

const SUMMARY_VALUE_BYTE_THRESHOLD = 1_024;

const resolveDiffMode = (input: { diff?: boolean; diffMode?: DiffMode }): DiffMode =>
  input.diffMode ?? (input.diff === false ? 'none' : 'full');

const summarizeLargeValue = (value: JsonValue): JsonValue => {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const record = value as Record<string, JsonValue>;
    if (
      record.type === 'geojson'
      && typeof record.data === 'object'
      && record.data !== null
      && !Array.isArray(record.data)
    ) {
      const dataBytes = jsonUtf8ByteLength(record.data);
      if (dataBytes > SUMMARY_VALUE_BYTE_THRESHOLD) {
        const data = record.data as Record<string, JsonValue>;
        return {
          ...record,
          data: {
            summarized: true,
            bytes: dataBytes,
            ...(typeof data.type === 'string' ? { geoJsonType: data.type } : {}),
            ...(Array.isArray(data.features) ? { featureCount: data.features.length } : {}),
          },
        };
      }
    }
    const bytes = jsonUtf8ByteLength(value);
    if (bytes <= SUMMARY_VALUE_BYTE_THRESHOLD) return value;
    return {
      summarized: true,
      bytes,
      ...(typeof record.type === 'string' ? { type: record.type } : {}),
      ...(Array.isArray(record.features) ? { featureCount: record.features.length } : {}),
    };
  }
  const bytes = jsonUtf8ByteLength(value);
  return bytes <= SUMMARY_VALUE_BYTE_THRESHOLD ? value : { summarized: true, bytes };
};

const projectDiff = (
  diff: StyleDiffEntry[],
  mode: DiffMode,
): StyleDiffEntry[] | undefined => {
  if (mode === 'none') return undefined;
  if (mode === 'full') return diff;
  return diff.map((entry) => ({
    ...entry,
    ...(entry.before === undefined ? {} : { before: summarizeLargeValue(entry.before) }),
    ...(entry.after === undefined ? {} : { after: summarizeLargeValue(entry.after) }),
  }));
};

export const receipt = (
  message: string,
  result: MutationResult,
  diff: boolean | DiffMode,
): CapabilityResult<StyleMutationReceipt> => {
  const mode: DiffMode = typeof diff === 'boolean' ? (diff ? 'full' : 'none') : diff;
  const projectedDiff = projectDiff(result.diff, mode);
  return boundStyleMutationReceipt({
    message,
    applied: result.applied,
    noOp: false,
    changedLayers: result.changedLayers,
    changedSources: result.changedSources,
    ...(projectedDiff === undefined ? {} : { diff: projectedDiff }),
    warnings: result.warnings,
    styleAuthority: result.styleAuthority,
  });
};
const enrichNotFound = (
  error: StyleToolError,
  style: StyleDocument | undefined,
): StyleToolError => {
  if (error.code !== 'NOT_FOUND' || style === undefined || error.details?.suggestions !== undefined) {
    return error;
  }
  const layerId = typeof error.details?.layerId === 'string' ? error.details.layerId : undefined;
  const sourceId = typeof error.details?.sourceId === 'string' ? error.details.sourceId : undefined;
  const suggestions = layerId !== undefined
    ? rankSuggestions(layerId, style.layers.map((layer) => layer.id))
    : sourceId !== undefined
      ? rankSuggestions(sourceId, Object.keys(style.sources))
      : [];
  if (suggestions.length === 0) return error;
  return createStyleToolError(
    error.code,
    error.message,
    error.path,
    { ...(error.details ?? {}), suggestions },
  );
};

const failure = (result: Extract<MapStyleApplyResult, { ok: false }>) => {
  const style = result.styleAuthority === 'unavailable' ? undefined : result.style;
  const primary = enrichNotFound(result.error, style);
  if (result.rolledBack === undefined && result.rollbackError === undefined) {
    return toFailure(primary);
  }
  const rollback = {
    ...(result.rolledBack === undefined ? {} : { rolledBack: result.rolledBack }),
    ...(result.rollbackError === undefined ? {} : {
      error: {
        code: result.rollbackError.code,
        message: result.rollbackError.message,
        ...(result.rollbackError.path === undefined ? {} : { path: result.rollbackError.path }),
        ...(result.rollbackError.details === undefined ? {} : { details: result.rollbackError.details }),
      },
    }),
  };
  return toFailure(createStyleToolError(
    primary.code,
    primary.message,
    primary.path,
    { ...(primary.details ?? {}), rollback },
  ));
};


export const executeApplyStyleTransaction = async (
  getAuthority: AuthoritySource<StyleAuthority>,
  rawInput: unknown,
  execution: { abortSignal?: AbortSignal } = {},
): Promise<CapabilityResult<StyleMutationReceipt>> => {
    const parsedInput = applyStyleTransactionToolInputSchema.safeParse(rawInput);
    if (!parsedInput.success) return invalidInputFailure(parsedInput.error);
    const input = parsedInput.data;
    const diffMode = resolveDiffMode(input);
    const includeDiff = diffMode !== 'none';
    if (input.transaction.operations.length === 0) {
      return boundStyleMutationReceipt({
        message: EMPTY_TRANSACTION_MESSAGE,
        applied: false,
        noOp: true,
        changedLayers: [],
        changedSources: [],
        ...(includeDiff ? { diff: [] } : {}),
        warnings: [],
        styleAuthority: 'not-checked',
      });
    }

    const parsedTransaction = styleTransactionSchema.safeParse(input.transaction);
    if (!parsedTransaction.success) {
      const issue = parsedTransaction.error.issues[0];
      return toFailure(createStyleToolError(
        'INVALID_INPUT',
        issue?.message ?? 'Tool input is invalid.',
        transactionIssuePath(issue?.path ?? []),
      ));
    }
    const transaction = parsedTransaction.data;

    if (input.dryRun === true) {
      const authority = getAuthority();
      if (authority === null) return toFailure(authorityNotReadyError());
      const current = authority.readStyle();
      if (!current.ok) return toFailure(current.error);
      const result = applyStyleTransaction(current.style, transaction);
      if (!result.ok) return toFailure(enrichNotFound(result.error, current.style));
      return receipt(TRANSACTION_MESSAGE, {
        applied: false,
        changedLayers: result.changedLayers,
        changedSources: result.changedSources,
        diff: result.diff,
        warnings: result.warnings,
        styleAuthority: 'not-checked',
      }, diffMode);
    }

    const authority = getAuthority();
    if (authority === null) return toFailure(authorityNotReadyError());
    const result = await authority.applyTransaction(
      transaction,
      { diff: includeDiff, diffMode, ...(execution.abortSignal === undefined ? {} : { signal: execution.abortSignal }) },
    );
    if (!result.ok) return failure(result);
    return receipt(TRANSACTION_MESSAGE, {
      applied: result.applied,
      changedLayers: result.changedLayers,
      changedSources: result.changedSources,
      diff: result.diff,
      warnings: result.warnings,
      styleAuthority: result.styleAuthority === 'current' ? 'current' : 'not-checked',
    }, diffMode);
};
export const executeApplyStyleDocument = async (
  getAuthority: AuthoritySource<StyleAuthority>,
  rawInput: unknown,
  execution: { abortSignal?: AbortSignal } = {},
): Promise<CapabilityResult<StyleMutationReceipt>> => {
    const parsedInput = applyStyleDocumentInputSchema.safeParse(rawInput);
    if (!parsedInput.success) return invalidInputFailure(parsedInput.error);
    const input = parsedInput.data;
    const diffMode = resolveDiffMode(input);
    const includeDiff = diffMode !== 'none';
    const authority = getAuthority();
    if (authority === null) return toFailure(authorityNotReadyError());
    const result = await authority.applyDocument(
      input.source.kind === 'style' ? input.source.style : input.source.url,
      { diff: includeDiff, diffMode, ...(execution.abortSignal === undefined ? {} : { signal: execution.abortSignal }) },
    );
    if (!result.ok) return failure(result);
    return receipt(DOCUMENT_MESSAGE, {
      applied: result.applied,
      changedLayers: result.changedLayers,
      changedSources: result.changedSources,
      diff: result.diff,
      warnings: result.warnings,
      styleAuthority: result.styleAuthority === 'current' ? 'current' : 'not-checked',
    }, diffMode);
};
