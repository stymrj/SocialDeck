# Chrome Web Store Listing — SocialDeck — Social Workspace

> Last Updated: 2026-12-02

## Store Listing

**Extension Name** [REQUIRED]
SocialDeck — Social Workspace

**Short Description** [REQUIRED]
Inspect social sessions, organize saved posts and media, and draft threads locally for Facebook, Instagram, and Threads.

**Detailed Description** [REQUIRED]
SocialDeck is a local-first browser workspace for organizing saved posts, collecting media references, checking active account sessions, and drafting posts across Facebook, Instagram, and Threads.

FEATURES
• Browser Session Overview — See at a glance whether your Facebook, Instagram, and Threads accounts are currently signed in, and jump directly to open tabs.
• Companion Side Panel — Keep your workspace open alongside any social feed to scan visible media or jot down quick drafts while browsing.
• On-Demand Page & Media Collector — Scan an open Facebook, Instagram, or Threads tab on demand to view visible images, video references, and post links, then save them or export as JSON/CSV.
• Saved Library — Bookmark posts and assets with notes, search and filter by platform, and back up or restore your library as JSON.
• Post & Thread Composer — Track character and hashtag counts for Facebook, Instagram, and Threads, save reusable templates, and split long copy into numbered Threads posts automatically.
• Local-First Privacy — All saved bookmarks, templates, drafts, and preferences remain on your device with no external servers or tracking.

HOW TO USE
1. Click the SocialDeck icon in your toolbar to check connected browser sessions.
2. Open the Side Panel to scan the current social page or write a quick draft alongside your feed.
3. Click Full Workspace to organize your Saved Library, split long threads, or export collections.

PRIVACY
SocialDeck does not run external servers, collect analytics, or transmit your browsing data. Secret login tokens are never displayed, exported, or sent off your device.

PERMISSIONS
• Cookies — Checks whether you are signed in to Facebook, Instagram, or Threads inside your browser.
• Site Access (Facebook, Instagram, Threads, and their media CDNs) — Lets you scan open social pages when requested and preview or download media reliably.
• Storage, Tabs, Downloads & Side Panel — Stores your library and drafts locally, detects open social tabs, saves selected media files, and displays the companion side panel.

SUPPORT
Need help or want to share feedback? Contact [YOUR_SUPPORT_EMAIL@example.com] or visit [YOUR_SUPPORT_URL].

Version 1.0.0 — Initial standalone release with Quick Hub popup, Companion Side Panel, Full Workspace dashboard, Library, and Thread Composer.

**Category** [REQUIRED]
Productivity

**Single Purpose** [REQUIRED]
Helps users inspect their active Facebook, Instagram, and Threads browser sessions, organize saved posts and media, and compose post drafts locally.

**Primary Language** [REQUIRED]
English

## Graphics & Assets

| Asset | Dimensions | Status | Filename |
|-------|-----------|--------|----------|
| Store Icon [REQUIRED] | 128×128 PNG | ✅ Ready | `icons/icon-128.png` |
| Screenshot 1 [REQUIRED] | 1280×800 or 640×400 | ⬜ Not created | Capture Dashboard Overview & Sessions |
| Screenshot 2 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | Capture Page & Media Inspector |
| Screenshot 3 [RECOMMENDED] | 1280×800 or 640×400 | ⬜ Not created | Capture Post & Thread Composer |
| Small Promo Tile [RECOMMENDED] | 440×280 | ⬜ Not created | Optional promotional graphic |

### Screenshot Notes
Load the unpacked extension in Chrome (`chrome://extensions`), open a social page alongside the Side Panel and open the Full Workspace dashboard, then capture 1280×800 screenshots showing real features in action.

## Permissions Justification

