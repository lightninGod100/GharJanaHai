# GharJanaHai FB Capture (Chrome extension, MV3)

Scroll-capture posts from a Facebook flats/flatmates group and send them to GharJanaHai (or download as JSON).

## Load it (3 steps)
1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and select this folder (`tools/fb-capture-extension`).
3. Pin the extension, open the Facebook group, and click the icon to show the capture pill.

## Use
- **Start** → scroll the group feed at a natural pace. Each post is captured while it is on screen (Facebook removes posts you scroll past). "See more" is expanded automatically.
- **Pause / Resume** any time. Captures persist in `chrome.storage.local` across reloads.
- **Send to GJH (N)** POSTs to your configured endpoint, then clears the buffer and remembers sent posts so they are never re-sent. With no endpoint configured, the button is **Download JSON (N)**.
- **Clear** wipes the buffer and sent history. **⚙** opens settings. **×** closes the pill.

## Settings
⚙ (or right-click the icon → Options): ingest endpoint URL + secret, stored only in `chrome.storage.local`. No secret lives in source.

## Payload
`POST <endpoint>` with `Authorization: Bearer <secret>` and `x-ingest-secret: <secret>`:
```json
{ "source": "facebook-extension", "group_url": "...", "captured_at": "ISO",
  "posts": [{ "url": "https://www.facebook.com/groups/…/posts/…/", "text": "…", "photos": ["https://scontent…"], "author": "…", "captured_at": "ISO" }] }
```
`url` may be empty when Facebook hides the permalink; such posts are de-duplicated by text hash. No server endpoint exists for this payload yet; until there is one, use Download JSON.
