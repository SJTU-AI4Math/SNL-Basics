import {
  Fragment,
  createContext,
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useInsertionEffect,
  useMemo,
  useRef,
  useState,
  useContext,
  type KeyboardEventHandler,
  type MouseEvent as ReactMouseEvent,
  type MouseEventHandler,
  type MutableRefObject,
  type ReactElement,
  type ReactNode,
} from 'react'
import katex from 'katex'
import type { KatexOptions } from 'katex'
import type { SnlMacro, SnlMacroRecord } from '../snl-macro/types'
import { MacroDataDriver } from '../snl-macro/macro-data-driver'
import type { LanguageEnvironment, ReaderRuntime } from '../runtime'
import {
  SnlInteractionDriver,
  decodeTreePath,
  resolveTreePath,
  type SnlInteractionContext,
  type TreePath,
} from '../snl-react-view/interaction-driver'
import { getBinderId, getBindRef, getElementSourceId, getSrc, getTreeSourcePath } from '../snl-syntax-tree/binding'
import {
  buildBvarScopeIndex,
  readBindingSourceKeyFromDom,
  type BvarScopeEntry,
} from '../snl-syntax-tree/bvar-scope-index'
import { tightenHoverBoxes } from '../snl-react-view/tighten-hover-boxes'
import type { SnlSyntaxTree } from '../snl-syntax-tree/types'
import { resolveSnlSemantics, type SnlDiagnostic } from '../snl-syntax-tree/semantic-resolver'

import {
  assert_valid_style_template,
  modeBucket,
  nodeDisplay,
  nodeMode,
  resolveRootFormulaRender,
  resolveRootLatex,
  resolveStyle,
  type FormulaForeignPlan,
  type FormulaForeignResolverOptions,
  resolve_style_template,
  sanitizeHtmlDataAttr,
} from '../snl-react-view/render-source'
import { ownsSemanticEvent, resolveDeepestHoverHitFromStack } from '../snl-react-view/hover-dom'
import {
  SnlContextMenu,
  defaultContextMenuItems,
  stripTexMetadata,
  type SnlContextMenuContext,
  type SnlContextMenuItem,
  type SnlContextMenuState,
} from '../snl-react-view/context-menu'
import { applySnlHoverHighlight, clearSnlHoverHighlight } from '../snl-react-view/hover-apply'
import { HTMLDATA_KATEX_DEFAULTS } from '../snl-react-view/katex-defaults'
import { deriveConvergedFormulaMetrics, formulaForeignCapability, formulaForeignMarkerId, type FixedFormulaMetrics } from '../snl-react-view/formula-foreign-box'
import { FormulaForeignSurface } from '../snl-react-view/formula-foreign-surface'
import { ForeignBoxHost } from '../snl-react-view/foreign-box-host'
import { createForeignBoxConvergenceController, foreignBoxIdentityKey, type ForeignBoxMetricReport } from '../snl-react-view/foreign-box'
import { resolveRenderedKind } from '../snl-react-view/kind-behavior'
import {
  DEFAULT_SNL_ACTIVATION_CONTROLLER,
  type SnlActivationDispatcher,
} from '../snl-react-view/activation-controller'
import {
  DEFAULT_SNL_DEACTIVATION_CONTROLLER,
  type SnlActivationLease,
  type SnlActivationSnapshot,
  type SnlDeactivationController,
  type SnlDeactivationReason,
} from '../snl-react-view/deactivation-controller'
import {
  DEFAULT_KIND_PALETTE,
  paletteToCss,
  type KindPalette,
} from '../snl-react-view/kind-palette'
import {
  defaultHoverSections,
  defaultRenderHooks,
  type SnlRenderHooks,
  type SnlHoverPhaseEvent,
  type SnlHoverSession,
  type SnlRenderFailure,
  type SnlResolvedSource,
  type SnlTooltipState,
} from '../snl-react-view/hooks'

type RenderFailureReporter = (failure: Omit<SnlRenderFailure, 'language'>) => ReactNode

/** The enclosing view's `renderError` hook, for nested formula islands and text runs. */
const RenderFailureContext = createContext<RenderFailureReporter>(() => null)

interface RenderResult {
  latex: string
  html: string
  reqId: number
  foreignBoxes: readonly FormulaForeignPlan[]
}

interface FormulaMarkerBinding {
  readonly plan: FormulaForeignPlan
  readonly marker: HTMLElement | null
  readonly widthPx: number
  readonly heightPx: number
  readonly metricEpoch: number
  readonly observationEpoch: number
  /** Renderer element captured from the same committed semantic authority as the plan. */
  readonly child: ReactElement | null
  readonly error?: string
}

interface KatexContainerHandlers {
  readonly onMouseMove: MouseEventHandler<HTMLDivElement>
  readonly onMouseLeave: MouseEventHandler<HTMLDivElement>
  readonly onClick: MouseEventHandler<HTMLDivElement>
  readonly onAuxClick: MouseEventHandler<HTMLDivElement>
  readonly onMouseDown: MouseEventHandler<HTMLDivElement>
  readonly onContextMenu: MouseEventHandler<HTMLDivElement>
  readonly onKeyDown: KeyboardEventHandler<HTMLDivElement>
}

interface StableKatexContainerProps {
  readonly html: string
  readonly handlersRef: MutableRefObject<KatexContainerHandlers>
}

const StableKatexContainer = memo(forwardRef<HTMLDivElement, StableKatexContainerProps>(
  function StableKatexContainer({ html, handlersRef }, ref) {
    return <div
      ref={ref}
      className="katex-html"
      data-snl-render-root=""
      dangerouslySetInnerHTML={{ __html: html }}
      onMouseMove={(event) => handlersRef.current.onMouseMove(event)}
      onMouseLeave={(event) => handlersRef.current.onMouseLeave(event)}
      onClick={(event) => handlersRef.current.onClick(event)}
      onAuxClick={(event) => handlersRef.current.onAuxClick(event)}
      onMouseDown={(event) => handlersRef.current.onMouseDown(event)}
      onContextMenu={(event) => handlersRef.current.onContextMenu(event)}
      onKeyDown={(event) => handlersRef.current.onKeyDown(event)}
    />
  },
), (previous, next) => previous.html === next.html && previous.handlersRef === next.handlersRef)

const useSsrSafeLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

const ARIA_WIDGET_ROLES = [
  'alertdialog', 'application', 'button', 'checkbox', 'combobox', 'dialog',
  'doc-backlink', 'doc-biblioref', 'doc-glossref', 'doc-noteref', 'grid',
  'gridcell', 'link', 'listbox', 'menu', 'menubar', 'menuitem', 'menuitemcheckbox',
  'menuitemradio', 'option', 'progressbar', 'radio', 'radiogroup', 'scrollbar',
  'searchbox', 'slider', 'spinbutton', 'switch', 'tab', 'tablist', 'textbox',
  'toolbar', 'tree', 'treegrid', 'treeitem',
] as const

const ARIA_FOCUSABLE_STRUCTURE_ROLES = [
  'columnheader', 'doc-pagebreak', 'row', 'rowheader', 'separator',
] as const

const OWNED_INTERACTION_SELECTOR = [
  'button',
  'a[href]',
  'input',
  'select',
  'textarea',
  'option',
  'summary',
  'label',
  'audio[controls]',
  'video[controls]',
  '[contenteditable]:not([contenteditable="false"])',
  ...ARIA_WIDGET_ROLES.map((role) => `[role~="${role}"]`),
  ...ARIA_FOCUSABLE_STRUCTURE_ROLES.map((role) => `[role~="${role}"][tabindex]`),
  '[data-snl-interaction-boundary]',
].join(',')

/** True when a descendant control owns the event before its SNL activation root. */
function hasOwnedInteractionBoundary(start: Element, activationRoot: HTMLElement): boolean {
  let current: Element | null = start
  const HTMLElementCtor = activationRoot.ownerDocument.defaultView?.HTMLElement
  while (current && current !== activationRoot) {
    const isGeneratedSnlKeyboardRoot =
      HTMLElementCtor && current instanceof HTMLElementCtor &&
      (current as HTMLElement).dataset.snlKeyboardActivation === 'true'
    if (!isGeneratedSnlKeyboardRoot && current.matches(OWNED_INTERACTION_SELECTOR)) return true
    current = current.parentElement
  }
  return false
}

/** Props for {@link SnlSyntaxTreeView}. */
export interface SnlSyntaxTreeViewProps {
  /** The (annotated) syntax tree to render. */
  tree: SnlSyntaxTree
  /** The single macro data source — query-only driver with bounded cache. */
  macro_data_driver: MacroDataDriver
  /** Consumer-owned runtime used to select the language-dependent default style. */
  reader_runtime?: ReaderRuntime<LanguageEnvironment<string>>
  /** Injectable interaction handler (hover/leave/click/ctrl-click via delegated events). */
  interaction_driver?: SnlInteractionDriver
  /** KaTeX options forwarded to `katex.renderToString`. */
  katexOptions?: KatexOptions
  /**
   * Kind → color registry. Merged over {@link DEFAULT_KIND_PALETTE} (consumer
   * entries win, defaults fill the rest). Drives per-kind text/hover colors via
   * an inline `<style>` the view injects.
   */
  kindPalette?: KindPalette
  /** Called with the resolved LaTeX source (formula root only). */
  onResolved?: (latexSource: string) => void
  /** Override tooltip / hover / description / renderer behavior. Merged over defaults. */
  hooks?: SnlRenderHooks
  /** Initialization-time switch/replacement/params policy for phases 0/1/2. */
  activation_controller?: SnlActivationDispatcher<SnlHoverPhaseEvent>
  /** Synchronous policy for clearing the current activation. */
  deactivation_controller?: SnlDeactivationController<any, any>
  /** Resolver warnings/errors for editor surfaces; rendering remains fail-closed. */
  onDiagnostics?: (diagnostics: readonly SnlDiagnostic[]) => void
}

/** Internal tooltip state = public SnlTooltipState + interaction key for staleness checks. */
type TooltipState = SnlTooltipState & { interactionKey: string }

