const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const { createQueueController } = require("../extension/background");

function createChromeApi({ tabsById, sendMessageResponses = [] }) {
  const updates = [];
  const sentMessages = [];
  const getCalls = [];
  const responseQueue = Array.from(sendMessageResponses);

  return {
    updates,
    sentMessages,
    getCalls,
    tabs: {
      async get(tabId) {
        getCalls.push(tabId);

        const tab = tabsById[tabId];

        if (!tab) {
          throw new Error("No tab with id");
        }

        if (tab.error) {
          throw tab.error;
        }

        return tab;
      },
      async update(tabId, updateInfo) {
        updates.push({ tabId, updateInfo });
        return tabsById[tabId];
      },
      async sendMessage(tabId, message) {
        sentMessages.push({ tabId, message });
        return responseQueue.length > 0 ? responseQueue.shift() : { ok: true, ended: false };
      }
    }
  };
}

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });

  return { promise, resolve, reject };
}

function loadBackgroundRuntime(chromeApi) {
  let listener = null;
  const source = fs.readFileSync(path.join(__dirname, "..", "extension", "background.js"), "utf8");
  const context = {
    console,
    URL,
    YoutubeAutoplayShared: {
      isPlayableYoutubeUrl(url) {
        return /^https:\/\/www\.youtube\.com\/watch\?v=/.test(url);
      },
      buildQueueEntry(input) {
        if (!this.isPlayableYoutubeUrl(input.url)) {
          return null;
        }

        return {
          tabId: input.tabId,
          windowId: input.windowId,
          url: input.url,
          title: input.title,
          kind: "video"
        };
      }
    },
    chrome: chromeApi
  };
  context.globalThis = context;

  context.chrome.runtime.onMessage.addListener = (fn) => {
    listener = fn;
  };

  vm.runInNewContext(source, context, { filename: "extension/background.js" });

  return { listener };
}

function loadBackgroundServiceWorker(chromeApi) {
  let listener = null;
  const sharedSource = fs.readFileSync(path.join(__dirname, "..", "extension", "shared.js"), "utf8");
  const backgroundSource = fs.readFileSync(path.join(__dirname, "..", "extension", "background.js"), "utf8");
  const importScriptsCalls = [];
  const context = {
    console,
    URL,
    importScripts(...paths) {
      importScriptsCalls.push(paths);
      for (const scriptPath of paths) {
        if (scriptPath === "shared.js") {
          vm.runInNewContext(sharedSource, context, { filename: "extension/shared.js" });
          continue;
        }

        throw new Error(`unexpected importScripts path: ${scriptPath}`);
      }
    },
    chrome: chromeApi
  };
  context.globalThis = context;

  context.chrome.runtime.onMessage.addListener = (fn) => {
    listener = fn;
  };

  vm.runInNewContext(backgroundSource, context, { filename: "extension/background.js" });

  return { listener, importScriptsCalls };
}

function invokeRuntimeListener(listener, message, sender = {}) {
  let resolveResponse;
  const responsePromise = new Promise((resolve) => {
    resolveResponse = resolve;
  });
  const returnValue = listener(message, sender, (response) => {
    resolveResponse(response);
  });

  return { returnValue, responsePromise };
}

function normalize(value) {
  return JSON.parse(JSON.stringify(value));
}

test("큐를 시작하면 첫 번째 탭을 활성화하고 play 메시지를 보낸다", async () => {
  const chromeApi = createChromeApi({
    tabsById: {
      1: { id: 1, url: "https://www.youtube.com/watch?v=abc123" }
    },
    sendMessageResponses: [{ ok: true, ended: true }]
  });
  const controller = createQueueController(chromeApi);

  await controller.start([
    { tabId: 1, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "Video 1" }
  ]);

  assert.deepEqual(chromeApi.updates, [{ tabId: 1, updateInfo: { active: true } }]);
  assert.deepEqual(chromeApi.sentMessages, [
    { tabId: 1, message: { type: "youtube-autoplay:play" } }
  ]);
  assert.deepEqual(controller.getState(), { queue: [], currentIndex: -1 });
});

