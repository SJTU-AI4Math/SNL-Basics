/**
 * SNL plain-identifier policy.
 *
 * ASCII remains an explicit compatibility allow-list because ASCII punctuation
 * carries SNL syntax. Non-ASCII code points are accepted broadly unless they
 * are whitespace or invisible/control characters. This keeps Unicode names
 * lossless without letting structural ASCII punctuation become ambiguous.
 *
 * A dotted component may be quoted as Lean quotes it, `«…»`: inside, every
 * visible character is literal, ASCII punctuation included (`«term_=_»`,
 * `Lean.Parser.Tactic.«tacticExists_,,»`). The guillemets are part of the name.
 * A `«` that does not open a complete, nonempty segment at the start of a
 * component is an ordinary non-ASCII character, as before.
 */
const ASCII_START = /^[A-Za-z0-9_\\]$/
// `'` continues a name (Lean primes such as `Stream'.cons`); it has no SNL syntax role, KaTeX
// escapes it in attributes, and `\htmlData` reads its values raw. Never a start character.
const ASCII_CONTINUE = /^[A-Za-z0-9_.'-]$/
const UNSAFE_UNICODE = /[\p{White_Space}\p{Cc}\p{Cf}\p{Cs}]/u

function unicodeScalarAt(input: string, index: number): string | null {
  const codePoint = input.codePointAt(index)
  return codePoint === undefined ? null : String.fromCodePoint(codePoint)
}

export function snlIdentifierCharLength(
  input: string,
  index: number,
  initial: boolean,
): number {
  const char = unicodeScalarAt(input, index)
  if (char === null) return 0
  if (char.codePointAt(0)! <= 0x7f) {
    return (initial ? ASCII_START : ASCII_CONTINUE).test(char) ? 1 : 0
  }
  return UNSAFE_UNICODE.test(char) ? 0 : char.length
}

/** Length of the `«…»` segment opening at `index` (guillemets included), or 0. */
function quotedSegmentLength(input: string, index: number): number {
  if (input[index] !== '«') return 0
  const close = input.indexOf('»', index + 1)
  if (close <= index + 1) return 0
  const body = input.slice(index + 1, close)
  return body.includes('«') || UNSAFE_UNICODE.test(body) ? 0 : close + 1 - index
}

/** Length of the plain IDENT token starting at `index`; 0 when none starts there. */
export function snlIdentifierLength(input: string, index: number): number {
  let at = index
  let componentStart = true
  while (at < input.length) {
    const quoted = componentStart ? quotedSegmentLength(input, at) : 0
    if (quoted > 0) {
      at += quoted
      componentStart = false
      continue
    }
    const length = snlIdentifierCharLength(input, at, at === index)
    if (length === 0) break
    componentStart = input[at] === '.'
    at += length
  }
  return at - index
}

/** True exactly when `value` is one complete SNL plain IDENT token. */
export function isSnlIdentifier(value: string): boolean {
  return value.length > 0 && snlIdentifierLength(value, 0) === value.length
}
