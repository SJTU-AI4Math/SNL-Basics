import { describe, expect, it } from 'vitest'
import type { SnlMacro } from '../snl-macro/types'
import type { SnlSyntaxTree } from '../snl-syntax-tree/types'
import { resolveStyle, resolveRootLatex } from './render-source'
import { parseSnlSyntaxTree } from '../snl-syntax-tree/parser'
import { MacroDataDriver } from '../snl-macro/macro-data-driver'
import { serializeSnlSyntaxTree } from './serialize'

function macro(): SnlMacro {
  return {
    name: 'Example.macro',
    description: '',
    source: { entries: [], urls: [] },
    dynamic_arity: false,
    styles: [
      { style_name: 'first',  template: { mode: 'formula_inline', body: 'FIRST' }, tags: [] },
      { style_name: 'other',  template: { mode: 'text', body: 'OTHER' }, tags: [] },
    ],
    tags: [],
  }
}

const implicitNode: SnlSyntaxTree = {
  macro_name: 'Example.macro',
  kind: '',
  mdata: null,
  children: [],
}

function selectionMacro(): SnlMacro {
  return { ...macro(), styles: [
    { style_name: 'full', tags: [], template: { mode: 'formula_inline', body: '#0 : #1 = #2' } },
    { style_name: 'body', tags: [], template: { mode: 'text', body: 'BODY #0 = #2' } },
  ] }
}

describe('automatic filled-slot style selection', () => {
  it('matches the exact filled positions in a shared pure renderer without rewriting source', async () => {
    const data = selectionMacro()
    const tree = parseSnlSyntaxTree('Example.macro(x,,y)')
    const before = serializeSnlSyntaxTree(tree)
    expect(resolveStyle(tree, data).style_name).toBe('body')
    const driver = new MacroDataDriver({ queries: { query_macro: async ({ macro_name }) => macro_name === data.name ? data : null } })
    const latex = await resolveRootLatex(tree, driver)
    expect(latex).toContain('BODY')
    expect(latex).not.toContain('snlArgPlaceholder')
    expect(serializeSnlSyntaxTree(tree)).toBe(before)
    expect(tree.style_name).toBeUndefined()
  })
})

