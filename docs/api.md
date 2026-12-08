# `@sjtu-ai4math/snl-basics` — Public API Reference

Current beta surface for v0.3.6. Import from the package root:

```ts
import { MacroDataDriver, SnlSyntaxTreeView } from '@sjtu-ai4math/snl-basics'
```

## Programmatic popover destruction and activation ownership

Import `useHoverPopovers`, `useCurrentPopoverId`, `HoverPopoverApi` and
`HoverPopoverDismissController` from the root or `/entry`. These routes
share one provider context. `/hover` remains DOM-only, without React provider hooks. Under `EntryPreviewProvider`, use
`useHoverPopovers<string>()`; outside a provider the hook throws. To invoke the
API from a host callback, capture it in a descendant effect/ref—no second manager
or raw React state is needed.

```tsx
function ClosePreviews() {
  const api = useHoverPopovers<string>()
  return <button onClick={() => api.dismissAll()}>Close previews</button>
}
```

- `dismissSubtree(id): void` includes the anchor and every descendant.
- `dismissDescendants(id): void` preserves the anchor and ancestors.
- `dismissAll(): void` includes all live layers. These three include frozen layers
  and issue `explicit-api` requests through the provider's `dismiss_controller`.
- `cancelUnfrozen(id): void` preserves/reparents frozen layers. Owner-unmount
  cancellation is noncancelable.

A controller's synchronous `on_request` accepts by calling `runDefault()` at
most once during the call; omission vetoes cancelable requests, and delayed calls
are inert. Acceptance reserves targets as closing before deactivation leases run
leaf-first. Pending opening previews and their open/freeze timers are removed
immediately; visible previews fade for `fadeMs`. `isAlive(id)` is false while
closing. Repeated calls, unknown IDs and already-closing targets do not restart
fades or duplicate notifications. `on_removed` runs after physical removal and
cannot veto it. Exceptions/thenables are contained, not awaited policy.

Provider unmount bypasses policy, clears all timers/resources and flushes removal
notifications once (including opening/closing layers), without dispatching
activation deactivation policy. A retained API cannot resurrect that provider.