test("닫힌 탭을 건너뛰고 다음 항목을 재생한다", async () => {
  const chromeApi = createChromeApi({
    tabsById: {
      2: { id: 2, url: "https://www.youtube.com/watch?v=def456" }
    },
    sendMessageResponses: [{ ok: true, ended: true }]
  });
  const controller = createQueueController(chromeApi);

  await controller.start([
    { tabId: 1, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "Closed" },
    { tabId: 2, windowId: 10, url: "https://www.youtube.com/watch?v=def456", title: "Next" }
  ]);

  assert.deepEqual(chromeApi.getCalls, [1, 2]);
  assert.deepEqual(chromeApi.updates, [{ tabId: 2, updateInfo: { active: true } }]);
  assert.deepEqual(chromeApi.sentMessages, [
    { tabId: 2, message: { type: "youtube-autoplay:play" } }
  ]);
});

test("ended 메시지를 받으면 다음 큐 항목으로 이동한다", async () => {
  const chromeApi = createChromeApi({
    tabsById: {
      1: { id: 1, url: "https://www.youtube.com/watch?v=abc123" },
      2: { id: 2, url: "https://www.youtube.com/watch?v=def456" }
    },
    sendMessageResponses: [{ ok: true, ended: false }, { ok: true, ended: true }]
  });
  const controller = createQueueController(chromeApi);

  await controller.start([
    { tabId: 1, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "First" },
    { tabId: 2, windowId: 10, url: "https://www.youtube.com/watch?v=def456", title: "Second" }
  ]);

  await controller.handleEnded(1);

  assert.deepEqual(chromeApi.updates, [
    { tabId: 1, updateInfo: { active: true } },
    { tabId: 2, updateInfo: { active: true } }
  ]);
  assert.deepEqual(chromeApi.sentMessages, [
    { tabId: 1, message: { type: "youtube-autoplay:play" } },
    { tabId: 2, message: { type: "youtube-autoplay:play" } }
  ]);
  assert.deepEqual(controller.getState(), { queue: [], currentIndex: -1 });
});

test("overlapping start는 이전 run이 새 queue 상태를 덮어쓰지 않는다", async () => {
  const firstPlay = createDeferred();
  const secondPlay = createDeferred();
  const chromeApi = {
    tabs: {
      async get(tabId) {
        if (tabId === 1) {
          return { id: 1, url: "https://www.youtube.com/watch?v=old1" };
        }

        if (tabId === 2) {
          return { id: 2, url: "https://www.youtube.com/watch?v=old2" };
        }

        if (tabId === 3) {
          return { id: 3, url: "https://www.youtube.com/watch?v=new3" };
        }

        throw new Error("missing");
      },
      async update() {},
      async sendMessage(tabId) {
        if (tabId === 1) {
          return firstPlay.promise;
        }

        if (tabId === 3) {
          return secondPlay.promise;
        }

        return { ok: true, ended: true };
      }
    }
  };
  const controller = createQueueController(chromeApi);

  const firstStart = controller.start([
    { tabId: 1, windowId: 10, url: "https://www.youtube.com/watch?v=old1", title: "Old 1" },
    { tabId: 2, windowId: 10, url: "https://www.youtube.com/watch?v=old2", title: "Old 2" }
  ]);

  await Promise.resolve();

  const secondStart = controller.start([
    { tabId: 3, windowId: 10, url: "https://www.youtube.com/watch?v=new3", title: "New 3" }
  ]);

  firstPlay.resolve({ ok: true, ended: true });
  await firstStart;

  secondPlay.resolve({ ok: true, ended: false });
  await secondStart;

  assert.deepEqual(normalize(controller.getState()), {
    queue: [{ tabId: 3, windowId: 10, url: "https://www.youtube.com/watch?v=new3", title: "New 3", kind: "video" }],
    currentIndex: 0
  });
});

