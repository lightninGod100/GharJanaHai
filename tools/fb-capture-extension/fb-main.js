/* global window, location, Request, URL, XMLHttpRequest, Element, document */
// Runs in Facebook's page world so network and React metadata are visible.
(() => {
  'use strict'

  const cards = 'div[role="feed"] > div, div[role="article"], div[role="feed"] [aria-posinset]'
  const pending = new Map()
  const epochOf = value => {
    const now = Date.now() / 1000
    return Number.isInteger(value) && value >= now - 3 * 365.25 * 86400 && value <= now + 60 ? value : null
  }
  function textHash(normalized) {
    if (!normalized) return ''
    let hash = 5381
    for (let i = 0; i < normalized.length; i++) hash = ((hash << 5) + hash + normalized.charCodeAt(i)) | 0
    return (hash >>> 0).toString(36)
  }

  function metadata(node) {
    const story = node.comet_sections?.content?.story
    const epoch = epochOf(node.creation_time) ?? epochOf(story?.creation_time)
    if (!epoch || /comment|reply/i.test(node.__typename ?? '')) return null
    const postId = [node.post_id, node.top_level_post_id, node.story_fbid,
      story?.post_id, story?.top_level_post_id, story?.story_fbid]
      .map(id => Number.isSafeInteger(id) ? String(id) : id)
      .find(id => typeof id === 'string' && /^(?:\d+|pfbid[a-z0-9]+)$/i.test(id) && id.length <= 160) ?? ''
    const fromUrl = value => typeof value === 'string'
      ? value.match(/^https:\/\/(?:[\w-]+\.)?facebook\.com\/groups\/([a-z0-9._-]+)(?:[/?#]|$)/i)?.[1] : null
    const groups = [node.group, node.owning_group, node.target_group, story?.group,
      node.to?.__typename === 'Group' ? node.to : null]
    const group = [fromUrl(node.url), fromUrl(node.permalink_url), node.group_slug, node.group_id,
      ...groups.flatMap(value => [fromUrl(value?.url), value?.slug, value?.id])]
      .map(value => Number.isSafeInteger(value) ? String(value) : value)
      .find(value => typeof value === 'string' && /^[a-z0-9._-]{1,160}$/i.test(value)) ?? ''
    const text = node.message?.text ?? story?.message?.text
    const normalized = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().toLowerCase() : ''
    return postId || normalized ? {
      postId, group, epoch, textHash: textHash(normalized),
      prefixHash: normalized.length >= 140 ? textHash(normalized.slice(0, 140)) : '',
    } : null
  }

  function send(items) {
    for (let i = 0; i < items.length; i += 200) {
      window.postMessage({ type: 'gjh-fb-meta', items: items.slice(i, i + 200) }, location.origin)
    }
  }

  function scanResponse(body) {
    const items = []
    const cleaned = body.replace(/^\s*for\s*\(\s*;\s*;\s*\)\s*;\s*/, '')
    let roots
    try {
      roots = [JSON.parse(cleaned)]
    } catch {
      roots = cleaned.split(/\r?\n/).flatMap(line => {
        try { return [JSON.parse(line)] } catch { return [] }
      })
    }
    const nodes = roots
    while (nodes.length) {
      const node = nodes.pop()
      if (!node || typeof node !== 'object') continue
      const item = metadata(node)
      if (item) {
        const key = item.postId + ':' + item.group + ':' + item.textHash
        pending.set(key, item)
        if (pending.size > 3000) pending.delete(pending.keys().next().value)
        items.push(item)
      }
      for (const value of Object.values(node)) {
        if (value && typeof value === 'object') nodes.push(value)
      }
    }
    send(items)
  }

  const originalFetch = window.fetch
  window.fetch = function (...args) {
    const response = Reflect.apply(originalFetch, this, args)
    try {
      const input = args[0]
      const url = typeof input === 'string' ? input : input instanceof Request ? input.url : input instanceof URL ? input.href : ''
      if (url.includes('/api/graphql')) {
        response.then(async result => {
          try { scanResponse(await result.clone().text()) } catch { /* Capture is best effort. */ }
        }, () => {}).catch(() => {})
      }
    } catch { /* Preserve the original response. */ }
    return response
  }

  const xhrUrls = new WeakMap()
  const { open, send: xhrSend } = XMLHttpRequest.prototype
  XMLHttpRequest.prototype.open = function (...args) {
    const result = Reflect.apply(open, this, args)
    const url = args[1]
    xhrUrls.set(this, typeof url === 'string' ? url : url instanceof URL ? url.href : '')
    return result
  }
  XMLHttpRequest.prototype.send = function (...args) {
    try {
      if (xhrUrls.get(this)?.includes('/api/graphql')) {
        this.addEventListener('loadend', () => {
          try {
            if (!xhrUrls.get(this)?.includes('/api/graphql')) return
            if (this.responseType === 'json') scanResponse(JSON.stringify(this.response))
            else if (!this.responseType || this.responseType === 'text') scanResponse(this.responseText)
          } catch { /* Capture is best effort. */ }
        }, { once: true })
      }
    } catch { /* Preserve the original request. */ }
    return Reflect.apply(xhrSend, this, args)
  }

  function probe(card) {
    const queue = []
    for (let el = card; el && (el === card || !el.matches(cards + ', [role="feed"]')); el = el.parentElement) {
      for (const key of Object.keys(el)) {
        if (key.startsWith('__reactProps$')) queue.push(el[key])
        if (key.startsWith('__reactFiber$')) {
          const fiber = el[key]
          for (let n = 0, current = fiber; current && n < 6; n++, current = current.return) {
            if (current.stateNode instanceof Element && current.stateNode !== el && current.stateNode.matches(cards + ', [role="feed"]')) break
            queue.push(current.memoizedProps, current.pendingProps)
          }
        }
      }
      if (queue.length) break
    }
    const visited = new WeakSet()
    const candidates = new Set()
    let count = 0
    for (let i = 0; i < queue.length && count < 30; i++) {
      const node = queue[i]
      if (!node || typeof node !== 'object' || node instanceof Element || visited.has(node)) continue
      visited.add(node)
      count++
      const epoch = epochOf(node.creation_time)
      if (epoch && !/comment|reply/i.test(node.__typename ?? '')) candidates.add(epoch)
      for (const [key, value] of Object.entries(node)) {
        if (/^(return|alternate|sibling|stateNode|_owner|_store|comments|replies|edges|nodes)$/i.test(key)) continue
        if (!value || typeof value !== 'object') continue
        if (/^(story|post|feedUnit|feed_unit|comet_sections|timestamp)$/i.test(key)) {
          queue.splice(i + 1, 0, value)
        } else queue.push(value)
      }
    }
    if (candidates.size === 1) card.dataset.gjhCtime = candidates.values().next().value
    else delete card.dataset.gjhCtime
  }

  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin) return
    if (event.data?.type === 'gjh-fb-request-meta') send([...pending.values()])
    if (event.data?.type !== 'gjh-fb-probe-fiber') return
    for (const card of document.querySelectorAll(cards)) {
      if (card.parentElement?.closest('[role="article"]') || card.matches('[aria-busy="true"]')) continue
      try { probe(card) } catch { /* A card may have changed while React was rendering. */ }
    }
    window.postMessage({ type: 'gjh-fb-fiber-ready' }, location.origin)
  })
})()
