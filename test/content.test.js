const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadContentScript(document, locationHref) {
  let listener = null;
  const source = fs.readFileSync(path.join(__dirname, "..", "extension", "content.js"), "utf8");
  const context = {
    console,
    URL,
    setTimeout,
    clearTimeout,
    document,
    location: { href: locationHref },
    globalThis: {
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
          }
        },
        sendMessage() {}
      }
    }
  };

  vm.runInNewContext(source, context, { filename: "extension/content.js" });

  return { listener, context };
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
