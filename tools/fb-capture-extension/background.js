/* global chrome, fetch */
'use strict'

const supported = /^https:\/\/(?:(?:www|m)\.facebook\.com|(?:www|old)\.reddit\.com|web\.whatsapp\.com)\//

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id || !supported.test(tab.url || '')) return
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'gjh-toggle' })
  } catch {
    // Tab was open before the extension loaded: inject now, then toggle.
    await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ['overlay.css'] })
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['fb-text-match.js', 'content.js'] })
    await chrome.tabs.sendMessage(tab.id, { type: 'gjh-toggle' })
  }
})

async function send(posts) {
  const { gjhEndpoint, gjhSecret } = await chrome.storage.local.get(['gjhEndpoint', 'gjhSecret'])
  if (!gjhEndpoint || !gjhSecret) return { ok: false, needsConfig: true }
  try {
    const response = await fetch(gjhEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-ingest-secret': gjhSecret },
      body: JSON.stringify({ posts }),
      redirect: 'error',
    })
    const summary = await response.json().catch(() => null)
    const fields = ['received', 'enqueued', 'duplicate', 'errors']
    const valid = fields.every(key => Number.isSafeInteger(summary?.[key]) && summary[key] >= 0)
    const accepted = response.status === 202 && summary?.accepted === true && valid &&
      summary.received === posts.length && summary.enqueued + summary.duplicate + summary.errors === summary.received
    return { ok: accepted, status: response.status, summary }
  } catch {
    return { ok: false, status: 0 }
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === 'gjh-send') {
    if (!Array.isArray(msg.posts) || !msg.posts.length || msg.posts.length > 100) {
      reply({ ok: false, status: 400 })
      return false
    }
    send(msg.posts).then(reply, () => reply({ ok: false, status: 0 }))
    return true
  }
  if (msg?.type === 'gjh-options') chrome.runtime.openOptionsPage()
  return false
})
