const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function loadData(fetch, serviceWorker, dataset = {}) {
  const windowEvents = new Map();
  const documentEvents = new Map();
  const document = {
    hidden: false,
    documentElement: { dataset: { appRoot: '..', ...dataset } },
    addEventListener: (name, callback) => documentEvents.set(name, callback)
  };
  const timers = new Map();
  const context = vm.createContext({
    AbortSignal,
    URL,
    console,
    document,
    fetch,
    navigator: { serviceWorker },
    window: {
      location: { href: 'https://calendar.example/project/today/' },
      addEventListener: (name, callback) => windowEvents.set(name, callback),
      setInterval: (callback, delay) => timers.set(delay, callback)
    }
  });
  const source = fs.readFileSync(path.join(__dirname, '../calendar-data.js'), 'utf8');
  vm.runInContext(source, context);

  return { context, document, documentEvents, timers, windowEvents };
}

test('data requests bypass storage and reject a legacy offline fallback', async () => {
  const requests = [];
  const { context } = loadData(async (url, options) => {
    requests.push({ url, options });
    const responseUrl = requests.length === 1 ? String(url) : String(requests[0].url);

    return { ok: true, url: responseUrl, json: async () => [] };
  });

  await vm.runInContext('calendarData.readSnapshot("calendar-0.json")', context);
  await assert.rejects(vm.runInContext('calendarData.readSnapshot("calendar-0.json")', context));

  assert.equal(requests[0].url.pathname, '/project/data/calendar-0.json');
  assert.equal(requests[0].options.cache, 'no-store');
  assert.notEqual(requests[0].url.search, requests[1].url.search);
});

test('visible pages refresh every minute and on return without overlapping', async () => {
  const updates = [];
  const { context, document, documentEvents, timers, windowEvents } = loadData();
  context.load = () => new Promise((resolve) => updates.push(resolve));

  const refresh = vm.runInContext('calendarData.startRefresh(load)', context);
  const poll = timers.get(60_000);
  assert.equal(updates.length, 1);

  poll();
  assert.equal(updates.length, 1);
  updates[0]();
  await new Promise(setImmediate);

  document.hidden = true;
  poll();
  assert.equal(updates.length, 1);
  document.hidden = false;
  documentEvents.get('visibilitychange')();
  assert.equal(updates.length, 2);
  updates[1]();
  await new Promise(setImmediate);

  windowEvents.get('pageshow')({ persisted: true });
  assert.equal(updates.length, 3);
  updates[2]();
  await new Promise(setImmediate);

  refresh();
  assert.equal(updates.length, 4);
  updates[3]();
});

test('refresh asks the legacy worker to update without registering a new one', async () => {
  const updates = [];
  const scope = 'https://calendar.example/project/';
  const { context } = loadData(undefined, {
    async getRegistration() {
      return {
        scope,
        active: { scriptURL: scope + 'sw.js' },
        async update() {
          updates.push(scope);
        }
      };
    }
  });

  vm.runInContext('calendarData.startRefresh(async () => {})', context);
  await new Promise(setImmediate);

  assert.deepEqual(updates, [scope]);
});

test('daily view clears activity when the last snapshot expires', async () => {
  const requested = [];
  let generatedAt = new Date().toISOString();
  const { context, document } = loadData(async (url) => {
    requested.push(url.pathname);
    const payloads = {
      '/project/data/manifest.json': { generatedAt, staleCalendars: [{ id: 0 }] },
      '/project/data/calendars.json': [
        { id: 0, name: 'Raul 1', sourcePath: 'calendar-0.json' },
        { id: 1, name: 'Raul Brandao 3', sourcePath: 'calendar-1.json' }
      ],
      '/project/airbnb-messages.json': {},
      '/project/data/calendar-1.json': []
    };
    return { ok: true, url: url.href, json: async () => payloads[url.pathname] };
  });
  const elements = new Map();
  document.getElementById = (id) => {
    if (!elements.has(id)) {
      elements.set(id, {});
    }
    return elements.get(id);
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../today.js'), 'utf8'), context);

  await vm.runInContext('initToday()', context);
  assert.equal(elements.get('todayEmptyState').hidden, true);
  assert.equal(elements.get('errorBanner').hidden, false);
  assert.ok(!requested.includes('/project/data/calendar-0.json'));
  assert.ok(requested.includes('/project/data/calendar-1.json'));

  generatedAt = '2000-01-01T00:00:00Z';
  requested.length = 0;
  await vm.runInContext('initToday()', context);

  assert.deepEqual(requested, ['/project/data/manifest.json']);
  assert.equal(elements.get('todayEmptyState').hidden, true);
  assert.match(elements.get('errorBanner').textContent, /Não foi possível carregar/);
});

test('Pages daily view shows published activity and warns when it is stale', async () => {
  const manifest = {
    generatedAt: new Date(Date.now() - 5 * 60 * 60_000).toISOString(),
    staleCalendars: []
  };
  const { context, document } = loadData(async (url) => {
    const payloads = {
      '/project/data/manifest.json': manifest,
      '/project/data/calendars.json': [
        { id: 0, name: 'Raul 1', sourcePath: 'calendar-0.json' }
      ],
      '/project/airbnb-messages.json': {},
      '/project/data/calendar-0.json': [
        { end: { type: 'date', value: vm.runInContext('dateKey()', context) } }
      ]
    };
    return { ok: true, url: url.href, json: async () => payloads[url.pathname] };
  }, undefined, { snapshotPolicy: 'published' });
  const elements = new Map();
  document.createElement = () => ({ appendChild() {} });
  document.getElementById = (id) => {
    if (!elements.has(id)) {
      elements.set(id, document.createElement());
    }
    return elements.get(id);
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../today.js'), 'utf8'), context);

  await vm.runInContext('initToday()', context);
  assert.equal(elements.get('todayCount').textContent, '1 saída');
  assert.equal(elements.get('todayList').hidden, false);
  assert.equal(elements.get('tomorrowEmptyState').hidden, true);
  assert.equal(elements.get('errorBanner').hidden, false);
  assert.match(elements.get('errorBanner').textContent, /desatualizado/);

  manifest.generatedAt = new Date().toISOString();
  await vm.runInContext('initToday()', context);

  assert.equal(elements.get('errorBanner').hidden, true);
  assert.equal(elements.get('tomorrowEmptyState').hidden, false);
});
