# GharJanaHai learnings

- **Treat LLM output as untrusted.** Normalize known formatting at the boundary, validate structured fields, and preserve uncertainty when the source is ambiguous. Use representative real posts to catch failures that synthetic fixtures miss.
- **Match the model to structured extraction.** In the live comparison, `gpt-4.1-mini` returned usable JSON within budget. A reasoning model exhausted the output budget before returning JSON. Measure completeness and cost on real inputs before switching models.
- **Verify the deployed runtime.** Hosted permissions, browser bundles, cache behavior, and migration order can differ from local or mocked behavior. Exercise the actual deployed paths and verify migrations from an empty database.
- **Scope client state to the viewer and record.** Reset sensitive contact state when either changes. Validate before navigation and carry intended feedback across remounts.
- **Keep ingestion private, contactable, and legible.** Protect original source material, require a usable contact path before publishing, and check that compression preserves rent and phone digits.
- **Encode local domain semantics explicitly.** In Pune, “bike” means a motorized two-wheeler, K means thousands, and L means lakhs. Preserve room versus flat pricing and distinguish an existing tenant offering a spot from a seeker looking for a home.
- **Match portal evidence by listing ID.** A project page can replace a rental URL, and a partial search can omit a valid rental. Require the exact listing ID for photos and treat search absence or access errors as inconclusive for availability.
