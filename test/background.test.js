const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const { createQueueController, createAutoStartController } = require("../extension/background");

function createChromeApi({ tabsById, sendMessageResponses = [], storageSession = null, scripting = null }) {
  const updates = [];
  const sentMessages = [];
  const getCalls = [];
  const responseQueue = Array.from(sendMessageResponses);

  const chromeApi = {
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

  if (storageSession) {
    chromeApi.storage = { session: storageSession };
  }

  if (scripting) {
    chromeApi.scripting = scripting;
  }

  return chromeApi;
}

function createStorageSession(initialState = {}) {
  const data = { ...initialState };

  return {
    data,
    async get(key) {
      if (typeof key === "string") {
        return { [key]: data[key] };
      }

      return { ...data };
    },
    async set(values) {
      Object.assign(data, values);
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

test("자동 시작이 켜져 있으면 활성 탭부터 오른쪽 유튜브 영상 탭만 큐로 시작한다", async () => {
  const startedQueues = [];
  const chromeApi = {
    storage: {
      local: {
        async get() {
          return { youtubeAutoplayAutoStartEnabled: true };
        }
      }
    },
    tabs: {
      async get(tabId) {
        return { id: tabId, windowId: 10, index: 1, active: true, url: "https://www.youtube.com/watch?v=current", title: "Current" };
      },
      async query(queryInfo) {
        assert.deepEqual(queryInfo, { windowId: 10 });
        return [
          { id: 1, windowId: 10, index: 0, url: "https://www.youtube.com/watch?v=left", title: "Left" },
          { id: 2, windowId: 10, index: 1, url: "https://www.youtube.com/watch?v=current", title: "Current" },
          { id: 3, windowId: 10, index: 2, url: "https://www.youtube.com/", title: "Home" },
          { id: 4, windowId: 10, index: 3, url: "https://www.youtube.com/shorts/right", title: "Right" }
        ];
      }
    }
  };
  const queueController = {
    getState() {
      return { queue: [], currentIndex: -1 };
    },
    async start(queue) {
      startedQueues.push(queue);
    }
  };
  const autoStartController = createAutoStartController(chromeApi, queueController);

  await autoStartController.startFromTab(2, 10);

  assert.deepEqual(normalize(startedQueues), [[
    { tabId: 2, windowId: 10, url: "https://www.youtube.com/watch?v=current", title: "Current", kind: "video" },
    { tabId: 4, windowId: 10, url: "https://www.youtube.com/shorts/right", title: "Right", kind: "shorts" }
  ]]);
});

test("자동 시작이 꺼져 있으면 활성 탭이어도 큐를 시작하지 않는다", async () => {
  const startedQueues = [];
  const chromeApi = {
    storage: {
      local: {
        async get() {
          return { youtubeAutoplayAutoStartEnabled: false };
        }
      }
    },
    tabs: {
      async get() {
        return { id: 2, windowId: 10, index: 1, active: true, url: "https://www.youtube.com/watch?v=current", title: "Current" };
      },
      async query() {
        throw new Error("query should not run");
      }
    }
  };
  const autoStartController = createAutoStartController(chromeApi, {
    getState() {
      return { queue: [], currentIndex: -1 };
    },
    async start(queue) {
      startedQueues.push(queue);
    }
  });

  await autoStartController.startFromTab(2, 10);

  assert.deepEqual(startedQueues, []);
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

test("service worker 재시작 후 storage.session 상태로 ended 다음 항목을 재생한다", async () => {
  const storageSession = createStorageSession();
  const tabsById = {
    1: { id: 1, url: "https://www.youtube.com/watch?v=abc123" },
    2: { id: 2, url: "https://www.youtube.com/watch?v=def456" }
  };
  const firstChromeApi = createChromeApi({
    tabsById,
    storageSession,
    sendMessageResponses: [{ ok: true, ended: false }]
  });
  const firstController = createQueueController(firstChromeApi);

  await firstController.start([
    { tabId: 1, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "First" },
    { tabId: 2, windowId: 10, url: "https://www.youtube.com/watch?v=def456", title: "Second" }
  ]);

  const secondChromeApi = createChromeApi({
    tabsById,
    storageSession,
    sendMessageResponses: [{ ok: true, ended: true }]
  });
  const secondController = createQueueController(secondChromeApi);

  await secondController.handleEnded(1);

  assert.deepEqual(secondChromeApi.updates, [
    { tabId: 2, updateInfo: { active: true } }
  ]);
  assert.deepEqual(secondChromeApi.sentMessages, [
    { tabId: 2, message: { type: "youtube-autoplay:play" } }
  ]);
});

test("play 메시지가 실패하면 content script를 주입하고 한 번 재시도한다", async () => {
  const executeScriptCalls = [];
  let sendAttempts = 0;
  const chromeApi = {
    updates: [],
    sentMessages: [],
    tabs: {
      async get(tabId) {
        return { id: tabId, url: "https://www.youtube.com/watch?v=abc123" };
      },
      async update(tabId, updateInfo) {
        chromeApi.updates.push({ tabId, updateInfo });
      },
      async sendMessage(tabId, message) {
        chromeApi.sentMessages.push({ tabId, message });
        sendAttempts += 1;

        if (sendAttempts === 1) {
          throw new Error("Receiving end does not exist");
        }

        return { ok: true, ended: false };
      }
    },
    scripting: {
      async executeScript(details) {
        executeScriptCalls.push(details);
      }
    }
  };
  const controller = createQueueController(chromeApi);

  await controller.start([
    { tabId: 1, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "First" }
  ]);

  assert.deepEqual(executeScriptCalls, [
    { target: { tabId: 1 }, files: ["shared.js", "content.js"] }
  ]);
  assert.deepEqual(chromeApi.sentMessages, [
    { tabId: 1, message: { type: "youtube-autoplay:play" } },
    { tabId: 1, message: { type: "youtube-autoplay:play" } }
  ]);
  assert.deepEqual(controller.getState(), {
    queue: [
      { tabId: 1, windowId: 10, url: "https://www.youtube.com/watch?v=abc123", title: "First", kind: "video" }
    ],
    currentIndex: 0
  });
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

test("overlapping start의 오래된 storage write는 새 queue state를 덮어쓰지 않는다", async () => {
  let storageSetCalls = 0;
  const storageData = {};
  const storageSession = {
    data: storageData,
    async get(key) {
      return { [key]: storageData[key] };
    },
    async set(values) {
      storageSetCalls += 1;

      if (storageSetCalls === 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }

      Object.assign(storageData, values);
    }
  };
  const firstPlay = createDeferred();
  const secondPlay = createDeferred();
  const chromeApi = {
    storage: { session: storageSession },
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
  await Promise.resolve();
  assert.equal(storageSetCalls, 1);

  const secondStart = controller.start([
    { tabId: 3, windowId: 10, url: "https://www.youtube.com/watch?v=new3", title: "New 3" }
  ]);

  secondPlay.resolve({ ok: true, ended: false });
  await Promise.all([firstStart, secondStart]);

  assert.deepEqual(normalize(storageData.youtubeAutoplayQueueState), {
    queue: [
      { tabId: 3, windowId: 10, url: "https://www.youtube.com/watch?v=new3", title: "New 3", kind: "video" }
    ],
    currentIndex: 0,
    currentEntry: {
      tabId: 3,
      windowId: 10,
      url: "https://www.youtube.com/watch?v=new3",
      title: "New 3",
      kind: "video"
    },
    resumeIndex: 1,
    runId: 2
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