/**
 * TextRun — renders a text-mode node (leaf or macro) as native HTML,
 * with formula children escaping into KaTeX and block children into
 * block renderers. Cat 2026-07-10: replaces the old "wrap the whole
 * text subtree in \text{...}" path, so a text macro can now contain
 * a block macro (enumerate / list / table).
 *
 * Semantics:
 *  - Text LEAF (envMode==='text', no children) → the leaf's `name`
 *    field carries the raw text; emit it as a plain <span>.
 *  - Text MACRO with a template → split the template on #N / #* and
 *    interleave literal text runs with rendered children. Missing
 *    slots become the standard [N] placeholder.
 *  - Text MACRO WITHOUT a template → concat children joined by the
 *    style's variadic separator (default '').
 *  - Any escape-command in the literal text (e.g. \alpha) is kept
 *    verbatim. This is a deliberate simplification: consumers who
 *    want the LaTeX glyph should wrap that fragment in $...$ so it
 *    goes through KaTeX. Reserved literals `\{`, `\}`, `\\`, `\#`
 *    are unescaped so authors can produce those characters.
 */
/**
 * Resolve the kind we should stamp on a rendered node's DOM. Mirrors
 * wrapHtmlData's priority: node.kind > queried macro kind > root 'sub' /
 * descendant 'fvar'. Kept in
 * sync so TextRun spans hover-highlight exactly like KaTeX \htmlData
 * output. Empty-string kind (createSnlSyntaxTreeNode default) falls
 * through — `||` is deliberate.
 */
function resolveNodeKind(node: SnlSyntaxTree, macros: SnlMacroRecord, isRoot = false): string {
  const macro = node.env_mode ? null : macros[node.macro_name]
  return resolveRenderedKind(node, macro, isRoot)
}

function TextRun({
  node,
  macros,
  reader_runtime,
  treePath,
  renderChild,
  language,
}: {
  node: SnlSyntaxTree
  macros: SnlMacroRecord
  reader_runtime?: ReaderRuntime<LanguageEnvironment<string>>
  treePath: string
  renderChild: (child: SnlSyntaxTree, index: number) => ReactElement
  language: string
}): ReactElement {
  // Envelope semantics — see the block comment below.
  const envIsText = node.env_mode === 'text'
  const temporarySource = node.temporary_source ?? node.macro_name ?? ''
  const nameHasPlaceholder = /#(\*|\d{1,2})/.test(temporarySource)
  const isSyntheticTemplate = envIsText && nameHasPlaceholder

  // DOM attribute payload — mirrors wrapHtmlData so hover / palette /
  // popover machinery treats a TextRun span exactly like a KaTeX
  // \htmlData-wrapped node. `data-name` drives hover-root discovery,
  // `data-kind` drives the palette CSS.
  const reportFailure = useContext(RenderFailureContext)
  const renderTextWithMathIslands = (src: string): ReactNode[] => renderTextWithIslands(
    src, (error, display) => reportFailure({ stage: 'math-island', node, error, block: display }))
  const kind = resolveNodeKind(node, macros, treePath === '')
  const dataAttrs: Record<string, string | undefined> = {
    'data-name': node.macro_name || undefined,
    'data-kind': kind,
    'data-tree-path': treePath,
  }
  if (node.style_name) dataAttrs['data-style'] = node.style_name
  if (node.scope) dataAttrs['data-scope'] = node.scope
  const bindRef = getBindRef(node)
  if (bindRef) dataAttrs['data-bindref'] = bindRef
  const srcVal = getSrc(node)
  if (srcVal) dataAttrs['data-src'] = srcVal
  const sourcePath = getTreeSourcePath(node)
  if (sourcePath !== undefined) dataAttrs['data-source-path'] = sourcePath
  // Same sanitizing as the KaTeX \htmlData path, so both render paths agree.
  const binderId = getBinderId(node)
  if (binderId) dataAttrs['data-binder-id'] = sanitizeHtmlDataAttr(binderId)
  const sourceId = getElementSourceId(node)
  if (sourceId) dataAttrs['data-source-id'] = sanitizeHtmlDataAttr(sourceId)

  const wrap = (children: ReactNode): ReactElement => kind === 'sub'
    ? <>{children}</>
    : <span className="snl-text snl-hoverable" {...dataAttrs}>{children}</span>

  // (a) envMode text without #N placeholders is its own literal payload.
  // Temporary Canvas nodes remain structurally extensible, so append their
  // children after rendering the payload (including `$…$` math islands)
  // instead of dropping the payload merely because a child slot exists.
  if (envIsText && !isSyntheticTemplate) {
    return wrap(
      <>
        {renderTextWithMathIslands(temporarySource)}
        {node.children.map((child, index) => (
          <Fragment key={index}>{renderChild(child, index)}</Fragment>
        ))}
      </>,
    )
  }
  // (d) plain leaf (no macro) → literal name.
  if (!envIsText && node.children.length === 0 && !macros[node.macro_name]) {
    return wrap(renderTextWithMathIslands(node.macro_name ?? ''))
  }

  const macro = macros[node.macro_name]
  const style = macro
    ? resolveStyle(node, macro, language)
    : undefined
  const resolvedTemplate = style
    ? resolve_style_template(style, reader_runtime, language, macro?.dynamic_arity)
    : undefined
  const template = isSyntheticTemplate
    ? temporarySource
    : resolvedTemplate?.body ?? ''
  const children = node.children

  // Build the ordered fragment list by scanning the template for
  // `#N` / `#*` / `\#`. We reuse the same escape sentinel as
  // fillLatexTemplate so `\#` survives.
  const parts: Array<{ kind: 'text'; value: string } | { kind: 'child'; index: number | '*' }> = []
  if (template.length > 0) {
    const ESCAPED = '\u0001HASH\u0001'
    const src = template.replace(/\\#/g, ESCAPED)
    const re = /#(\*|\d{1,2})/g
    let last = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(src)) !== null) {
      if (m.index > last) {
        parts.push({
          kind: 'text',
          value: src.slice(last, m.index).split(ESCAPED).join('#'),
        })
      }
      parts.push({
        kind: 'child',
        index: m[1] === '*' ? '*' : Number(m[1]),
      })
      last = re.lastIndex
    }
    if (last < src.length) {
      parts.push({
        kind: 'text',
        value: src.slice(last).split(ESCAPED).join('#'),
      })
    }
  } else {
    // No template: emit every child joined by the style's separator.
    const sep = resolvedTemplate?.separator ?? ''
    children.forEach((_, i) => {
      if (i > 0 && sep) parts.push({ kind: 'text', value: sep })
      parts.push({ kind: 'child', index: i })
    })
  }

  return wrap(
    parts.map((p, i) => {
      if (p.kind === 'text') {
        return (
          <Fragment key={i}>{renderTextWithMathIslands(p.value)}</Fragment>
        )
      }
      if (p.index === '*') {
        // Variadic slot — emit every child in order, separated by the
        // style's join (default '' in text mode, matching KaTeX path).
        const sep = resolvedTemplate?.separator ?? ''
        return (
          <Fragment key={i}>
            {children.map((child, ci) => (
              <Fragment key={ci}>
                {ci > 0 && sep ? renderTextWithMathIslands(sep) : null}
                {renderChild(child, ci)}
              </Fragment>
            ))}
          </Fragment>
        )
      }
      const child = children[p.index]
      if (!child) {
        return (
          <span key={i} className="snl-missing-arg">
            [{p.index}]
          </span>
        )
      }
      return <Fragment key={i}>{renderChild(child, p.index)}</Fragment>
    }),
  )
}

/**
 * Undo the small set of literal-escape sequences authors need in a
 * text-mode payload. Everything else (`\alpha`, `\frac{...}`) is left
 * ALONE — if you want a LaTeX glyph in text mode, wrap it in `$...$`
 * so it goes through KaTeX via a formula child.
 */
