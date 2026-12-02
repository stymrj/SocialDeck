# SocialDeck

Standalone Manifest V3 Chrome extension workspace for managing Facebook, Instagram, and Threads sessions, inspecting page media, organizing a local saved library, and drafting posts with automatic numbered Threads splitting.

## Features

- **Today & Sessions**: Check active browser login state across Facebook, Instagram, and Threads, monitor open social tabs, and view your 24-hour local **Day Strip** activity timeline.
- **Companion Side Panel & Quick Hub Popup**: Inspect active tabs, collect visible images, videos, and post links on demand, or compose quick drafts without leaving your tab.
- **Saved Library**: Bookmark posts and media locally (`chrome.storage.local`) with search, platform filters, slide-over detail sheets, and JSON export/import.
- **Post & Thread Composer**: Track platform character limits and hashtags, load reusable templates, and split long copy into numbered Threads posts (`1/N`).
- **Diagnostics & Header Rules**: Inspect allowed Meta/CDN response headers, run pull-based chunked HTTP stream checks (`socialdeck:http-stream:v1`), and manage local backups.

## Local Development

1. Open `chrome://extensions` in Chrome and enable **Developer mode**.
2. Click **Load unpacked** and select this repository folder.
3. Run unit tests and validation checks:

```bash
npm test
python scripts/validate.py
```

4. Build a clean Chrome Web Store submission ZIP (excludes dev files, tests, docs, and `_metadata/`):

```powershell
powershell -ExecutionPolicy Bypass -File scripts/package-cws.ps1
```

## Privacy

All bookmarks, drafts, templates, and session checks stay strictly on your device. See [PRIVACY_POLICY.md](PRIVACY_POLICY.md) and [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md) for Chrome Web Store listing and permissions details.
