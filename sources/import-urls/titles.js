// Looks up page titles for bookmarks. Needs the optional "<all_urls>" permission.

const TIMEOUT_MS = 10000;
const MAX_BYTES = 2 * 1024 * 1024;
const PARALLEL = 4;

// YouTube may answer with a cookie consent page, its oEmbed endpoint does not
const isYouTube = (url) =>
  /(^|\.)youtube\.com$|^youtu\.be$/.test(new URL(url).hostname);

const request = (url, signal) => fetch(url, { credentials: "omit", signal });

function decoderFor(contentType, firstChunk) {
  const head = new TextDecoder("latin1").decode(firstChunk);
  const charset =
    /charset=["']?([\w-]+)/i.exec(contentType) ||
    /<meta[^>]+charset=["']?([\w-]+)/i.exec(head);
  try {
    return new TextDecoder(charset ? charset[1] : "utf-8");
  } catch (e) {
    return new TextDecoder();
  }
}

// reads only as much of the page as needed to find the title
async function readTitle(response) {
  const contentType = response.headers.get("content-type") || "";
  if (!response.ok || !/html/i.test(contentType) || !response.body) return "";

  const reader = response.body.getReader();
  let decoder;
  let html = "";
  let bytes = 0;
  let title = "";
  while (!title && bytes < MAX_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    decoder = decoder || decoderFor(contentType, value);
    bytes += value.length;
    html += decoder.decode(value, { stream: true });
    if (/<\/title>/i.test(html)) {
      title = new DOMParser().parseFromString(html, "text/html").title;
    }
  }
  reader.cancel().catch(() => {});
  return title.trim();
}

// returns "" if no title could be determined
async function fetchTitle(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    if (!/^https?:/i.test(url)) return "";
    if (isYouTube(url)) {
      const res = await request(
        "https://www.youtube.com/oembed?format=json&url=" +
          encodeURIComponent(url),
        controller.signal,
      );
      if (res.ok) return (await res.json()).title || "";
    }
    return await readTitle(await request(url, controller.signal));
  } catch (e) {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

// resolves to an array of titles in the order of the urls
async function fetchTitles(urls, onProgress) {
  const titles = new Array(urls.length).fill("");
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < urls.length) {
      const i = next++;
      titles[i] = await fetchTitle(urls[i]);
      onProgress(++done, urls.length);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  return titles;
}

export { fetchTitles };
