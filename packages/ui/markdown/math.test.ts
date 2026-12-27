// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { normalizeLatexDisplayMath } from './math'

describe('normalizeLatexDisplayMath', () => {
  it('normalizes escaped display fences even when they share a line with the equation', () => {
    const source = String.raw`\$$ \mathbf{m} = \mathbf{M} V \$$`

    expect(normalizeLatexDisplayMath(source)).toBe(
      String.raw`$$ \mathbf{m} = \mathbf{M} V $$`,
    )
  })

  it('keeps escaped delimiters inside code and Markdown links literal', () => {
    const source = [
      '```markdown',
      String.raw`\$$`,
      String.raw`\mathbf{m} = \mathbf{M} V`,
      String.raw`\$$`,
      '```',
      '',
      String.raw`[\$$](https://example.com)`,
    ].join('\n')

    expect(normalizeLatexDisplayMath(source)).toBe(source)
  })

  it('preserves a GFM table after an escaped display math block', () => {
    const source = [
      String.raw`\$$`,
      String.raw`\mathbf{m} = \mathbf{M} V`,
      String.raw`\$$`,
      '',
      '| quantity | value |',
      '| --- | --- |',
      '| moment | 1 |',
    ].join('\n')

    const normalized = normalizeLatexDisplayMath(source)
    expect(normalized).toContain('$$\n')
    expect(normalized).toContain('| quantity | value |')
    expect(normalized).toContain('| moment | 1 |')
  })

  it('normalizes escaped inline delimiters while preserving TeX commands', () => {
    const source = String.raw`磁场为 \(B_{chip}=A B_{world}\)。`

    expect(normalizeLatexDisplayMath(source)).toBe(
      String.raw`磁场为 \\(B_{chip}=A B_{world}\\)。`,
    )
  })
})
