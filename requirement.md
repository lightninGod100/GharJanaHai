# GharJanaHai Requirements

**Status:** Approved — Pune MVP

## 1. Overview

GharJanaHai helps people decide where to live based on their commute, household preferences and actual move-in costs. Hunters can compare a room found on the public map with a lead from WhatsApp or a street board in the same private shortlist.

Public listings launch in **Pune first**, with initial curation around Kharadi and Hinjewadi. The other targeted listing cities are Delhi, Gurgaon, Mumbai, Bangalore, Chennai and Hyderabad. Their rollout order is open. Private tracking works in any city from day one.

The primary users are hunters seeking a flat, room or PG, tenants filling a spare room, and curators keeping public leads current. Landlords and PG operators can join a waitlist.

## 2. Out of scope for v1

Public supply outside Pune, public solo-hunter profiles, compatibility percentages, in-app chat, landlord dashboards, KYC, paid contact access and monetization. Street View harvesting is outside the supply strategy.

Supply comes from direct submissions, open data and authorized human intake. Automated pulls are limited to public feeds and APIs and to structured search pages fetched slowly. Fetches pause automatically at CAPTCHAs, bot walls or login walls. Intake from private Facebook groups, WhatsApp chats and member-only Telegram channels must be initiated by a person, and publication requires a verified way to contact the poster.

## 3. Feature list

| ID | Feature | Stage | Outcome |
|---|---|---|---|
| F-001 | Public discovery | MVP | Browse a synchronized map and list anonymously. |
| F-002 | Office commute and neighborhood | MVP | Compare motorbike and car estimates and see nearby amenities. |
| F-003 | Filters and costs | MVP | Screen for deal-breakers and compare monthly and upfront costs. |
| F-004 | Import and private tracker | MVP | Capture external leads, compare them and track visits. |
| F-005 | Tenant posting and safe contact | MVP | Publish a spare room and accept contact requests. |
| F-006 | Public supply and moderation | MVP | Maintain fresh, attributable, contactable public leads. |
| F-007 | Owner waitlist | MVP | Collect interest from direct property suppliers. |
| F-008 | Solo hunter Team-Up | v2 | Extend F-005 with opt-in seeker profiles and mutual matching. |
| F-009 | Expanded discovery | v2 | Extend F-001–003 with additional cities, two-office search and richer commute and area filters. |
| F-010 | Expanded supply and services | Post-MVP | Explore partnerships, owner tools and optional paid services. |

## 4. Project-wide requirements

- NFR-001. Public discovery, filters and commute context are accessible before signup. Saving, connecting or posting triggers card-based path selection and sign-in, preserving the intended action.
- NFR-002. Only the owner can read their private leads, source images, notes and statuses. Test direct record and image access with a second account.
- NFR-003. Resize and compress photos and screenshots on the client before upload and vision processing. Target a 1,200 px longest edge and roughly 150–250 KB in WebP or JPEG while preserving legible digits.
- NFR-004. Map browsing uses cached commute estimates. Panning, filtering and opening cards incur no per-search live traffic request.
- NFR-005. If basemap tiles fail to load, visitors can still browse listing cards and apply filters.

## 5. MVP details

### F-001 Public discovery

- F-001-FR1. Offer All, Flatmates / Rooms, Full Flats and PGs in a desktop map-and-cards view and a mobile map with a results sheet.
- F-001-FR2. Keep price pins, clusters and cards in sync as the visible area or filters change.
- F-001-FR3. Label each pin Exact Society or Approx. Area according to its source.

### F-002 Office commute and neighborhood

- F-002-FR1. Let the hunter choose one Pune office preset or place a custom office pin. Presets cover Hinjewadi phases 1–3, EON IT Park, WTC Kharadi, Magarpatta Cybercity, Commerzone, Baner/Balewadi and SP Infocity.
- F-002-FR2. Show separate locality-to-office baselines for motorized two-wheelers and cars on covered routes. Identify locality-level estimates. Show distance when a custom route lacks coverage.
- F-002-FR3. Display a peak estimate only with supporting data for that route, mode and time band. Otherwise label peak coverage unavailable.
- F-002-FR4. Nearby markets/supermarkets, pharmacies, clubs/pubs, cafés, gyms and metro/transit are display-only in v1. Show them where known and label straight-line station distances.

