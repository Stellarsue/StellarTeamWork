import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { Markdown } from './Markdown'

describe('Markdown LaTeX delimiters', () => {
  it('renders escaped display math and the following GFM table separately', () => {
    const source = [
      String.raw`\$$`,
      String.raw`\mathbf{m} = \mathbf{M} V`,
      String.raw`\$$`,
      '',
      '| quantity | value |',
      '| --- | --- |',
      '| moment | 1 |',
    ].join('\n')

    const { container } = render(<Markdown>{source}</Markdown>)

    expect(container.querySelector('.katex-display')).not.toBeNull()
    expect(container.querySelector('table')).not.toBeNull()
    expect(container.textContent).toContain('moment')
  })

  it('renders escaped inline math alongside prose', () => {
    const source = String.raw`磁场为 \(B_{chip}=A B_{world}\)。`

    const { container } = render(<Markdown>{source}</Markdown>)

    expect(container.querySelector('.katex')).not.toBeNull()
    expect(container.textContent).toContain('磁场为')
  })
})
