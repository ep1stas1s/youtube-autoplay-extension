(function attachContentScript() {
  if (globalThis.YoutubeAutoplayContentLoaded) {
    return;
  }

  globalThis.YoutubeAutoplayContentLoaded = true;

  const shared = globalThis.YoutubeAutoplayShared;
  let activeEndedHandler = null;
  let activeVideo = null;
  let activeShortsTimer = null;

  function readConfigNumber(name, fallback) {
    const config = globalThis.YoutubeAutoplayContentConfig || {};
    const value = config[name];

    return Number.isFinite(value) && value >= 0 ? value : fallback;
  }

  function getVideoElement() {
    const mainVideo = document.querySelector("video.html5-main-video");

    if (mainVideo) {
      return mainVideo;
    }

    const moviePlayerVideo = document.querySelector("#movie_player video");

    if (moviePlayerVideo) {
      return moviePlayerVideo;
    }

    const videos = Array.from(document.querySelectorAll("video"));
    const visibleVideo = videos.find((video) => {
      if (typeof video.getClientRects === "function" && video.getClientRects().length > 0) {
        return true;
      }

      if (typeof video.offsetWidth === "number" && typeof video.offsetHeight === "number") {
        return video.offsetWidth > 0 || video.offsetHeight > 0;
      }

      return false;
    });

    return visibleVideo || null;
  }

  async function waitForVideoElement({
    timeoutMs = readConfigNumber("videoWaitTimeoutMs", 5000),
    intervalMs = readConfigNumber("videoWaitIntervalMs", 100)
  } = {}) {
    const deadline = Date.now() + timeoutMs;
    let video = getVideoElement();

    while (!video && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
      video = getVideoElement();
    }

    return video;
  }

  function clearActiveCompletionHandlers() {
    if (activeVideo && activeEndedHandler) {
      activeVideo.removeEventListener("ended", activeEndedHandler);
    }

    if (activeShortsTimer) {
      clearInterval(activeShortsTimer);
    }

    activeVideo = null;
    activeEndedHandler = null;
    activeShortsTimer = null;
  }

  function sendCompletion(video) {
    clearActiveCompletionHandlers();

    try {
      video.pause();
    } catch (_error) {
      // Some test doubles do not implement pause.
    }

    chrome.runtime.sendMessage({ type: "youtube-autoplay:ended", url: location.href });
  }

  function watchShortsLoop(video) {
    let previousTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    const initialDuration = Number.isFinite(video.duration) ? video.duration : 0;
    let wasNearEnd = initialDuration > 0 &&
      previousTime >= Math.max(initialDuration - Math.min(0.75, initialDuration * 0.1), 0);
    const pollMs = readConfigNumber("shortsCompletionPollMs", 250);

    activeShortsTimer = setInterval(() => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const currentTime = Number.isFinite(video.currentTime) ? video.currentTime : 0;

      if (video.ended) {
        sendCompletion(video);
        return;
      }

      if (duration <= 0) {
        previousTime = currentTime;
        return;
      }

      const nearEndThreshold = Math.max(duration - Math.min(0.75, duration * 0.1), 0);
      const loopStartThreshold = Math.min(1, duration * 0.2);

      if (currentTime >= nearEndThreshold) {
        wasNearEnd = true;
      }

      if (wasNearEnd && currentTime < previousTime && currentTime <= loopStartThreshold) {
        sendCompletion(video);
        return;
      }

      previousTime = currentTime;
    }, pollMs);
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

  async function inspectPage() {
    const kind = shared.getYoutubeVideoKind(location.href);

    if (!kind) {
      return { playable: false, reason: "not-playable-url" };
    }

    const video = await waitForVideoElement();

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
    const page = await inspectPage();

    if (!page.playable) {
      return { ok: false, reason: page.reason };
    }

    const video = await waitForVideoElement();

    if (!video) {
      return { ok: false, reason: "video-not-found" };
    }

    clearActiveCompletionHandlers();

    if (video.ended) {
      return { ok: true, ended: true };
    }

    activeEndedHandler = () => {
      sendCompletion(video);
    };
    activeVideo = video;
    video.addEventListener("ended", activeEndedHandler, { once: true });

    if (page.kind === "shorts") {
      watchShortsLoop(video);
    }

    try {
      await video.play();
      return { ok: true, ended: false };
    } catch (error) {
      const name = error && typeof error.name === "string" ? error.name : "Error";
      const message = error && typeof error.message === "string" ? error.message : "";

      if (name === "NotAllowedError") {
        return { ok: false, reason: "play-blocked", message };
      }

      return { ok: false, reason: "play-failed", name, message };
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message.type === "youtube-autoplay:inspect") {
      inspectPage().then(sendResponse);
      return true;
    }

    if (message.type === "youtube-autoplay:play") {
      playCurrentVideo().then(sendResponse);
      return true;
    }

    return false;
  });
})();
