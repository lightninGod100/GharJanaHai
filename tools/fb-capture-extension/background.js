/* global chrome, fetch */
// GharJanaHai FB Capture — service worker.
// Toggles the overlay on icon click and does the cross-origin POST (outside Facebook's CSP).
'use strict'

const FB = /^https:\/\/(www|m)\.facebook\.com\//

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id || !FB.test(tab.url || '')) return
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'gjh-toggle' })
  } catch {
    // Tab was open before the extension loaded: inject now, then toggle.
    await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ['overlay.css'] })
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] })
    await chrome.tabs.sendMessage(tab.id, { type: 'gjh-toggle' })
  }
})

async function send(posts, source) {
  const { gjhEndpoint, gjhSecret } = await chrome.storage.local.get(['gjhEndpoint', 'gjhSecret'])
  if (!gjhEndpoint) return { ok: false, needsConfig: true }
  const headers = { 'Content-Type': 'application/json' }
  if (gjhSecret) {
    headers.Authorization = `Bearer ${gjhSecret}`
    headers['x-ingest-secret'] = gjhSecret
  }
  try {
    const res = await fetch(gjhEndpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ source: 'facebook-extension', group_url: source, captured_at: new Date().toISOString(), posts }),
    })
    const text = await res.text().catch(() => '')
    return { ok: res.ok, status: res.status, detail: text.slice(0, 300) }
  } catch (err) {
    return { ok: false, status: 0, detail: String(err && err.message || err) }
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === 'gjh-send') {
    send(msg.posts || [], msg.source || '').then(reply)
    return true
  }
  if (msg?.type === 'gjh-options') chrome.runtime.openOptionsPage()
  return false
})
