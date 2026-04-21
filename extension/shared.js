(function attachShared(root) {
  function parseUrl(value) {
    try {
      return new URL(value);
    } catch (_error) {
      return null;
    }
  }

  function isYoutubeHost(hostname) {
    return hostname === "youtube.com" || hostname === "www.youtube.com";
  }

  function getYoutubeVideoKind(url) {
    const parsed = parseUrl(url);

    if (!parsed || !isYoutubeHost(parsed.hostname)) {
      return null;
    }

    if (parsed.pathname === "/watch" && parsed.searchParams.has("v")) {
      return "video";
    }

    if (/^\/shorts\/[^/]+/.test(parsed.pathname)) {
      return "shorts";
    }

    return null;
  }

  function isPlayableYoutubeUrl(url) {
    return getYoutubeVideoKind(url) !== null;
  }

  function normalizeLanguage(language) {
    return String(language || "").toLowerCase().startsWith("ko") ? "ko" : "en";
  }

  function fallbackTitleForUrl(url, language) {
    const parsed = parseUrl(url);
    const kind = getYoutubeVideoKind(url);
    const locale = normalizeLanguage(language || "ko");
    const videoLabel = locale === "ko" ? "영상" : "Video";

    if (!parsed || !kind) {
      return `YouTube ${videoLabel}`;
    }

    if (kind === "shorts") {
      const id = parsed.pathname.split("/").filter(Boolean)[1];
      return `YouTube Shorts ${id}`;
    }

    return `YouTube ${videoLabel} ${parsed.searchParams.get("v")}`;
  }

  function buildQueueEntry(input) {
    const kind = getYoutubeVideoKind(input.url);

    if (!kind) {
      return null;
    }

    return {
      tabId: input.tabId,
      windowId: input.windowId,
      url: input.url,
      title: input.title && input.title.trim() ? input.title.trim() : fallbackTitleForUrl(input.url, input.language),
      kind
    };
  }

  const api = {
    getYoutubeVideoKind,
    isPlayableYoutubeUrl,
    fallbackTitleForUrl,
    buildQueueEntry
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }

  root.YoutubeAutoplayShared = api;
})(typeof globalThis !== "undefined" ? globalThis : window);
