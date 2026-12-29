# GharJanaHai design

- All new pages, modals, and screens **must** use solid white (`#ffffff`) as the default background. Ivory (`#fffcf7` and `#faf7f2`) is prohibited for these default backgrounds.
- My Hunt uses white cards and dialogs, slate borders, and light slate insets for cost summaries. Form controls use a stronger slate border for visibility.
- Error states use the approved [error-screen prototypes](prototypes/error-screens/index.html), the House font, and the home rail for full pages. Full-page errors use a white ground. Panel and inline errors use warm surfaces, with a red tint for form alerts.
- Explore uses a shared desktop rail of `min(92%, 1380px)` and 28px mobile gutters across navigation, filters, results, and loading states.

| Shared component | File | Variants |
|---|---|---|
| ErrorState | `src/components/ui/ErrorState.tsx` | Page, panel, inline · missing, crash, load, access, inline |
| RatingStar | `src/components/ui/RatingStar.tsx` | Filled and muted stars for the testimonial picker and cards |
| DevFeatureHome | `src/discover/DevFeatureHome.tsx` | Compact Explore control and labeled Listing Detail control |
| PostReviewCard | `src/curation/PostReview.tsx` | Shared room and buddy review card using curator panels, chips, and buttons |

- Testimonial submissions use a native dialog with a dimmed, blurred backdrop. Homepage quotes use white cards with right-aligned attribution, the Featured Homes carousel, and the Find a flatmate divider. Developer sample quotes carry a preview badge.