test('{ ok: false, reason: "video-not-found" } 응답은 다음 큐 항목으로 skip한다', async () => {
  const chromeApi = createChromeApi({
    tabsById: {
      1: { id: 1, url: "https://www.youtube.com/watch?v=abc123" },
      2: { id: 2, url: "https://www.youtube.com/watch?v=def456" }
    },
    sendMessageResponses: [{ ok: false, reason: "video-not-found" }, { ok: true, ended: false }]
  });
  const controller = createQueueController(chromeApi);

  await controller.start([
    { tabId: 1, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "First" },
    { tabId: 2, windowId: 10, url: "https://www.youtube.com/watch?v=def456", title: "Second" }
  ]);

  assert.deepEqual(chromeApi.updates, [
    { tabId: 1, updateInfo: { active: true } },
    { tabId: 2, updateInfo: { active: true } }
  ]);
  assert.deepEqual(chromeApi.sentMessages, [
    { tabId: 1, message: { type: "youtube-autoplay:play" } },
    { tabId: 2, message: { type: "youtube-autoplay:play" } }
  ]);
  assert.deepEqual(controller.getState(), {
    queue: [
      { tabId: 1, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "First", kind: "video" },
      { tabId: 2, windowId: 10, url: "https://www.youtube.com/watch?v=def456", title: "Second", kind: "video" }
    ],
    currentIndex: 1
  });
});

test("runtime listener는 sender.tab.id를 ended 처리에 사용한다", async () => {
  const chromeApi = createChromeApi({
    tabsById: {
      1: { id: 1, url: "https://www.youtube.com/watch?v=abc123" },
      2: { id: 2, url: "https://www.youtube.com/watch?v=def456" }
    },
    sendMessageResponses: [{ ok: true, ended: false }, { ok: true, ended: true }]
  });
  chromeApi.runtime = {
    onMessage: {
      addListener() {}
    }
  };

  const { listener } = loadBackgroundRuntime(chromeApi);
  const {
    returnValue: startReturnValue,
    responsePromise: startResponsePromise
  } = invokeRuntimeListener(listener, {
    type: "youtube-autoplay:start",
    nextQueue: [
      { tabId: 1, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "First" },
      { tabId: 2, windowId: 10, url: "https://www.youtube.com/watch?v=def456", title: "Second" }
    ]
  });

  assert.equal(startReturnValue, true);
  assert.deepEqual(normalize(await startResponsePromise), { ok: true });

  const {
    returnValue: endedReturnValue,
    responsePromise: endedResponsePromise
  } = invokeRuntimeListener(
    listener,
    { type: "youtube-autoplay:ended", url: "https://www.youtube.com/watch?v=abc123" },
    { tab: { id: 1 } }
  );

  assert.equal(endedReturnValue, true);
  assert.deepEqual(normalize(await endedResponsePromise), { ok: true });
  assert.deepEqual(normalize(chromeApi.updates), [
    { tabId: 1, updateInfo: { active: true } },
    { tabId: 2, updateInfo: { active: true } }
  ]);
  assert.deepEqual(normalize(chromeApi.sentMessages), [
    { tabId: 1, message: { type: "youtube-autoplay:play" } },
    { tabId: 2, message: { type: "youtube-autoplay:play" } }
  ]);
});

test("service worker는 shared가 없으면 shared.js를 importScripts로 로드한다", () => {
  const chromeApi = {
    runtime: {
      onMessage: {
        addListener(fn) {
          chromeApi.listener = fn;
        }
      }
    }
  };

  const { listener, importScriptsCalls } = loadBackgroundServiceWorker(chromeApi);

  assert.equal(typeof listener, "function");
  assert.deepEqual(importScriptsCalls, [["shared.js"]]);
});
