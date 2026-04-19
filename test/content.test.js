const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function createContentContext(document, locationHref, options = {}) {
  let listener = null;
  const listeners = [];
  const messages = [];
  const source = fs.readFileSync(path.join(__dirname, "..", "extension", "content.js"), "utf8");
  const context = {
    console,
    URL,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    document,
    location: { href: locationHref },
    globalThis: {
      YoutubeAutoplayContentConfig: options.config || {
        videoWaitTimeoutMs: 20,
        videoWaitIntervalMs: 1,
        shortsCompletionPollMs: 1
      },
      YoutubeAutoplayShared: {
        getYoutubeVideoKind(url) {
          const parsed = new URL(url);

          if (parsed.pathname === "/watch" && parsed.searchParams.has("v")) {
            return "video";
          }

          if (/^\/shorts\/[^/]+/.test(parsed.pathname)) {
            return "shorts";
          }

          return null;
        },
        fallbackTitleForUrl(url) {
          return `fallback:${url}`;
        }
      }
    },
    chrome: {
      runtime: {
        onMessage: {
          addListener(fn) {
            listener = fn;
            listeners.push(fn);
          }
        },
        sendMessage(message) {
          messages.push(message);
        }
      }
    }
  };

  function run() {
    vm.runInNewContext(source, context, { filename: "extension/content.js" });
    return listener;
  }

  run();

  return { listener, listeners, context, messages, run };
}

function loadContentScript(document, locationHref, options = {}) {
  const loaded = createContentContext(document, locationHref, options);

  return loaded;
}

function inspectThroughListener(listener) {
  return new Promise((resolve) => {
    const maybePromise = listener({ type: "youtube-autoplay:inspect" }, {}, resolve);
    if (maybePromise && typeof maybePromise.then === "function") {
      maybePromise.catch((error) => {
        throw error;
      });
    }
  });
}

function normalize(value) {
  return JSON.parse(JSON.stringify(value));
}

test("inspect는 video 요소가 있으면 playable true를 반환한다", async () => {
  const video = {
    readyState: 4,
    ended: false,
    getClientRects() {
      return [{ width: 640, height: 360 }];
    },
    play() {
      return Promise.resolve();
    },
    addEventListener() {},
    removeEventListener() {}
  };

  const { listener } = loadContentScript(
    {
      querySelectorAll(selector) {
        if (selector === "video") {
          return [video];
        }

        return [];
      },
      querySelector(selector) {
        if (selector === "title") {
          return { textContent: "Example - YouTube" };
        }

        return null;
      }
    },
    "https://www.youtube.com/watch?v=abc123"
  );

  assert.deepEqual(normalize(await inspectThroughListener(listener)), {
    playable: true,
    url: "https://www.youtube.com/watch?v=abc123",
    title: "Example",
    kind: "video",
    ended: false
  });
});

test("inspect는 video 요소가 늦게 생기면 다시 찾는다", async () => {
  let calls = 0;
  const video = {
    readyState: 4,
    ended: false,
    getClientRects() {
      return [{ width: 640, height: 360 }];
    },
    play() {
      return Promise.resolve();
    },
    addEventListener() {},
    removeEventListener() {}
  };

  const { listener } = loadContentScript(
    {
      querySelectorAll(selector) {
        if (selector !== "video") {
          return [];
        }

        calls += 1;
        return calls < 2 ? [] : [video];
      },
      querySelector(selector) {
        if (selector === "title") {
          return { textContent: "Delayed - YouTube" };
        }

        return null;
      }
    },
    "https://www.youtube.com/watch?v=abc123"
  );

  assert.deepEqual(normalize(await inspectThroughListener(listener)), {
    playable: true,
    url: "https://www.youtube.com/watch?v=abc123",
    title: "Delayed",
    kind: "video",
    ended: false
  });
});

