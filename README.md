<p align="center">
  <img src="icons/icon-128.png" width="72" alt="Listing Photo Saver icon">
</p>

<h1 align="center">Listing Photo Saver</h1>

<p align="center">
  Save every photo from an eBay listing as one ZIP file, in one click.<br>
  No account, no server, no tracking. Everything happens in your browser.
</p>

<p align="center">
  <img src="docs/popup.png" width="320" alt="Listing Photo Saver popup showing 12 listing photos ready to download for an HP ENVY x360 laptop listing">
</p>

---

## Features

- **One click, one ZIP.** Every gallery photo on the listing, numbered in order (`image-01.jpg`, `image-02.jpg`, …). The ZIP is named `ebay-images-<item-id>` by default, and you can rename it right in the popup.
- **Fast.** Images download in parallel, and after first use the popup starts fetching as soon as it opens, so the ZIP is usually ready before you click.
- **Private by design.** Runs entirely on your device. It sends nothing to any server and makes image requests without cookies.
- **Least privilege.** It reads only the tab you're on, and only when you open the popup. Download and image access are requested at the moment you first need them.
- **No dependencies.** Plain JavaScript, with a ZIP encoder written from scratch. Nothing to build or bundle.
- **Works across eBay.** Supports item and bid-history pages on 20+ regional eBay sites (`.com`, `.ca`, `.co.uk`, `.de`, `.com.au`, …).

## Install

Listing Photo Saver isn't on the Chrome Web Store yet. To load it from source:

1. Clone or download this repository.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the project folder.
4. Pin **Listing Photo Saver** from the puzzle-piece menu so it's always one click away.

## Usage

1. Open any eBay item page and let the photos load.
2. Click the Listing Photo Saver icon. It shows how many photos it found.
3. Rename the ZIP if you like, then click **Download images** (or press Enter).
4. The first time, Chrome asks to allow downloads and access to eBay's image server (`i.ebayimg.com`). Approve once and you won't be asked again.

The ZIP lands in your Downloads folder.

## How it works

| Step | What happens |
|---|---|
| **Detect** | When the popup opens, a script injected into the active tab checks that it's an eBay listing, then collects the loaded gallery images from `i.ebayimg.com`. The same photo at different sizes is counted once. |
| **Fetch** | Images download with up to 8 requests in flight (eBay's image CDN serves HTTP/2, so they share one connection). Each image's CRC-32 checksum is computed as soon as it arrives, while the rest are still downloading. |
| **Prefetch** | If you've already granted access, fetching starts when the popup opens rather than when you click. |
| **Package** | A small, dependency-free ZIP writer stores the files uncompressed (JPEGs don't shrink further) and hands the archive to Chrome's downloads API. |

### Performance

| | Before | After |
|---|---|---|
| CRC-32 checksum, 12 × 350 KB images | 103 ms | **10 ms** (lookup table, measured) |
| Click to save, first use* | ~550 ms | **~300 ms** |
| Click to save, prefetched* | ~550 ms | **~20–30 ms** |

<sub>*Estimated for a 12-photo listing at ~150 ms per image request. Real timings depend on your connection.</sub>

## Permissions

| Permission | Why |
|---|---|
| `activeTab` | Temporary access to the current tab, only after you click the extension. |
| `scripting` | Run the listing check on that tab. |
| `downloads` *(optional)* | Save the finished ZIP. Requested on first download. |
| `https://i.ebayimg.com/*` *(optional)* | Fetch the image files to put in the ZIP. Requested on first download. |

## Privacy

Listing Photo Saver has no analytics, ads, remote code or backend. Listing details and image bytes stay in the popup's memory and are discarded when it closes. See [PRIVACY.md](PRIVACY.md) for the full policy.

## Project structure

```
manifest.json      Extension manifest (MV3)
popup.html/.css    Popup UI
popup.js           Listing detection, parallel fetch, ZIP encoder
icons/             Toolbar and store icons
docs/              README screenshot
```

## Limitations

- Only photos that have loaded on the page are included. If some are missing, scroll through the gallery first and reopen the popup.
- A bid-history page that has no gallery photos asks you to open the item page instead.
