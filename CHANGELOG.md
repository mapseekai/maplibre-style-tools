# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
The project is pre-release (0.x); breaking changes may occur in any version.

## [0.5.0] - 2026-12-26

### Added

- Camera and viewport runtime commands (`getViewport`, `jumpTo`, `flyTo`,
  `fitBounds`) wired end-to-end across `/maplibre`, `/capabilities`, `/bridge`,
  `/mcp`, and `/webmcp`, with shared camera schema validation (including
  `south <= north` bounds checks and wrap-safe viewport longitudes).
- `diffMode: 'full' | 'summary' | 'none'` on `applyStyleTransaction` and
  `applyStyleDocument` (propagated through MCP session authorities as well),
  folding large inline GeoJSON payloads in summary mode without double
  serialization.
- `LayerSummary.hasFilter` in layer list projections so models can see whether
  layers have filters without fetching each layer individually.
- AI SDK v7 tool ergonomics on `/ai`: `title`, `inputExamples`, and optional
  `needsApproval` forwarding on `createMapLibreStyleTools`.
- Self-healing style validation and lookup errors: cross-group paint/layout
  hints, bounded Levenshtein suggestions for misspelled properties and missing
  layer/source IDs, aggregated multi-error reporting (`totalErrors`,
  `additionalErrors`), and `operationIndex` on multi-operation failures.

### Changed

- Upgraded dependencies to latest compatible releases (`ai` 7, `@ai-sdk/openai`
  4, `@ai-sdk/anthropic` 4, `@modelcontextprotocol/sdk` 1.32,
  `@maplibre/maplibre-gl-style-spec` 27, `maplibre-gl` 6.23, `typescript` 6.0,
  `eslint` 10, `vite` 8, `@playwright/test` 1.66, `ws` 8.23, `webmcp-types`
  0.2). Kept `zod` at `>=4.3.6 <4.5.0` to preserve the DOM-free `/core` type
  boundary.
- Slimmed model-facing JSON schemas (replacing opaque `{}` fields for `diff`
  and `data`, flattening nested `oneOf` wrappers, deduplicating shared action
  branches, and adding concise field descriptions).
- Set MCP `openWorldHint: false` on local style inspection and session tools
  and updated READMEs for AI SDK 7.

### Fixed

