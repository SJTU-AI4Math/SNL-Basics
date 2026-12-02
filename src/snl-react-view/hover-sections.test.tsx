// @vitest-environment jsdom
/**
 * Sectioned hover content: the card frame, the hovered node's bare Style, and the
 * `hoverSections` hook of the view's default tooltip.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { SnlSyntaxTreeView } from '../components/SnlSyntaxTreeView'
import { parseSnlSyntaxTree } from '../snl-syntax-tree/parser'
import type { SnlMacro, SnlMacroRecord } from '../snl-macro/types'
import { SnlHoverCard, nodeStyleShape } from './hover-sections'
import { defaultHoverSections, type SnlTooltipState } from './hooks'
import { testDriver } from './test-helpers'

const macro = (name: string, ...styles: [string, string][]): SnlMacro => ({
  name, description: `${name} description`, source: { entries: [], urls: [] }, dynamic_arity: false, tags: [],
  styles: styles.map(([style_name, body]) => ({ style_name, template: { mode: 'formula_inline' as const, body }, tags: [] })),
})
const db: SnlMacroRecord = {
  add: macro('add', ['default', '#2 + #3'], ['prefix', '\\operatorname{add}(#2, #3)']),
  pi: macro('pi', ['default', '\\pi']),
  sum: macro('sum', ['default', '\\textstyle\\sum #*']),
}
db.sum.dynamic_arity = true
const driver = testDriver(db)

afterEach(cleanup)

describe('SnlHoverCard', () => {
  it('puts a rule between sections and folds a section behind its summary', () => {
    const { container } = render(<SnlHoverCard sections={[
      { id: 'a', content: <span>first</span> },
      { id: 'b', content: <span>hidden</span>, fold: { summary: <span>summary</span> } },
      { id: 'c', content: <span>open</span>, fold: { summary: 'S', open: true } },
    ]} />)
    const sections = container.querySelectorAll('.snl-hover-section')
    expect([...sections].map(s => s.getAttribute('data-section'))).toEqual(['a', 'b', 'c'])
    expect(container.querySelectorAll('.snl-hover-separator')).toHaveLength(2)
    const folded = sections[1] as HTMLDetailsElement
    expect(folded.tagName).toBe('DETAILS')
    expect(folded.open).toBe(false)
    expect(folded.querySelector('summary')?.textContent).toBe('summary')
    expect((sections[2] as HTMLDetailsElement).open).toBe(true)
  })

  it('renders nothing without sections', () => {
    expect(render(<SnlHoverCard sections={[]} />).container.innerHTML).toBe('')
  })
})

describe('nodeStyleShape', () => {
  it('names the selected Style and leaves every slot empty', () => {
    // Implicit arguments fill slots 0 and 1; the default shows 2 and 3.
    const node = parseSnlSyntaxTree('add(R, inst, a, b)')
    expect(nodeStyleShape(node, db.add)).toEqual({ macro_name: 'add', kind: node.kind, style_name: 'default', children: [], mdata: {} })
    // An explicit [style] is kept.
    expect(nodeStyleShape(parseSnlSyntaxTree('add[prefix](R, inst, a, b)'), db.add)?.style_name).toBe('prefix')
  })

  it('is null when it would only repeat the node', () => {
    expect(nodeStyleShape(parseSnlSyntaxTree('pi'), db.pi)).toBeNull()             // a leaf
    expect(nodeStyleShape(parseSnlSyntaxTree('pi(R)'), db.pi)).toBeNull()          // a Style without slots
    expect(nodeStyleShape(parseSnlSyntaxTree('sum(a, b)'), db.sum)).toBeNull()     // variadic: no fixed slots
    expect(nodeStyleShape(parseSnlSyntaxTree('add(R, inst, a, b)'), undefined)).toBeNull()
  })
})

describe('hoverSections hook', () => {
  const state: SnlTooltipState = {
    visible: true, x: 0, y: 0, name: 'add', kind: 'const', variableRole: 'none', bindingHint: '',
    info: { description: 'adds' }, loading: false, source: null,
  }

  it('defaults to one `macro` section with the built-in content', () => {
    const [only, ...rest] = defaultHoverSections(state)
    expect(rest).toEqual([])
    expect(only.id).toBe('macro')
    const { container } = render(<>{only.content}</>)
    expect(container.querySelector('.tooltip-title')?.textContent).toBe('add')
    expect(container.textContent).toContain('adds')
  })

  it('receives the hovered node and its Macro, and its sections replace the tooltip content', async () => {
    const seen: SnlTooltipState[] = []
    const view = render(<SnlSyntaxTreeView tree={parseSnlSyntaxTree('add(R, inst, a, b)')} macro_data_driver={driver} hooks={{
      hoverSections: (s, defaults) => {
        seen.push(s)
        return [...defaults, { id: 'shape', content: <span className="host-shape">{s.node?.macro_name}</span> }]
      },
    }} />)
    const target = await waitFor(() => {
      const found = view.container.querySelector<HTMLElement>('[data-tree-path=""]') ??
        view.container.querySelector<HTMLElement>('[data-name="add"]')
      expect(found).not.toBeNull()
      return found!
    })
    const original = document.elementsFromPoint
    Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: () => [target] })
    vi.useFakeTimers()
    try {
      fireEvent.mouseMove(target, { clientX: 1, clientY: 2 })
      act(() => vi.advanceTimersByTime(1200))
      const tooltip = view.container.querySelector('.snl-hover-tooltip')!
      expect([...tooltip.querySelectorAll('.snl-hover-section')].map(s => s.getAttribute('data-section'))).toEqual(['macro', 'shape'])
      expect(tooltip.querySelector('.host-shape')?.textContent).toBe('add')
      expect(tooltip.querySelector('.tooltip-title')?.textContent).toBe('add')
      const last = seen.at(-1)!
      expect(last.node?.macro_name).toBe('add')
      expect(last.macro?.name).toBe('add')
    } finally {
      vi.useRealTimers()
      Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: original })
    }
  })
})
