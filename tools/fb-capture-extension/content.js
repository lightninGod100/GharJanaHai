/* global chrome, window, document, location, URL, URLSearchParams, Blob, MutationObserver, setTimeout, clearTimeout, confirm */
// GharJanaHai FB Capture — content script.
// Captures group posts as the user scrolls (Facebook unmounts scrolled-past posts,
// so we harvest each article while it is in the DOM).
(() => {
  'use strict'
  if (window.__gjhFbCapture) return
  window.__gjhFbCapture = true

  const STORE = 'gjhFbCapture'
  const MIN_PHOTO = 200
  const PERMALINK = /\/groups\/[^/?#]+\/(?:posts|permalink)\/[^/?#]+|\/permalink\.php\?|\/story\.php\?/

  const posts = new Map()    // key -> post
  const textIndex = new Map() // text hash -> key
  let sent = new Set()        // keys already sent to GJH
  let capturing = false
  let configured = false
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

  function harvest(article) {
    if (expandSeeMore(article)) return schedule(500) // rescan after text expands
    const text = textOf(article)
    const photos = photosOf(article)
    if (text.length < 20 && !photos.length) return
    const url = permalinkOf(article)
    const th = text ? hash(text.slice(0, 500).toLowerCase()) : ''
    const key = url || (th ? `h:${th}` : '')
    if (!key) return
    const existingKey = posts.has(key) ? key : (th && textIndex.get(th)) || ''
    if (sent.has(key) || (th && sent.has(`h:${th}`))) return
    if (existingKey) {
      const p = posts.get(existingKey)
      if (text.length > p.text.length) p.text = text
      for (const s of photos) if (!p.photos.includes(s)) p.photos.push(s)
      if (!p.url && url) p.url = url
      return
    }
    posts.set(key, { key, url, text, photos, author: authorOf(article), captured_at: new Date().toISOString() })
    if (th) textIndex.set(th, key)
    save()
  }

  function scan() {
    if (!capturing) return
    for (const article of document.querySelectorAll('div[role="article"]')) {
      if (article.parentElement && article.parentElement.closest('[role="article"]')) continue // comment
      harvest(article)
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
    saveTimer = setTimeout(() => {
      chrome.storage.local.set({ [STORE]: { posts: [...posts.values()], sent: [...sent].slice(-5000) } })
    }, 500)
  }

  async function load() {
    const data = await chrome.storage.local.get([STORE, 'gjhEndpoint'])
    configured = !!data.gjhEndpoint
    const st = data[STORE] || {}
    sent = new Set(st.sent || [])
    for (const p of st.posts || []) {
      posts.set(p.key, p)
      if (p.text) textIndex.set(hash(p.text.slice(0, 500).toLowerCase()), p.key)
    }
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.gjhEndpoint) { configured = !!changes.gjhEndpoint.newValue; render() }
  })

  // ---------- capture control ----------
  const onScroll = () => schedule(300)

  function start() {
    capturing = true
    observer = observer || new MutationObserver(() => schedule())
    observer.observe(document.body, { childList: true, subtree: true })
    window.addEventListener('scroll', onScroll, { passive: true })
    scan()
  }

  function pause() {
    capturing = false
    if (observer) observer.disconnect()
    window.removeEventListener('scroll', onScroll)
    clearTimeout(scanTimer)
    render()
  }

  function payload() {
    return [...posts.values()].map(({ url, text, photos, author, captured_at }) => ({ url, text, photos, author, captured_at }))
  }

  function download() {
    const blob = new Blob([JSON.stringify({ source: 'facebook-extension', group_url: location.href, captured_at: new Date().toISOString(), posts: payload() }, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `gjh-fb-capture-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
  }

  async function sendOrDownload() {
    if (!posts.size) return flash('Nothing captured yet')
    if (!configured) { download(); return flash('JSON downloaded') }
    const btn = root.querySelector('[data-act="send"]')
    btn.disabled = true
    btn.textContent = 'Sending…'
    let res
    try {
      res = await chrome.runtime.sendMessage({ type: 'gjh-send', posts: payload(), source: location.href })
    } catch (err) {
      res = { ok: false, detail: String(err) }
    }
    btn.disabled = false
    if (res && res.needsConfig) { configured = false; download(); return flash('No endpoint set · JSON downloaded') }
    if (res && res.ok) {
      const n = posts.size
      for (const k of posts.keys()) sent.add(k)
      posts.clear()
      textIndex.clear()
      save()
      return flash(`Sent ${n} to GJH`)
    }
    render()
    flash(`Send failed${res && res.status ? ` (${res.status})` : ''} · try Download`, true)
  }

  function clearAll() {
    if (!posts.size && !sent.size) return
    if (!confirm(`Clear ${posts.size} captured post(s) and the sent history?`)) return
    posts.clear()
    textIndex.clear()
    sent.clear()
    save()
    render()
  }

  // ---------- overlay ----------
  let flashTimer = 0
  function flash(msg, isError = false) {
    render()
    const s = root.querySelector('.gjh-status')
    s.textContent = msg
    s.classList.toggle('gjh-err', isError)
    clearTimeout(flashTimer)
    flashTimer = setTimeout(render, 3000)
  }

  function render() {
    if (!root) return
    const n = posts.size
    const s = root.querySelector('.gjh-status')
    s.classList.remove('gjh-err')
    s.textContent = `${capturing ? '● Capturing' : n ? 'Paused' : 'Ready'} · ${n} post${n === 1 ? '' : 's'}`
    root.classList.toggle('gjh-live', capturing)
    const toggle = root.querySelector('[data-act="toggle"]')
    toggle.textContent = capturing ? 'Pause' : n ? 'Resume' : 'Start'
    const send = root.querySelector('[data-act="send"]')
    if (!send.disabled) send.textContent = configured ? `Send to GJH (${n})` : `Download JSON (${n})`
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
      <button type="button" class="gjh-btn" data-act="clear">Clear</button>
      <button type="button" class="gjh-icon" data-act="options" title="Settings" aria-label="Settings">⚙</button>
      <button type="button" class="gjh-icon" data-act="close" title="Close" aria-label="Close">×</button>`
    root.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act
      if (act === 'toggle') { if (capturing) pause(); else start() }
      else if (act === 'send') { if (capturing) pause(); sendOrDownload() }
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