Click/hover Entry events use **only the activated semantic node's own indices**
(including its resolved Macro's `source.entries`). Nested nonsemantic KaTeX spans
resolve to the nearest semantic node; an unindexed semantic node never inherits
an ancestor's indices. Actual parent activation, own-index child events, generic
semantic callbacks and binder behavior remain intact. Nested render roots and
popover roots own their events; outer roots must not reinterpret them.

## Data model

```ts
interface SnlSyntaxTree {
  macro_name: string
  kind?: string
  env_mode?: 'formula_inline' | 'formula_display' | 'text' | 'block'
  style_name?: string
  children: SnlSyntaxTree[]
  mdata?: Record<string, unknown>
  scope?: string
}

interface SnlMacroSource {
  entries: string[]
  urls: string[]
}

interface I18n<Language extends string, Value = string> {
  type: 'i18n'
  default_language: Language
  values: Partial<Record<Language, Value>>
}
type Localized<Language extends string, Value = string> = Value | I18n<Language, Value>

interface SnlMacroTemplate {
  type?: never // reserved by the enclosing I18n discriminator
  mode: 'formula_inline' | 'formula_display' | 'text' | 'block'
  body: string
  separator?: string
  block_template_name?: string
  [consumer_extension: string]: unknown
}

interface SnlMacroStyle {
  style_name: string
  template: Localized<string, SnlMacroTemplate>
  tags: string[]
}

interface SnlMacro {
  name: string
  description: string
  source: SnlMacroSource
  kind?: string
  dynamic_arity: boolean
  styles: SnlMacroStyle[]
  tags: string[]
}
```

A dynamic-arity Macro may use `#*` in a Style's `body` to display its children;
`separator` joins them. Alternatively, a dynamic Style may omit `#*` and all
positional placeholders, displaying only its literal/name body regardless of
supplied child count; the children remain in the semantic tree. This applies
to the default and named Styles, with invariant or localized templates. Dynamic
Styles cannot use fixed `#N` placeholders; fixed macros cannot use `#*`.
`block_template_name` is valid only when `mode === 'block'`. All localized
projections within one Style must have the same escape-aware arity contract;
different explicit Styles may intentionally omit or reveal children.

When source omits `[style]`, fixed-arity macros select the first eligible Style
whose exact referenced-slot set equals the filled-child-slot set; if none matches,
`styles[0]` when it has no missing slot (and uses a slot, for a node with filled
children); otherwise the Style with no missing slots using the most slots, preferring
Styles whose slots `styles[0]` also uses (earliest on ties); if `styles[0]` would show
a missing slot and nothing covers, a Style named `fn` without slots (the function
itself); otherwise a Style without slots is never chosen for a node with filled
children unless it is the only Style; then the first
Style with slots, or `styles[0]`. Exact matching requires matching slot sets across every
locale (the other steps use the union of the locales' slots)
and only understood text/formula fields. Block/opaque projections, empty text
bodies, dynamic arity and legacy `default_style` maps are not automatically inferred.
Explicit `[style]` always wins (unknown names remain errors). Selection never
rewrites the AST or changes query/cache identity. Language resolves one complete
TemplateSpec atomically, including mode, body, separator, block renderer, and
consumer-owned projection extensions.

Plain Macro and style identifiers accept the legacy ASCII set (`A-Z`, `a-z`,
`0-9`, `_`, leading `\\`, and subsequent `.`/`-`) plus visible non-ASCII
Unicode code points. ASCII punctuation outside that allow-list, whitespace,
controls, format controls (including zero-width/bidi controls), and lone UTF-16
surrogates are rejected. A dotted component may be quoted as in Lean, `«…»`: inside
it any visible character is literal, ASCII punctuation included (`«term_=_»`,
`Lean.Parser.Tactic.«tacticExists_,,»`, `«tacticBy_cases_:_».arg1`); the guillemets
are part of the name. An incomplete or empty `«` segment is an ordinary character.
`isSnlIdentifier` exposes the exact shared policy.

## Parser and serialization

```ts
function parseSnlSyntaxTree(source: string): SnlSyntaxTree
function tryParseSnlSyntaxTree(source: string):
  | { ok: true; tree: SnlSyntaxTree }
  | { ok: false; error: string; position: number }
function serializeSnlSyntaxTree(tree: SnlSyntaxTree): string
function createSnlSyntaxTreeNode(
  macro_name: string,
  options?: Partial<Omit<SnlSyntaxTree, 'macro_name'>>,
): SnlSyntaxTree
```

`parseSnlSyntaxTree` throws `SnlSyntaxTreeParseError`; editors should normally
use the non-throwing `tryParseSnlSyntaxTree` form.

## Query-injected Reader runtime

```ts
type ReaderM<Environment, Value> = (environment: Environment) => Value

interface ReaderRuntimeQueries<Environment> {
  query_environment(): Environment
}

class ReaderRuntime<Environment> {
  constructor(options: { queries: ReaderRuntimeQueries<Environment> })
  query_environment(): Environment
  run_reader<Value>(reader: ReaderM<Environment, Value>): Value
}
```

Every environment-dependent Basics API is expressed as a Reader and executed
through a query-initialized runtime. Basics never chooses the settings, locale,
theme, request context, or persistence backend. `read_localized` resolves a
projection, while `write_localized` merges an edited projection back into the
currently queried language without discarding sibling translations. See
[Query-injected runtime standard](query-injected-runtime.md).

## Query-only `MacroDataDriver`

```ts
interface MacroQueryArgs {
  macro_name: string
  signal?: AbortSignal
}

interface MacroDataQueries {
  query_macro(args: MacroQueryArgs): Promise<SnlMacro | null>
}

interface MacroDataDriverOptions {
  queries: MacroDataQueries
  cache_capacity?: number
}

class MacroDataDriver {
  constructor(options: MacroDataDriverOptions)
  query_macro(args: MacroQueryArgs): Promise<SnlMacro | null>
  clear_cache(name?: string): void
  readonly cache_size: number
}
```

The injected `MacroDataQueries` implementation is the only macro data source.
The driver performs bounded per-name hit/miss caching and in-flight request
deduplication. Consumers own storage and implement `query_macro` for their
chosen transport.

```ts
const driver = new MacroDataDriver({
  queries: {
    async query_macro({ macro_name, signal }) {
      const response = await fetch(`/api/macros/${encodeURIComponent(macro_name)}`, { signal })
      if (response.status === 404) return null
      if (!response.ok) throw new Error(`macro query failed: ${response.status}`)
      return response.json() as Promise<SnlMacro>
    },
  },
  cache_capacity: 256,
})
```

## Rendering

```ts
interface SnlSyntaxTreeViewProps {
  tree: SnlSyntaxTree
  macro_data_driver: MacroDataDriver
  interaction_driver?: SnlInteractionDriver
  katexOptions?: KatexOptions
  kindPalette?: KindPalette
  onResolved?: (latex: string) => void
  hooks?: SnlRenderHooks
  activation_controller?: SnlActivationDispatcher<SnlHoverPhaseEvent>
  deactivation_controller?: SnlDeactivationController<any, unknown>
  onDiagnostics?: (diagnostics: readonly SnlDiagnostic[]) => void
}

function SnlSyntaxTreeView(props: SnlSyntaxTreeViewProps): ReactElement
```

All mode, style, template, kind, description, and source information used by a
render comes from `macro_data_driver`. Formula modes use KaTeX, text mode uses
native React text with optional math islands, and block mode dispatches through
`block_template_name`.

Basics has built-in behavior only for `sub`, `binder`, `bvar`, and `fvar`.
Every other Entry kind uses const behavior while retaining its tag for palette
and appearance. Temporary roots default to metadata-transparent `sub`; unknown
names become `fvar` after Macro-aware semantic resolution. `onDiagnostics`
reports fail-closed source errors and style fallback warnings.

`SnlInteractionDriver` provides delegated hover, leave, click, literal
Ctrl-click and middle-click (`on_middle_click`) callbacks. Each callback receives
the original syntax-tree node and its stable tree path. A middle click is taken
(and the browser's autoscroll suppressed) only where `on_middle_click` is set.

`SnlRenderHooks` exposes independent `onHover`, `onHover1s`, and `onHover2s`
hooks. By default immediate hover only highlights, one second shows the tooltip,
two seconds locks it, and click shows and locks it immediately. `SnlTooltipState`
exposes the lock as optional `locked?: boolean` (`undefined` means false). Every
phase receives a shared `SnlHoverSession` through the hook-specific
`SnlHoverPhaseEvent.session`; its stable
`id` and `data: Map<unknown, unknown>` provide an explicit communication channel
between the independently replaceable hooks.
`hoverSections(state, defaults)` returns the tooltip's content as
`SnlHoverSection[]` (`{id, content, fold?: {summary, open?}}`); `defaults` is the
built-in `macro` section and `state.node` / `state.macro` are the hovered node and
its Macro. The result reaches `renderTooltip` as `state.sections`. `SnlHoverCard`
renders sections (rules between them, `<details>` for folded ones) and
`nodeStyleShape(node, macro, language?)` returns the node's selected Style with no
children (all slots empty), or `null` for a leaf or a Style without fixed slots.
`SnlActivationController` additionally configures the default phase behavior at
initialization time: disable it, replace handlers for phases 0/1/2, or attach
consumer parameters without rebuilding the view's timers.

`SnlDeactivationController` controls local activation clearing. Real interaction
events expose a generation-safe `activation` lease; stale leases return `false`
instead of clearing a newer target. `HoverPopoverDismissController` separately
receives one immutable request for `descendants`, `subtree`,
`unfrozen-subtree`, or `all`. Requests list targets leaf-first. Both controllers
offer a synchronous, once-only `runDefault()` capability; asynchronous results
are error-isolated but cannot retain that capability. Owner unmount cleanup is
non-cancelable. Provider teardown bypasses request/deactivation policy but flushes
`on_removed` once per physically removed target. Vetoing `sibling-replaced`
retains the old sibling while the new pin is still created. Native controls and
`[data-snl-interaction-boundary]` descendants take pointer/keyboard ownership
before delegated SNL activation.

## Generic formula block renderer opt-in

```ts
function createFormulaBlockRenderer(
  renderer: SnlBlockRenderer,
  options: {
    prepare(candidate: FormulaForeignCandidate): Promise<{
      seed: { widthEm: number; totalHeightEm: number; baselineRatio: number }
      producer: string
      generation: number
      accessibilityText: string
      layout: {
        width: 'intrinsic' | { px: number }
        overflow: 'visible' | 'clip' | 'fallback-block'
      }
    }>
  },
): SnlBlockRenderer
```

This is the only generic block-in-formula opt-in. Registry presence, renderer
key, and Macro name never infer eligibility. `candidate.template` is the exact
complete selected/localized projection and is passed by identity. The helper
validates trusted metrics/layout, derives deterministic identity, and forces
`rendererKey` to that projection's selected `block_template_name`.

`intrinsic` uses an unconstrained `max-content` surface. `{ px }` must be a
positive finite number and becomes equal local CSS width/min-width/max-width;
height remains intrinsic. Fill, percentage, host-relative, `auto`, and other
self-dependent wrapping modes are rejected. The baseline split is numeric and
trusted (`0 < baselineRatio < 1`); no DOM baseline is inferred. Overflow is
mandatory. `fallback-block` puts the plain failure label in a real flow `<div>` boundary, so
the fallback itself remains valid beside table/list renderers; it does not clone
or serialize the rich live child.

Dynamic arity is decided by the concrete capability: this generic helper may
accept it, while `createSvgTemplateRenderer` continues to reject it. Formula
blocks may contain formula, text, and block descendants through the ordinary
recursive `renderChild` path. `renderChild` resolves only canonical tree-owned
nodes and rejects synthetic nodes visibly; nested layout quality remains the
selected renderers' responsibility.

The marker carries escaped plain `accessibilityText` at its KaTeX reading-order
position; it is never interpolated as raw HTML or executable LaTeX. Marker,
fallback, and live sidecar ownership is handed off with `aria-hidden`/`inert` so
only one representation is exposed at a time. Browser DOM selection includes
the plain marker text. It does not promise rich selection/copy parity for the
positioned overlay DOM; provide a consumer copy command for structured table,
list, or widget data.

SSR/no-measurement behavior is deliberately limited. Without consumer-supplied
trusted precomputed metrics and available render content, the ordinary document
path keeps a visible accessible label fallback in reading order. Trusted metrics
can reserve geometry, but do not make an asynchronous asset or child available.
The fallback does not preserve or claim live rich child SSR; rich overlay content
requires client data/asset availability and measurement. No parallel SSR renderer,
persisted asset model, or semantic Macro-name branch is provided.

## Parameterized SVG block projection

The root barrel exports `createSvgTemplateRenderer`,
`readSvgTemplateProjection`, `SvgTemplateAssetRegistry`, and their public types.
This is an opt-in block renderer backed by a consumer-supplied asset registry;
it is not part of `defaultRenderers`.

The already-selected complete block `TemplateSpec` carries a consumer-owned
`svg_template` extension with exactly these required values:

```ts
{
  asset: {
    source: string             // non-empty
    base_identity: string      // non-empty package/workspace identity
    revision: string           // non-empty asset revision/hash
    request_epoch: number      // non-negative safe integer
  }
  generation: number           // non-negative safe integer
  producer_revision: string    // non-empty projector/template revision
  accessibility: { label: string } // non-empty trusted label
  formula_embed?: {              // explicit fixed-metric KaTeX opt-in
    total_height_em: number      // positive finite TeX em height+depth
    baseline_ratio: number       // finite, strictly between zero and one
    measurement?: 'fixed' | 'bounded' // default fixed; explicit dynamic opt-in
  }
}
```

The registry loader returns immutable raw SVG source for that complete asset
identity. Parsing/sanitization and SVG DOM instantiation occur separately for
each consumer instance. Async authority includes `request_epoch`; live
foreign-box identity includes the canonical semantic tree path, optional runtime
visual `placement`, `generation`, asset source/base/revision (and epoch), plus
`producer_revision`.

The Macro must have `mode: 'block'` and `dynamic_arity: false`. Its existing
`body` placeholder contract still declares fixed arity. Independently, sanitized
SVG accepts empty `<g data-snl-slot="N">` anchors in document order. Slot indices
may be sparse or repeated: each occurrence maps to child `N`, omitted children
receive no visual placement, and only an index outside the actual child array is
unbound and rejected. Text, formula, and block child subtrees all use the ordinary
`renderChild` path. Repeated occurrences retain one semantic child identity while
each visual placement has independent foreign-box authority; nested block
renderers retain their own host and lifecycle. Formula embedding is supported only
through the optional trusted fixed-metric `formula_embed` policy: width is
computed from the sanitized SVG `viewBox`, height/depth from the declared
baseline, and a persistent React/SVG surface attaches to a committed KaTeX rule
without remounting. `measurement: 'bounded'` explicitly enables intrinsic
content measurement. The formula-root coordinator batches siblings once per
animation frame in source order, rejects stale semantic and observation epochs,
uses a 0.5px stability threshold, and fails closed visibly on A→B→A oscillation
or a four-iteration cap. Intrinsic and reserved geometry are compared in viewport
CSS pixels, so supported positive host scaling cannot mix coordinate spaces. Persistent child identity, focus, and interaction state
survive metric-only KaTeX reservation updates. Missing or invalid
policy/metrics/marker and every other validation/load failure render a visible
deterministic fallback.

This API adds no authored SNL syntax and no persisted call shape. `svg_template`
and `data-snl-slot` are consumer projection/backend metadata; `#N` inside SVG is
never interpreted as a slot.

## Customization

The root also exports `defaultRenderHooks`, `defaultHighlightStrategy`,
`defaultRenderers`, `DEFAULT_KIND_PALETTE`, palette helpers, hover-popover
helpers, and advanced pure rendering helpers. See the generated declaration
file for their exact signatures.

Import the required styles once:

```ts
import '@sjtu-ai4math/snl-basics/style.css'
import 'katex/dist/katex.min.css'
```

## Optional Entry subpath

The complete Entry renderer is deliberately isolated from the root API:

```ts
import {
  EntryDataDriver,
  EntrySurface,
  EntryView,
  EntryPreviewProvider,
  resolveEntryContextSources,
} from '@sjtu-ai4math/snl-basics/entry'
import '@sjtu-ai4math/snl-basics/entry/style.css'
```

`EntryDataDriver` accepts only `query_entry` and `query_entry_kind` functions.
It applies the same bounded cache, cancellation, in-flight deduplication, and
cache-clear race guarantees as `MacroDataDriver`. `EntryView` queries both the
Entry and its kind, while `EntrySurface` dispatches SNL, Markdown, LaTeX, and
text bodies. See [`entry-rendering.md`](entry-rendering.md) for the complete
rendering and host-port contract. Markdown rendering includes GFM and KaTeX,
fenced-code highlighting for the `lowlight` common language set, and a basic
lexical `lean`/`lean4` grammar. The public Entry stylesheet owns prose/code font
stacks and light/dark token palettes; Lean semantic tokens still require an LSP
and are not synthesized by this renderer.

`EntryPreviewProvider` accepts both `deactivation_controller` and
`dismiss_controller`, and propagates the matching activation lease into every
recursive Entry popover layer.