function unescapeTextLiterals(s: string): string {
  return s
    .replace(/\\#/g, '#')
    .replace(/\\\{/g, '{')
    .replace(/\\\}/g, '}')
    .replace(/\\\\/g, '\\')
}

/**
 * Render a literal-text run from a text-mode context, but recognize
 * `$…$` (inline math) and `$$…$$` (display math) islands and hand them
 * to KaTeX. Cat 2026-07-12: 'text 宏里面的 $ ... $ 依然要走 KaTeX'.
 *
 * Escape convention:
 *   `\$`  → literal dollar (does NOT open math)
 *   `$…$` → inline math; contents are raw KaTeX source
 *   `$$…$$` → display math; contents are raw KaTeX source
 *
 * Non-math runs still go through `unescapeTextLiterals` for `\#`, `\{`,
 * `\}`, `\\`. Unbalanced `$` (no closing pair) falls back to literal.
 * On KaTeX throw, the offending run is emitted as literal text in red so
 * a broken formula never eats the surrounding prose.
 */
function renderTextWithIslands(
  src: string,
  onIslandError: (error: unknown, display: boolean) => ReactNode,
): ReactNode[] {
  const parts: ReactNode[] = []
  // Scanner state — walk char by char so we can honor `\$` cleanly.
  let i = 0
  let literalStart = 0
  const flushLiteral = (end: number, keyOffset: number): void => {
    if (end <= literalStart) return
    const piece = src.slice(literalStart, end)
    // Strip \\$ → $ AFTER we've decided this is literal (we still needed
    // the backslash to prevent math opening earlier in the scan).
    const withDollar = piece.replace(/\\\$/g, '$')
    const lines = unescapeTextLiterals(withDollar).split(/\r\n?|\n/)
    lines.forEach((line, lineIndex) => {
      if (line.length > 0) {
        parts.push(<Fragment key={`t-${keyOffset}-${lineIndex}`}>{line}</Fragment>)
      }
      // Native HTML collapses literal newlines inside a span. Materialize
      // authored line breaks explicitly so text templates such as
      // `interface(...):\n#1` keep the break before a block child.
      if (lineIndex < lines.length - 1) {
        parts.push(<br key={`br-${keyOffset}-${lineIndex}`} />)
      }
    })
  }
  while (i < src.length) {
    const ch = src[i]
    // Backslash-escaped dollar: skip the pair, stay in literal mode.
    if (ch === '\\' && src[i + 1] === '$') {
      i += 2
      continue
    }
    if (ch !== '$') {
      i += 1
      continue
    }
    // Encountered a `$`. Decide inline vs display and find the closer.
    const isDisplay = src[i + 1] === '$'
    const openLen = isDisplay ? 2 : 1
    const searchFrom = i + openLen
    // For inline, we must skip over `\$` sequences in the payload.
    let closeAt = -1
    if (isDisplay) {
      closeAt = src.indexOf('$$', searchFrom)
    } else {
      let j = searchFrom
      while (j < src.length) {
        if (src[j] === '\\' && src[j + 1] === '$') {
          j += 2
          continue
        }
        // Guard against $$ inside inline scan (author probably meant
        // display) — treat as unmatched to be safe.
        if (src[j] === '$' && src[j + 1] === '$') {
          break
        }
        if (src[j] === '$') {
          closeAt = j
          break
        }
        j += 1
      }
    }
    if (closeAt < 0) {
      // Unmatched — treat the `$` as a literal, keep scanning.
      i += 1
      continue
    }
    // Emit the literal run before the opening delimiter.
    flushLiteral(i, i)
    const latex = src.slice(searchFrom, closeAt)
    const key = `m-${i}`
    let html: string
    try {
      html = katex.renderToString(latex, {
        displayMode: isDisplay,
        throwOnError: true,
        strict: false,
        trust: false,
      })
    } catch (err) {
      html = ''
      parts.push(<Fragment key={key}>{onIslandError(err, isDisplay)}</Fragment>)
    }
    if (html) {
      parts.push(
        <span key={key} className="snl-math-span" dangerouslySetInnerHTML={{ __html: html }} />,
      )
    }
    i = closeAt + openLen
    literalStart = i
  }
  flushLiteral(src.length, src.length)
  return parts
}

function collectMacroNames(node: SnlSyntaxTree, names: Set<string>): void {
  if (!node.env_mode && node.macro_name) names.add(node.macro_name)
  for (const child of node.children) collectMacroNames(child, names)
}

function useSnlSyntaxTreeRender(
  tree: SnlSyntaxTree,
  driver: MacroDataDriver,
  reader_runtime: ReaderRuntime<LanguageEnvironment<string>> | undefined,
  katexOptions: KatexOptions | undefined,
  enabled: boolean,
  language: string,
  formulaForeign?: FormulaForeignResolverOptions,
  pathStr = '',
) {
  const treePath = useMemo(() => decodeTreePath(pathStr), [pathStr])
  const renderAuthority = useMemo(() => Object.freeze({}), [
    enabled, katexOptions, driver, reader_runtime, tree, language, formulaForeign, treePath,
  ])
  const [resultState, setResultState] = useState<{ readonly authority: object; readonly value: RenderResult } | null>(null)
  const [errorState, setErrorState] = useState<{ readonly authority: object; readonly value: unknown } | null>(null)
  const [loading, setLoading] = useState(false)
  const reqIdRef = useRef(0)
  const result = resultState?.authority === renderAuthority ? resultState.value : null
  const failure = errorState?.authority === renderAuthority ? { error: errorState.value } : null

  useEffect(() => {
    if (!enabled) {
      setResultState(null)
      setErrorState(null)
      setLoading(false)
      return
    }
    let cancelled = false
    const controller = new AbortController()
    const reqId = ++reqIdRef.current

    const run = async () => {
      setLoading(true)
      setErrorState(null)
      try {
        const formulaRender = formulaForeign
          ? await resolveRootFormulaRender(
              tree, driver, formulaForeign, controller.signal, treePath, reader_runtime, language,
            )
          : {
              latex: await resolveRootLatex(
                tree, driver, controller.signal, treePath, reader_runtime, language,
              ),
              foreignBoxes: [] as readonly FormulaForeignPlan[],
            }
        const { latex, foreignBoxes } = formulaRender
        const rootMacro = tree.env_mode ? null : await driver.query_macro({ macro_name: tree.macro_name, signal: controller.signal })
        // Throw instead of KaTeX's red source dump; the view reports the failure.
        const html = katex.renderToString(latex, {
          throwOnError: true,
          ...HTMLDATA_KATEX_DEFAULTS,
          displayMode: nodeDisplay(
            tree,
            rootMacro,
            language,
          ) === 'block',
          ...katexOptions,
        })
        if (!cancelled && reqIdRef.current === reqId) {
          setResultState({ authority: renderAuthority, value: { latex, html, reqId, foreignBoxes } })
        }
      } catch (err) {
        if (!cancelled && reqIdRef.current === reqId) {
          setErrorState({ authority: renderAuthority, value: err })
          setResultState(null)
        }
      } finally {
        if (!cancelled && reqIdRef.current === reqId) {
          setLoading(false)
        }
      }
    }

    void run()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [enabled, katexOptions, driver, reader_runtime, tree, language, formulaForeign, renderAuthority, treePath])

  return { loading, failure, result, reqIdRef, renderAuthority }
}

interface FormulaRenderingOptions {
  renderTree: SnlSyntaxTree
  pathStr?: string
  macro_data_driver: MacroDataDriver
  reader_runtime?: ReaderRuntime<LanguageEnvironment<string>>
  katexOptions?: KatexOptions
  enabled: boolean
  renderLanguage: string
  resolvedMacros: SnlMacroRecord
  renderers: SnlRenderHooks['renderers']
  /** The containing semantic tree, never a re-resolved isolated subtree. */
  semanticAuthority: object
  containerRef: MutableRefObject<HTMLElement | null>
  renderForeignChild: (plan: FormulaForeignPlan) => ReactElement | null
  onMarkupCommitted?: (element: HTMLElement) => void
}

/** One pipeline for root formulas and math islands: plan, metrics, adoption and retention. */
function useFormulaRendering({
  renderTree, pathStr = '', macro_data_driver, reader_runtime, katexOptions,
  enabled, renderLanguage, resolvedMacros, renderers, semanticAuthority,
  containerRef, renderForeignChild, onMarkupCommitted,
}: FormulaRenderingOptions) {
  const reportFailure = useContext(RenderFailureContext)
  const [formulaMetricOverrides, setFormulaMetricOverrides] = useState<ReadonlyMap<string, FixedFormulaMetrics>>(() => new Map())
  const [formulaFallbacks, setFormulaFallbacks] = useState<ReadonlyMap<string, string>>(() => new Map())
  const formulaMetricEpochRef = useRef(0)
  const formulaControllerSeededEpochRef = useRef(-1)
  const formulaBindingsByForeignKeyRef = useRef(new Map<string, FormulaMarkerBinding>())
  const formulaConvergenceController = useMemo(() => createForeignBoxConvergenceController({
    scheduleFrame(callback) {
      if (typeof requestAnimationFrame === 'function') return requestAnimationFrame(callback)
      return setTimeout(callback, 0) as unknown as number
    },
    cancelFrame(handle) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(handle)
      else clearTimeout(handle)
    },
    onCommit(batch) {
      setFormulaMetricOverrides(current => {
        let next: Map<string, FixedFormulaMetrics> | null = null
        for (const report of batch) {
          if (report.authority.metricEpoch !== formulaMetricEpochRef.current) continue
          const key = foreignBoxIdentityKey(report.authority)
          const binding = formulaBindingsByForeignKeyRef.current.get(key)
          if (!binding || binding.error || !binding.marker) continue
          const metrics = deriveConvergedFormulaMetrics(
            binding.plan.metrics,
            { width: binding.widthPx, totalHeight: binding.heightPx },
            report.metrics,
          )
          if (!next) next = new Map(current)
          next.set(binding.plan.identity, metrics)
        }
        return next ?? current
      })
    },
    onFallback(authority, reason) {
      if (authority.metricEpoch !== formulaMetricEpochRef.current) return
      const binding = formulaBindingsByForeignKeyRef.current.get(foreignBoxIdentityKey(authority))
      if (!binding) return
      setFormulaFallbacks(current => {
        if (current.has(binding.plan.identity)) return current
        const next = new Map(current)
        next.set(binding.plan.identity, reason)
        return next
      })
    },
  }), [])
  useInsertionEffect(() => {
    formulaConvergenceController.activate()
    return () => formulaConvergenceController.dispose()
  }, [formulaConvergenceController])

  const formulaSemanticAuthority = useMemo(() => ({
    semanticAuthority, renderTree, renderLanguage, resolvedMacros, reader_runtime, renderers,
  }), [semanticAuthority, renderTree, renderLanguage, resolvedMacros, reader_runtime, renderers])
  const committedFormulaSemanticAuthorityRef = useRef(formulaSemanticAuthority)
  useSsrSafeLayoutEffect(() => {
    if (Object.is(committedFormulaSemanticAuthorityRef.current, formulaSemanticAuthority)) return
    committedFormulaSemanticAuthorityRef.current = formulaSemanticAuthority
    formulaMetricEpochRef.current += 1
    formulaControllerSeededEpochRef.current = -1
    formulaBindingsByForeignKeyRef.current.clear()
    formulaConvergenceController.beginEpoch(formulaMetricEpochRef.current, [])
    setFormulaMetricOverrides(current => current.size === 0 ? current : new Map())
    setFormulaFallbacks(current => current.size === 0 ? current : new Map())
  }, [formulaSemanticAuthority, formulaConvergenceController])

  const formulaForeignResolver = useMemo<FormulaForeignResolverOptions>(() => ({
    async resolveBlock(candidate) {
      const key = candidate.template.block_template_name
      if (!key) return null
      const Renderer = renderers?.[key]
      const capability = formulaForeignCapability(Renderer)
      if (!capability) return null
      try {
        const prepared = await capability.prepare(candidate)
        // Renderer selection is authoritative: a capability may not redirect a
        // selected projection to a different registry entry.
        const selected = prepared.rendererKey === key ? prepared : { ...prepared, rendererKey: key }
        const metrics = formulaMetricOverrides.get(selected.identity)
        return metrics ? { ...selected, metrics } : selected
      } catch {
        return null
      }
    },
  // The complete macro/template cache and selected language define capability.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [renderers, resolvedMacros, reader_runtime, renderLanguage, formulaMetricOverrides])

  const { loading, failure, result, renderAuthority } = useSnlSyntaxTreeRender(
    renderTree, macro_data_driver, reader_runtime, katexOptions, enabled,
    renderLanguage, formulaForeignResolver, pathStr,
  )
  const formulaHostAuthority = useMemo(
    () => ({ semanticAuthority, renderAuthority, html: result?.html ?? null }),
    [semanticAuthority, renderAuthority, result?.html],
  )
  const lastHtmlRef = useRef<string | null>(null)
  const [formulaMarkers, setFormulaMarkers] = useState<readonly FormulaMarkerBinding[]>([])
  useSsrSafeLayoutEffect(() => {
    const el = containerRef.current
    if (!el || !result) return
    if (lastHtmlRef.current !== result.html) {
      lastHtmlRef.current = result.html
      if (!el.firstChild) el.innerHTML = result.html
      tightenHoverBoxes(el)
      onMarkupCommitted?.(el)
    }
    // Equal KaTeX HTML may still carry a newer complete projection/plan (for
    // example, a localized accessibility label). Rebind every accepted result
    // while retaining the already-committed marker DOM.
    const candidates = [...el.querySelectorAll<HTMLElement>('[data-snl-formula-foreign-marker]')]
    const bindings = result.foreignBoxes.map((plan): FormulaMarkerBinding => {
      const child = renderForeignChild(plan)
      const id = formulaForeignMarkerId(plan.identity)
      const matches = candidates.filter(candidate => candidate.dataset.snlFormulaForeignMarker === id)
      if (matches.length !== 1) return {
        plan, marker: null, widthPx: 0, heightPx: 0, metricEpoch: formulaMetricEpochRef.current, observationEpoch: result.reqId, child,
        error: `formula foreign marker ${id} resolved ${matches.length} times`,
      }
      const marker = matches[0]
      const geometry = marker.querySelector<HTMLElement>('.snlFormulaForeignMarker .rule')
      if (!geometry) return {
        plan, marker: null, widthPx: 0, heightPx: 0, metricEpoch: formulaMetricEpochRef.current, observationEpoch: result.reqId, child,
        error: `formula foreign marker ${id} has no calibrated KaTeX rule geometry`,
      }
      const rect = geometry.getBoundingClientRect()
      if (!(rect.width > 0) || !(rect.height > 0)) return {
        plan, marker: null, widthPx: 0, heightPx: 0, metricEpoch: formulaMetricEpochRef.current, observationEpoch: result.reqId, child,
        error: `formula foreign marker ${id} has unavailable geometry`,
      }
      return { plan, marker: geometry, widthPx: rect.width, heightPx: rect.height, metricEpoch: formulaMetricEpochRef.current, observationEpoch: result.reqId, child }
    })
    const bindingMap = new Map<string, FormulaMarkerBinding>()
    for (const binding of bindings) {
      bindingMap.set(foreignBoxIdentityKey({
        treePath: binding.plan.treePath.join('.'),
        generation: binding.plan.generation,
        producer: binding.plan.producer,
      }), binding)
    }
    formulaBindingsByForeignKeyRef.current = bindingMap
    const epoch = formulaMetricEpochRef.current
    if (formulaControllerSeededEpochRef.current !== epoch) {
      const initial: ForeignBoxMetricReport[] = []
      for (const binding of bindingMap.values()) {
        if (!binding.error && binding.marker && binding.widthPx > 0 && binding.heightPx > 0) {
          initial.push({
            authority: {
              treePath: binding.plan.treePath.join('.'), generation: binding.plan.generation,
              producer: binding.plan.producer, metricEpoch: epoch,
            },
            metrics: { width: binding.widthPx, height: binding.heightPx, depth: 0, baseline: 'bottom' },
          })
        }
      }
      formulaConvergenceController.beginEpoch(epoch, initial)
      formulaControllerSeededEpochRef.current = epoch
    }
    setFormulaMarkers(bindings)
  }, [result, formulaConvergenceController])

  const renderFormulaForeignBinding = (binding: FormulaMarkerBinding): ReactElement => {
    if (formulaFallbacks.has(binding.plan.identity)) {
      const reason = formulaFallbacks.get(binding.plan.identity)
      return <span key={binding.plan.identity} className="snl-formula-foreign-error" data-convergence-fallback={reason}><span role="img" aria-label={binding.plan.accessibilityLabel}>{binding.plan.accessibilityLabel}</span></span>
    }
    if (binding.error || !binding.marker || !binding.child) {
      const error = new Error(binding.error ?? (binding.marker ? 'renderer capability missing' : 'marker missing'))
      return <span key={binding.plan.identity} className="snl-formula-foreign-error">{reportFailure({ stage: 'foreign', node: binding.plan.node, error, block: false })}</span>
    }
    return (
      <FormulaForeignSurface
        key={binding.plan.identity}
        plan={binding.plan}
        marker={binding.marker}
        widthPx={binding.widthPx}
        heightPx={binding.heightPx}
        metricEpoch={binding.metricEpoch}
        observationEpoch={binding.observationEpoch}
        onMetricReport={binding.plan.dynamicMetrics ? formulaConvergenceController.report : undefined}
        child={binding.child}
      />
    )
  }

  return { loading, failure, result, formulaHostAuthority, lastHtmlRef, formulaMarkers, renderFormulaForeignBinding }
}

const StableMathMarkup = memo(forwardRef<HTMLSpanElement, { html: string }>(
  function StableMathMarkup({ html }, ref) {
    return <span ref={ref} dangerouslySetInnerHTML={{ __html: html }} />
  },
))

function MathSpan(props: Omit<FormulaRenderingOptions, 'containerRef' | 'enabled'>): ReactElement {
  const containerRef = useRef<HTMLSpanElement | null>(null)
  const formula = useFormulaRendering({ ...props, containerRef, enabled: true })
  const { result, failure, lastHtmlRef, formulaMarkers, formulaHostAuthority, renderFormulaForeignBinding } = formula
  const reportFailure = useContext(RenderFailureContext)
  if (failure) return <>{reportFailure({ stage: 'typeset', node: props.renderTree, error: failure.error, block: false })}</>
  const html = result?.html ?? lastHtmlRef.current ?? ''
  // A display island (`$$…$$` in prose) takes its own line; inline math flows with the text.
  const display = html.startsWith('<span class="katex-display"')
  // The containing view owns semantic resolution and event delegation. Retain
  // accepted markup and captured children, staged during replacement preparation.
  return <ForeignBoxHost
    className="snl-math-span snl-formula-foreign-host"
    style={{ display: display ? 'block' : 'inline-block' }}
    authorityKey={formulaHostAuthority}
  >
    <StableMathMarkup ref={containerRef} html={html} />
    {formulaMarkers.map(renderFormulaForeignBinding)}
  </ForeignBoxHost>
}

/**
 * Renders an (annotated) {@link SnlSyntaxTree} to KaTeX-in-React with hover
 * interactions. Dispatches by the resolved style's `mode`
 * (formula / text / block). All interaction is customizable via `hooks`.
 */
export function SnlSyntaxTreeView({
  tree,
  macro_data_driver,
  reader_runtime,
  interaction_driver: _interaction_driver,
  katexOptions,
  kindPalette,
  onResolved,
  hooks,
  activation_controller = DEFAULT_SNL_ACTIVATION_CONTROLLER,
  deactivation_controller = DEFAULT_SNL_DEACTIVATION_CONTROLLER,
  onDiagnostics,
}: SnlSyntaxTreeViewProps) {
  const renderLanguage = reader_runtime?.query_environment().language ?? 'en'
  // Query all macros used by this tree through the single driver backend. The
  // state is tagged with the exact tree+driver identities, so a prop change
  // immediately makes the previous projection stale — it is never rendered
  // while the replacement query is in flight.
  const [macroState, setMacroState] = useState<{
    tree: SnlSyntaxTree
    driver: MacroDataDriver
    values: Record<string, SnlMacro | null>
    status: 'pending' | 'ready' | 'error'
    error: string | null
  }>(() => ({
    tree,
    driver: macro_data_driver,
    values: {},
    status: 'pending',
    error: null,
  }))

  // Every macro already known to the driver: render in the first frame (no
  // loading state, so re-rendering an equal tree never flickers).
  const syncMacroValues = useMemo(() => {
    const names = new Set<string>()
    collectMacroNames(tree, names)
    const values = Object.create(null) as Record<string, SnlMacro | null>
    for (const name of names) {
      const known = macro_data_driver.peek_macro?.(name)
      if (known === undefined) return null
      values[name] = known
    }
    return values
  }, [tree, macro_data_driver])

  const macroStateIsCurrent = macroState.tree === tree && macroState.driver === macro_data_driver
  const macroCache = macroStateIsCurrent ? macroState.values : (syncMacroValues ?? {})
  const macroStatus = macroStateIsCurrent ? macroState.status : (syncMacroValues ? 'ready' : 'pending')
  const macroError = macroStateIsCurrent ? macroState.error : null

  useEffect(() => {
    if (syncMacroValues) {
      // Same object identity as the synchronous frame: no second projection.
      setMacroState({ tree, driver: macro_data_driver, values: syncMacroValues, status: 'ready', error: null })
      return
    }
    let cancelled = false
    const controller = new AbortController()
    const names = new Set<string>()
    collectMacroNames(tree, names)

    void (async () => {
      try {
        const resolved = Object.create(null) as Record<string, SnlMacro | null>
        await Promise.all(
          [...names].map(async (name) => {
            resolved[name] = await macro_data_driver.query_macro({ macro_name: name, signal: controller.signal })
          }),
        )
        if (!cancelled) {
          setMacroState({ tree, driver: macro_data_driver, values: resolved, status: 'ready', error: null })
        }
      } catch (err) {
        if (!cancelled) {
          setMacroState({
            tree,
            driver: macro_data_driver,
            values: {},
            status: 'error',
            error: err instanceof Error ? err.message : String(err),
          })
        }
      }
    })()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [tree, macro_data_driver, syncMacroValues])

  const mergedHooks = useMemo(() => ({ ...defaultRenderHooks, ...hooks }), [hooks])
  const reportFailure = useCallback<RenderFailureReporter>((failure) => {
    try {
      return (mergedHooks.renderError ?? defaultRenderHooks.renderError!)({ ...failure, language: renderLanguage })
    } catch {
      return null
    }
  }, [mergedHooks, renderLanguage])
  const colorScheme = macro_data_driver.read_context().color_scheme
  const paletteCss = useMemo(() => {
    return paletteToCss({ ...DEFAULT_KIND_PALETTE, ...kindPalette }, colorScheme)
  }, [colorScheme, kindPalette])
  // Derive a SnlMacroRecord-compatible view from the cache (filters out nulls)
  const resolvedMacros: SnlMacroRecord = useMemo(() => {
    const db = Object.create(null) as SnlMacroRecord
    for (const [k, v] of Object.entries(macroCache)) {
      if (v) db[k] = v
    }
    return db
  }, [macroCache])

  const semanticResolution = useMemo(
    () => macroStatus === 'ready'
      ? resolveSnlSemantics(tree, resolvedMacros)
      : { tree, diagnostics: [] },
    [macroStatus, resolvedMacros, tree],
  )
  const renderTree = semanticResolution.tree
  useEffect(() => {
    onDiagnostics?.(semanticResolution.diagnostics)
  }, [onDiagnostics, semanticResolution])

  const treePaths = useMemo(() => {
    const paths = new WeakMap<SnlSyntaxTree, string>()
    const visit = (node: SnlSyntaxTree, path: string): void => {
      paths.set(node, path)
      node.children.forEach((child, index) => visit(child, path ? `${path}.${index}` : `${index}`))
    }
    visit(renderTree, '')
    return paths
  }, [renderTree])

  const subtreeContainsSelectedBlock = (node: SnlSyntaxTree): boolean => {
    const visit = (descendant: SnlSyntaxTree): boolean => {
      try {
        const descendantMacro = resolvedMacros[descendant.macro_name] ?? null
        const mode = descendant.env_mode
          ? descendant.env_mode
          : descendantMacro
            ? resolve_style_template(
                resolveStyle(descendant, descendantMacro, renderLanguage),
                reader_runtime,
                renderLanguage,
                descendantMacro.dynamic_arity,
              ).mode
            : nodeMode(descendant, null, renderLanguage)
        if (mode === 'block') return true
      } catch {
        return true
      }
      return descendant.children.some(visit)
    }
    return node.children.some(visit)
  }

  // Determine root mode from the cache
  const rootMacro = macroCache[renderTree.macro_name] ?? null
  const rootBucket = macroStatus === 'ready'
    ? modeBucket(nodeMode(renderTree, rootMacro, renderLanguage))
    : 'formula'
  const isKatexRoot = macroStatus === 'ready' && rootBucket === 'formula'
  const [contextMenu, setContextMenu] = useState<SnlContextMenuState | null>(null)
  const closeContextMenu = useCallback(() => setContextMenu(null), [])
  const [tooltip, setTooltip] = useState<TooltipState | null>(null)
  const [hoverKey, setHoverKey] = useState('')
  const [hasHoverTarget, setHasHoverTarget] = useState(false)
  // A lock pins a *rendered* tooltip. When `renderTooltip` suppresses it
  // (returns null), there is nothing visible to pin: a hidden lock would
  // freeze the highlight and swallow every later hover in this view.
  const tooltipShown = tooltip && mergedHooks.hoverSections
    ? { ...tooltip, sections: mergedHooks.hoverSections(tooltip, defaultHoverSections(tooltip)) }
    : tooltip
  const renderedTooltip = tooltipShown ? (mergedHooks.renderTooltip?.(tooltipShown) ?? null) : null
  const tooltipLocked = tooltip?.locked === true && renderedTooltip !== null

  const prefetchTimerRef = useRef<number | null>(null)
  const showTimerRef = useRef<number | null>(null)
  const lockTimerRef = useRef<number | null>(null)
  const hoverSessionIdRef = useRef(0)
  const hoverSessionRef = useRef<{ key: string; session: SnlHoverSession } | null>(null)
  const activationIdRef = useRef(0)
  const currentActivationRef = useRef<{
    snapshot: SnlActivationSnapshot
    lease: SnlActivationLease
  } | null>(null)
  const interactionGenerationRef = useRef(0)
  const interactionIdentityRef = useRef({ tree, driver: macro_data_driver })
  const infoRequestRef = useRef<{ key: string; generation: number } | null>(null)
  const hoverMarkedElsRef = useRef<HTMLElement[]>([])
  const containerRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)

  const handleOwnerDocumentPointerDown = useCallback((event: PointerEvent): void => {
    const panel = panelRef.current
    const container = containerRef.current
    if (!panel || !container) return
    const ElementCtor = panel.ownerDocument.defaultView?.Element
    const target = ElementCtor && event.target instanceof ElementCtor
      ? event.target as Element
      : null
    if (!target) return

    const semantic = target.closest<HTMLElement>('[data-tree-path]')
    if (semantic) return
    if (target.closest('[data-snl-tooltip-root]')) return
    // SNL overlays (the right-click menu) act on the activation; they are not blank space.
    if (target.closest('[data-snl-overlay]')) return
    const ownedBoundary = target.closest<HTMLElement>(OWNED_INTERACTION_SELECTOR)
    const HTMLElementCtor = panel.ownerDocument.defaultView?.HTMLElement
    const generatedSnlKeyboardRoot =
      ownedBoundary && HTMLElementCtor && ownedBoundary instanceof HTMLElementCtor &&
      ownedBoundary.dataset.snlKeyboardActivation === 'true'
    if (ownedBoundary && !generatedSnlKeyboardRoot) return

    const active = currentActivationRef.current
    if (active) active.lease.request_deactivate('blank-activation', event)
  }, [])

  const setPanelRef = useCallback((node: HTMLDivElement | null) => {
    panelRef.current = node
  }, [])



  const setContainerRef = useCallback((node: HTMLDivElement | null) => {
    const previous = containerRef.current
    if (previous && previous !== node) clearSnlHoverHighlight(previous)
    containerRef.current = node
  }, [])
  const katexHandlersRef = useRef<KatexContainerHandlers>({
    onMouseMove: () => {}, onMouseLeave: () => {}, onClick: () => {}, onAuxClick: () => {}, onMouseDown: () => {},
    onContextMenu: () => {}, onKeyDown: () => {},
  })
  const bvarScopeIndexRef = useRef<Map<string, BvarScopeEntry>>(new Map())

  const { loading, failure, result, formulaHostAuthority, lastHtmlRef, formulaMarkers, renderFormulaForeignBinding } = useFormulaRendering({
    renderTree, macro_data_driver, reader_runtime, katexOptions, enabled: isKatexRoot,
    renderLanguage, resolvedMacros, renderers: mergedHooks.renderers,
    semanticAuthority: renderTree, containerRef,
    renderForeignChild: (plan) => renderForeignChild(plan),
    onMarkupCommitted: (element) => { bvarScopeIndexRef.current = buildBvarScopeIndex(element) },
  })

  useEffect(() => {
    const panel = panelRef.current
    if (!panel || !hasHoverTarget) return
    const ownerDocument = panel.ownerDocument
    ownerDocument.addEventListener('pointerdown', handleOwnerDocumentPointerDown, true)
    return () => ownerDocument.removeEventListener('pointerdown', handleOwnerDocumentPointerDown, true)
  }, [handleOwnerDocumentPointerDown, hasHoverTarget, isKatexRoot, result])

  useEffect(() => {
    if (result) {
      onResolved?.(result.latex)
    }
  }, [onResolved, result])

  useEffect(() => {
    return () => {
      currentActivationRef.current = null
      interactionGenerationRef.current += 1
      hoverSessionRef.current = null
      infoRequestRef.current = null
      if (prefetchTimerRef.current) {
        window.clearTimeout(prefetchTimerRef.current)
      }
      if (showTimerRef.current) {
        window.clearTimeout(showTimerRef.current)
      }
      if (lockTimerRef.current) {
        window.clearTimeout(lockTimerRef.current)
      }
    }
  }, [])

  // Non-KaTeX roots (block only) render as a React tree; rebuild the
  // bvar-scope index from the mounted DOM (best-effort — MathSpan leaves
  // settle async, and the highlight strategy falls back to a live DOM query
  // when an entry is missing).
  useEffect(() => {
    if (isKatexRoot) return
    const el = containerRef.current
    if (!el) return
    lastHtmlRef.current = null
    bvarScopeIndexRef.current = buildBvarScopeIndex(el)
  }, [isKatexRoot, renderTree])

  const clearHoverTimers = () => {
    if (prefetchTimerRef.current) {
      window.clearTimeout(prefetchTimerRef.current)
      prefetchTimerRef.current = null
    }
    if (showTimerRef.current) {
      window.clearTimeout(showTimerRef.current)
      showTimerRef.current = null
    }
    if (lockTimerRef.current) {
      window.clearTimeout(lockTimerRef.current)
      lockTimerRef.current = null
    }
  }

  const clearHoverMarks = () => {
    const container = containerRef.current
    if (container) clearSnlHoverHighlight(container)
    hoverMarkedElsRef.current = []
  }

  const clearActivationState = (preserveHiddenTooltip = false): void => {
    interactionGenerationRef.current += 1
    infoRequestRef.current = null
    hoverSessionRef.current = null
    clearHoverTimers()
    clearHoverMarks()
    setHasHoverTarget(false)
    setHoverKey('')
    setTooltip((previous) => preserveHiddenTooltip && previous
      ? { ...previous, visible: false }
      : null)
  }

  const createActivation = (
    node: SnlSyntaxTree,
    treePath: TreePath,
    target: HTMLElement,
    phase: 0 | 1 | 2,
  ): SnlActivationLease => {
    const current = currentActivationRef.current
    if (current && current.snapshot.target === target) {
      current.snapshot = Object.freeze({ ...current.snapshot, phase })
      return current.lease
    }
    const activationId = ++activationIdRef.current
    const lease: SnlActivationLease = Object.freeze({
      activation_id: activationId,
      request_deactivate: (reason: SnlDeactivationReason, cause?: unknown): boolean => {
        const active = currentActivationRef.current
        if (!active || active.snapshot.activation_id !== activationId) return false
        return deactivation_controller.dispatch(reason, active.snapshot, cause, () => {
          const latest = currentActivationRef.current
          if (!latest || latest.snapshot.activation_id !== activationId) return
          currentActivationRef.current = null
          const causeType = cause && typeof cause === 'object' && 'type' in cause
            ? String((cause as { type?: unknown }).type ?? '')
            : ''
          clearActivationState(
            reason === 'pointer-leave' ||
            (reason === 'blank-activation' && causeType === 'mousemove'),
          )
        })
      },
    })
    currentActivationRef.current = {
      snapshot: Object.freeze({
        activation_id: activationId,
        node,
        tree_path: Object.freeze([...treePath]),
        target,
        phase,
      }),
      lease,
    }
    return lease
  }

  const updateActivationPhase = (lease: SnlActivationLease, phase: 0 | 1 | 2): boolean => {
    const current = currentActivationRef.current
    if (!current || current.snapshot.activation_id !== lease.activation_id) return false
    current.snapshot = Object.freeze({ ...current.snapshot, phase })
    return true
  }

  const resolveInfo = async (
    name: string,
    variableRole: 'bvar' | 'fvar' | 'none',
    bindingHint: string,
  ) => {
    const macro = resolvedMacros[name]
    const base = await mergedHooks.resolveMacroInfo!(name, macro)
    let description = base.description

    if (variableRole === 'fvar') {
      description = '自由变量（无编译期 bindRef，或与量词引入不匹配）'
    } else if (variableRole === 'bvar') {
      description = `${description}\n\n${bindingHint}`.trim()
    }

    return { description, extra: base.extra }
  }

  const beginInfoRequest = (
    key: string,
    name: string,
    variableRole: 'bvar' | 'fvar' | 'none',
    bindingHint: string,
  ) => {
    const generation = interactionGenerationRef.current
    const pending = infoRequestRef.current
    if (pending?.key === key && pending.generation === generation) return
    infoRequestRef.current = { key, generation }
    void resolveInfo(name, variableRole, bindingHint)
      .catch((value: unknown) => ({
        description: value instanceof Error ? value.message : String(value),
      }))
      .then((info) => {
        if (interactionGenerationRef.current !== generation) return
        setTooltip((prev) => prev && prev.interactionKey === key
          ? { ...prev, loading: false, info }
          : prev)
      })
  }

  const invokeHook = <T,>(hook: ((event: T) => unknown) | undefined, event: T): void => {
    try {
      const result = hook?.(event)
      if (result !== undefined) void Promise.resolve(result).catch(() => {})
    } catch { /* consumer hooks cannot break defaults */ }
  }

  const invokeLeaveHook = (hook: (() => unknown) | undefined): void => {
    try {
      const result = hook?.()
      if (result !== undefined) void Promise.resolve(result).catch(() => {})
    } catch { /* consumer hooks cannot break cleanup */ }
  }

  const activateHoverTarget = (
    target: HTMLElement,
    x: number,
    y: number,
    modifiers: { ctrl_key: boolean; meta_key: boolean; shift_key: boolean; alt_key: boolean },
    lockImmediately = false,
  ): SnlActivationLease | null => {
    const tooltipX = x + 12
    const tooltipY = y + 12
    const name = target.dataset.name ?? ''
    const kind = target.dataset.kind ?? ''
    const bindingKey = readBindingSourceKeyFromDom(target)
    const pathAttr = target.getAttribute('data-tree-path')
    const treePath = pathAttr == null ? null : decodeTreePath(pathAttr)
    const actualNode = treePath == null ? undefined : resolveTreePath(renderTree, treePath)
    // Math islands and foreign children commit after the parent DOM index.
    // Refresh before reading the binding, not after classifying the occurrence.
    if (containerRef.current) ensureBindingIndexForTarget(target, containerRef.current)
    const bindingEntry = bindingKey
      ? bvarScopeIndexRef.current.get(bindingKey)
      : undefined
    const bindingScope = bindingEntry?.scopeRoot ?? null

    let variableRole: 'bvar' | 'fvar' | 'none' = 'none'
    let bindingHint = ''

    if (kind === 'bvar') {
      if (bindingKey || target.dataset.src) {
        if (bindingScope) {
          variableRole = 'bvar'
          const sourceName = bindingScope.dataset.name ?? ''
          bindingHint = `绑定变量：source=${bindingKey}，对应 source「${sourceName}」。`
        } else if (target.dataset.src) {
          variableRole = 'bvar'
          bindingHint = `外部 Entry source：${target.dataset.src}。`
        } else {
          variableRole = 'fvar'
          bindingHint = `标注为 bvar（source=${bindingKey}），但 source path 已失效。`
        }
      } else {
        variableRole = 'fvar'
        bindingHint = '标注为 bvar 但无有效 source。'
      }
    } else if (kind === 'binder' && bindingKey) {
      if (bindingScope) {
        variableRole = 'bvar'
        bindingHint = `binder source=${bindingKey}（同 source path 的 bvar 为使用处）。`
      } else {
        variableRole = 'fvar'
        bindingHint = `binder 但 source path 已失效（${bindingKey}）。`
      }
    } else if (kind === 'fvar') {
      variableRole = 'fvar'
      bindingHint = '自由变量 occurrence。'
    }

    const key = `${pathAttr ?? 'unresolved'}|${name}|${kind}|${bindingKey}`
    if (tooltipLocked && !lockImmediately) return null

    const active = currentActivationRef.current
    if (active && active.snapshot.target !== target) {
      const retired = active.lease.request_deactivate('superseded', {
        next_node: actualNode,
        next_tree_path: treePath,
        next_target: target,
      })
      if (!retired) return null
    }

    let session = hoverSessionRef.current?.key === key
      ? hoverSessionRef.current.session
      : null
    if (!session) {
      interactionGenerationRef.current += 1
      infoRequestRef.current = null
      session = { id: ++hoverSessionIdRef.current, data: new Map() }
      hoverSessionRef.current = { key, session }
    }
    const hoverEvent: SnlHoverPhaseEvent | null = actualNode ? {
      session,
      name: actualNode.macro_name,
      kind,
      node: actualNode,
      bindingHint,
      variableRole,
      target,
      clientX: x,
      clientY: y,
    } : null
    if (!hoverEvent) return null
    const phase = lockImmediately ? 2 : 0
    if (!activation_controller.dispatch(phase, hoverEvent, () => {})) return null
    const activation = createActivation(actualNode!, treePath!, target, phase)
    const activationContainer = containerRef.current
    if (activationContainer) {
      ensureBindingIndexForTarget(target, activationContainer)
      applyHoverHighlight(target, activationContainer, phase)
    }
    const interactionMacro = actualNode ? (resolvedMacros[actualNode.macro_name] ?? null) : null
    if (actualNode && treePath) {
      if (!lockImmediately) invokeHook(mergedHooks.onHover, hoverEvent!)
      if (!lockImmediately && _interaction_driver) {
        void _interaction_driver.dispatch_hover({
          node: actualNode,
          tree_path: treePath,
          macro: interactionMacro,
          target,
          client_x: x,
          client_y: y,
          ctrl_key: modifiers.ctrl_key,
          meta_key: modifiers.meta_key,
          shift_key: modifiers.shift_key,
          alt_key: modifiers.alt_key,
          activation,
        }).catch(() => {})
      }
    }

    if (hoverKey === key) {
      if (lockImmediately) {
        clearHoverTimers()
        setTooltip((prev) => prev && prev.interactionKey === key
          ? { ...prev, visible: true, locked: true }
          : prev)
        beginInfoRequest(key, name, variableRole, bindingHint)
      } else {
        setTooltip((prev) => prev && prev.interactionKey === key
          ? { ...prev, x: tooltipX, y: tooltipY }
          : prev)
      }
      return activation
    }

    const macro = resolvedMacros[name]
    const source: SnlResolvedSource | null = macro
      ? (mergedHooks.resolveSource?.(macro.source) ?? null)
      : null

    setHoverKey(key)
    clearHoverTimers()
    setTooltip({
      visible: lockImmediately,
      locked: lockImmediately,
      x: tooltipX,
      y: tooltipY,
      loading: true,
      interactionKey: key,
      name,
      kind,
      variableRole,
      bindingHint,
      info: null,
      source,
      node: actualNode,
      macro: macro ?? null,
    })

    if (lockImmediately) {
      beginInfoRequest(key, name, variableRole, bindingHint)
      return activation
    }

    prefetchTimerRef.current = window.setTimeout(() => {
      beginInfoRequest(key, name, variableRole, bindingHint)
    }, 500)

    showTimerRef.current = window.setTimeout(() => {
      activation_controller.dispatch(1, hoverEvent, () => {
        if (!updateActivationPhase(activation, 1)) return
        const container = containerRef.current
        if (container) applyHoverHighlight(target, container, 1)
        invokeHook(mergedHooks.onHover1s, hoverEvent)
        setTooltip((prev) => {
          if (!prev || prev.interactionKey !== key) return prev
          return { ...prev, visible: true }
        })
      })
    }, 1000)

    lockTimerRef.current = window.setTimeout(() => {
      activation_controller.dispatch(2, hoverEvent, () => {
        if (!updateActivationPhase(activation, 2)) return
        const container = containerRef.current
        if (container) applyHoverHighlight(target, container, 2)
        invokeHook(mergedHooks.onHover2s, hoverEvent)
        setTooltip((prev) => {
          if (!prev || prev.interactionKey !== key) return prev
          return { ...prev, visible: true, locked: true }
        })
      })
    }, 2000)
    return activation
  }

  useEffect(() => {
    const previous = interactionIdentityRef.current
    if (previous.tree === tree && previous.driver === macro_data_driver) return
    interactionIdentityRef.current = { tree, driver: macro_data_driver }
    currentActivationRef.current = null
    interactionGenerationRef.current += 1
    infoRequestRef.current = null
    hoverSessionRef.current = null
    clearHoverTimers()
    clearHoverMarks()
    setHasHoverTarget(false)
    setHoverKey('')
    setTooltip(null)
  }, [tree, macro_data_driver])

  /**
   * Delegates to the shared DOM-only implementation so the panel and the
   * static HTML export cannot drift apart — they are literally the same code
   * path now (猫猫 2026-07-29). The ref bookkeeping stays here because it is a
   * React-lifecycle concern the shared helper has no business knowing about.
   */
  const applyHoverHighlight = (
    target: HTMLElement,
    container: HTMLElement,
    phase: 0 | 1 | 2 = 0,
  ) => {
    const set = applySnlHoverHighlight(target, container, {
      strategy: mergedHooks.highlightStrategy ?? defaultRenderHooks.highlightStrategy!,
      bvarScopeIndex: bvarScopeIndexRef.current,
      phase,
    })
    const touched = new Set<HTMLElement>()
    if (set.singleHover) touched.add(set.singleHover)
    for (const el of set.singleHoverFragments ?? []) touched.add(el)
    for (const el of set.bvarScope) touched.add(el)
    for (const el of set.binderDecl) touched.add(el)
    hoverMarkedElsRef.current = [...touched]
  }

  const ensureBindingIndexForTarget = (target: HTMLElement, container: HTMLElement): void => {
    const kind = target.dataset.kind ?? ''
    const bindingKey = readBindingSourceKeyFromDom(target)
    if ((kind !== 'binder' && kind !== 'bvar') || !bindingKey) return
    const entry = bvarScopeIndexRef.current.get(bindingKey)
    const targetIsIndexed = kind === 'bvar'
      ? entry?.bvars.includes(target)
      : entry?.binders.includes(target)
    if (!targetIsIndexed) {
      bvarScopeIndexRef.current = buildBvarScopeIndex(container)
    }
  }

  const handleKaTeXMouseMove: MouseEventHandler<HTMLDivElement> = (event) => {
    const container = containerRef.current
    if (!container || !ownsSemanticEvent(container, event.target)) return
    if (tooltipLocked) return

    // elementsFromPoint returns every element painted at (x,y) in front-to-back
    // order. In principle every DOM ancestor of the topmost hit is present, so
    // filtering for data-name would grab the innermost SNL wrap.
    //
    // In practice, some KaTeX layout primitives (vlist, mspace, table cell
    // strut) sit in their own stacking layers or don't paint at the pointer
    // coordinate, so an ancestor `.enclosing[data-name]` occasionally does
    // NOT appear in the elementsFromPoint list even though it's the correct
    // hover target (case 猫猫 flagged 2026-07-04 for dynamic-arity delimiters
    // and separators between children in a matrix template).
    //
    // KaTeX's escaped vlist descendants can put an outer parent primitive in
    // front of a deeper child at the same point. Resolve every hit stack member
    // and choose the deepest semantic candidate rather than trusting item zero.
    const pointStack = container.ownerDocument.elementsFromPoint(event.clientX, event.clientY)
    const resolved = resolveDeepestHoverHitFromStack(pointStack, container)
    const hit = resolved?.root ?? null
    // Keep explicit semantic and owned-control guards at this delegated-event
    // boundary even though the stack resolver already filters sub helpers.
    const hasName =
      hit && hit.hasAttribute('data-name') && hit.dataset.kind !== 'sub' &&
      (!resolved || !hasOwnedInteractionBoundary(resolved.hit, hit))
        ? hit
        : null

    if (!hasName) {
      const active = currentActivationRef.current
      if (active) active.lease.request_deactivate('blank-activation', event.nativeEvent)
      else clearActivationState(true)
      return
    }

    // `applyHoverHighlight` captures `--snl-base-text-color` from the
    // container before marking (see hover-apply.ts), so it is not set here.
    setHasHoverTarget(true)
    activateHoverTarget(hasName, event.clientX, event.clientY, {
      ctrl_key: event.ctrlKey,
      meta_key: event.metaKey,
      shift_key: event.shiftKey,
      alt_key: event.altKey,
    })
  }

  const handleKaTeXMouseLeave = () => {
    invokeLeaveHook(mergedHooks.onLeave)
    if (_interaction_driver) {
      void _interaction_driver.dispatch_leave().catch(() => {})
    }
    if (tooltipLocked) return
    const active = currentActivationRef.current
    if (active) active.lease.request_deactivate('pointer-leave')
    else clearActivationState(true)
  }

  useEffect(() => {
    const container = containerRef.current
    if (!container || !_interaction_driver?.on_click) return
    const interactive: HTMLElement[] = []
    for (const element of container.querySelectorAll<HTMLElement>('[data-tree-path]')) {
      if (!ownsSemanticEvent(container, element)) continue
      const path = decodeTreePath(element.getAttribute('data-tree-path') ?? '')
      const node = resolveTreePath(renderTree, path)
      const macro = node ? resolvedMacros[node.macro_name] : undefined
      if (!macro?.source.entries[0]) continue
      element.tabIndex = 0
      element.setAttribute('role', 'button')
      element.dataset.snlKeyboardActivation = 'true'
      interactive.push(element)
    }
    return () => {
      for (const element of interactive) {
        if (element.dataset.snlKeyboardActivation !== 'true') continue
        element.removeAttribute('tabindex')
        element.removeAttribute('role')
        delete element.dataset.snlKeyboardActivation
      }
    }
  }, [_interaction_driver, resolvedMacros, result, renderTree])

  const dispatchElementActivation = (
    el: HTMLElement,
    clientX: number,
    clientY: number,
    modifiers: { ctrl_key: boolean; meta_key: boolean; shift_key: boolean; alt_key: boolean },
  ): void => {
    const container = containerRef.current
    if (!container) return
    const path = decodeTreePath(el.getAttribute('data-tree-path') ?? '')
    const node = resolveTreePath(renderTree, path)
    if (!node) return
    const macro = resolvedMacros[node.macro_name] ?? null
    const activation = activateHoverTarget(el, clientX, clientY, modifiers, true)
    if (!activation) return
    const ctx: SnlInteractionContext = {
      node,
      tree_path: path,
      macro,
      target: el,
      activation,
      client_x: clientX,
      client_y: clientY,
      ctrl_key: modifiers.ctrl_key,
      meta_key: modifiers.meta_key,
      shift_key: modifiers.shift_key,
      alt_key: modifiers.alt_key,
    }
    setHasHoverTarget(true)
    if (_interaction_driver) void _interaction_driver.dispatch_click(ctx).catch(() => {})
  }

  // Delegated click handler — resolves data-tree-path → actual node → dispatch
  const handleClick: MouseEventHandler<HTMLDivElement> = (event) => {
    const container = containerRef.current
    if (!container || !ownsSemanticEvent(container, event.target)) return
    const ElementCtor = container.ownerDocument.defaultView?.Element
    const HTMLElementCtor = container.ownerDocument.defaultView?.HTMLElement
    const eventTarget = ElementCtor && event.target instanceof ElementCtor
      ? event.target as Element
      : null
    let el: HTMLElement | null = eventTarget && HTMLElementCtor && eventTarget instanceof HTMLElementCtor
      ? eventTarget as HTMLElement
      : eventTarget?.parentElement ?? null
    while (el && el !== container && !el.matches('[data-name], [data-tree-path]')) el = el.parentElement
    if (!el || !el.hasAttribute('data-tree-path')) {
      const active = currentActivationRef.current
      if (active) active.lease.request_deactivate('blank-activation', event.nativeEvent)
      else clearActivationState()
      return
    }
    if (eventTarget && hasOwnedInteractionBoundary(eventTarget, el)) return
    dispatchElementActivation(el, event.clientX, event.clientY, {
      ctrl_key: event.ctrlKey,
      meta_key: event.metaKey,
      shift_key: event.shiftKey,
      alt_key: event.altKey,
    })
  }

  // Middle click on a node: the driver's on_middle_click (e.g. open in a new tab). Only
  // nodes with a handler take the event; elsewhere the browser keeps its default.
  const middleClickTarget = (event: ReactMouseEvent<HTMLDivElement>): HTMLElement | null => {
    if (event.button !== 1 || !_interaction_driver?.on_middle_click) return null
    const container = containerRef.current
    if (!container || !ownsSemanticEvent(container, event.target)) return null
    const ElementCtor = container.ownerDocument.defaultView?.Element
    const eventTarget = ElementCtor && event.target instanceof ElementCtor ? event.target as Element : null
    const el = eventTarget?.closest<HTMLElement>('[data-tree-path]') ?? null
    if (!el || !container.contains(el)) return null
    if (hasOwnedInteractionBoundary(eventTarget!, el)) return null
    return el
  }
  // Suppress middle-button autoscroll where a middle click is handled.
  const handleMouseDown: MouseEventHandler<HTMLDivElement> = (event) => {
    if (middleClickTarget(event)) event.preventDefault()
  }
  const handleAuxClick: MouseEventHandler<HTMLDivElement> = (event) => {
    const el = middleClickTarget(event)
    if (!el) return
    const node = resolveTreePath(renderTree, decodeTreePath(el.getAttribute('data-tree-path') ?? ''))
    if (!node) return
    event.preventDefault()
    const ctx: SnlInteractionContext = {
      node,
      tree_path: decodeTreePath(el.getAttribute('data-tree-path') ?? ''),
      macro: resolvedMacros[node.macro_name] ?? null,
      target: el,
      client_x: event.clientX,
      client_y: event.clientY,
      ctrl_key: event.ctrlKey,
      meta_key: event.metaKey,
      shift_key: event.shiftKey,
      alt_key: event.altKey,
    }
    void _interaction_driver!.dispatch_middle_click(ctx).catch(() => {})
  }

  // Right-click on a subtree: copy its TeX source, plus consumer actions.
  const handleContextMenu: MouseEventHandler<HTMLDivElement> = (event) => {
    const container = containerRef.current
    if (!container || !ownsSemanticEvent(container, event.target)) return
    const stack = container.ownerDocument.elementsFromPoint(event.clientX, event.clientY)
    const target = resolveDeepestHoverHitFromStack(stack, container)?.root ??
      (event.target as Element).closest<HTMLElement>('[data-tree-path]')
    const pathAttr = target?.getAttribute('data-tree-path')
    if (!target || pathAttr == null || !container.contains(target)) return
    const path = decodeTreePath(pathAttr)
    const node = resolveTreePath(renderTree, path)
    if (!node) return
    const context: SnlContextMenuContext = {
      node,
      tree_path: path,
      target,
      language: renderLanguage,
      tex: async () => stripTexMetadata(
        await resolveRootLatex(node, macro_data_driver, undefined, path, reader_runtime, renderLanguage),
      ),
    }
    const defaults = defaultContextMenuItems(renderLanguage)
    let items: readonly SnlContextMenuItem[] = defaults
    try {
      items = mergedHooks.contextMenuItems?.(context, defaults) ?? defaults
    } catch { /* a consumer hook cannot break the menu */ }
    if (items.length === 0) return
    event.preventDefault()
    setContextMenu({ x: event.clientX, y: event.clientY, context, items })
  }

  const handleKeyDown: KeyboardEventHandler<HTMLDivElement> = (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    if (!ownsSemanticEvent(event.currentTarget, event.target)) return
    const ElementCtor = event.currentTarget.ownerDocument.defaultView?.Element
    const eventTarget = ElementCtor && event.target instanceof ElementCtor
      ? event.target as Element
      : null
    const target = eventTarget
      ? eventTarget.closest<HTMLElement>('[data-name], [data-tree-path]')
      : null
    if (!target || target.dataset.snlKeyboardActivation !== 'true' || !event.currentTarget.contains(target)) return
    if (eventTarget && hasOwnedInteractionBoundary(eventTarget, target)) return
    event.preventDefault()
    const rect = target.getBoundingClientRect()
    dispatchElementActivation(target, rect.left + rect.width / 2, rect.top + rect.height / 2, {
      ctrl_key: event.ctrlKey,
      meta_key: event.metaKey,
      shift_key: event.shiftKey,
      alt_key: event.altKey,
    })
  }

  const renderForeignChild = (plan: FormulaForeignPlan): ReactElement | null => {
    const Renderer = mergedHooks.renderers?.[plan.rendererKey]
    const node = plan.node
    const macro = resolvedMacros[node.macro_name] ?? null
    const pathStr = plan.treePath.join('.')
    return Renderer && formulaForeignCapability(Renderer) ? (
      <Renderer
        node={node}
        macro_data_driver={macro_data_driver}
        template={plan.template}
        dynamicArity={macro?.dynamic_arity ?? false}
        treePath={pathStr}
        childMode={(candidate: SnlSyntaxTree) => nodeMode(candidate, resolvedMacros[candidate.macro_name] ?? null, renderLanguage)}
        childContainsBlock={(candidate: SnlSyntaxTree) => {
          try {
            if (nodeMode(candidate, resolvedMacros[candidate.macro_name] ?? null, renderLanguage) === 'block') return true
            return subtreeContainsSelectedBlock(candidate)
          } catch { return true }
        }}
        renderChild={(candidate: SnlSyntaxTree) => {
          const canonicalPath = treePaths.get(candidate)
          if (canonicalPath === undefined) {
            return <span className="snl-formula-foreign-error">{reportFailure({ stage: 'foreign', node: candidate, error: new Error('foreign renderer rejected an unowned synthetic child'), block: false })}</span>
          }
          return renderNode(candidate, canonicalPath)
        }}
      />
    ) : null
  }

  // React dispatch stays in the full semantic tree. Every formula boundary,
  // including descendants of foreign renderers, shares the same plan pipeline.
  const renderNode = (node: SnlSyntaxTree, pathStr = ''): ReactElement => {
    const macro = resolvedMacros[node.macro_name] ?? null
    let selectedStyle: SnlMacro['styles'][number] | undefined
    let selectedTemplate: ReturnType<typeof resolve_style_template> | undefined
    try {
      selectedStyle = macro ? resolveStyle(node, macro, renderLanguage) : undefined
      if (selectedStyle) {
        assert_valid_style_template(selectedStyle, macro?.dynamic_arity)
        selectedTemplate = resolve_style_template(
          selectedStyle, reader_runtime, renderLanguage, macro?.dynamic_arity,
        )
      }
    } catch (reason) {
      return <>{reportFailure({ stage: 'template', node, error: reason, block: false })}</>
    }
    const mode = nodeMode(node, macro, renderLanguage)
    if (mode === 'block') {
      const blockTemplate = selectedTemplate?.mode === 'block' ? selectedTemplate : undefined
      const key = blockTemplate?.block_template_name
      const Renderer = key ? mergedHooks.renderers?.[key] : undefined
      const blockKind = resolveNodeKind(node, resolvedMacros, pathStr === '')
      const blockDataAttrs: Record<string, string | undefined> = blockKind === 'sub'
        ? {}
        : {
            'data-name': node.macro_name || undefined,
            'data-kind': blockKind,
            'data-tree-path': pathStr,
            'data-style': node.style_name,
            'data-scope': node.scope,
            'data-bindref': getBindRef(node) ?? undefined,
            'data-src': getSrc(node) ?? undefined,
            'data-source-path': getTreeSourcePath(node),
            'data-binder-id': getBinderId(node) ? sanitizeHtmlDataAttr(getBinderId(node)!) : undefined,
            'data-source-id': getElementSourceId(node) ? sanitizeHtmlDataAttr(getElementSourceId(node)!) : undefined,
          }
      if (Renderer) {
        return (
          <div className="snl-block-host" {...blockDataAttrs}>
            <Renderer
              node={node}
              macro_data_driver={macro_data_driver}
              template={blockTemplate!}
              dynamicArity={macro?.dynamic_arity ?? false}
              treePath={pathStr}
              childMode={(child: SnlSyntaxTree) => nodeMode(child, resolvedMacros[child.macro_name] ?? null, renderLanguage)}
              childContainsBlock={(child: SnlSyntaxTree) => {
                const visit = (descendant: SnlSyntaxTree): boolean => {
                  try {
                    const descendantMacro = resolvedMacros[descendant.macro_name] ?? null
                    const descendantMode = descendant.env_mode
                      ? descendant.env_mode
                      : descendantMacro
                        ? resolve_style_template(
                            resolveStyle(descendant, descendantMacro, renderLanguage),
                            reader_runtime,
                            renderLanguage,
                            descendantMacro.dynamic_arity,
                          ).mode
                        : nodeMode(descendant, null, renderLanguage)
                    if (descendantMode === 'block') return true
                  } catch {
                    // An unresolved capability is unsafe at a foreign-content
                    // boundary: fail closed before recursively rendering it.
                    return true
                  }
                  return descendant.children.some(visit)
                }
                return visit(child)
              }}
              renderChild={(child: SnlSyntaxTree) => renderNode(child, treePaths.get(child) ?? '')}
            />
          </div>
        )
      }
      return (
        <div className="snl-block" {...blockDataAttrs}>
          {node.children.map((child, index) => (
            <Fragment key={index}>{renderNode(child, pathStr ? `${pathStr}.${index}` : `${index}`)}</Fragment>
          ))}
        </div>
      )
    }
    if (mode === 'text') {
      return (
        <TextRun
          node={node}
          macros={resolvedMacros}
          reader_runtime={reader_runtime}
          language={renderLanguage}
          treePath={pathStr}
          renderChild={(child, idx) => renderNode(child, pathStr ? `${pathStr}.${idx}` : `${idx}`)}
        />
      )
    }
    // formula descendant of a text/block parent: KaTeX pipeline takes over
    return (
      <MathSpan
        renderTree={node}
        macro_data_driver={macro_data_driver}
        reader_runtime={reader_runtime}
        renderLanguage={renderLanguage}
        pathStr={pathStr}
        katexOptions={katexOptions}
        resolvedMacros={resolvedMacros}
        renderers={mergedHooks.renderers}
        semanticAuthority={renderTree}
        renderForeignChild={renderForeignChild}
      />
    )
  }

  useSsrSafeLayoutEffect(() => {
    katexHandlersRef.current = {
      onMouseMove: handleKaTeXMouseMove,
      onMouseLeave: handleKaTeXMouseLeave,
      onClick: handleClick,
      onAuxClick: handleAuxClick,
      onMouseDown: handleMouseDown,
      onContextMenu: handleContextMenu,
      onKeyDown: handleKeyDown,
    }
  }, [handleKaTeXMouseMove, handleKaTeXMouseLeave, handleClick, handleAuxClick, handleMouseDown, handleContextMenu, handleKeyDown])
  useEffect(() => {
    if (!isKatexRoot || !containerRef.current) return
    containerRef.current.style.cursor = hasHoverTarget ? 'pointer' : ''
  }, [hasHoverTarget, isKatexRoot])

  // Loading states reserve no text: a host never sees "Loading …" flash by.
  if (macroStatus === 'pending') {
    return <div className="katex-panel" data-snl-render-state="loading" aria-busy="true" />
  }
  if (macroStatus === 'error') {
    return <div className="katex-panel">{reportFailure({ stage: 'macro-query', node: tree, error: new Error(macroError ?? 'macro query failed'), block: true })}</div>
  }

  const hasRetainedFormulaForeignShell = formulaMarkers.length > 0 && lastHtmlRef.current !== null
  if (isKatexRoot) {
    if (failure) {
      return <div className="katex-panel">{reportFailure({ stage: 'typeset', node: renderTree, error: failure.error, block: true })}</div>
    }
    if (!result && !hasRetainedFormulaForeignShell) {
      return <div className="katex-panel" data-snl-render-state={loading ? 'loading' : 'empty'} aria-busy={loading || undefined} />
    }
  }

  const committedFormulaHtml = result?.html ?? lastHtmlRef.current ?? ''
  return (
    <RenderFailureContext.Provider value={reportFailure}>
    <div ref={setPanelRef} className={formulaMarkers.length > 0 ? 'katex-panel snl-has-formula-foreign' : 'katex-panel'}>
      <style dangerouslySetInnerHTML={{ __html: paletteCss }} />
      {/*
       * Cat 2026-07-13: use `isKatexRoot` as a KEY so React unmounts the
       * OLD container div (React-rendered TextRun subtree, or KaTeX
       * innerHTML surface) the instant we switch modes. Without this,
       * typing `deff → def` (fvar → macro) left the previous
       * TextRun-rendered `deff` glyph in the DOM while the new KaTeX
       * render was written on top via innerHTML, producing a stacked
       * "text + macro" display. Distinct keys guarantee a fresh DOM node
       * per mode; containerRef binds to whichever branch is mounted.
       */}
      {isKatexRoot ? (
        <ForeignBoxHost className="snl-formula-foreign-host" authorityKey={formulaHostAuthority}>
          <StableKatexContainer
            key="katex"
            ref={setContainerRef}
            html={committedFormulaHtml}
            handlersRef={katexHandlersRef}
          />
          {formulaMarkers.map(renderFormulaForeignBinding)}
        </ForeignBoxHost>
      ) : (
        <div
          key="react"
          ref={setContainerRef}
          className={`katex-html${rootBucket === 'text' ? ' snl-text' : ''}`}
          data-snl-render-root=""
          style={{ cursor: hasHoverTarget ? 'pointer' : undefined }}
          onMouseMove={handleKaTeXMouseMove}
          onMouseLeave={handleKaTeXMouseLeave}
          onClick={handleClick}
          onAuxClick={handleAuxClick}
          onMouseDown={handleMouseDown}
          onContextMenu={handleContextMenu}
          onKeyDown={handleKeyDown}
        >
          {renderNode(renderTree)}
        </div>
      )}
      {tooltip ? <span data-snl-tooltip-root style={{ display: 'contents' }}>
        {renderedTooltip}
      </span> : null}
      {contextMenu ? <SnlContextMenu state={contextMenu} onClose={closeContextMenu} /> : null}
    </div>
    </RenderFailureContext.Provider>
  )
}
