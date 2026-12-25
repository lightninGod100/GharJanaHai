/* global chrome, window, document, Node, location, URL, URLSearchParams, Blob, MutationObserver, setTimeout, clearTimeout, confirm, TextEncoder, performance, fetch, AbortSignal */
// Capture posts while their source still has them mounted in the DOM.
(() => {
  'use strict'
  if (window.__gjhFbCapture) return
  window.__gjhFbCapture = true

  const platform = location.hostname.endsWith('.reddit.com') ? 'reddit'
    : location.hostname === 'web.whatsapp.com' ? 'wa_channel' : 'facebook'
  const STORE = platform === 'facebook' ? 'gjhFbCapture' : 'gjhCapture:' + platform
  const encoder = new TextEncoder()
  const MIN_PHOTO = 200
  const postPath = /^\/(?:groups\/[a-z0-9._-]+\/|[a-z0-9._-]+\/)?(?:posts|permalink)\/(\d+|pfbid[a-z0-9]+)\/?$/i
  const groupPath = /^\/groups\/([a-z0-9._-]+)\/?$/i
  const postIdPattern = /^(?:\d+|pfbid[a-z0-9]+)$/i
  const groupPattern = /^[a-z0-9._-]{1,160}$/i
  const facebookCards = 'div[role="feed"] > div, div[role="article"], div[role="feed"] [aria-posinset]'
  const cardBoundary = '[role="article"], div[role="feed"] [aria-posinset]'
  const messageSelector = '[data-ad-preview="message"], [data-ad-comet-preview="message"], [data-ad-rendering-role="story_message"]'
  const scanInterval = 300
  const redditOrigin = /^https:\/\/(?:www|old)\.reddit\.com$/
  const redditPostPath = /^\/r\/([a-z0-9_]+)\/comments\/([a-z0-9]+)(?:\/([a-z0-9_-]+))?\/?$/i
  const redditPhoto = /^https:\/\/(?:i|preview)\.redd\.it\//i

  const posts = new Map()    // key -> post
  const textIndex = new Map() // text hash -> key
  const expandedButtons = new WeakSet()
  const expansionDrafts = new WeakMap()
  const expansionTimers = new Set()
  const timestampProbes = new WeakMap()
  const fiberProbes = new WeakMap()
  const metaByPostId = new Map()
  const metaByTextHash = new Map()
  const metaByPrefixHash = new Map()
  const timestampDrafts = new WeakMap()
  let timestampTimer = 0
  let activeTimestampProbe = null
  let sent = new Set()        // keys already sent to GJH
  let capturing = false
  let sending = false
  let activeCity = null
  let choosingCity = false
  let cityMismatch = null
  let root = null
  let observer = null
  let throttleTimer = 0
  let trailingTimer = 0
  let lastScan = -Infinity
  let saveTimer = 0
  const redditDetailAttempts = new WeakSet()
  let redditDetailWorker = null
  let redditNextRequest = 0
  let redditRateLimits = 0
  let redditRetryTimer = 0
  let redditDetailInterval = 350

  // ---------- extraction ----------
  const { hash, keys } = globalThis.__gjhFbTextMatch
  const norm = (s) => s.replace(/\s+/g, ' ').trim()
  const reservedGroups = new Set(['feed', 'discover', 'joins', 'search', 'notifications', 'create'])
  function groupFromPath(path) {
    const group = path.match(/^\/groups\/([a-z0-9._-]+)(?:\/|$)/i)?.[1]
    return group && !reservedGroups.has(group.toLowerCase()) ? group : undefined
  }

  const currentGroup = () => groupFromPath(location.pathname)

  function currentGroupLabel(group) {
    if (!group) return undefined
    for (const link of document.querySelectorAll('h1 a[href]')) {
      if (!URL.canParse(link.href)) continue
      const url = new URL(link.href)
      if (!/^(?:(?:www|m)\.)?facebook\.com$/.test(url.hostname) ||
          url.pathname.replace(/\/$/, '').toLowerCase() !== '/groups/' + group.toLowerCase()) continue
      const label = norm(link.textContent)
      if (label) return label
    }
  }
  const groupPost = (group, postId) => ({ url: 'https://www.facebook.com/groups/' + group + '/posts/' + postId + '/', postId })
  const dateRank = { dom: 1, fiber: 2, graphql: 3 }

  function epochDate(epoch) {
    const now = Date.now() / 1000
    return Number.isInteger(epoch) && epoch >= now - 3 * 365.25 * 86400 && epoch <= now + 60
      ? new Date(epoch * 1000).toISOString() : null
  }

  function indexMetadata(index, key, meta) {
    if (typeof key !== 'string' || !key || key.length > 160) return
    const previous = index.get(key)
    if (previous === null) return
    if (previous?.postId && meta.postId && previous.postId !== meta.postId) index.set(key, null)
    else if (!previous || (!previous.postId && meta.postId) || (meta.postId && meta.group)) index.set(key, meta)
    if (index.size > 4000) index.delete(index.keys().next().value)
  }

  function matchingMetadata(text, postId) {
    const { textHash, prefixHash } = keys(text)
    const exact = metaByTextHash.get(textHash)
    if (postId) return metaByPostId.get(postId) ?? (exact?.postId === postId || !exact?.postId ? exact : null)
    if (exact === null || exact?.postId) return exact
    const prefix = metaByPrefixHash.get(prefixHash)
    return prefix === undefined ? exact : prefix
  }

  function refreshPostMetadata(post, fallbackGroup) {
    const meta = matchingMetadata(post.text, post.graphqlLink ? '' : post.postId)
    const group = meta?.group || fallbackGroup
    if ((!post.url || post.graphqlLink) && meta?.postId && group) {
      Object.assign(post, groupPost(group, meta.postId), { graphqlLink: true })
    } else if (post.graphqlLink && meta === null) {
      Object.assign(post, { url: '', postId: '', graphqlLink: false })
      if (post.dateSource === 'graphql') Object.assign(post, { postedAt: null, dateSource: null })
    }
    const date = epochDate(meta?.epoch)
    if (date) Object.assign(post, { postedAt: date, dateSource: 'graphql' })
  }

  if (platform === 'facebook') {
    window.addEventListener('message', event => {
      if (event.source !== window || event.origin !== location.origin) return
      if (event.data?.type === 'gjh-fb-fiber-ready') {
        requestScan()
        return
      }
      if (event.data?.type !== 'gjh-fb-meta' || !Array.isArray(event.data.items)) return
      for (const item of event.data.items.slice(0, 200)) {
        if (!epochDate(item?.epoch)) continue
        const postId = typeof item.postId === 'string' && item.postId.length <= 160 && postIdPattern.test(item.postId) ? item.postId : ''
        const group = typeof item.group === 'string' && groupPattern.test(item.group) ? item.group : ''
        const meta = { epoch: item.epoch, postId, group }
        indexMetadata(metaByPostId, postId, meta)
        indexMetadata(metaByTextHash, item.textHash, meta)
        if (postId) indexMetadata(metaByPrefixHash, item.prefixHash, meta)
      }
      if (sending) return
      const rekey = []
      for (const post of posts.values()) {
        const { url, postedAt } = post
        refreshPostMetadata(post, post.captureGroup)
        if (url && post.key === url && post.url !== url) rekey.push(post)
        if (url !== post.url || postedAt !== post.postedAt) save()
      }
      for (const post of rekey) {
        const th = hash(post.text.slice(0, 500).toLowerCase())
        const key = post.url || 'h:' + th
        posts.delete(post.key)
        if (posts.has(key)) continue
        post.key = key
        posts.set(key, post)
      }
      if (rekey.length) refreshTextIndex()
      render()
      requestScan()
    })
    window.postMessage({ type: 'gjh-fb-request-meta' }, location.origin)
  }
  const own = (container, el) => {
    const boundary = el.closest(cardBoundary)
    return !boundary || boundary.contains(container)
  }

  function permalinkOf(container) {
    const pageGroup = currentGroup()
    let photoId
    for (const a of container.querySelectorAll('a[href]')) {
      if (!own(container, a)) continue
      try {
        const u = new URL(a.href)
        if (!/^(?:www\.|m\.)?facebook\.com$/i.test(u.hostname)) continue
        const postId = u.pathname.match(postPath)?.[1]
        if (postId) {
          const group = u.pathname.match(/^\/groups\/([a-z0-9._-]+)\//i)?.[1]
          return group ? groupPost(group, postId) : { url: 'https://www.facebook.com' + u.pathname.replace(/\/$/, '') + '/', postId }
        }

        const group = u.pathname.match(groupPath)?.[1]
        const photo = /^\/photo(?:\/|\.php)?$/i.test(u.pathname) || /(?:^|\/)photos\//i.test(u.pathname)
        const listing = /^\/marketplace\/item\/\d+\/?$/i.test(u.pathname)
        const story = /^\/(?:permalink|story)\.php$/i.test(u.pathname)
        const linkedGroup = u.searchParams.get('group_id') || ''
        const linkGroup = group || ((photo || listing || story) &&
          (groupPattern.test(linkedGroup) ? linkedGroup : pageGroup))
        for (const param of ['multi_permalinks', 'story_fbid']) {
          const id = u.searchParams.get(param)
          if (linkGroup && postIdPattern.test(id || '')) return groupPost(linkGroup, id)
        }

        if (!photoId && photo) {
          photoId = u.searchParams.get('set')?.match(/^(?:pcb|gm)\.(\d+|pfbid[a-z0-9]+)$/i)?.[1]
        }
      } catch { /* ignore malformed links */ }
    }
    if (pageGroup) {
      for (const el of [container, ...container.querySelectorAll('[data-ft]')]) {
        if (!own(container, el)) continue
        try {
          const data = JSON.parse(el.getAttribute('data-ft'))
          const id = data?.top_level_post_id ?? data?.mf_story_key
          if ((typeof id === 'string' || Number.isSafeInteger(id)) && postIdPattern.test(String(id))) {
            return groupPost(pageGroup, String(id))
          }
        } catch { /* ignore malformed metadata */ }
      }
      if (photoId) return groupPost(pageGroup, photoId)
    }
    return { url: '', postId: '' }
  }

  function textOf(container, hasPermalink) {
    const messages = [...container.querySelectorAll(messageSelector)].filter(el =>
      own(container, el) && !el.querySelector(cardBoundary))
    const message = norm(messages.filter(el => !messages.some(parent => parent !== el && parent.contains(el)))
      .map(el => el.innerText || '').join('\n'))
    if (message) return message

    let best = ''
    for (const el of container.querySelectorAll('div[dir="auto"]')) {
      if (!own(container, el) || el.querySelector(cardBoundary)) continue
      const text = el.innerText || ''
      if (text.length > best.length) best = text
    }
    const fallback = norm(best)
    return hasPermalink || fallback.length >= 20 ? fallback : ''
  }

  function photosOf(article) {
    const out = []
    for (const img of article.querySelectorAll('img[src]')) {
      if (!own(article, img)) continue
      const src = img.currentSrc || img.src
      if (!/^https:\/\/scontent[^/]*\.fbcdn\.net\//.test(src) && !/^https:\/\/[^/]*fbcdn\.net\//.test(src)) continue
      if (/emoji|rsrc\.php|static\.xx|\/p(32|40|48|50|60|80)x/.test(src)) continue
      const w = img.naturalWidth || img.getBoundingClientRect().width
      const h = img.naturalHeight || img.getBoundingClientRect().height
      if (w < MIN_PHOTO || h < MIN_PHOTO) continue
      if (!out.includes(src)) out.push(src)
    }
    return out
  }

  function authorOf(container) {
    const el = [...container.querySelectorAll('h2 a, h3 a, h4 a, strong a')].find(el => own(container, el))
    return el ? norm(el.innerText || '') : ''
  }

  function expandSeeMore(container, post) {
    for (const button of container.querySelectorAll('div[role="button"]')) {
      if (!own(container, button) || !/^see more$/i.test((button.textContent || '').trim())) continue
      if (expandedButtons.has(button)) return false
      expandedButtons.add(button)
      expansionDrafts.set(container, post)
      button.click()
      return true
    }
    return false
  }

  function timestamp(value) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value || '')) return null
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null
  }

  const monthNames = 'january february march april may june july august september october november december'.split(' ')

  function displayTimestamp(value, now) {
    const label = norm(value || '').toLowerCase()
      .replace(/\s*[\u00b7\u2022].*$/, '').trim()
      .replace(/^(?:mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?),?\s+/, '')
    if (['just now', 'now', 'a few seconds ago'].includes(label)) return new Date(now).toISOString()

    const relative = label.replace(/^(?:a|an) (second|minute|hour|day|week) ago$/, '1 $1')
      .match(/^(\d+)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks)(?: ago)?$/)
    if (relative) {
      const seconds = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 }[relative[2][0]]
      const date = new Date(now - Number(relative[1]) * seconds * 1000)
      return Number.isFinite(date.valueOf()) ? date.toISOString() : null
    }

    const [dayLabel, clock, extra] = label.split(' at ')
    if (extra !== undefined) return null
    const time = clock?.match(/^(\d{1,2}):([0-5]\d)(?:\s*(am|pm))?$/)
    if (clock !== undefined && !time) return null
    let hour = time ? Number(time[1]) : 0
    const minute = time ? Number(time[2]) : 0
    if (time?.[3]) {
      if (hour < 1 || hour > 12) return null
      hour = hour % 12 + (time[3] === 'pm' ? 12 : 0)
    } else if (hour > 23) return null

    // Facebook displays dates in the browser's local time.
    const date = new Date(now)
    if (dayLabel === 'today' || dayLabel === 'yesterday') {
      if (dayLabel === 'yesterday') date.setDate(date.getDate() - 1)
      date.setHours(hour, minute, 0, 0)
      return date.toISOString()
    }

    const calendar = dayLabel.match(/^(?:(\d{1,2}),? ([a-z]+)|([a-z]+),? (\d{1,2}))(?:,? (\d{4}))?$/)
    if (!calendar) return null
    const monthName = calendar[2] || calendar[3]
    const month = monthNames.findIndex(name => name === monthName || name.slice(0, 3) === monthName)
    const day = Number(calendar[1] || calendar[4])
    if (month < 0 || day < 1 || day > 31) return null
    const year = calendar[5] ? Number(calendar[5]) : date.getFullYear()
    date.setFullYear(year, month, day)
    date.setHours(hour, minute, 0, 0)
    if (!calendar[5] && date > now) date.setFullYear(year - 1, month, day)
    if (date.getMonth() !== month || date.getDate() !== day || date > now) return null
    return date.toISOString()
  }

  function headerElements(container, selector) {
    const message = [...container.querySelectorAll(messageSelector)].find(el => own(container, el))
    return [...container.querySelectorAll(selector)].filter(el => own(container, el) &&
      (!message || (!el.contains(message) && (el.compareDocumentPosition(message) & Node.DOCUMENT_POSITION_FOLLOWING))))
  }

  function visibleText(element) {
    const hasLayout = document.documentElement.getBoundingClientRect().width > 0
    function read(el) {
      const style = window.getComputedStyle(el)
      if (style.display === 'none' || ['hidden', 'collapse'].includes(style.visibility) ||
          Number(style.opacity) === 0 || style.fontSize === '0px' || el.getAttribute('aria-hidden') === 'true') return ''
      if (style.position === 'absolute') {
        const offset = Math.max(0, ...[style.top, style.bottom, style.left, style.right].map(value => Math.abs(parseFloat(value)) || 0))
        const rect = el.getBoundingClientRect()
        const clip = style.clip.match(/^rect\(\s*(-?[\d.]+)px,\s*(-?[\d.]+)px,\s*(-?[\d.]+)px,\s*(-?[\d.]+)px\s*\)$/)
        if (offset > 2 * (parseFloat(style.fontSize) || 16) ||
            (clip && (clip[3] - clip[1] <= 1 || clip[2] - clip[4] <= 1)) ||
            (hasLayout && (rect.width <= 1 || rect.height <= 1))) return ''
      }
      if (hasLayout && style.display !== 'contents' &&
          ![...el.getClientRects()].some(rect => rect.width > 0 && rect.height > 0)) return ''
      const children = [...el.childNodes].map(node => ({
        text: node.nodeType === Node.TEXT_NODE ? node.data : node.nodeType === Node.ELEMENT_NODE ? read(node) : '',
        rect: hasLayout && node.nodeType === Node.ELEMENT_NODE && node.matches('span')
          ? node.getBoundingClientRect() : null,
      }))
      const spans = children.filter(child => child.text && child.rect?.width > 0)
      if (spans.length > 1 && spans.every(({ rect }) =>
        rect.top < spans[0].rect.bottom && rect.bottom > spans[0].rect.top)) {
        spans.sort((a, b) => a.rect.left - b.rect.left)
        return children.map(child => child.text && child.rect?.width > 0 ? spans.shift().text : child.text).join('')
      }
      return children.map(child => child.text).join('')
    }
    return read(element)
  }

  function portalTooltips() {
    return [...document.body.querySelectorAll('[role="tooltip"]')]
      .filter(el => !el.parentElement.closest(facebookCards))
  }

  function facebookDisplayTimestamp(container) {
    const now = Date.now()
    for (const el of headerElements(container, 'a, abbr, span, [aria-describedby], svg title')) {
      const plainSpan = el.matches('span:not([aria-label], [title], [aria-describedby])')
      const svgTitle = el.matches('svg title')
      if ((plainSpan || svgTitle) && el.closest('h2, h3, h4, strong')) continue
      if (plainSpan && el.childElementCount) continue
      const tooltips = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean)
        .map(id => document.getElementById(id)).filter(Boolean)
      const nestedTooltip = el.querySelector('[role="tooltip"]')
      if (nestedTooltip && !tooltips.includes(nestedTooltip)) tooltips.push(nestedTooltip)
      const text = svgTitle ? el.textContent : visibleText(el)
      for (const value of [el.getAttribute('title'), ...tooltips.map(visibleText), el.getAttribute('aria-label'), text]) {
        const parsed = displayTimestamp(value, now)
        if (parsed) return parsed
      }
    }
    if (activeTimestampProbe?.container === container && now <= activeTimestampProbe.expiresAt) {
      for (const tooltip of portalTooltips()) {
        const value = visibleText(tooltip)
        if (value === activeTimestampProbe.previousTooltips.get(tooltip)) continue
        const parsed = displayTimestamp(value, now)
        if (parsed) return parsed
      }
    }
    return null
  }

  function probeTimestamp(container) {
    const attempts = timestampProbes.get(container) || 0
    if (activeTimestampProbe || attempts >= 3) return false
    const links = headerElements(container, 'a[href], a[role="link"], a[aria-label], a[title], a[aria-describedby]')
      .filter(link => !link.closest('h2, h3, h4, strong') && !/\/(?:user\/|profile\.php\b)/i.test(link.pathname))
    const link = links.find(el => postPath.test(el.pathname) || displayTimestamp(visibleText(el), Date.now())) ||
      links.find(el => el.getAttribute('href') === '#' || el.matches('[role="link"], [aria-label], [title], [aria-describedby]'))
    if (!link) return false
    timestampProbes.set(container, attempts + 1)
    activeTimestampProbe = {
      container,
      expiresAt: Date.now() + 900,
      previousTooltips: new Map(portalTooltips().map(el => [el, visibleText(el)])),
    }
    link.dispatchEvent(new window.PointerEvent('pointerover', { bubbles: true }))
    link.dispatchEvent(new window.MouseEvent('mouseover', { bubbles: true }))
    return true
  }

  function facebookPost(container) {
    const { url, postId } = permalinkOf(container)
    const text = textOf(container, Boolean(url))
    const captureGroup = currentGroup()
    const post = { url, postId, text, captureGroup, groupLabel: currentGroupLabel(captureGroup) }
    refreshPostMetadata(post, post.captureGroup)
    const graphql = post.postedAt
    const fiber = epochDate(Number(container.dataset.gjhCtime))
    let postedAt = graphql || fiber
    let dateSource = graphql ? 'graphql' : fiber ? 'fiber' : null
    if (!postedAt) {
      const epoch = [...container.querySelectorAll('abbr[data-utime]')].find(el => own(container, el))?.dataset.utime
      const iso = [...container.querySelectorAll('time[datetime]')].find(el => own(container, el))?.dateTime
      postedAt = timestamp(iso) || (/^\d{10}$/.test(epoch || '') ? new Date(Number(epoch) * 1000).toISOString() : facebookDisplayTimestamp(container))
      if (postedAt) dateSource = 'dom'
    }
    const sort = new URLSearchParams(location.search).get('sorting_setting') || ''
    return { ...post, postedAt, dateSource, sort, photos: photosOf(container), author: authorOf(container) }
  }

  function scanFacebook() {
    const cards = new Set()
    const previousProbe = activeTimestampProbe
    let expanded = false
    let probeFiber = false
    for (const container of document.querySelectorAll(facebookCards)) {
      if (container.parentElement?.closest('[role="article"]') || container.matches('[aria-busy="true"]')) continue
      let ancestor = container.parentElement?.closest(facebookCards)
      while (ancestor && !cards.has(ancestor)) ancestor = ancestor.parentElement?.closest(facebookCards)
      if (ancestor) continue

      const post = facebookPost(container)
      if (!post.text && !post.photos.length) continue
      cards.add(container)
      const identity = post.postId || keys(post.text).textHash
      if (!container.dataset.gjhCtime && fiberProbes.get(container) !== identity) {
        fiberProbes.set(container, identity)
        probeFiber = true
      }

      // A linkless excerpt and its full text hash differently.
      const draft = expansionDrafts.get(container)
      const prefix = draft?.text.replace(/\s*(?:\u2026|\.{3})?\s*(?:see more)?$/i, '')
      const draftHash = prefix && !draft.url && post.text.startsWith(prefix)
        ? hash(draft.text.slice(0, 500).toLowerCase()) : ''
      const timestampDraft = timestampDrafts.get(container)
      const samePost = timestampDraft && ((post.text && post.text === timestampDraft.text) ||
        post.photos.some(photo => timestampDraft.photos.includes(photo)))
      const key = harvest(post, draftHash, samePost ? timestampDraft.key : '')
      if ((!post.url || !post.postedAt) && probeTimestamp(container)) {
        if (key) timestampDrafts.set(container, { key, text: post.text, photos: post.photos })
        if (!timestampTimer) timestampTimer = setTimeout(() => {
          timestampTimer = 0
          requestScan()
        }, 900)
      }
      if (expandSeeMore(container, post)) expanded = true
    }
    if (probeFiber) window.postMessage({ type: 'gjh-fb-probe-fiber' }, location.origin)
    // Keep harvesting while a hover is pending, including cards that unmount on fast scroll.
    if (previousProbe && !timestampTimer) {
      activeTimestampProbe = null
      requestScan()
    }
    if (expanded) {
      const timer = setTimeout(() => {
        expansionTimers.delete(timer)
        requestScan()
      }, 500)
      expansionTimers.add(timer)
    }
  }

  function imagesOf(element, allowed) {
    const values = [...element.querySelectorAll('img[src], a[href]')].map(el => el.currentSrc || el.src || el.href)
    return [...new Set(values.filter(allowed))].slice(0, 20)
  }

  function redditText(title, body) {
    const normalizedTitle = norm(title)
    const normalizedBody = norm(body)
    if (!normalizedBody || normalizedBody === normalizedTitle) return title
    if (!normalizedTitle || (normalizedBody.startsWith(normalizedTitle) &&
        /^[\s\p{P}]/u.test(normalizedBody.slice(normalizedTitle.length)))) return body
    return title + '\n' + body
  }

  function redditPost(element) {
    const fullname = element.getAttribute('id') || element.dataset.fullname || ''
    const link = element.getAttribute('permalink') ||
      element.querySelector('a.comments[href], a[slot="title"][href]')?.href
    if (!link || !URL.canParse(link, location.origin)) return null
    const { origin, pathname } = new URL(link, location.origin)
    if (!redditOrigin.test(origin)) return null
    const match = pathname.match(redditPostPath)
    if (!match) return null
    const [, group, id, slug] = match
    const postId = fullname.match(/^t3_([a-z0-9]+)$/i)?.[1] || id
    const title = norm(element.getAttribute('post-title') || element.querySelector('[slot="title"], a.title')?.textContent || '')
    const body = [...element.querySelectorAll('[slot="text-body"], [slot="post-body"], .md')]
      .map(node => node.innerText?.trim() || node.textContent.trim()).find(Boolean) || ''
    const postedAt = timestamp(element.getAttribute('created-timestamp')) ||
      timestamp(element.querySelector('time[datetime]')?.dateTime)
    const photos = imagesOf(element, src => redditPhoto.test(src))
    const content = element.getAttribute('content-href') || ''
    if (redditPhoto.test(content) && !photos.includes(content)) photos.unshift(content)
    return {
      group, postId, postedAt, photos, needsDetail: !body || norm(body) === title,
      url: 'https://www.reddit.com/r/' + group + '/comments/' + id + '/' + (slug ? slug + '/' : ''),
      text: redditText(title, body),
    }
  }

  const channelLink = /^https:\/\/(?:www\.|web\.)?whatsapp\.com\/channel\/([a-z0-9_-]+)(?:\/(\d+))?\/?(?:[?#].*)?$/i

  function channelPosts() {
    const panel = document.querySelector('#main, [data-testid="conversation-panel-wrapper"]')
    if (!panel) return []
    const header = panel.querySelector('header')
    const channelHeader = header?.querySelector('[data-testid*="newsletter"], [data-testid*="channel"], a[href*="/channel/"], [data-icon^="newsletter"]')
    const pathChannel = location.href.match(channelLink)
    if (!pathChannel && !channelHeader) return []
    const headerLink = [...(header?.querySelectorAll('a[href]') || [])].map(a => a.href.match(channelLink)?.[1]).find(Boolean)
    const group = pathChannel?.[1] || headerLink ||
      header?.querySelector('[title]')?.title || ''
    return [...panel.querySelectorAll('[data-testid="msg-container"], .message-in, .message-out')].flatMap(element => {
      if (element.parentElement?.closest('[data-testid="msg-container"], .message-in, .message-out')) return []
      const rect = element.getBoundingClientRect()
      if (rect.bottom <= 0 || rect.top >= window.innerHeight || !rect.width || !rect.height) return []
      const text = norm([...element.querySelectorAll('.selectable-text.copyable-text, [data-testid="msg-text"]')]
        .filter(node => !node.parentElement?.closest('.selectable-text.copyable-text, [data-testid="msg-text"]'))
        .map(node => node.innerText || node.textContent || '').join('\n'))
      const rawId = element.closest('[data-id]')?.dataset.id || element.querySelector('[data-id]')?.dataset.id || ''
      const link = [...element.querySelectorAll('a[href]')].map(a => a.href.match(channelLink))
        .find(match => match?.[2] && match[1] === group)
      const url = link ? 'https://whatsapp.com/channel/' + link[1] + '/' + link[2]
        : pathChannel || headerLink ? 'https://whatsapp.com/channel/' + group : ''
      const rawTimestamp = element.getAttribute('data-timestamp') ||
        element.querySelector('[data-timestamp]')?.getAttribute('data-timestamp') || ''
      const numericTime = /^\d{10}$/.test(rawTimestamp) ? Number(rawTimestamp) * 1000
        : /^\d{13}$/.test(rawTimestamp) ? Number(rawTimestamp) : null
      const postedAt = timestamp(element.querySelector('time[datetime]')?.dateTime) ||
        timestamp(rawTimestamp) || (numericTime === null ? null : new Date(numericTime).toISOString())
      const photos = imagesOf(element, src => /^blob:https:\/\/web\.whatsapp\.com\/|^https:\/\/[^/]+\.(?:whatsapp\.net|fbcdn\.net)\//i.test(src))
      return [{ group, postId: rawId.replace(/[^a-z0-9_.:-]/gi, '_').slice(0, 160), text, url, postedAt, photos }]
    })
  }

  function indexRedditText(key, oldText, text) {
    const oldHash = hash(oldText.slice(0, 500).toLowerCase())
    if (textIndex.get(oldHash) === key) textIndex.delete(oldHash)
    if (text) textIndex.set(hash(text.slice(0, 500).toLowerCase()), key)
  }

  function harvest(post, draftHash = '', draftKey = '') {
    if (!post || (!post.text && !post.photos.length)) return
    const th = post.text ? hash(post.text.slice(0, 500).toLowerCase()) : ''
    const fallback = th && 'h:' + th
    const key = platform === 'wa_channel' ? (post.postId || fallback) : (post.url || post.postId || fallback)
    if (!key || sent.has(key) || (fallback && sent.has(fallback) && !(platform === 'facebook' && post.url))) return
    const textKey = textIndex.get(th) || textIndex.get(draftHash)
    const textMatch = posts.get(textKey)
    const existingKey = posts.has(key) ? key : posts.has(draftKey) ? draftKey
      : post.postId && textMatch?.postId && post.postId !== textMatch.postId ? null
      : textMatch ? textKey : null
    const existing = existingKey && posts.get(existingKey)
    if (existing) {
      // Restarting on the same feed with another city corrects an earlier wrong pick.
      const sameFeed = platform === 'facebook' ? post.captureGroup === existing.captureGroup : post.group === existing.group
      if (sameFeed && existing.city !== activeCity) {
        existing.city = activeCity
        save()
      }
      const photos = [...new Set([...existing.photos, ...post.photos])]
      const hasNewDetail = (existing.redditBodyMissing ?? existing.needsDetail) && post.needsDetail === false
      const useNewText = hasNewDetail || (!(existing.needsDetail === false && post.needsDetail) &&
        post.text.length > existing.text.length)
      const text = useNewText ? post.text : existing.text
      const url = post.url || existing.url
      const postId = post.postId || existing.postId
      const upgradeDate = post.postedAt && !existing.redditExactDate && (platform !== 'facebook' || !existing.postedAt ||
        (dateRank[post.dateSource] || 0) > (dateRank[existing.dateSource] || 0))
      const postedAt = upgradeDate ? post.postedAt : existing.postedAt
      const dateSource = upgradeDate ? post.dateSource : existing.dateSource
      const sameGroupLabel = sameFeed && post.groupLabel && post.groupLabel !== existing.groupLabel
      if (hasNewDetail || sameGroupLabel || photos.length !== existing.photos.length || text !== existing.text ||
          url !== existing.url || postId !== existing.postId || postedAt !== existing.postedAt || dateSource !== existing.dateSource ||
          (post.url && existing.graphqlLink && !post.graphqlLink)) {
        if (platform === 'reddit' && text !== existing.text) indexRedditText(existingKey, existing.text, text)
        Object.assign(existing, { text, url, postId, postedAt, dateSource, photos,
          ...(post.url && { graphqlLink: post.graphqlLink, captureGroup: post.captureGroup, groupLabel: post.groupLabel }),
          ...(sameGroupLabel && { groupLabel: post.groupLabel }) })
        if (hasNewDetail) {
          existing.needsDetail = false
          existing.redditBodyMissing = false
        }
        if (platform !== 'reddit' && th) textIndex.set(th, existingKey)
        save()
      }
      return existingKey
    }
    posts.set(key, { ...post, key, platform, city: activeCity, captured_at: new Date().toISOString() })
    if (th) textIndex.set(th, key)
    save()
    return key
  }

  function scan() {
    if (!capturing) return
    clearTimeout(throttleTimer)
    throttleTimer = 0
    lastScan = performance.now()
    if (platform === 'facebook') {
      if (location.pathname.startsWith('/groups/')) scanFacebook()
    } else if (platform === 'wa_channel') {
      for (const post of channelPosts()) harvest(post)
    } else {
      const selector = location.hostname === 'old.reddit.com' ? '.thing.link:not(.promoted):not(.promotedlink)'
        : 'shreddit-post:not([promoted]):not([is-promoted])'
      for (const element of document.querySelectorAll(selector)) harvest(redditPost(element))
      hydrateRedditPosts()
    }
    render()
  }

  function requestScan() {
    if (!capturing) return
    const delay = scanInterval - (performance.now() - lastScan)
    if (delay <= 0) scan()
    else if (!throttleTimer) throttleTimer = setTimeout(scan, Math.ceil(delay))
  }

  function schedule() {
    if (!capturing) return
    requestScan()
    clearTimeout(trailingTimer)
    trailingTimer = setTimeout(scan, 350)
  }

  function refreshTextIndex() {
    for (const [textHash, key] of textIndex) {
      if (!posts.has(key)) textIndex.delete(textHash)
    }
    for (const [key, post] of posts) {
      if (post.text) textIndex.set(hash(post.text.slice(0, 500).toLowerCase()), key)
    }
  }

  // ---------- persistence ----------
  function save() {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(persist, 500)
  }

  function persist() {
    clearTimeout(saveTimer)
    return chrome.storage.local.set({ [STORE]: { posts: [...posts.values()], sent: [...sent].slice(-5000) } })
  }

  async function load() {
    const data = await chrome.storage.local.get([STORE])
    const st = data[STORE] || {}
    sent = new Set(st.sent || [])
    for (const p of st.posts || []) {
      if (platform === 'reddit') p.needsDetail ??= !p.text.includes('\n')
      posts.set(p.key, p)
      if (p.text) textIndex.set(hash(p.text.slice(0, 500).toLowerCase()), p.key)
    }
  }

  // ---------- capture control ----------
  const cityLabels = {
    pune: 'Pune', bengaluru: 'Bengaluru', hyderabad: 'Hyderabad',
    mumbai: 'Mumbai', chennai: 'Chennai', delhi_ncr: 'Delhi NCR',
  }
  const pageCityHints = {
    pune: /(?:^|[^\p{L}\p{N}])(?:pune|pcmc|puneflat_flatmates|puneclassifieds)(?![\p{L}\p{N}])/iu,
    bengaluru: /(?:^|[^\p{L}\p{N}])(?:bengaluru|bangalore|blr|bangalorerentals|flatmatesinbangalore)(?![\p{L}\p{N}])/iu,
    hyderabad: /(?:^|[^\p{L}\p{N}])(?:hyderabad|secunderabad|cyberabad|hyd|hyderabadrentals|flatmatesinhyderabad|flatsandflatmateshyderabad)(?![\p{L}\p{N}])/iu,
    mumbai: /(?:^|[^\p{L}\p{N}])(?:mumbai|bombay|navi[\s_-]*mumbai|thane|flatmatesinmumbai|mumbairentals)(?![\p{L}\p{N}])/iu,
    chennai: /(?:^|[^\p{L}\p{N}])(?:chennai|madras|chennairentals)(?![\p{L}\p{N}])/iu,
    delhi_ncr: /(?:^|[^\p{L}\p{N}])(?:delhi|ncr|gurgaon|gurugram|noida|faridabad|ghaziabad|flatmatesin(?:delhi|gurgaon|gurugram|noida))(?![\p{L}\p{N}])/iu,
  }

  function detectPageCity() {
    const slug = location.pathname.match(/^\/(?:groups|channel|r)\/([^/]+)/i)?.[1] || ''
    let decodedSlug = slug
    try { decodedSlug = decodeURIComponent(slug) } catch { /* Keep the original slug if escapes are malformed. */ }
    const titles = [...document.querySelectorAll('h1, [role="heading"][aria-level="1"], header[title], header [title], header h2, header [role="heading"]')]
      .filter(el => !el.closest('[role="feed"], article, [role="article"], shreddit-post'))
      .flatMap(el => [el.textContent, el.getAttribute('title')])
    const metadata = [document.title, ...titles, decodedSlug]
      .map(value => (value || '').replace(/([a-z])([A-Z])/g, '$1 $2'))
      .join(' ')
    const matches = Object.keys(pageCityHints).filter(city =>
      pageCityHints[city].test(metadata) || pageCityHints[city].test(decodedSlug))
    return matches.length === 1 ? matches[0] : null
  }

  function askCity() {
    if (sending) return
    choosingCity = true
    render()
    root.querySelector('[data-act="city"]').focus({ preventScroll: true })
  }

  function focusToggle() {
    root.querySelector('[data-act="toggle"]').focus({ preventScroll: true })
  }

  function chooseCity(city) {
    const hint = detectPageCity()
    if (hint && hint !== city) {
      choosingCity = false
      cityMismatch = { hint, chosen: city }
      render()
      root.querySelector('[data-act="switch-city"]').focus({ preventScroll: true })
      return
    }
    start(city)
  }

  function cancelCity() {
    choosingCity = false
    cityMismatch = null
    render()
    focusToggle()
  }

  function start(city) {
    activeCity = city
    choosingCity = false
    cityMismatch = null
    statusMessage = ''
    statusError = false
    capturing = true
    observer = observer || new MutationObserver(records => {
      if (records.some(record => !root?.contains(record.target))) schedule()
    })
    observer.observe(document.body, { childList: true, characterData: true, subtree: true })
    window.addEventListener('scroll', schedule, { passive: true, capture: true })
    scan()
    focusToggle()
  }

  function pause() {
    capturing = false
    choosingCity = false
    cityMismatch = null
    if (observer) observer.disconnect()
    window.removeEventListener('scroll', schedule, true)
    clearTimeout(throttleTimer)
    throttleTimer = 0
    clearTimeout(trailingTimer)
    clearTimeout(redditRetryTimer)
    clearTimeout(timestampTimer)
    timestampTimer = 0
    activeTimestampProbe = null
    for (const timer of expansionTimers) clearTimeout(timer)
    expansionTimers.clear()
    render()
  }

  function payload(post) {
    // Posts stored before the city picker existed are all from Pune.
    const { url, postId, postedAt, text, photos, group, captureGroup, groupLabel, author, captured_at, sort, dateSource, city } = post
    const linkedGroup = platform === 'facebook' && URL.canParse(url) ? groupFromPath(new URL(url).pathname) : undefined
    return { platform, city: city || 'pune', url, postId, postedAt: postedAt || null, text, photos,
      group: group || captureGroup,
      groupLabel: !linkedGroup || linkedGroup.toLowerCase() === captureGroup?.toLowerCase() ? groupLabel : undefined,
      author, captured_at, sort, dateSource }
  }

  function download() {
    const blob = new Blob([JSON.stringify({ posts: [...posts.values()].map(payload) }, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'gjh-capture-' + new Date().toISOString().slice(0, 10) + '.json'
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }

  function redditDetailUrl(permalink) {
    if (!redditOrigin.test(location.origin) || !URL.canParse(permalink)) return null
    const { origin, pathname } = new URL(permalink)
    if (!redditOrigin.test(origin) || !redditPostPath.test(pathname)) return null
    return new URL(pathname.replace(/\/$/, '') + '.json?raw_json=1', location.origin)
  }

  function addRedditDetail(key, post, data) {
    const body = typeof data.selftext === 'string' ? data.selftext.trim() : ''
    const title = (typeof data.title === 'string' && norm(data.title)) || post.text
    const text = body ? redditText(title, body) : post.text || title
    if (text !== post.text) {
      indexRedditText(key, post.text, text)
      post.text = text
    }

    const photos = new Set(post.photos)
    const media = data.media_metadata || {}
    const mediaIds = data.gallery_data?.items?.map(item => item.media_id) || Object.keys(media)
    const candidates = [
      ...mediaIds.map(id => media[id]?.s?.u || media[id]?.s?.gif),
      ...(data.preview?.images || []).map(image => image.source?.url),
      data.url_overridden_by_dest,
    ]
    for (const url of candidates) {
      const photo = typeof url === 'string' && url.replace(/&amp;/g, '&')
      if (!photo || !URL.canParse(photo)) continue
      const { protocol, pathname } = new URL(photo)
      if (protocol === 'https:' && (redditPhoto.test(photo) || /\.(?:avif|gif|jpe?g|png|webp)$/i.test(pathname))) {
        photos.add(photo)
      }
    }
    post.photos = [...photos].slice(0, 20)

    if (Number.isFinite(data.created_utc)) {
      const date = new Date(data.created_utc * 1000)
      if (Number.isFinite(date.getTime())) {
        post.postedAt = date.toISOString()
        post.redditExactDate = true
      }
    }
    post.needsDetail = false
    post.redditBodyMissing = !body || norm(body) === norm(title)
    save()
    render()
  }

  function redditRetryDelay(response) {
    const header = response.headers.get('Retry-After')?.trim()
    const delay = header && (/^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now())
    return Math.max(2000, Number.isFinite(delay) ? delay : redditRateLimits === 1 ? 2000 : 5000)
  }

  async function runRedditDetailWorker() {
    for (const [key, post] of posts) {
      if ((!capturing && !sending) || redditNextRequest - performance.now() > 5000) break
      if (!post.needsDetail || sent.has(key) || redditDetailAttempts.has(post)) continue
      const url = redditDetailUrl(post.url)
      if (!url) continue

      while (capturing || sending) {
        const remaining = redditNextRequest - performance.now()
        if (remaining > 0) await new Promise(resolve => setTimeout(resolve, Math.ceil(remaining)))
        if ((!capturing && !sending) || posts.get(key) !== post || !post.needsDetail) break

        try {
          const response = await fetch(url, {
            credentials: 'same-origin',
            mode: 'same-origin',
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(5000),
          })
          if (response.status === 429) {
            redditRateLimits++
            redditDetailInterval = 600
            const delay = Math.max(redditRateLimits >= 3 ? 30_000 : 0, redditRetryDelay(response))
            redditNextRequest = performance.now() + delay
            render()
            if (delay > 5000) return
            continue
          }
          redditRateLimits = 0
          if (response.ok) {
            const json = await response.json()
            const data = json?.[0]?.data?.children?.[0]?.data
            if (data && posts.get(key) === post) addRedditDetail(key, post, data)
          }
        } catch {
          // A failed or timed-out request leaves the feed capture available.
          redditRateLimits = 0
        }
        redditDetailAttempts.add(post)
        redditNextRequest = performance.now() + redditDetailInterval
        break
      }
    }
  }

  function hydrateRedditPosts() {
    if (!redditDetailWorker) {
      clearTimeout(redditRetryTimer)
      redditDetailWorker = runRedditDetailWorker().finally(() => {
        redditDetailWorker = null
        const delay = redditNextRequest - performance.now()
        if (capturing && redditRateLimits && delay > 0) {
          redditRetryTimer = setTimeout(hydrateRedditPosts, Math.min(Math.ceil(delay), 2_147_483_647))
        }
        render()
      })
    }
    return redditDetailWorker
  }

  async function sendCaptured() {
    if (sending) return
    if (!posts.size) return flash('Nothing captured yet')
    sending = true
    pause()
    const total = { enqueued: 0, duplicate: 0, errors: 0 }
    const captured = posts.size
    let attempted = 0
    let failure = ''
    const progress = () => flash('Sending ' + attempted + '/' + captured + '...')
    progress()
    try {
      if (platform === 'reddit') await hydrateRedditPosts()
      const pending = [...posts.entries()]
      while (pending.length) {
        const batch = []
        let bytes = 32
        while (pending.length && batch.length < 100) {
          const [key, post] = pending[0]
          const item = payload(post)
          item.text = item.text.slice(0, 12_000)
          item.photos = item.photos.filter(src => src.startsWith('https://') && src.length <= 2048).slice(0, 20)
          const size = encoder.encode(JSON.stringify(item)).length + 1
          if (batch.length && bytes + size > 1_950_000) break
          pending.shift()
          batch.push({ key, post, item })
          bytes += size
        }
        const res = await chrome.runtime.sendMessage({ type: 'gjh-send', posts: batch.map(({ item }) => item) })
          .catch(() => null)
        attempted += batch.length
        if (res?.needsConfig) {
          failure = 'Set endpoint and secret in Settings'
          break
        }
        if (res?.ok) {
          for (const key of Object.keys(total)) total[key] += res.summary[key]
        }
        // A successful response commits all valid items. Its errors are capture validation
        // rejections. Only an unconfirmed batch needs to stay in the queue.
        if (!res?.ok) {
          progress()
          continue
        }
        for (const { key, post } of batch) {
          // The post may be redrawn with its permalink after an earlier text-only capture.
          sent.add(key)
          if (post.url) sent.add(post.url)
          if (post.text) sent.add('h:' + hash(post.text.slice(0, 500).toLowerCase()))
          posts.delete(key)
        }
        refreshTextIndex()
        await persist()
        progress()
      }
    } catch {
      failure = 'Could not save send progress'
    } finally {
      sending = false
      const retry = posts.size ? posts.size + ' kept for retry' : ''
      const saved = total.enqueued + total.duplicate
      const summary = saved ? 'Saved ' + saved + ' for background processing (' +
        total.enqueued + ' new, ' + total.duplicate + ' dupes)' : ''
      const rejected = total.errors ? total.errors + ' rejected' : ''
      flash([summary, rejected, failure, retry].filter(Boolean).join(' | '), Boolean(rejected || failure || retry))
    }
  }

  function clearAll() {
    if (!posts.size && !sent.size) return
    if (!confirm(`Clear ${posts.size} captured post(s) and the sent history?`)) return
    posts.clear()
    textIndex.clear()
    sent.clear()
    statusMessage = ''
    statusError = false
    persist()
    render()
  }

  // ---------- overlay ----------
  let statusMessage = ''
  let statusError = false
  function flash(msg, isError = false) {
    statusMessage = msg
    statusError = isError
    render()
  }

  function render() {
    if (!root) return
    const n = posts.size
    const s = root.querySelector('.gjh-status')
    s.classList.toggle('gjh-err', statusError && !choosingCity && !cityMismatch)
    const linked = platform === 'facebook' ? [...posts.values()].filter(post => post.url).length : n
    const bodyMissing = platform === 'reddit'
      ? [...posts.values()].filter(post => post.redditBodyMissing ?? post.needsDetail).length : 0
    const hydration = redditRateLimits && redditNextRequest > performance.now() ? ' (Reddit throttled)'
      : redditDetailWorker ? ' (fetching bodies)' : ''
    const count = platform === 'facebook'
      ? linked + ' of ' + n + ' have links' + (linked < n ? ' | Some posts are missing source links' : '')
      : n + ' captured' + (platform === 'reddit' && n ? ' | ' + bodyMissing + ' title-only' + (bodyMissing ? hydration : '') : '')
    const cityLabel = cityLabels[activeCity]
    const prefix = statusMessage || [cityLabel, platform === 'wa_channel' ? 'Channel' : 'Capture'].filter(Boolean).join(' · ')
    s.textContent = cityMismatch ? 'Page looks like ' + cityLabels[cityMismatch.hint]
      : choosingCity ? 'Select city to start:' : prefix + ' | ' + count
    root.classList.toggle('gjh-live', capturing)
    root.classList.toggle('gjh-choosing-city', choosingCity)
    root.classList.toggle('gjh-mismatch', Boolean(cityMismatch))
    root.querySelector('.gjh-city-picker').hidden = !choosingCity
    root.querySelector('.gjh-city-warning').hidden = !cityMismatch
    if (cityMismatch) {
      root.querySelector('[data-act="switch-city"]').textContent = 'Switch to ' + cityLabels[cityMismatch.hint]
      root.querySelector('[data-act="continue-city"]').textContent = 'Continue as ' + cityLabels[cityMismatch.chosen]
    }
    const toggle = root.querySelector('[data-act="toggle"]')
    toggle.hidden = choosingCity || Boolean(cityMismatch)
    toggle.textContent = capturing ? 'Pause' : 'Start'
    toggle.disabled = sending
    const send = root.querySelector('[data-act="send"]')
    send.textContent = sending ? 'Sending...' : 'Send to GJH'
    send.disabled = sending || !n
    root.querySelector('[data-act="clear"]').disabled = sending
    root.querySelector('[data-act="download"]').disabled = !n
  }

  function mount() {
    root = document.createElement('div')
    root.id = 'gjh-capture'
    root.setAttribute('role', 'region')
    root.setAttribute('aria-label', 'GharJanaHai capture')
    root.innerHTML = `
      <span class="gjh-status" role="status" aria-live="polite"></span>
      <span class="gjh-city-picker" hidden>
        ${Object.entries(cityLabels).map(([city, label]) =>
          `<button type="button" class="gjh-btn gjh-city" data-act="city" data-city="${city}">${label}</button>`).join('')}
        <button type="button" class="gjh-btn" data-act="cancel-city">Cancel</button>
      </span>
      <span class="gjh-city-warning" hidden>
        <button type="button" class="gjh-btn gjh-primary" data-act="switch-city"></button>
        <button type="button" class="gjh-btn" data-act="continue-city"></button>
        <button type="button" class="gjh-btn" data-act="cancel-city">Cancel</button>
      </span>
      <button type="button" class="gjh-btn gjh-primary" data-act="toggle"></button>
      <button type="button" class="gjh-btn gjh-accent" data-act="send"></button>
      <button type="button" class="gjh-btn" data-act="download">Download JSON</button>
      <button type="button" class="gjh-btn" data-act="clear">Clear</button>
      <button type="button" class="gjh-icon" data-act="options" title="Settings" aria-label="Settings">⚙</button>
      <button type="button" class="gjh-icon" data-act="close" title="Close" aria-label="Close">×</button>`
    root.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]')
      const act = btn?.dataset.act
      if (act === 'toggle') { if (capturing) pause(); else askCity() }
      else if (act === 'city') chooseCity(btn.dataset.city)
      else if (act === 'switch-city' && cityMismatch) start(cityMismatch.hint)
      else if (act === 'continue-city' && cityMismatch) start(cityMismatch.chosen)
      else if (act === 'cancel-city') cancelCity()
      else if (act === 'send') sendCaptured()
      else if (act === 'download') download()
      else if (act === 'clear') clearAll()
      else if (act === 'options') chrome.runtime.sendMessage({ type: 'gjh-options' })
      else if (act === 'close') unmount()
    })
    root.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || (!choosingCity && !cityMismatch)) return
      event.preventDefault()
      event.stopPropagation()
      cancelCity()
    })
    document.body.appendChild(root)
    render()
  }

  function unmount() {
    pause()
    if (root) root.remove()
    root = null
  }

  const ready = load()
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'gjh-toggle') ready.then(() => (root ? unmount() : mount()))
  })
})()