| Permission | Type | Justification |
|------------|------|---------------|
| `cookies` | permissions | Checks locally whether active session cookies (`c_user`/`xs`, `ds_user_id`/`sessionid`) exist on Facebook, Instagram, and Threads so the Overview panel can display connection status. Secret tokens (`xs`, `sessionid`) are never returned, stored, or transmitted. |
| `declarativeNetRequest` | permissions | Applies static rules in `rules/headers.json` to set `Cross-Origin-Resource-Policy: cross-origin` on `fbcdn.net` / `cdninstagram.com` media previews inside the extension dashboard and normalize `Origin`/`Referer` headers on Meta diagnostic checks. |
| `downloads` | permissions | Lets the user save selected images/videos from scanned Facebook, Instagram, or Threads tabs into `Downloads/socialdeck/` when they click Download. |
| `scripting` | permissions | Executes a read-only DOM snapshot collector (`extractPageSnapshot`) on demand only when the user clicks Scan Page / Scan Tab on an open Facebook, Instagram, or Threads tab. |
| `sidePanel` | permissions | Renders the companion side panel (`sidepanel/sidepanel.html`) so users can scan pages and draft posts alongside their browser tab. |
| `storage` | permissions | Persists the user's saved library bookmarks, caption drafts, templates, and recent scan history locally in `chrome.storage.local`. |
| `tabs` | permissions | Reads active and open Facebook, Instagram, and Threads tab URLs and titles from the popup, side panel, and dashboard (required because `activeTab` does not grant access from a side panel). |
| `https://*.facebook.com/*`, `https://*.instagram.com/*`, `https://*.threads.com/*`, `https://*.threads.net/*` | host_permissions | Required to read local session presence cookies, inject the on-demand page collector when triggered by the user, and run scoped header diagnostics. |
| `https://*.fbcdn.net/*`, `https://*.cdninstagram.com/*` | host_permissions | Required so media thumbnails preview inside the extension workspace and user-initiated downloads/stream diagnostics can access platform CDN assets. |

## Privacy & Data Use

### Data Collection

**Does the extension collect user data?** Yes (processed strictly locally on-device)

| Data Type | Collected? | Transmitted Off-Device? | Purpose | Shared with Third Parties? |
|-----------|-----------|------------------------|---------|---------------------------|
| Personally identifiable info | No | No | — | No |
| Health info | No | No | — | No |
| Financial info | No | No | — | No |
| Authentication info | Yes (local presence check + masked numeric ID only) | No | Displays Facebook/Instagram/Threads sign-in status locally | No |
| Personal communications | No | No | — | No |
| Location | No | No | — | No |
| Web history | No | No | — | No |
| User activity | No | No | — | No |
| Website content | Yes (on-demand user-triggered scan of open social tabs) | No | Collects visible posts/media for user's local Library & downloads | No |

### Data Use Certification
- [x] Data is NOT sold to third parties
- [x] Data is NOT used for purposes unrelated to the extension's core functionality
- [x] Data is NOT used for creditworthiness or lending purposes

## Privacy Policy

**Privacy Policy URL** [REQUIRED]
Host `PRIVACY_POLICY.md` at a live public HTTPS URL (e.g., GitHub Pages or your own domain) and enter that URL in the Chrome Developer Dashboard after replacing `[YOUR_SUPPORT_EMAIL@example.com]`.

## Distribution

**Visibility**: Public
**Regions**: All regions

## Developer Info

**Publisher Name** [REQUIRED]: `[YOUR_NAME_OR_STUDIO]`
**Contact Email** [REQUIRED]: `[YOUR_SUPPORT_EMAIL@example.com]`
**Support URL / Email** [RECOMMENDED]: `[YOUR_SUPPORT_URL]`
**Homepage URL** [RECOMMENDED]: `[YOUR_HOMEPAGE_URL]`

## Version History

| Version | Date | Changes | Status |
|---------|------|---------|--------|
| 1.0.0 | 2026-12-01 | Standalone SocialDeck Manifest V3 extension with Quick Hub popup, Companion Side Panel, Dashboard workspace, local Library, Thread Composer, and Diagnostics. | Draft |
