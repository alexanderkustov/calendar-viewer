const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function loadMain(dataset = {}) {
  const label = {};
  const intervals = [];
  const context = vm.createContext({
    URL,
    console,
    document: {
      documentElement: { dataset },
      getElementById: () => label
    },
    window: {
      location: { href: 'http://localhost/' },
      addEventListener() {},
      clearInterval() {},
      setInterval(callback, delay) {
        intervals.push({ callback, delay });
        return intervals.length;
      }
    }
  });
  for (const file of ['calendar-data.js', 'main.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context);
  }

  return { context, intervals, label };
}

test('timing shows elapsed time and the next UTC scheduled refresh', () => {
  const { context, label } = loadMain();

  vm.runInContext(`updateLastUpdatedLabel({
    snapshotGeneratedAt: new Date('2026-12-01T15:24:00Z'),
    now: new Date('2026-12-01T16:12:00Z')
  })`, context);

  assert.match(label.textContent, /Última atualização: há 48 minutos/);
  assert.match(label.textContent, /Próxima atualização em 5 minutos/);
  assert.doesNotMatch(label.textContent, /desatualizado/);
  assert.match(label.title, /2026/);
});

test('refresh countdown handles minute boundaries and UTC midnight', () => {
  const { context, label } = loadMain();

  for (const [now, expected] of [
    ['2026-12-01T18:16:30Z', '1 minuto'],
    ['2026-12-01T18:17:00Z', '1 hora'],
    ['2026-12-01T23:59:00Z', '18 minutos']
  ]) {
    vm.runInContext(`updateLastUpdatedLabel({ now: new Date('${now}') })`, context);
    assert.ok(label.textContent.includes(`Próxima atualização em ${expected}`), label.textContent);
    assert.match(label.textContent, /Última atualização: desconhecida/);
  }
});

test('timing shows stale snapshot and unavailable source warnings', () => {
  const { context, label } = loadMain();

  vm.runInContext(`updateLastUpdatedLabel({
    snapshotGeneratedAt: new Date('2026-12-01T14:52:00Z'),
    staleCalendars: [{ name: 'Pardais 205' }],
    now: new Date('2026-12-01T16:12:00Z')
  })`, context);

  assert.match(label.textContent, /desatualizado/);
  assert.match(label.textContent, /1 indisponível/);
  assert.match(label.title, /Pardais 205/);
});

test('open tabs update timing every minute', () => {
  const { context, intervals } = loadMain();
  vm.runInContext('calendarData.startRefresh = () => {}; startAutoRefresh()', context);

  const timer = intervals.find(({ delay }) => delay === 60 * 1000);
  assert.ok(timer, 'Missing minute timing refresh');
  assert.doesNotThrow(() => timer.callback());
});

test('timeline hides unavailable sources and expired snapshots', async () => {
  const { context, label } = loadMain();
  const requested = [];
  context.AbortSignal = AbortSignal;
  let manifest = { generatedAt: new Date().toISOString(), staleCalendars: [{ id: 0 }] };
  context.fetch = async (url) => {
    requested.push(url.pathname);
    const contents = url.pathname.endsWith('/manifest.json') ? manifest : [];
    return { ok: true, url: url.href, json: async () => contents };
  };

  vm.runInContext(`
    hideTip = renderControls = renderCalendar = enableInfiniteScroll = () => {};
  `, context);
  await vm.runInContext('loadAll()', context);

  assert.equal(vm.runInContext('calStatus[0]', context), 'error');
  assert.equal(vm.runInContext('calStatus[1]', context), 'loaded');
  assert.ok(!requested.includes('/data/calendar-0.json'));
  assert.ok(requested.includes('/data/calendar-1.json'));

  requested.length = 0;
  manifest = { ...manifest, generatedAt: '2000-01-01T00:00:00Z' };
  await vm.runInContext('loadAll()', context);

  assert.deepEqual(requested, ['/data/manifest.json']);
  assert.equal(vm.runInContext('calStatus[1]', context), 'error');
  assert.match(label.textContent, /desatualizado/);
});

test('Pages timeline keeps available feeds visible during a delayed refresh', async () => {
  const { context, label } = loadMain({ snapshotPolicy: 'published' });
  const generatedAt = new Date(Date.now() - 5 * 60 * 60_000).toISOString();
  const manifest = { generatedAt, staleCalendars: [{ id: 0 }] };
  const requested = [];
  context.AbortSignal = AbortSignal;
  context.fetch = async (url) => {
    requested.push(url.pathname);
    const contents = url.pathname.endsWith('/manifest.json') ? manifest : [];
    return { ok: true, url: url.href, json: async () => contents };
  };

  vm.runInContext(`
    hideTip = renderControls = renderCalendar = enableInfiniteScroll = () => {};
  `, context);
  await vm.runInContext('loadAll()', context);

  assert.equal(vm.runInContext('calStatus[0]', context), 'error');
  assert.equal(vm.runInContext('calStatus[1]', context), 'loaded');
  assert.ok(!requested.includes('/data/calendar-0.json'));
  assert.match(label.textContent, /desatualizado/);

  manifest.generatedAt = null;
  requested.length = 0;
  await vm.runInContext('loadAll()', context);

  assert.deepEqual(requested, ['/data/manifest.json']);
  assert.equal(vm.runInContext('calStatus[1]', context), 'error');
});
