const statusNode = document.getElementById("status");
const resultNode = document.getElementById("result");
const hintNode = document.getElementById("hint");
const detailNode = document.getElementById("detail");
const nameField = document.getElementById("name-field");
const nameInput = document.getElementById("zip-name");
const downloadButton = document.getElementById("download");

const IMAGE_ACCESS = { permissions: ["downloads"], origins: ["https://i.ebayimg.com/*"] };
// i.ebayimg.com serves over HTTP/2, so requests multiplex on one connection;
// 8 in flight covers a typical gallery in a single round trip.
const CONCURRENCY = 8;

let listing = null;
let prefetch = null;
let onProgress = null;

function setStatus(message, kind = "loading", hint = "") {
  statusNode.textContent = message;
  hintNode.textContent = hint;
  resultNode.className = `result ${kind}`;
}

function inspectCurrentListing() {
  const host = location.hostname.toLowerCase();
  const ebayHost = /(^|\.)ebay\.(?:com|ca|co\.uk|com\.au|de|fr|it|es|nl|be|at|ch|ie|pl|com\.sg|com\.my|com\.hk|ph|com\.mx|com\.br|com\.ar|cl|com\.tw|co\.kr|co\.za|in)$/.test(host);
  const path = location.pathname;
  const itemPath = path.match(/\/itm\/(?:[^/]+\/)?(\d{9,})/i);
  const bidPath = path.match(/\/bfl\/viewbids\/(\d{9,})/i);
  const itemQuery = new URL(location.href).searchParams.get("item");
  const itemId = itemPath?.[1] || bidPath?.[1] || (itemQuery && /^\d{9,}$/.test(itemQuery) ? itemQuery : null);

  if (!ebayHost || !itemId || (!itemPath && !bidPath)) {
    return { valid: false, reason: "Open an eBay item or its bid history page to use this extension." };
  }

  const gallerySelectors = [
    ".ux-image-carousel-item img",
    ".ux-image-filmstrip img",
    "#mainImgHldr img",
    "#icImg",
    "img[id*='mainImg']"
  ];
  let galleryImages = gallerySelectors.flatMap(selector => Array.from(document.querySelectorAll(selector)));
  galleryImages = Array.from(new Set(galleryImages));

  const found = [];
  const seen = new Set();
  function collect(images) {
    for (const img of images) {
      if (!img.complete || img.naturalWidth < 32) continue;
      const value = img.currentSrc || img.src;
      try {
        const url = new URL(value, location.href);
        if (url.protocol !== "https:" || url.hostname !== "i.ebayimg.com") continue;
        if (!/\/images\/g\//.test(url.pathname)) continue;
        url.hash = "";
        const key = url.href.replace(/\/s-l\d+(?=\.[a-z0-9]+$)/i, "");
        if (seen.has(key)) continue;
        seen.add(key);
        found.push(url.href);
      } catch {
        // Ignore malformed or non-image URLs.
      }
    }
  }
  collect(galleryImages);

  // Some eBay layouts do not expose a stable gallery selector. If their
  // gallery nodes yielded no loaded photos, use loaded eBay-hosted photos.
  if (!found.length) {
    const fallbackImages = Array.from(document.images).filter(img => {
      try {
        const url = new URL(img.currentSrc || img.src);
        return url.hostname === "i.ebayimg.com" && /\/images\/g\//.test(url.pathname);
      } catch {
        return false;
      }
    });
    collect(fallbackImages);
  }

  const title = document.querySelector("h1")?.textContent?.trim()
    || document.querySelector("meta[property='og:title']")?.content?.trim()
    || `eBay item ${itemId}`;
  return { valid: true, itemId, title, images: found };
}

async function initialize() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id || !/^https?:/.test(tab.url || "")) {
      setStatus("Open an eBay item page first.", "error");
      return;
    }
    const [result] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: inspectCurrentListing
    });
    listing = result?.result;
    if (!listing?.valid) {
      setStatus(listing?.reason || "This page could not be checked.", "error");
      return;
    }
    if (!listing.images.length) {
      setStatus("This page is an eBay item page, but no loaded listing photos were found.", "error");
      detailNode.textContent = "Open the listing page and let its photos load, then try again.";
      return;
    }
    setStatus(`${listing.images.length} listing photo${listing.images.length === 1 ? "" : "s"} ready`, "success",
      "Click below to save this eBay listing’s photos.");
    detailNode.textContent = listing.title;
    nameInput.value = defaultZipName();
    nameField.hidden = false;

    // After the first download Chrome remembers the optional permissions, so
    // start fetching now: by the time the button is clicked the bytes (and
    // their checksums) are usually already in memory.
    if (await chrome.permissions.contains(IMAGE_ACCESS)) prefetch = fetchAll(listing.images);
    downloadButton.disabled = false;
  } catch (error) {
    setStatus("Could not read this tab. Refresh the eBay page and try again.", "error");
  }
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function put16(view, offset, value) { view.setUint16(offset, value, true); }
function put32(view, offset, value) { view.setUint32(offset, value >>> 0, true); }

