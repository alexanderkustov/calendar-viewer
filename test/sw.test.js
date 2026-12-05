const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

test('retiring the worker clears only Calendar Viewer caches', async () => {
  const listeners = new Map();
  const calls = [];
  const cacheNames = ['calendar-viewer-v1', 'calendar-viewer-v2', 'other-app'];
  const context = {
    URL,
    caches: {
      keys: async () => cacheNames,
      async delete(name) {
        calls.push(name);
      }
    },
    self: {
      addEventListener(name, callback) {
        listeners.set(name, callback);
      },
      async skipWaiting() {
        calls.push('skipWaiting');
      },
      clients: {
        async claim() {
          calls.push('claim');
        }
      },
      registration: {
        scope: 'https://calendar.example/',
        async unregister() {
          calls.push('unregister');
        }
      }
    }
  };

  vm.runInNewContext(await fs.readFile(path.join(__dirname, '../sw.js'), 'utf8'), context);

  for (const event of ['install', 'activate']) {
    await new Promise((resolve) => listeners.get(event)({ waitUntil: resolve }));
  }

  assert.deepEqual(calls, ['skipWaiting', 'claim', 'calendar-viewer-v1', 'calendar-viewer-v2', 'unregister']);
  assert.equal(listeners.has('fetch'), false);
});
