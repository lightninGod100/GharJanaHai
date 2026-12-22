# GharJanaHai Capture

1. Open `chrome://extensions`, enable **Developer mode**, select **Load unpacked**, and choose `tools/fb-capture-extension`. Reload any open source tabs after upgrading.
2. Open **Options** from the extension icon. Save `https://cbrdkbgfgrricmimeaed.supabase.co/functions/v1/chrome-push` and the ingest secret. **Download JSON** also works without settings.
3. Open a Facebook group, one of the Pune subreddits (`r/PuneFlat_Flatmates` or `r/PuneClassifieds`), or a channel in the web client. Click the extension icon and select **Start**, choose **Pune** or **Bengaluru**, then scroll through posts. Reddit capture supports only the Pune subreddits. Select **Pause** to stop and **Send to GJH** to submit. The bar shows how many items went live, entered the curator queue, or matched a duplicate.

If the page title, group or channel heading, or URL indicates a different city, the capture pill waits for you to switch cities, continue with your selection, or cancel. Matching, mixed, or missing city hints let capture start immediately. The server also checks each post's text and localities in both cities before it can enter the curator queue or publish.

Only send posts you are allowed to share. Capture uses visible page content, so text, links, dates and photos depend on what the site exposes. Missing dates stay unconfirmed. Captured photo URLs are included in downloads and submissions. The existing ingestion pipeline handles photo enrichment separately.

Captures persist in this browser. **Clear** resets the buffer and sent history for the current platform. If a send reports errors, retry the retained batch. Server-side deduplication skips items already processed.
