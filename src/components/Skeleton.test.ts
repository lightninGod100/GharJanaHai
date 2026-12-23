import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import { Bone, LoadingStatus, Repeat } from './Skeleton'

test('announces loading once and reserves decorative, non-interactive shapes', () => {
  const markup = renderToStaticMarkup(createElement('section', null,
    createElement(LoadingStatus, { children: 'Loading listings…' }),
    createElement('div', { 'aria-busy': true },
      createElement(Repeat, { n: 3, children: createElement(Bone, { w: '50%', kind: 'pill' }) })),
  ))
  expect(markup.match(/role="status"/g)).toHaveLength(1)
  expect(markup.match(/<i [^>]*aria-hidden="true"/g)).toHaveLength(3)
  expect(markup).toMatch(/<\/p><div aria-busy="true">/)
  expect(markup).not.toMatch(/\sid=|\stabindex=|<(a|button|input|select|textarea)\b/i)
})
