(function attachContentScript() {
  const shared = globalThis.YoutubeAutoplayShared;
  let activeEndedHandler = null;

  function getVideoElement() {
    const videos = Array.from(document.querySelectorAll("video"));
    return videos.find((video) => video.readyState > 0) || videos[0] || null;
  }

  function readTitle() {
    const selectors = [
      "h1.ytd-watch-metadata",
      "h1.title",
      "yt-formatted-string.ytd-watch-metadata",
      "title"
    ];

    for (const selector of selectors) {
      const element = document.querySelector(selector);
      const text = element && element.textContent && element.textContent.trim();

      if (text) {
        return text.replace(/\s+-\s+YouTube$/, "");
      }
    }

    return shared.fallbackTitleForUrl(location.href);
  }

  function inspectPage() {
    const kind = shared.getYoutubeVideoKind(location.href);
    const video = getVideoElement();

    if (!kind) {
      return { playable: false, reason: "not-playable-url" };
    }

    if (!video) {
      return { playable: false, reason: "video-not-found" };
    }

    return {
      playable: true,
      url: location.href,
      title: readTitle(),
      kind,
      ended: Boolean(video.ended)
    };
  }

  async function playCurrentVideo() {
    const page = inspectPage();

    if (!page.playable) {
      return { ok: false, reason: page.reason };
    }

    const video = getVideoElement();

    if (!video) {
      return { ok: false, reason: "video-not-found" };
    }

    if (activeEndedHandler) {
      video.removeEventListener("ended", activeEndedHandler);
    }

    if (video.ended) {
      chrome.runtime.sendMessage({ type: "youtube-autoplay:ended", url: location.href });
      return { ok: true, ended: true };
    }

    activeEndedHandler = () => {
      chrome.runtime.sendMessage({ type: "youtube-autoplay:ended", url: location.href });
    };
    video.addEventListener("ended", activeEndedHandler, { once: true });

    try {
      await video.play();
      return { ok: true, ended: false };
    } catch (error) {
      return { ok: false, reason: "play-blocked", message: error.message };
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === "youtube-autoplay:inspect") {
      sendResponse(inspectPage());
      return false;
    }

    if (message.type === "youtube-autoplay:play") {
      playCurrentVideo().then(sendResponse);
      return true;
    }

    return false;
  });
})();