test("main video selector가 첫 video보다 우선한다", async () => {
  const mainVideo = {
    id: "main",
    readyState: 0,
    ended: false,
    play() {
      return Promise.resolve();
    },
    addEventListener() {},
    removeEventListener() {}
  };
  const firstVideo = {
    id: "first",
    readyState: 4,
    ended: true,
    play() {
      return Promise.resolve();
    },
    addEventListener() {},
    removeEventListener() {}
  };

  const { listener } = loadContentScript(
    {
      querySelectorAll(selector) {
        if (selector === "video") {
          return [firstVideo, mainVideo];
        }

        return [];
      },
      querySelector(selector) {
        if (selector === "video.html5-main-video") {
          return mainVideo;
        }

        if (selector === "#movie_player video") {
          return mainVideo;
        }

        if (selector === "title") {
          return { textContent: "Priority - YouTube" };
        }

        return null;
      }
    },
    "https://www.youtube.com/watch?v=abc123"
  );

  assert.deepEqual(normalize(await inspectThroughListener(listener)), {
    playable: true,
    url: "https://www.youtube.com/watch?v=abc123",
    title: "Priority",
    kind: "video",
    ended: false
  });
});

test("hidden first video보다 visible second video를 사용한다", async () => {
  const hiddenFirstVideo = {
    id: "hidden-first",
    readyState: 4,
    ended: true,
    getClientRects() {
      return [];
    },
    play() {
      return Promise.resolve();
    },
    addEventListener() {},
    removeEventListener() {}
  };
  const visibleSecondVideo = {
    id: "visible-second",
    readyState: 4,
    ended: false,
    getClientRects() {
      return [{ width: 640, height: 360 }];
    },
    play() {
      return Promise.resolve();
    },
    addEventListener() {},
    removeEventListener() {}
  };

  const { listener } = loadContentScript(
    {
      querySelectorAll(selector) {
        if (selector === "video") {
          return [hiddenFirstVideo, visibleSecondVideo];
        }

        return [];
      },
      querySelector(selector) {
        if (selector === "title") {
          return { textContent: "Visible Second - YouTube" };
        }

        return null;
      }
    },
    "https://www.youtube.com/watch?v=abc123"
  );

  assert.deepEqual(normalize(await inspectThroughListener(listener)), {
    playable: true,
    url: "https://www.youtube.com/watch?v=abc123",
    title: "Visible Second",
    kind: "video",
    ended: false
  });
});

test("visible video가 없으면 비공개 fallback 대신 video-not-found를 반환한다", async () => {
  const hiddenFirstVideo = {
    id: "hidden-first",
    readyState: 4,
    ended: true,
    getClientRects() {
      return [];
    },
    play() {
      return Promise.resolve();
    },
    addEventListener() {},
    removeEventListener() {}
  };
  const hiddenSecondVideo = {
    id: "hidden-second",
    readyState: 4,
    ended: false,
    getClientRects() {
      return [];
    },
    play() {
      return Promise.resolve();
    },
    addEventListener() {},
    removeEventListener() {}
  };

  const { listener } = loadContentScript(
    {
      querySelectorAll(selector) {
        if (selector === "video") {
          return [hiddenFirstVideo, hiddenSecondVideo];
        }

        return [];
      },
      querySelector() {
        return null;
      }
    },
    "https://www.youtube.com/watch?v=abc123"
  );

  assert.deepEqual(normalize(await inspectThroughListener(listener)), {
    playable: false,
    reason: "video-not-found"
  });
});

test("play는 ended 비디오를 종료 메시지로 처리한다", async () => {
  const endedVideo = {
    readyState: 4,
    ended: true,
    getClientRects() {
      return [{ width: 640, height: 360 }];
    },
    play() {
      return Promise.resolve();
    },
    addEventListener() {},
    removeEventListener() {}
  };

  const { listener, messages } = loadContentScript(
    {
      querySelectorAll(selector) {
        if (selector === "video") {
          return [endedVideo];
        }

        return [];
      },
      querySelector(selector) {
        if (selector === "title") {
          return { textContent: "Ended - YouTube" };
        }

        return null;
      }
    },
    "https://www.youtube.com/watch?v=abc123"
  );

  const result = await new Promise((resolve) => {
    listener({ type: "youtube-autoplay:play" }, {}, resolve);
  });

  assert.deepEqual(normalize(result), {
    ok: true,
    ended: true
  });
  assert.deepEqual(normalize(messages), []);
});

