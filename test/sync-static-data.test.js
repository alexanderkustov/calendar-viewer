const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { fetchUrl } = require('../calendar-snapshot');
const { fetchWithTimeout, syncStaticData } = require('../scripts/sync-static-data');

const EMPTY_CALENDAR = 'BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n';

test('sync retries invalid feeds and drops unavailable snapshots from the publish set', async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'calendar-sync-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dataDir, 'calendar-1.json'), '[{"summary":"old booking"}]');

  const calendars = [
    { name: 'Temporarily invalid', url: 'https://calendar.example/recover' },
    { name: 'Unavailable', url: 'https://calendar.example/failed' }
  ];
  let recoveringCalls = 0;
  await syncStaticData({
    calendars,
    dataDir,
    async fetchCalendar(url) {
      if (url.endsWith('/recover')) {
        recoveringCalls++;
        return recoveringCalls === 1 ? 'Invalid feed' : EMPTY_CALENDAR;
      }
      throw new Error('HTTP 503');
    }
  });

  const manifest = JSON.parse(await fs.readFile(path.join(dataDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.staleCalendarCount, 1);
  assert.deepEqual(manifest.staleCalendars.map(({ id }) => id), [1]);
  assert.equal(recoveringCalls, 2);
  assert.equal(await fs.readFile(path.join(dataDir, 'calendar-0.json'), 'utf8'), '[]\n');
  await assert.rejects(fs.access(path.join(dataDir, 'calendar-1.json')), { code: 'ENOENT' });
});

test('sync bounds the number of upstream requests in flight', async (t) => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'calendar-sync-'));
  t.after(() => fs.rm(dataDir, { recursive: true, force: true }));
  const calendars = Array.from({ length: 6 }, (_, id) => ({
    name: 'Feed ' + id,
    url: 'https://calendar.example/' + id
  }));

  let inFlight = 0;
  let peak = 0;
  await syncStaticData({
    calendars,
    dataDir,
    async fetchCalendar() {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise(setImmediate);
      inFlight--;
      return EMPTY_CALENDAR;
    }
  });

  assert.equal(peak, 4);
});

test('a timed-out refresh aborts the underlying feed request', async () => {
  let activeSignal;
  const request = fetchWithTimeout('https://calendar.example/slow', 10, (_, options) => {
    activeSignal = options?.signal;
    return new Promise(() => {});
  });

  await assert.rejects(request, /timed out/);
  assert.equal(activeSignal?.aborted, true);
});

test('feed requests bypass caches and reject HTTP errors', async (t) => {
  const signal = new AbortController().signal;
  const serviceUnavailable = 503;
  const request = t.mock.method(globalThis, 'fetch', async () =>
    new Response(EMPTY_CALENDAR, { status: serviceUnavailable })
  );

  await assert.rejects(fetchUrl('https://calendar.example/feed?t=fixture', { signal }), /HTTP 503/);

  const [url, options] = request.mock.calls[0].arguments;
  assert.equal(url.searchParams.get('t'), 'fixture');
  assert.ok(url.searchParams.has('_cb'));
  assert.equal(options.cache, 'no-store');
  assert.equal(options.headers['Cache-Control'], 'no-cache, no-store');
  assert.equal(options.signal, signal);
});
