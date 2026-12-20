/* global chrome, document, URL */
'use strict'
const $ = (id) => document.getElementById(id)

chrome.storage.local.get(['gjhEndpoint', 'gjhSecret']).then(({ gjhEndpoint = '', gjhSecret = '' }) => {
  $('endpoint').value = gjhEndpoint
  $('secret').value = gjhSecret
})

$('save').addEventListener('click', async () => {
  const endpoint = $('endpoint').value.trim()
  const secret = $('secret').value.trim()
  if (endpoint) {
    let origin
    try {
      const url = new URL(endpoint)
      if (url.protocol !== 'https:' || url.username || url.password) throw new Error('https only')
      origin = `${url.origin}/*`
    } catch {
      $('status').textContent = 'Enter a valid https URL.'
      return
    }
    if (!secret) {
      $('status').textContent = 'Enter the ingest secret.'
      return
    }
    // Origins outside the default host list need a one-time grant.
    const granted = await chrome.permissions.request({ origins: [origin] }).catch(() => false)
    if (!granted && !(await chrome.permissions.contains({ origins: [origin] }))) {
      $('status').textContent = 'Permission for that host was declined.'
      return
    }
  }
  await chrome.storage.local.set({ gjhEndpoint: endpoint, gjhSecret: secret })
  $('status').textContent = 'Saved.'
})
