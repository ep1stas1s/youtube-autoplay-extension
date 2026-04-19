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