function makeZip(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = file.bytes;
    const crc = file.crc;
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    put32(lv, 0, 0x04034b50); put16(lv, 4, 20); put16(lv, 6, 0x0800);
    put16(lv, 8, 0); put16(lv, 10, 0); put16(lv, 12, 33);
    put32(lv, 14, crc); put32(lv, 18, data.length); put32(lv, 22, data.length);
    put16(lv, 26, name.length); put16(lv, 28, 0);
    local.set(name, 30);
    localParts.push(local, data);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    put32(cv, 0, 0x02014b50); put16(cv, 4, 20); put16(cv, 6, 20);
    put16(cv, 8, 0x0800); put16(cv, 10, 0); put16(cv, 12, 0); put16(cv, 14, 33);
    put32(cv, 16, crc); put32(cv, 20, data.length); put32(cv, 24, data.length);
    put16(cv, 28, name.length); put16(cv, 30, 0); put16(cv, 32, 0);
    put16(cv, 34, 0); put16(cv, 36, 0); put32(cv, 38, 0); put32(cv, 42, offset);
    central.set(name, 46);
    centralParts.push(central);
    offset += local.length + data.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  put32(ev, 0, 0x06054b50); put16(ev, 4, 0); put16(ev, 6, 0);
  put16(ev, 8, files.length); put16(ev, 10, files.length);
  put32(ev, 12, centralSize); put32(ev, 16, offset); put16(ev, 20, 0);
  return new Blob([...localParts, ...centralParts, end], { type: "application/zip" });
}

function extensionFor(type) {
  const subtype = (type || "").split("/")[1]?.split(";")[0]?.toLowerCase();
  if (subtype === "jpeg" || subtype === "pjpeg") return "jpg";
  if (["png", "webp", "gif", "avif", "bmp", "tiff"].includes(subtype)) return subtype;
  return "jpg";
}

async function loadImage(url) {
  const response = await fetch(url, { credentials: "omit", cache: "force-cache", redirect: "error" });
  if (!response.ok) throw new Error(`Image request failed (${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length) throw new Error("The image was empty");
  return { bytes, extension: extensionFor(response.headers.get("content-type")) };
}

// Fetches every image with bounded concurrency. Each checksum is computed as
// soon as its image arrives, overlapping CPU work with the remaining network
// requests. Never rejects: failed indexes are reported instead.
function fetchAll(urls) {
  const files = new Array(urls.length);
  const failures = [];
  let next = 0;
  let done = 0;
  async function worker() {
    while (next < urls.length) {
      const index = next++;
      try {
        const image = await loadImage(urls[index]);
        files[index] = {
          name: `image-${String(index + 1).padStart(2, "0")}.${image.extension}`,
          bytes: image.bytes,
          crc: crc32(image.bytes)
        };
      } catch {
        failures.push(index);
      }
      done++;
      onProgress?.(done, urls.length);
    }
  }
  const workers = Array.from({ length: Math.min(CONCURRENCY, urls.length) }, worker);
  return Promise.all(workers).then(() => ({ files: files.filter(Boolean), failures }));
}

function defaultZipName() {
  return `ebay-images-${listing.itemId}`;
}

// Strips characters Windows, macOS and Chrome's downloads API reject, and
// falls back to the default name when nothing usable is left.
function zipFilename() {
  const cleaned = nameInput.value
    .replace(/\.zip$/i, "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .slice(0, 120);
  return `${cleaned || defaultZipName()}.zip`;
}

async function downloadZip() {
  downloadButton.disabled = true;
  detailNode.textContent = "Preparing a ZIP on this device…";
  setStatus(`Preparing ${listing.images.length} image${listing.images.length === 1 ? "" : "s"}…`);

  try {
    const granted = await chrome.permissions.request(IMAGE_ACCESS);
    if (!granted) throw new Error("Allow the requested download and image access to continue.");

    onProgress = (done, total) => setStatus(`Loading image ${done} of ${total}…`, "loading");
    let result = await (prefetch || fetchAll(listing.images));
    // A prefetch that hit a transient error gets one fresh attempt.
    if (prefetch && result.failures.length) result = await fetchAll(listing.images);
    prefetch = null;
    const { files: validFiles, failures } = result;
    if (!validFiles.length) throw new Error("No images could be downloaded. Refresh the listing and try again.");

    const zip = makeZip(validFiles);
    const objectUrl = URL.createObjectURL(zip);
    const downloadId = await chrome.downloads.download({
      url: objectUrl,
      filename: zipFilename(),
      saveAs: false
    });
    const cleanup = () => URL.revokeObjectURL(objectUrl);
    const listener = delta => {
      if (delta.id === downloadId && ["complete", "interrupted"].includes(delta.state?.current)) {
        chrome.downloads.onChanged.removeListener(listener);
        cleanup();
      }
    };
    chrome.downloads.onChanged.addListener(listener);
    setTimeout(cleanup, 5 * 60 * 1000);

    setStatus(failures.length
      ? `ZIP download started with ${validFiles.length} of ${listing.images.length} images.`
      : `ZIP download started with ${validFiles.length} images.`, failures.length ? "error" : "success");
    detailNode.textContent = failures.length ? "Some images could not be fetched." : "Saving to your Downloads folder.";
  } catch (error) {
    setStatus(error?.message || "The ZIP could not be created.", "error");
    detailNode.textContent = "No account is needed. You can try again after allowing access.";
  } finally {
    onProgress = null;
    downloadButton.disabled = false;
  }
}

downloadButton.addEventListener("click", downloadZip);
nameInput.addEventListener("keydown", event => {
  if (event.key === "Enter" && !downloadButton.disabled) downloadZip();
});
initialize();
