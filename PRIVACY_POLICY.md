# Privacy Policy for SocialDeck — Social Workspace

Last updated: 2026-12-02

## Overview

SocialDeck ("the Extension") is a standalone, local-first browser workspace for organizing posts, media references, and caption drafts across Facebook, Instagram, and Threads. Your data stays on your device.

## What Data We Access and Collect

1. **Active Browser Session Indicators (`cookies`)**: When you open the Extension or view the Today & Sessions page, SocialDeck checks whether session cookies exist on `facebook.com`, `instagram.com`, and `threads.com` and reads only your numeric account identifier (`c_user` or `ds_user_id`, displayed in masked form) to show whether you are signed in. Secret session tokens (`xs`, `sessionid`) are never displayed, stored, exported, or transmitted off-device. When you run an Account Tool, the Extension sends the request you confirmed directly to `instagram.com` or `threads.com` using your existing browser session, and reads the `csrftoken` cookie only to fill the request header the site requires; it is not stored or shown.
2. **Page Content Snapshots (`tabs` and `scripting`)**: Only when you explicitly click **Scan Page** or **Scan Tab** on an open Facebook, Instagram, or Threads tab, SocialDeck reads visible page titles, post links, image URLs, and video references from that tab so you can save or download them.
3. **User-Created Content (`storage`)**: Bookmarks, notes, caption drafts, and reusable templates you create are stored locally in your browser.

## How Data Is Stored

All extension data is stored exclusively on your device using `chrome.storage.local`. SocialDeck does not use `chrome.storage.sync`, external databases, or remote servers.

## How Data Is Used

- Session checks show which social platforms are currently signed in inside your browser.
- On-demand page scans populate the Page & Media Inspector so you can save items to your local Library or download media directly from the platform CDN.
- Drafts and templates power the Post & Thread Composer and automatic thread splitter.

## Third-Party Services and Network Requests

SocialDeck operates no developer backend, analytics, telemetry, or advertising services. Network requests are made strictly to Facebook, Instagram, Threads, `fbcdn.net`, or `cdninstagram.com` when you explicitly trigger a media download or run the Diagnostics Inspector.

## Data Sharing

SocialDeck does not sell, rent, share, or transmit your personal data, browsing activity, or saved items to any third party.

## Data Retention and Deletion

Data remains locally in your browser until you delete individual items, click **Clear All Local Data** in **Diagnostics & Settings**, or uninstall the Extension.

## Changes to This Policy

If the Extension's data practices change in a future release, this Privacy Policy and the Chrome Web Store listing disclosures will be updated before publishing the update.

## Contact

For privacy questions or support, contact: `[YOUR_SUPPORT_EMAIL@example.com]`
