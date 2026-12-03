// @vitest-environment jsdom
import katex from 'katex'
import { describe, expect, it } from 'vitest'
import { SnlDslFormatter } from '../snl-syntax-tree/formatter'
import { isSnlIdentifier } from '../snl-syntax-tree/identifier'
import { parseSnlSyntaxTree } from '../snl-syntax-tree/parser'
import { HTMLDATA_KATEX_DEFAULTS } from './katex-defaults'
import { wrapHtmlData } from './render-source'

const PUNCTUATION = [...`!"#$%&'()*+,-./:;<=>?@[\\]^_\`{|}~`]
const render = (latex: string) => {
  const el = document.createElement('div')
  el.innerHTML = katex.renderToString(latex, { ...HTMLDATA_KATEX_DEFAULTS, throwOnError: true })
  return el
}

describe('Lean «…» names', () => {
  it('parse as one name and format back', () => {
    for (const source of ['«term_=_»(a, b)', 'f(«tacticBy_cases_:_»[concept], «term_,_»(x))', '«a,b».arg1(x, y)'])
      expect(new SnlDslFormatter().format(source)).toBe(source)
    expect(parseSnlSyntaxTree('f(«tacticExists_,,»(x), y)').children.map((c) => c.macro_name))
      .toEqual(['«tacticExists_,,»', 'y'])
  })

  it.each(PUNCTUATION)('%s inside a quoted name survives KaTeX in every context', (char) => {
    const name = `«term_${char}_»`
    expect(isSnlIdentifier(name)).toBe(true)
    const wrap = (inner: string) => wrapHtmlData({ macro_name: name, kind: 'const', mdata: {}, children: [] }, inner, null)
    for (const latex of [
      wrap('x'),
      wrap(wrap('x')),
      `\\text{a }${wrap('x')}`,
      `\\text{by ${wrap('x')} ok}`,
      `\\begin{array}{l}${wrap('x')} & ${wrap('y')}\\\\ ${wrap('z')}\\end{array}`,
      `\\left(${wrap('x')}\\right)`,
    ]) {
      const named = [...render(latex).querySelectorAll('[data-kind="const"]')]
      expect(named.length, latex).toBeGreaterThan(0)
      for (const el of named) expect(el.getAttribute('data-name'), latex).toMatch(/^«term_.*_»$/)
    }
  })
})
