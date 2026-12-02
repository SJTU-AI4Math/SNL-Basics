/**
 * Hover content in sections.
 *
 * Basics knows nothing about what a host wants to show on hover (types, declarations,
 * documentation…). It offers the frame: a list of {@link SnlHoverSection}s rendered by
 * {@link SnlHoverCard} with a rule between sections, optionally folded, and
 * {@link nodeStyleShape}, the hovered node's own Style with every slot left empty.
 * The view's default tooltip is built from such sections and passes them through
 * `SnlRenderHooks.hoverSections` (see hooks.tsx), so a host can add, drop or reorder
 * them; hosts that draw their own popovers can use the same pieces.
 */
import { Fragment, type ReactElement, type ReactNode } from 'react'
import type { SnlSyntaxTree } from '../snl-syntax-tree/types'
import type { SnlMacro } from '../snl-macro/types'
import { resolveStyle, styleSlotUsage } from './render-source'

/** One section of a hover card. */
export interface SnlHoverSection {
  /** Stable key; also written as `data-section`. */
  id: string
  /** The section body (the folded part, when {@link fold} is given). */
  content: ReactNode
  /**
   * Render as a folded block: `summary` always shows, `content` only once expanded
   * (`open` sets the initial state; default folded).
   */
  fold?: { summary: ReactNode; open?: boolean }
}

/** Sections with a rule between neighbours; nothing when there are none. */
export function SnlHoverCard({ sections, className }: {
  sections: readonly SnlHoverSection[]
  className?: string
}): ReactElement | null {
  if (sections.length === 0) return null
  return (
    <div className={className ? `snl-hover-sections ${className}` : 'snl-hover-sections'}>
      {sections.map((section, index) => (
        <Fragment key={section.id}>
          {index > 0 ? <hr className="snl-hover-separator" /> : null}
          {section.fold ? (
            <details className="snl-hover-section snl-hover-fold" data-section={section.id} open={section.fold.open}>
              <summary>{section.fold.summary}</summary>
              {section.content}
            </details>
          ) : (
            <div className="snl-hover-section" data-section={section.id}>{section.content}</div>
          )}
        </Fragment>
      ))}
    </div>
  )
}

/**
 * The hovered node as its Macro reads without arguments: the Style the view selects
 * for `node`, named explicitly, with no children, so every slot shows its placeholder
 * (`□ + □`). `null` when that would only repeat the node: a leaf, or a Style that
 * uses no slot.
 */
export function nodeStyleShape(
  node: SnlSyntaxTree,
  macro: SnlMacro | null | undefined,
  language = 'en',
): SnlSyntaxTree | null {
  if (!macro || node.env_mode || node.children.length === 0) return null
  const style = resolveStyle(node, macro, language)
  const usage = styleSlotUsage(style)
  // A variadic or block Style (`#*`, block templates) has no fixed slots to show.
  if (!usage || usage.size === 0) return null
  return { macro_name: node.macro_name, kind: node.kind, style_name: style.style_name, children: [], mdata: {} }
}