### F-003 Filters and costs

- F-003-FR1. Filter by rent, listing type, BHK or PG sharing, gender preference, furnishing and move-in date. Hide brokers by default and provide a show-brokers toggle.
- F-003-FR2. Capture and filter vegetarian-only households, no smoking, no alcohol, peaceful/balanced/social house vibe and attached washroom. Keep unspecified values unknown. A required filter returns confirmed matches only.
- F-003-FR3. Show rent basis (bed, room or whole flat), maintenance, deposit, one-time setup and brokerage separately. Compare recurring monthly cost and cash due at signing, counting only charges due then. Label incomplete totals.

### F-004 Import and private tracker

- F-004-FR1. Save a public listing or import pasted text, a social screenshot or a camera photo of a To-Let board.
- F-004-FR2. Present extracted details and a proposed location for review. Accept corrections, manual entry and manual pin placement. If extraction fails or the user reaches the daily AI import cap, preserve the draft and open it for manual entry. Request device-location permission separately for board photos.
- F-004-FR3. Save imports privately. Allow private notes, visit dates and side-by-side cost comparison.
- F-004-FR4. Support Shortlisted, Contacted, Visit Scheduled, Visited, Finalized and Rejected. Retain personal notes when a public vacancy is taken or expires.

### F-005 Tenant posting and safe contact

- F-005-FR1. The “I have a room” path accepts pasted FB/WhatsApp text, prefills rent, deposit, setup cost and pin, and lets the tenant review before publishing a zero-brokerage room. Target roughly 20 seconds for a straightforward post.
- F-005-FR2. Allow one active contact request per signed-in seeker per listing. The tenant can accept or decline. Only acceptance unlocks the chosen WhatsApp, Telegram, LinkedIn or Instagram handle for that seeker.

### F-006 Public supply and moderation

- F-006-FR1. Seed Pune PG/hostel locations from open map data. Keep a property's existence separate from a confirmed vacancy or monthly PG offer. Label unconfirmed availability.
- F-006-FR2. Provide curator intake for manually selected text and screenshots. Preserve source and original posting date where known, suggest duplicates and flag broker/scam signals for review.
- F-006-FR3. Require explicit opt-in before sharing a private import. Publish only approved fields after screening. Keep private images, notes and status private.
- F-006-FR4. Require a usable link to the specific source post with a contact path, or curator-confirmed permission from the original poster to share a specific contact method. Label group-access requirements. Hold unresolved submissions privately and hide published leads that lose their only contact path.
- F-006-FR5. Distinguish posted, bumped and last-confirmed dates. Expire stale vacancies after roughly 10–14 days and provide Claim, Mark taken and Remove actions.

### F-007 Owner waitlist

- F-007-FR1. Show a top-nav Coming Soon entry for landlords and PG owners. Collect city, property type (Flat or PG), and phone or email.

## 6. Later features

- **F-008.** Support solo hunters teaming up for a 2/3BHK, with opt-in profiles, office/budget/move-in overlap, lifestyle match ranking and mutual contact acceptance.
- **F-009.** Expand public supply city by city. Introduce two-hub corridors, 15/30-minute zones, on-demand live traffic, Area view, metro search and richer filters as coverage grows.
- **F-010.** Explore official community integrations, owner verification, featured listings, rental agreements, zero-deposit bonds, optional alerts and relocation partners. Keep core discovery, commute and tracking free and low-friction.

## 7. Release check and open decisions

From an anonymous session, choose EON IT Park, find a non-smoking room with an attached washroom, inspect its two-wheeler and car estimates, then sign in to save it. Import a WhatsApp lead, correct an ambiguous charge, and compare both. Verify the second account cannot retrieve the import and the contactability gate holds before publication.

Open decisions for the implementation spec include the exact vacancy expiry interval, raw-image retention period and the evidence needed to label a commute estimate as peak traffic. Validate the pilot's actual extraction cost and legibility using real, permissioned examples.
