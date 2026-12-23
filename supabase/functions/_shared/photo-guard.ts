export function toDataUrl(bytes: Uint8Array, mime: string): string {
  const chunks: string[] = []
  for (let offset = 0; offset < bytes.length; offset += 24_576) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + 24_576))))
  }
  return 'data:' + mime + ';base64,' + chunks.join('')
}

async function moderate(input: unknown, openAIKey: string, fetcher: typeof fetch) {
  const unavailable = { safe: false, flaggedCategories: ['moderation_unavailable'] }
  if (!openAIKey) return unavailable
  try {
    const response = await fetcher('https://api.openai.com/v1/moderations', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + openAIKey, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({
        model: 'omni-moderation-latest',
        input,
      }),
    })
    if (!response.ok) return unavailable
    const result = (await response.json()).results?.[0]
    if (typeof result?.flagged !== 'boolean') return unavailable
    return {
      safe: !result.flagged,
      flaggedCategories: Object.entries(result.categories ?? {}).filter(([, flagged]) => flagged === true).map(([name]) => name),
    }
  } catch {
    return unavailable
  }
}

export function moderateImage(bytes: Uint8Array, mime: string, openAIKey: string, fetcher: typeof fetch = fetch) {
  return moderate([{ type: 'image_url', image_url: { url: toDataUrl(bytes, mime) } }], openAIKey, fetcher)
}

export function moderateListingText(text: string, openAIKey: string, fetcher: typeof fetch = fetch) {
  return moderate(text, openAIKey, fetcher)
}

export const listingPhotoCandidateLimit = 6

export async function scoreRoomPhoto(bytes: Uint8Array, mime: string, openAIKey: string, fetcher: typeof fetch = fetch) {
  const response = await fetcher('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + openAIKey, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({
      model: 'gpt-4.1-mini',
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: [
            'Classify this rental listing image. Return a JSON object with these fields:',
            'is_real_room (boolean): true only for the flat/PG bedroom, living room or hall, kitchen, attached bathroom, private interior corridor, or private balcony. False for society gates, building exteriors, streets, parking, common lobbies, signboards, amenities, maps, flyers, screenshots, and portraits.',
            'is_property_photo (boolean): true for real photographs of the rental property or its society/building, including the flat interior, exterior, gate, or amenities. False for flyers, text screenshots, maps, floor plans, stock images, watermarked logos, selfies, portraits, and unrelated images.',
            'is_flyer_or_screenshot (boolean): true for flyers, screenshots, text graphics, maps, or floor plans.',
            'quality_score (integer 1–5): rate lighting, clarity, and framing.',
            'subject (short string): name the main subject, such as bedroom or society main gate.',
          ].join('\n') },
          { type: 'image_url', image_url: { url: toDataUrl(bytes, mime), detail: 'low' } },
        ],
      }],
    }),
  })
  if (!response.ok) throw new Error('Photo scoring returned HTTP ' + response.status)
  const score = JSON.parse((await response.json()).choices?.[0]?.message?.content)
  const isPropertyPhoto = score?.is_property_photo ?? score?.is_real_room
  if (typeof score?.is_real_room !== 'boolean' || typeof score.is_flyer_or_screenshot !== 'boolean'
    || typeof isPropertyPhoto !== 'boolean'
    || !Number.isInteger(score.quality_score) || score.quality_score < 1 || score.quality_score > 5
    || typeof score.subject !== 'string') throw new Error('Invalid photo score')
  return {
    is_real_room: score.is_real_room as boolean,
    is_property_photo: isPropertyPhoto,
    is_flyer_or_screenshot: score.is_flyer_or_screenshot as boolean,
    quality_score: score.quality_score as number,
    subject: score.subject as string,
  }
}

export function classifyListingPhoto(score: Awaited<ReturnType<typeof scoreRoomPhoto>>) {
  if (score.is_flyer_or_screenshot || score.quality_score < 3) return null
  if (score.is_real_room) return 'room'
  return score.is_property_photo ? 'property' : null
}