describe('automatic selection boundaries', () => {
  it.each([
    ['Example.macro(x,T,y)', '#0 = #2', 'full'],
    // No exact match: the Style showing the most filled slots without a placeholder.
    ['Example.macro(x,,y)', '#0', 'body'],
    ['Example.macro(x,,y)', '#1 #2', 'full'],
    ['Example.macro(x)', '#0', 'body'],
    ['Example.macro(x,)', '#0', 'body'],
    ['Example.macro(x,%%)', '#0', 'body'],
    ['Example.macro(x,,y)', '#2 + #2 + #00', 'body'],
    ['Example.macro(,x)', '#01', 'body'],
    ['Example.macro(,x)', '\\#0 #1', 'body'],
    ['Example.macro(,)', 'constant', 'body'],
  ])('resolves %s using slots in %s', (source, body, expected) => {
    const data = selectionMacro()
    data.styles[1].template = { mode: 'text', body }
    expect(resolveStyle(parseSnlSyntaxTree(source), data).style_name).toBe(expected)
  })

  it('preserves ordered ties, explicit overrides and their errors', () => {
    const data = selectionMacro()
    data.styles.push({ ...data.styles[1], style_name: 'later' })
    const tree = parseSnlSyntaxTree('Example.macro(x,,y)')
    expect(resolveStyle(tree, data).style_name).toBe('body')
    expect(resolveStyle({ ...tree, style_name: 'full' }, data).style_name).toBe('full')
    for (const style_name of ['', 'missing']) {
      expect(() => resolveStyle({ ...tree, style_name }, data)).toThrow(/unknown style/)
    }
  })

  it('includes every filled slot, distinguishes sparse holes, and handles slot 99', () => {
    const data = selectionMacro()
    const tree = parseSnlSyntaxTree('Example.macro(x,,y)')
    delete tree.children[1]
    expect(resolveStyle(tree, data).style_name).toBe('body')
    data.styles[1].template = { mode: 'formula_inline', body: '#99' }
    tree.children = []
    tree.children[99] = parseSnlSyntaxTree('x')
    expect(resolveStyle(tree, data).style_name).toBe('body')
    tree.children[100] = parseSnlSyntaxTree('z')
    // #99 is still fully covered; `full` would show placeholders for #0–#2.
    expect(resolveStyle(tree, data).style_name).toBe('body')
  })

  it('prefers the Style that shows the most filled slots, never one with a missing slot', () => {
    const styles = (...bodies: string[]) => ({ ...macro(), styles: bodies.map((body, i) =>
      ({ style_name: `s${i}`, tags: [], template: { mode: 'formula_inline' as const, body } })) })
    // Lean-like: implicit arguments fill slots no template names (Nat.cast R inst n ↦ `#2`).
    expect(resolveStyle(parseSnlSyntaxTree('M(R,inst,n)'), styles('\\uparrow #2', '#2')).style_name).toBe('s0')
    // Partial application: `deriv f` uses the f-only Style; with `x` applied, the full one.
    const deriv = styles('#5\\left(#6\\right)\'', '#5\'')
    expect(resolveStyle(parseSnlSyntaxTree('deriv(a,b,c,d,e,f)'), deriv).style_name).toBe('s1')
    expect(resolveStyle(parseSnlSyntaxTree('deriv(a,b,c,d,e,f,x)'), deriv).style_name).toBe('s0')
    // The default wins whenever it has no missing slot, even over Styles using more slots.
    expect(resolveStyle(parseSnlSyntaxTree('M(a,b,c)'), styles('#1', '#0 #1', '#1 #2')).style_name).toBe('s0')
    // Otherwise, among Styles within the default's slots, the most slots; ties keep the earlier.
    expect(resolveStyle(parseSnlSyntaxTree('M(a,b)'), styles('#0 #1 #2', '#1', '#0 #1', '#0 #1')).style_name).toBe('s2')
  })

  it('keeps the default over a Style that also prints implicit arguments (deriv_add)', () => {
    // deriv {𝕜} [inst] {F} [inst] [inst] (f) (x): default `#5'(#6)`, an extra Leibniz Style
    // that also shows the implicit field and space.
    const data = { ...macro(), styles: [
      { style_name: 'default', tags: [], template: { mode: 'formula_inline' as const, body: "#5'(#6)" } },
      { style_name: 'leibniz', tags: [], template: { mode: 'formula_inline' as const, body: '\\frac{d_{#0}}{d #2} #5 (#6)' } },
      { style_name: 'partial', tags: [], template: { mode: 'formula_inline' as const, body: "#5'" } },
    ] }
    expect(resolveStyle(parseSnlSyntaxTree('deriv(k,i,F,j,l,f,x)'), data).style_name).toBe('default')
    // Partially applied: the partial Style, not the Leibniz one (which uses more slots).
    expect(resolveStyle(parseSnlSyntaxTree('deriv(k,i,F,j,l,f)'), data).style_name).toBe('partial')
  })

  it('never lets a Style without slots swallow arguments, unless it is the only Style', () => {
    const concept = { style_name: 'concept', tags: [], template: { mode: 'text' as const, body: 'finite rank' } }
    const applied = { style_name: 'applied', tags: [], template: { mode: 'formula_inline' as const, body: '\\operatorname{rank}(#3)' } }
    const data = { ...macro(), styles: [concept, applied] }
    // Applied to arguments: never the concept, even when nothing covers the slots.
    expect(resolveStyle(parseSnlSyntaxTree('Module.finrank(R,M,i,m)'), data).style_name).toBe('applied')
    expect(resolveStyle(parseSnlSyntaxTree('Module.finrank(R,M)'), data).style_name).toBe('applied')
    // Bare (no arguments): the concept by exact match.
    expect(resolveStyle(parseSnlSyntaxTree('Module.finrank'), data).style_name).toBe('concept')
    // The only Style: used anyway.
    expect(resolveStyle(parseSnlSyntaxTree('Module.finrank(R,M)'), { ...data, styles: [concept] }).style_name).toBe('concept')
  })

  it('shows the function itself (`fn`) instead of a missing slot when nothing else covers', () => {
    const style = (style_name: string, body: string, mode: 'formula_inline' | 'text' = 'formula_inline') =>
      ({ style_name, tags: [], template: { mode, body } })
    const id = { ...macro(), styles: [style('default', '#1'), style('fn', '\\mathrm{id}'), style('concept', 'identity', 'text')] }
    // `id α` (only the implicit type): `fn`, not `id □₁` and not the concept title.
    expect(resolveStyle(parseSnlSyntaxTree('id(A)'), id).style_name).toBe('fn')
    // Complete applications keep the default; the bare constant takes the first slotless Style.
    expect(resolveStyle(parseSnlSyntaxTree('id(A,x)'), id).style_name).toBe('default')
    expect(resolveStyle(parseSnlSyntaxTree('id'), id).style_name).toBe('fn')
    // A covering Style with slots still wins over `fn`.
    const deriv = { ...macro(), styles: [style('default', "#5'(#6)"), style('fn', 'D'), style('partial', "#5'")] }
    expect(resolveStyle(parseSnlSyntaxTree('deriv(k,i,F,j,l,f)'), deriv).style_name).toBe('partial')
    // A default that is itself slotless (concept first) is not a missing slot: no `fn` carve-out.
    const conceptFirst = { ...macro(), styles: [style('concept', 'rank', 'text'), style('fn', 'r'), style('applied', 'r(#3)')] }
    expect(resolveStyle(parseSnlSyntaxTree('M(a,b)'), conceptFirst).style_name).toBe('applied')
  })

  it('validates all templates before selection, including malformed unselected styles', () => {
    const data = selectionMacro()
    data.styles.push({ style_name: 'bad', tags: [], template: { mode: 'text', body: '#100' } })
    expect(() => resolveStyle(parseSnlSyntaxTree('Example.macro(x,,y)'), data)).toThrow(/malformed/)
  })

  it('requires identical exact usage across every language, not identical maximum arity', () => {
    const data = selectionMacro()
    const tree = parseSnlSyntaxTree('Example.macro(x,,y)')
    const values = {
      en: { mode: 'text' as const, body: 'BODY #0 #2' },
      zh: { mode: 'formula_display' as const, body: '#2 = #0' },
    }
    data.styles[1].template = { type: 'i18n', default_language: 'en', values }
    for (const language of ['en', 'zh', 'missing']) expect(resolveStyle(tree, data, language).style_name).toBe('body')
    values.zh.body = '#1 #2'
    for (const language of ['en', 'zh', 'missing']) expect(resolveStyle(tree, data, language).style_name).toBe('full')
  })

  it.each(['block', 'opaque', 'localized-block', 'localized-opaque', 'empty-text'])('does not infer %s operand use', kind => {
    const data = selectionMacro()
    let tree = parseSnlSyntaxTree('Example.macro(x,,y)')
    const clean = { mode: 'text' as const, body: '#0 #2' }
    if (kind === 'block') data.styles[1].template = { mode: 'block', body: '#0 #2', block_template_name: 'custom' }
    if (kind === 'opaque') data.styles[1].template = { ...clean, latex: '' }
    if (kind === 'localized-block') data.styles[1].template = { type: 'i18n', default_language: 'en', values: { en: clean, zh: { mode: 'block', body: '#0 #2' } } }
    if (kind === 'localized-opaque') data.styles[1].template = { type: 'i18n', default_language: 'en', values: { en: clean, zh: { ...clean, future_backend: {} } } }
    if (kind === 'empty-text') {
      data.styles[1].template = { mode: 'text', body: '' }
      tree = parseSnlSyntaxTree('Example.macro(,)')
    }
    expect(resolveStyle(tree, data, 'en').style_name).toBe('full')
    expect(resolveStyle({ ...tree, style_name: 'body' }, data, 'en').style_name).toBe('body')
    data.styles.push({ style_name: 'eligible', tags: [], template: kind === 'empty-text' ? { mode: 'text', body: 'constant' } : clean })
    expect(resolveStyle(tree, data, 'en').style_name).toBe('eligible')
  })

  it('preserves dynamic and legacy-map paths, including empty maps and unknown mapped names', () => {
    const data = selectionMacro()
    const tree = parseSnlSyntaxTree('Example.macro(x,,y)')
    for (const default_style of [{}, { en: 'full' }, { en: 'full', zh: 'body' }] as Record<string, string>[]) {
      const legacy = { ...data, default_style }
      expect(resolveStyle(tree, legacy, 'en').style_name).toBe('full')
      expect(resolveStyle({ ...tree, style_name: 'body' }, legacy).style_name).toBe('body')
    }
    expect(() => resolveStyle(tree, { ...data, default_style: { en: 'missing' } })).toThrow(/unknown style/)
    data.dynamic_arity = true
    for (const style of data.styles) style.template = { mode: 'text', body: '#*' }
    expect(resolveStyle(tree, data).style_name).toBe('full')
  })

  it('does not mutate frozen trees, bindings or a shared cached Macro', async () => {
    const freeze = <T>(value: T): T => {
      if (value && typeof value === 'object') {
        Object.values(value).forEach(freeze)
        Object.freeze(value)
      }
      return value
    }
    const data = freeze(selectionMacro())
    const tree = freeze(parseSnlSyntaxTree('Example.macro(@x,,x@x)'))
    const snapshot = JSON.stringify(tree)
    const requests: unknown[] = []
    const driver = new MacroDataDriver({ queries: { query_macro: async args => {
      requests.push(args)
      return args.macro_name === data.name ? data : null
    } } })
    const cached = await driver.query_macro({ macro_name: data.name })
    expect(resolveStyle(tree, cached!).style_name).toBe('body')
    expect(resolveStyle(parseSnlSyntaxTree('Example.macro(x,T,y)'), cached!).style_name).toBe('full')
    expect(await driver.query_macro({ macro_name: data.name })).toBe(cached)
    expect(requests).toEqual([{ macro_name: data.name, signal: undefined }])
    expect(JSON.stringify(tree)).toBe(snapshot)
  })
})