test("쇼츠가 끝에서 처음으로 loop되면 완료 메시지를 보내고 pause한다", async () => {
  const listeners = {};
  let pauseCalls = 0;
  const video = {
    currentTime: 9.8,
    duration: 10,
    ended: false,
    getClientRects() {
      return [{ width: 360, height: 640 }];
    },
    play() {
      return Promise.resolve();
    },
    pause() {
      pauseCalls += 1;
    },
    addEventListener(type, fn) {
      listeners[type] = fn;
    },
    removeEventListener(type) {
      delete listeners[type];
    }
  };

  const { listener, messages } = loadContentScript(
    {
      querySelectorAll(selector) {
        return selector === "video" ? [video] : [];
      },
      querySelector(selector) {
        if (selector === "title") {
          return { textContent: "Shorts - YouTube" };
        }

        return null;
      }
    },
    "https://www.youtube.com/shorts/short123",
    {
      config: {
        videoWaitTimeoutMs: 20,
        videoWaitIntervalMs: 1,
        shortsCompletionPollMs: 1
      }
    }
  );

  const result = await new Promise((resolve) => {
    listener({ type: "youtube-autoplay:play" }, {}, resolve);
  });

  assert.deepEqual(normalize(result), {
    ok: true,
    ended: false
  });

  video.currentTime = 0.2;
  await new Promise((resolve) => setTimeout(resolve, 5));

  assert.equal(pauseCalls, 1);
  assert.deepEqual(normalize(messages), [
    {
      type: "youtube-autoplay:ended",
      url: "https://www.youtube.com/shorts/short123"
    }
  ]);
});

test("content script는 같은 context에서 두 번 실행돼도 listener를 한 번만 등록한다", () => {
  const loaded = createContentContext(
    {
      querySelectorAll() {
        return [];
      },
      querySelector() {
        return null;
      }
    },
    "https://www.youtube.com/watch?v=abc123"
  );

  loaded.run();

  assert.equal(loaded.listeners.length, 1);
});

test("play 거부가 NotAllowedError이면 play-blocked를 반환한다", async () => {
  const video = {
    ended: false,
    getClientRects() {
      return [{ width: 640, height: 360 }];
    },
    play() {
      const error = new Error("gesture required");
      error.name = "NotAllowedError";
      return Promise.reject(error);
    },
    addEventListener() {},
    removeEventListener() {}
  };

  const { listener } = loadContentScript(
    {
      querySelectorAll(selector) {
        return selector === "video" ? [video] : [];
      },
      querySelector() {
        return null;
      }
    },
    "https://www.youtube.com/watch?v=abc123",
    { config: { videoWaitTimeoutMs: 20, videoWaitIntervalMs: 1 } }
  );

  const result = await new Promise((resolve) => {
    listener({ type: "youtube-autoplay:play" }, {}, resolve);
  });

  assert.deepEqual(normalize(result), {
    ok: false,
    reason: "play-blocked",
    message: "gesture required"
  });
});

test("play 거부가 NotAllowedError가 아니면 play-failed를 반환한다", async () => {
  const video = {
    ended: false,
    getClientRects() {
      return [{ width: 640, height: 360 }];
    },
    play() {
      const error = new Error("play interrupted");
      error.name = "AbortError";
      return Promise.reject(error);
    },
    addEventListener() {},
    removeEventListener() {}
  };

  const { listener } = loadContentScript(
    {
      querySelectorAll(selector) {
        return selector === "video" ? [video] : [];
      },
      querySelector() {
        return null;
      }
    },
    "https://www.youtube.com/watch?v=abc123",
    { config: { videoWaitTimeoutMs: 20, videoWaitIntervalMs: 1 } }
  );

  const result = await new Promise((resolve) => {
    listener({ type: "youtube-autoplay:play" }, {}, resolve);
  });

  assert.deepEqual(normalize(result), {
    ok: false,
    reason: "play-failed",
    name: "AbortError",
    message: "play interrupted"
  });
});