- Browser-bridge Playwright E2E now matches `maplibre-gl-worker.mjs` by origin
  and pathname (handling MapLibre's `?v=` query parameter) and verifies
  composited canvas pixels instead of reading an empty non-preserved WebGL2
  drawing buffer.

## [0.4.0] - 2026-09-08

### Changed

- `MapRuntimeCommands.addSprite` now returns `Promise<RuntimeCommandResult>`
  and accepts an optional execution signal. Direct callers must await the
  result, which confirms sprite loading instead of only starting a request.

### Fixed

- MCP session mutation responses are checked against the message budget before
  committing and retain the revision of their own commit under concurrency.
- WebMCP recovers outside the invocation queue after failed style application
  and rollback; authority recovery waits respect cancellation and deadlines.
- WebMCP document/transaction validation and GeoJSON analysis no longer require
  a ready map.
- Feature-state commands report MapLibre error events as failures. Sprite
  overwrites handle asynchronous load failures and restore the prior sprite.
- Source renames update terrain references; source removal rejects terrain
  dependencies even when `cascadeLayers` is enabled. Remove terrain explicitly
  earlier in the transaction to delete its source.
- ESLint ignores generated documentation-site output in `website/public`.

## [0.3.0] - 2026-08-22

### Added

- Single source of truth for model-facing tool schemas: new
  `/capabilities` `model-schema` module projects each capability's
  `modelInputSchema` to JSON Schema once, and the OpenAI, Anthropic, AI SDK,
  and MCP surfaces all advertise the same object-rooted shape (discriminator
  enums lifted, per-property branch merges, required intersection). Cross-
  interface parity tests pin the four surfaces together.
- MCP tools now advertise an `outputSchema` (the success/error envelope) and
  capability tools advertise the real model input schema instead of an opaque
  `{}`, so clients see action enums and parameter shapes in `tools/list`.
- Cancellation signals threaded end-to-end: AI SDK `abortSignal` and MCP
  request `signal` flow through capability execution into the authorities —
  MapLibre deadline aborts, session/bridge pre-abort checks — with tests
  proving pre-abort leaves the map and session untouched.
- `verify` and `verify:e2e` package scripts, plus a GitHub Actions workflow
  (`quality.yml`) running typecheck, lint, the full node:test suite, example
  tests, package-contract checks, and Playwright e2e with failure artifacts.
- ESM-only publishing contract: READMEs document the Node >=22.13
  `require(esm)` path, and `check-package` gains a CommonJS consumer smoke
  test against the built tarball.
- MCP contract tests now drive real client calls and assert
  `isError`/`structuredContent.success` for every session tool, plus
  `tools/list` schema advertisement.

### Changed

- `examples/ai-chat`: replaced the hand-written OpenAI/Anthropic tool-calling
  loops with AI SDK `ToolLoopAgent` (`stopWhen: stepCountIs(6)`) and
  provider factories (`@ai-sdk/openai@3`, `@ai-sdk/anthropic@3`); the
  per-step output cap is raised from 1024 to 4096 tokens.
- `MapLibreAiTool`/`MapLibreStyleTools` are now AI SDK `Tool` shapes: the
  returned object assigns directly to `ToolSet` (the example no longer needs
  an `as unknown as ToolSet` cast), while `.execute(input)` stays available.
- MCP library entry split from the CLI: `/mcp` now resolves to
  `dist/mcp/index.js` (`main.js` remains the `maplibre-style-mcp` binary);
  `parseMcpProcessOptions` moved with the library exports.
- The root entry (`maplibre-style-tools`) no longer loads Node ambient types;
  only `/ai` and `/mcp` transport declarations keep their Node reference.
- `ApplySessionTransactionResult` carries the applied `style`, so session
  mutation responses report the current style instead of the pre-mutation
  snapshot.
- Browser-bridge e2e: Playwright failure diagnostics (trace/screenshot/video)
  and CI retries, parallel workers, harness-internal tests moved to node:test,
  and the remaining specs rewritten against the unified MCP tool surface
  (`inspectStyle`/`applyStyleTransaction` with map targets). Demo transactions
  target the demotiles basemap layers and the map canvas uses `data-testid`.

### Fixed

- MCP session tools registered with an unrecognized `schema` key instead of
  `inputSchema`, silently dropping their input schemas; they now reuse the
  exported schemas and are covered by a real client contract test.
- MCP session mutations returned the stale pre-mutation style snapshot.
- `MapLibreAiTool` was not assignable to AI SDK `ToolSet`, contradicting the
  README's usage promise.
- Advertised input schemas embedded zod custom types that every JSON-Schema
  converter rejected, and OpenAI-compatible endpoints rejected the oneOf root;
  all four interfaces now advertise a valid object-rooted schema.
- Advertised-schema parsing stripped unknown object keys (zod strips by
  default), which would have dropped style data before execution; the
  advertised schemas are passthrough, with real validation still at the
  capability boundary.
- `contract.test.ts` used an invalid style fixture and never checked tool
  responses, so every session call was failing silently while the test
  passed; assertions now verify real success.

### Removed

- The separate raw (oneOf-rooted) model-schema projection; AI SDK and MCP use
  the same normalized projection as OpenAI/Anthropic.

## [0.2.1] - 2026-08-22

### Added

- MIT license (`LICENSE` file and package.json `license` field).
- npm installation instructions in both READMEs.

### Fixed

- READMEs no longer claim the package is unpublished; it has been on npm
  since 0.1.0.

## [0.2.0] - 2026-08-22

### Added

- `maplibre-style-tools/capabilities` now exports `createOpenAiFunctionTools`
  and `createAnthropicTools`, which project the capability registry into
  OpenAI function-calling and Anthropic Messages tool schemas. Root union
  schemas are normalized to a single object with an `allOf`/`anyOf` constraint
  so strict LLM providers accept them.
- `examples/ai-chat`: provider switcher with Anthropic Messages support
  alongside OpenAI-compatible endpoints, including provider-specific
  connection defaults.
- Chinese translation of the README (`README.zh-CN.md`) and this changelog.
- `AGENTS.md`: behavioral guidelines section (think before coding, simplicity
  first, surgical changes, goal-driven execution).

### Changed

- `examples/ai-chat`: tool schemas are generated from the capability registry
  instead of hand-written; the registry gained a `modelInputSchema` per
  capability so model-facing schemas can differ from executor envelopes
  (e.g. `applyStyleTransaction` requires non-empty operations).
- `README.md`: language/changelog navigation, the `/capabilities` entry-point
  description covers the new tool-schema factories, and a new Examples section
  documents both Vite examples.
- GitNexus skill files moved from `.claude/skills/gitnexus/` to
  `.agents/skills/gitnexus/`; `CLAUDE.md` was removed and its content merged
  into `AGENTS.md`.

### Fixed

- `examples/ai-chat`: send `anthropic-dangerous-direct-browser-access: true`
  on Anthropic requests so the provider works from the browser (CORS).
- `examples/ai-chat`: check `finish_reason: length` / `stop_reason: max_tokens`
  before recording the assistant message, so a truncated turn no longer
  corrupts conversation history with unanswered tool calls.
- `examples/ai-chat`: tool executor exceptions are converted into the result
  envelope (`TOOL_EXECUTION_ERROR`) instead of corrupting Anthropic history or
  being misreported as malformed tool arguments.
- `examples/ai-chat`: the malformed-arguments retry flag now resets after a
  successful call, so only genuinely consecutive failures abort the turn.

### Removed

- Six empty placeholder test files under `src/mcp/` (`http.test.ts`,
  `integration.test.ts`, `live-extension.test.ts`, `main.test.ts`,
  `schemas.test.ts`, `server-extension.test.ts`).

## [0.1.0] - 2026-08-21

Initial standalone release, extracted from the ai-style-editor project.

### Added

- Transport-neutral capability layer (`/capabilities`) defining five style
  capabilities — `inspectStyle`, `applyStyleTransaction`,
  `applyStyleDocument`, `runMapCommand`, `queryMapFeatures` — with strict
  input schemas, bounded result envelopes, and the
  `StyleAuthority`/`RuntimeAuthority` authority interfaces.
- AI SDK interface (`/ai`): `createMapLibreStyleTools` wraps the capability
  registry as five AI SDK tools over an in-process MapLibre map.
- MCP interface (`/mcp`): bounded server factory, stdio runner, protected
  Streamable HTTP runner, style session store with revision-checked commits,
  canonical session/map resource URIs, and the live-bridge extension.
- Browser live bridge (`/bridge`): WebSocket protocol v2 with per-map
  capability grants (`style.read`, `style.write`, `features.query`,
  `runtime.state`, `assets.write`, `network.load`), resource URL authorization
  policy, revision/hash conflict detection, and reconnect idempotency.
- `maplibre-style` CLI: offline validate/inspect/apply commands over the
  shared capability envelope with durable in-place writes and backups.
- Pure core (`/core`): strict style transactions with RFC 6901 diffs,
  expression filters, inline GeoJSON validation/analysis, and source-layer
  discovery.
- MapLibre adapter (`/maplibre`): transaction application with authority
  reporting and bounded live runtime commands.
- Examples: `examples/browser-bridge` (live bridge demo) and
  `examples/ai-chat` (LLM tool-calling chat against a live map).
- Read-only MCP Builder evaluation fixture under `evals/`.

[Unreleased]: https://github.com/mapseekai/maplibre-style-tools/compare/v0.5.0...HEAD
[0.5.0]: https://github.com/mapseekai/maplibre-style-tools/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/mapseekai/maplibre-style-tools/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/zwishing/maplibre-style-tools/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/zwishing/maplibre-style-tools/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/zwishing/maplibre-style-tools/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/zwishing/maplibre-style-tools/releases/tag/v0.1.0