describe('implicit default style', () => {
  it('uses styles[0] to break an implicit exact-slot tie', () => {
    expect(resolveStyle(implicitNode, macro(), 'zh-CN').style_name).toBe('first')
    expect(resolveStyle(implicitNode, macro(), 'en').style_name).toBe('first')
  })

  it('honors a legacy 0.1.5 default_style map without weakening explicit selection', () => {
    const legacy = { ...macro(), default_style: { en: 'first', 'zh-CN': 'other' } }
    expect(resolveStyle(implicitNode, legacy, 'zh-CN').style_name).toBe('other')
    expect(resolveStyle(implicitNode, legacy, 'fr').style_name).toBe('first')
    expect(resolveStyle({ ...implicitNode, style_name: 'first' }, legacy, 'zh-CN').style_name).toBe('first')
  })

  it('ignores inherited prototype names in a legacy default_style map', () => {
    const legacy = { ...macro(), default_style: { en: 'first' } }
    for (const language of ['toString', 'constructor', '__proto__']) {
      expect(resolveStyle(implicitNode, legacy, language).style_name).toBe('first')
    }
  })

  it('keeps an explicit [style] authoritative', () => {
    const explicitNode = { ...implicitNode, style_name: 'other' }
    expect(resolveStyle(explicitNode, macro(), 'zh-CN').style_name).toBe('other')
  })

  it('reports an explicit style name that does not exist', () => {
    const explicitNode = { ...implicitNode, style_name: 'missing' }
    expect(() => resolveStyle(explicitNode, macro(), 'en'))
      .toThrow(/unknown style.*missing.*Example\.macro/i)
  })
})
