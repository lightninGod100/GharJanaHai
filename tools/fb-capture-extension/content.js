/* global chrome, window, document, location, URL, URLSearchParams, Blob, MutationObserver, setTimeout, clearTimeout, confirm */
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
  const PERMALINK = /\/groups\/[^/?#]+\/(?:posts|permalink)\/[^/?#]+|\/permalink\.php\?|\/story\.php\?/

  const posts = new Map()    // key -> post
  const textIndex = new Map() // text hash -> key
  let sent = new Set()        // keys already sent to GJH
  let capturing = false
  let sending = false
  let root = null
  let observer = null
  let scanTimer = 0
  let saveTimer = 0

  // ---------- extraction ----------
  const hash = (s) => {
    let h = 5381
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
    return (h >>> 0).toString(36)
  }
  const norm = (s) => s.replace(/\s+/g, ' ').trim()
  const own = (article, el) => el.closest('[role="article"]') === article // not inside a nested comment article

  function permalinkOf(article) {
    for (const a of article.querySelectorAll('a[href]')) {
      if (!own(article, a)) continue
      const href = a.href
      if (!PERMALINK.test(href)) continue
      try {
        const u = new URL(href)
        if (/\.php$/.test(u.pathname)) {
          const keep = new URLSearchParams()
          for (const k of ['story_fbid', 'id']) if (u.searchParams.get(k)) keep.set(k, u.searchParams.get(k))
          return `https://www.facebook.com${u.pathname}?${keep}`
        }
        return `https://www.facebook.com${u.pathname.replace(/\/$/, '')}/`
      } catch { /* ignore malformed */ }
    }
    return ''
  }

  function textOf(article) {
    const msg = [...article.querySelectorAll('[data-ad-preview="message"], [data-ad-comet-preview="message"]')]
      .filter((el) => own(article, el))
    if (msg.length) return norm(msg.map((el) => el.innerText).join('\n'))
    // Fallback: longest dir=auto block owned by this article (skips comments).
    let best = ''
    for (const el of article.querySelectorAll('div[dir="auto"]')) {
      if (!own(article, el)) continue
      const t = el.innerText || ''
      if (t.length > best.length) best = t
    }
    return norm(best)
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

  function authorOf(article) {
    const el = article.querySelector('h2 a, h3 a, h4 a, strong a')
    return el ? norm(el.innerText || '') : ''
  }

  function expandSeeMore(article) {
    for (const b of article.querySelectorAll('div[role="button"]')) {
      if (article.dataset.gjhExpanded) return false
      if (own(article, b) && /^see more$/i.test((b.textContent || '').trim())) { article.dataset.gjhExpanded = '1'; b.click(); return true }
    }
    return false
  }

  function timestamp(value) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value || '')) return null
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null
  }

  function facebookPost(article) {
    if (article.parentElement?.closest('[role="article"]')) return null
    if (expandSeeMore(article)) { schedule(500); return null }
    const url = permalinkOf(article)
    const postId = url.match(/\/(?:posts|permalink)\/(\d+)/)?.[1] ||
      (url && new URL(url).searchParams.get('story_fbid')) || ''
    const epoch = [...article.querySelectorAll('abbr[data-utime]')].find(el => own(article, el))?.dataset.utime
    const iso = [...article.querySelectorAll('time[datetime]')].find(el => own(article, el))?.dateTime
    const postedAt = timestamp(iso) || (/^\d{10}$/.test(epoch || '') ? new Date(Number(epoch) * 1000).toISOString() : null)
    return { url, postId, postedAt, text: textOf(article), photos: photosOf(article), author: authorOf(article) }
  }

  function imagesOf(element, allowed) {
    const values = [...element.querySelectorAll('img[src], a[href]')].map(el => el.currentSrc || el.src || el.href)
    return [...new Set(values.filter(allowed))].slice(0, 20)
  }

  function redditPost(element) {
    const fullname = element.getAttribute('id') || element.dataset.fullname || ''
    const link = element.getAttribute('permalink') ||
      element.querySelector('a.comments[href], a[slot="title"][href]')?.href
    if (!link) return null
    const path = new URL(link, location.origin).pathname
    const match = path.match(/^\/r\/([a-z0-9_]+)\/comments\/([a-z0-9]+)(?:\/([a-z0-9_-]+))?\/?$/i)
    if (!match) return null
    const [, group, id, slug] = match
    const postId = fullname.match(/^t3_([a-z0-9]+)$/i)?.[1] || id
    const title = element.getAttribute('post-title') || element.querySelector('[slot="title"], a.title')?.textContent
    const body = element.querySelector('[slot="text-body"], [slot="post-body"], .expando .md, .usertext-body .md')?.textContent
    const postedAt = timestamp(element.getAttribute('created-timestamp')) ||
      timestamp(element.querySelector('time[datetime]')?.dateTime)
    const photos = imagesOf(element, src => /^https:\/\/(?:i|preview)\.redd\.it\//i.test(src))
    const content = element.getAttribute('content-href') || ''
    if (/^https:\/\/(?:i|preview)\.redd\.it\//i.test(content) && !photos.includes(content)) photos.unshift(content)
    return {
      group, postId, postedAt, photos,
      url: 'https://www.reddit.com/r/' + group + '/comments/' + id + '/' + (slug ? slug + '/' : ''),
      text: [title, body].map(part => norm(part || '')).filter(Boolean).join('\n'),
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

  function harvest(post) {
    if (!post || (!post.text && !post.photos.length)) return
    if (platform === 'facebook' && post.text.length < 20 && !post.photos.length) return
    const th = post.text ? hash(post.text.slice(0, 500).toLowerCase()) : ''
    const fallback = th && 'h:' + th
    const key = platform === 'wa_channel' ? (post.postId || fallback) : (post.url || post.postId || fallback)
    if (!key || sent.has(key) || (fallback && sent.has(fallback))) return
    const existingKey = posts.has(key) ? key : (th && textIndex.get(th)) || ''
    if (existingKey) {
      const existing = posts.get(existingKey)
      const photos = [...new Set([...existing.photos, ...post.photos])]
      const text = post.text.length > existing.text.length ? post.text : existing.text
      const url = post.url || existing.url
      const postId = post.postId || existing.postId
      const postedAt = post.postedAt || existing.postedAt
      if (photos.length !== existing.photos.length || text !== existing.text ||
          url !== existing.url || postId !== existing.postId || postedAt !== existing.postedAt) {
        Object.assign(existing, { text, url, postId, postedAt, photos })
        if (th) textIndex.set(th, existingKey)
        save()
      }
      return
    }
    posts.set(key, { ...post, key, platform, captured_at: new Date().toISOString() })
    if (th) textIndex.set(th, key)
    save()
  }

  function scan() {
    if (!capturing) return
    if (platform === 'facebook' && !location.pathname.startsWith('/groups/')) return
    if (platform === 'wa_channel') channelPosts().forEach(harvest)
    else {
      const selector = platform === 'facebook' ? 'div[role="article"]'
        : location.hostname === 'old.reddit.com' ? '.thing.link:not(.promoted):not(.promotedlink)'
        : 'shreddit-post:not([promoted]):not([is-promoted])'
      const extract = platform === 'facebook' ? facebookPost : redditPost
      for (const element of document.querySelectorAll(selector)) harvest(extract(element))
    }
    render()
  }

  function schedule(ms = 350) {
    clearTimeout(scanTimer)
    scanTimer = setTimeout(scan, ms)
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
      posts.set(p.key, p)
      if (p.text) textIndex.set(hash(p.text.slice(0, 500).toLowerCase()), p.key)
    }
  }

  // ---------- capture control ----------
  const onScroll = () => schedule(300)

  function start() {
    statusMessage = ''
    statusError = false
    capturing = true
    observer = observer || new MutationObserver(records => {
      if (records.some(record => !root?.contains(record.target))) schedule()
    })
    observer.observe(document.body, { childList: true, subtree: true })
    window.addEventListener('scroll', onScroll, { passive: true, capture: true })
    scan()
  }

  function pause() {
    capturing = false
    if (observer) observer.disconnect()
    window.removeEventListener('scroll', onScroll, true)
    clearTimeout(scanTimer)
    render()
  }

  function payload(post) {
    const { url, postId, postedAt, text, photos, group, author, captured_at } = post
    return { platform, url, postId, postedAt: postedAt || null, text, photos, group, author, captured_at }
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

  async function sendCaptured() {
    if (sending) return
    if (!posts.size) return flash('Nothing captured yet')
    sending = true
    pause()
    const total = { published: 0, queued: 0, duplicate: 0, skipped: 0 }
    const captured = posts.size
    let attempted = 0
    let failure = ''
    const counts = () => total.published + ' live, ' + total.queued + ' queued, ' + total.skipped + ' skipped'
    const progress = () => flash('Sending ' + attempted + '/' + captured + '... (' + counts() + ')')
    progress()
    try {
      const pending = [...posts.entries()]
      while (pending.length) {
        const batch = []
        let bytes = 32
        while (pending.length && batch.length < 8) {
          const [key, post] = pending[0]
          const item = payload(post)
          item.text = item.text.slice(0, 12_000)
          item.photos = item.photos.filter(src => src.startsWith('https://') && src.length <= 2048).slice(0, 20)
          const size = encoder.encode(JSON.stringify(item)).length + 1
          if (batch.length && bytes + size > 950_000) break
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
        if (!res?.ok || res.summary.errors) {
          progress()
          continue
        }
        for (const { key, post } of batch) {
          // The post may be redrawn with its permalink after an earlier text-only capture.
          sent.add(key)
          if (post.text) sent.add('h:' + hash(post.text.slice(0, 500).toLowerCase()))
          posts.delete(key)
        }
        textIndex.clear()
        for (const [key, post] of posts) {
          if (post.text) textIndex.set(hash(post.text.slice(0, 500).toLowerCase()), key)
        }
        await persist()
        progress()
      }
    } catch {
      failure = 'Could not save send progress'
    } finally {
      sending = false
      const retry = posts.size ? posts.size + ' kept for retry' : ''
      const summary = counts() + ', ' + total.duplicate + ' duplicates'
      flash([failure, retry, summary].filter(Boolean).join(' | '), Boolean(failure || retry))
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
    save()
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
    s.classList.toggle('gjh-err', statusError)
    const count = n + ' captured'
    s.textContent = statusMessage ? statusMessage + ' | ' + count
      : (platform === 'wa_channel' ? 'Channel' : 'Capture') + ' | ' + count
    root.classList.toggle('gjh-live', capturing)
    const toggle = root.querySelector('[data-act="toggle"]')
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
      <button type="button" class="gjh-btn gjh-primary" data-act="toggle"></button>
      <button type="button" class="gjh-btn gjh-accent" data-act="send"></button>
      <button type="button" class="gjh-btn" data-act="download">Download JSON</button>
      <button type="button" class="gjh-btn" data-act="clear">Clear</button>
      <button type="button" class="gjh-icon" data-act="options" title="Settings" aria-label="Settings">⚙</button>
      <button type="button" class="gjh-icon" data-act="close" title="Close" aria-label="Close">×</button>`
    root.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act
      if (act === 'toggle') { if (capturing) pause(); else start() }
      else if (act === 'send') sendCaptured()
      else if (act === 'download') download()
      else if (act === 'clear') clearAll()
      else if (act === 'options') chrome.runtime.sendMessage({ type: 'gjh-options' })
      else if (act === 'close') unmount()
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
