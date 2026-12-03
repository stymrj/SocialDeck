<div align="center">

<img src="icons/icon-128.png" width="92" height="92" alt="SocialDeck logo">

# SocialDeck

**A local-first workday instrument panel for Facebook, Instagram, and Threads — built as a clean Manifest V3 Chrome Extension.**

[![GitHub Stars](https://img.shields.io/github/stars/stymrj/SocialDeck?style=for-the-badge&color=004651)](https://github.com/stymrj/SocialDeck/stargazers)
[![GitHub Forks](https://img.shields.io/github/forks/stymrj/SocialDeck?style=for-the-badge&color=0B5D7A)](https://github.com/stymrj/SocialDeck/network/members)
[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-004651?style=for-the-badge&logo=googlechrome&logoColor=white)](#quick-start)
[![Local First](https://img.shields.io/badge/Privacy-100%25%20Local--First-156D43?style=for-the-badge)](#privacy--security)
[![Tests](https://img.shields.io/badge/Unit%20Tests-47%20Passing-E44B25?style=for-the-badge)](#development--testing)

[Features](#-features) • [Architecture](#-architecture) • [Quick Start](#-quick-start) • [Chrome Web Store](#-chrome-web-store-ready) • [Privacy](#-privacy--security)

</div>

---

## Why SocialDeck?

Most browser social managers force your account cookies, drafts, or browsing activity through remote SaaS servers. **SocialDeck runs 100% inside your browser** with zero backend servers, zero analytics, and zero third-party telemetry.

With a light, colourful interface (dark theme one click away), brand-coloured platform marks and a media grid with hover actions, SocialDeck turns Chrome into an organized local workspace for Facebook, Instagram, and Threads.

---

## ✨ Features

| Capability | What It Does | Where It Lives |
|---|---|---|
| **Open & Scan** | One click opens Facebook, Instagram or Threads (or switches to its open tab), waits for the page and scans it. Also accepts a pasted link or `@username`. Optional **Deep scan** scrolls the page to load more posts first. | Popup, Side Panel & Dashboard |
| **Today & Sessions** | Checks local browser login state across Facebook, Instagram, and Threads (masked IDs only), monitors open social tabs, and plots your 24-hour **Day Strip** activity log. | Full Workspace Dashboard |
| **On-Demand Page Inspector** | Collects visible images, video references/posters, and post links from an active social tab *only* when triggered, with slide-over detail sheets, direct downloads, and JSON/CSV export. | Dashboard & Side Panel |
| **Companion Side Panel** | Works side-by-side while browsing feeds with a compact Day Strip, instant page scanner, and quick draft scratchpad (`Alt+Shift+S`). | Chrome Side Panel |
| **Quick Hub Popup** | Instant toolbar overview showing platform session pills, active tab detection, and one-click launch into Side Panel or Dashboard. | Toolbar Popup |
| **Account Tools (Instagram)** | Bulk tools for your own account: unfollow, unfollow non-followers, follow back, remove / block / restrict followers, mute, close friends, delete posts, remove saved, unblock. Load a list, filter, protect accounts you never want touched, dry-run, then run at a paced speed with a stop button. Not yet verified against a signed-in account. | Dashboard Account Tools |
| **Account Tools (Threads)** | The same runner for Threads: unfollow, unfollow non-followers, follow back, mute / block / restrict, remove followers, delete posts, delete replies, remove reposts, unblock. Not yet verified against a signed-in account. | Dashboard Account Tools |
| **Account Tools (Facebook)** | Unfriend, unfollow friends, unfollow pages and people, leave groups, delete posts, remove likes, delete comments, remove tags. Facebook has no stable request API for these, so the tools open a separate Facebook window and click the same buttons you would; keep that window open and Facebook set to English. Not yet verified against a signed-in account. | Dashboard Account Tools |
| **Insights** | Follower tracker (saves a snapshot each time and lists who unfollowed you and who is new), ghost followers (liked none of your 12 latest posts) and inactive accounts (when each account you follow last posted) for Instagram; follower tracker for Threads. Not yet verified against a signed-in account. | Dashboard Account Tools |
| **Backup & downloads** | Export followers, following and posts together as CSV or JSON; download all photos, videos, reels and current stories of an Instagram profile, or your Threads post media, as one ZIP. A page scan of an Instagram or Threads video gives the complete MP4. | Dashboard Account Tools, scan |
| **Scheduled runs** | Work through a selection in small daily batches (up to 50 a day) in the background, with pause, resume and delete. Chrome must be open; Instagram and Threads only. | Dashboard Account Tools |
| **Facebook video download** | Scanning a Facebook video, reel or watch page finds the complete MP4 file (HD when Facebook offers it) instead of only the cover image. | Page Inspector, side panel |
| **Saved Library** | Local bookmark archive (`chrome.storage.local`) with notes, instant search, platform filters, and portable JSON backup/import. | Dashboard Library |
| **Post & Thread Composer** | Live tabular character & hashtag counters (`500` Threads / `2,200` Instagram / `63,206` Facebook), reusable templates, and automatic numbered **Threads Splitter** (`1/N`). | Dashboard & Side Panel |
| **Header & Stream Diagnostics** | 5 static `declarativeNetRequest` rules for Meta API headers & `Cross-Origin-Resource-Policy` previews, plus a pull-based chunked HTTP stream tester (`socialdeck:http-stream:v1`). | Background + Diagnostics |

---

## 🧭 Architecture

SocialDeck separates UI surfaces from privileged browser workers using strict ES modules, CSP-safe external scripts, and allowlist-enforced URL validation:

```mermaid
flowchart LR
    UI["Popup · Side Panel · Dashboard\n(100% Local Light UI)"] <-->|"chrome.runtime messages\n& http-stream port"| SW["MV3 Service Worker\n(message-router & http-stream)"]
    SW -->|"Presence & masked ID"| Cookies["chrome.cookies"]
    SW -->|"User-triggered scan"| Script["chrome.scripting\n(Read-only DOM snapshot)"]
    SW -->|"Saved items & drafts"| Store["chrome.storage.local"]
    DNR["declarativeNetRequest\n(rules/headers.json)"] -->|"Origin / Referer & CORP"| Meta["Facebook · Instagram · Threads\nfbcdn.net · cdninstagram.com"]
    SW -->|"Allowlisted HTTPS only"| Meta
```

<details>
<summary><strong>📁 Project Structure</strong> (click to expand)</summary>

```text
SocialDeck/
├── manifest.json                 # Manifest V3 config (scoped Meta/CDN permissions)
├── rules/headers.json            # 5 declarativeNetRequest rules for Meta & CDNs
├── background/
│   ├── service-worker.js         # Top-level MV3 listeners & lifecycle setup
│   ├── config.js                 # Storage keys, ports, and message constants
│   ├── message-router.js         # Internal message routing & allowlist checks
│   ├── http-stream.js            # Pull-based 64 KiB chunked HTTP stream handler
│   ├── session-service.js        # Local cookie presence check (masks IDs, hides secrets)
│   └── page-inspector.js         # On-demand read-only page snapshot collector
├── dashboard/                    # Full workspace UI (Day Strip, Inspector, Library, Composer)
├── sidepanel/                    # Persistent companion panel alongside feeds
├── popup/                        # Compact toolbar status & launcher
├── shared/                       # Light theme CSS tokens, Day Strip, Sheet, Toast, Utils
├── icons/                        # Generated 16 / 32 / 48 / 128 px PNG brand icons
├── scripts/
│   ├── generate-icons.py         # Deterministic PNG icon generator (Pillow)
│   ├── validate.py               # MV3, CSP, icon size, & footprint validator
│   └── package-cws.ps1           # Clean Chrome Web Store ZIP packager
├── tests/                        # Node.js built-in test runner suite (48 tests)
├── PRIVACY_POLICY.md             # Ready-to-host privacy policy template
└── CHROMEWEBSTORE.md             # Complete Chrome Web Store listing & permission guide
```

</details>

---

## 🚀 Quick Start

### 1. Load Unpacked in Chrome

```bash
git clone https://github.com/stymrj/SocialDeck.git
cd SocialDeck
```

1. Open `chrome://extensions` in Chrome.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the cloned `SocialDeck` folder.
4. Click the **SocialDeck** toolbar icon — or press **`Alt+Shift+S`** to open the Side Panel directly.

---

## 🧪 Development & Testing

Requires **Node.js 22+** (tested on Node 24) and **Python 3.10+ with Pillow** (for icon regeneration and validation).

```bash
# Run the unit test suite (http-stream, message-router, platform-utils)
npm test

# Validate Manifest V3, icon dimensions, CSP safety, and clean source checks
python scripts/validate.py
```

```powershell
# Build a clean Chrome Web Store ZIP in dist/ (excludes tests, scripts, docs, and _metadata)
powershell -ExecutionPolicy Bypass -File scripts/package-cws.ps1
```

---

## 🔒 Privacy & Security

- **Zero External Servers**: SocialDeck makes no calls to developer-owned backends, analytics providers, or remote CDNs.
- **Secret Tokens Stay Protected**: Session checks inspect only cookie presence and masked numeric IDs (`c_user` / `ds_user_id`). Session secrets (`xs`, `sessionid`) are never returned, stored, or displayed.
- **Strict Host Allowlisting**: All fetch, download, and stream inspection paths strictly enforce `https:` and verify exact domain/subdomain matches against `facebook.com`, `instagram.com`, `threads.com`, `fbcdn.net`, and `cdninstagram.com`.
- **On-Demand Scanning**: No background content scripts run passively on your tabs; DOM inspection executes only when you click **Scan Page** or **Scan Tab**.

See [PRIVACY_POLICY.md](PRIVACY_POLICY.md) for the full disclosure policy.

---

## 📦 Chrome Web Store Ready

Everything required to publish your own build is included:
- Store descriptions, single-purpose statement, and per-permission justifications in [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md)
- Ready-to-host [PRIVACY_POLICY.md](PRIVACY_POLICY.md)
- Automated clean ZIP builder ([scripts/package-cws.ps1](scripts/package-cws.ps1)) that strips development files and Chrome's unpacked `_metadata/` directory

---

<div align="center">

**If SocialDeck helps streamline your Chrome extension or social workflow, consider giving the repo a ⭐!**

[Report an Issue](https://github.com/stymrj/SocialDeck/issues) • [Request a Feature](https://github.com/stymrj/SocialDeck/issues)

</div>
