import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { Bone, ExploreRouteSkeleton, LoadingStatus, Repeat } from './Skeleton'

vi.mock('./Navbar', () => ({ Navbar: () => createElement('nav') }))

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

test('Explore route fallback announces loading and renders eight decorative cards', () => {
  const markup = renderToStaticMarkup(createElement(ExploreRouteSkeleton))
  expect(markup).toContain('<nav></nav>')
  expect(markup.match(/role="status"/g)).toHaveLength(1)
  expect(markup).toContain('class="skel-explore-grid"')
  expect(markup.match(/class="skel-explore-card skel-wave" aria-hidden="true"/g)).toHaveLength(8)
  expect(markup.match(/class="skel-explore-photo skel-fill"/g)).toHaveLength(8)
  expect(markup).not.toMatch(/skel-route-block|\sid=|\stabindex=|<(a|button|input|select|textarea)\b/i)
})
