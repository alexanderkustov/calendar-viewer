const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function loadMain() {
  const label = {};
  const intervals = [];
  const context = vm.createContext({
    URL,
    console,
    document: {
      documentElement: { dataset: {} },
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
  const source = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
  vm.runInContext(source, context);

  return { context, intervals, label };
}

test('timing shows elapsed time and the next UTC scheduled refresh', () => {
  const { context, label } = loadMain();

  vm.runInContext(`updateLastUpdatedLabel({
    snapshotGeneratedAt: new Date('2026-12-01T14:48:00Z'),
    now: new Date('2026-12-01T16:12:00Z')
  })`, context);

  assert.match(label.textContent, /Última atualização: há 1 hora e 24 minutos/);
  assert.match(label.textContent, /Próxima atualização em 2 horas e 5 minutos/);
  assert.doesNotMatch(label.textContent, /desatualizado/);
  assert.match(label.title, /2026/);
});

test('refresh countdown handles minute boundaries and UTC midnight', () => {
  const { context, label } = loadMain();

  for (const [now, expected] of [
    ['2026-12-01T18:16:30Z', '1 minuto'],
    ['2026-12-01T18:17:00Z', '3 horas'],
    ['2026-12-01T23:59:00Z', '18 minutos']
  ]) {
    vm.runInContext(`updateLastUpdatedLabel({ now: new Date('${now}') })`, context);
    assert.ok(label.textContent.includes(`Próxima atualização em ${expected}`), label.textContent);
    assert.match(label.textContent, /Última atualização: desconhecida/);
  }
});

test('timing retains stale snapshot and preserved source warnings', () => {
  const { context, label } = loadMain();

  vm.runInContext(`updateLastUpdatedLabel({
    snapshotGeneratedAt: new Date('2026-12-01T10:00:00Z'),
    staleCalendars: [{ name: 'Pardais 205' }],
    now: new Date('2026-12-01T16:12:00Z')
  })`, context);

  assert.match(label.textContent, /desatualizado/);
  assert.match(label.textContent, /1 preservados/);
  assert.match(label.title, /Pardais 205/);
});

test('open tabs update timing every minute', () => {
  const { context, intervals } = loadMain();
  vm.runInContext('startAutoRefresh()', context);

  const timer = intervals.find(({ delay }) => delay === 60 * 1000);
  assert.ok(timer, 'Missing minute timing refresh');
  assert.doesNotThrow(() => timer.callback());
});
