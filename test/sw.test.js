const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const SERVICE_WORKER = path.join(__dirname, '../sw.js');

async function loadWorker(fetchImpl, cachedResponse = null) {
  const listeners = new Map();
  const cachedRequests = [];
  const cache = {
    async put(request) {
      cachedRequests.push(request);
    }
  };
  const context = {
    Request,
    Response,
    URL,
    Promise,
    fetch: fetchImpl,
    caches: {
      async open() {
        return cache;
      },
      async match() {
        return cachedResponse;
      }
    },
    self: {
      registration: { scope: 'https://calendar.example/' },
      addEventListener(name, callback) {
        listeners.set(name, callback);
      }
    }
  };

  vm.runInNewContext(await fs.readFile(SERVICE_WORKER, 'utf8'), context);
  return { listeners, cachedRequests };
}

test('service worker caches successful calendar snapshots without query strings', async () => {
  const { listeners, cachedRequests } = await loadWorker(async () => new Response('[]'));
  const event = {
    request: new Request('https://calendar.example/data/calendar-0.json?_cb=123'),
    respondWith(promise) {
      this.response = promise;
    }
  };

  listeners.get('fetch')(event);
  assert.equal((await event.response).status, 200);
  assert.equal(cachedRequests.length, 1);
  assert.equal(cachedRequests[0].url, 'https://calendar.example/data/calendar-0.json');
});

test('service worker serves a cached calendar when offline', async () => {
  const cachedResponse = new Response('cached snapshot');
  const { listeners } = await loadWorker(async () => {
    throw new Error('offline');
  }, cachedResponse);
  const event = {
    request: new Request('https://calendar.example/data/calendar-0.json?_cb=123'),
    respondWith(promise) {
      this.response = promise;
    }
  };

  listeners.get('fetch')(event);
  assert.equal(await (await event.response).text(), 'cached snapshot');
});

test('service worker precaches the current snapshot set during install', async () => {
  const listeners = new Map();
  const cachedPaths = [];
  const cache = {
    async addAll(paths) {
      cachedPaths.push(...paths.map(String));
    },
    async match() {
      return new Response(JSON.stringify([{ sourcePath: 'calendar-0.json' }]));
    }
  };
  const context = {
    Request,
    Response,
    URL,
    Promise,
    caches: {
      async open() {
        return cache;
      }
    },
    self: {
      registration: { scope: 'https://calendar.example/' },
      addEventListener(name, callback) {
        listeners.set(name, callback);
      },
      skipWaiting() {}
    }
  };

  vm.runInNewContext(await fs.readFile(SERVICE_WORKER, 'utf8'), context);
  const event = {
    waitUntil(promise) {
      this.promise = promise;
    }
  };

  listeners.get('install')(event);
  await event.promise;
  assert.ok(cachedPaths.includes('https://calendar.example/data/calendars.json'));
  assert.ok(cachedPaths.includes('https://calendar.example/data/calendar-0.json'));
});
