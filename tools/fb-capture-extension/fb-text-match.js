// Loaded before the capture scripts in both extension worlds.
(() => {
  'use strict'

  function normalize(text) {
    return text.replace(/[0-9#*]\uFE0F?\u20E3/gu, '')
      .replace(/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}]|\p{Variation_Selector}|\u200D|[\u{E0020}-\u{E007F}]/gu, '')
      .replace(/\s+/g, ' ').trim()
      .replace(/(?:^|\s+|\u2026\s*|\.{3}\s*)see (?:more|less)$/i, '').trim().toLowerCase()
  }

  function hash(text) {
    let value = 5381
    for (let i = 0; i < text.length; i++) value = ((value << 5) + value + text.charCodeAt(i)) | 0
    return (value >>> 0).toString(36)
  }

  globalThis.__gjhFbTextMatch = {
    hash,
    keys(text) {
      const normalized = normalize(text)
      return {
        textHash: normalized ? hash(normalized) : '',
        prefixHash: normalized.length >= 140 ? hash(normalized.slice(0, 140)) : '',
      }
    },
  }
})()
