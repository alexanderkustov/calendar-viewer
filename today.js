const APP_TIME_ZONE = 'Europe/Lisbon';
const DATE_KEY_LOCALE = 'en-CA';
const DISPLAY_LOCALE = 'pt-PT';
const BOOKING_SUFFIX = /\s+booking$/i;
const ENTRY_LABEL = 'Entrada';
const EXIT_LABEL = 'Saída';
const TOMORROW_DAY_OFFSET = 1;
const LINK_TARGET_BLANK = '_blank';
const LINK_REL_EXTERNAL = 'noopener noreferrer';
const STAY_GROUP_RAFAEL = 'rafael';
const DATE_KEY_FORMATTER = new Intl.DateTimeFormat(DATE_KEY_LOCALE, {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: APP_TIME_ZONE
});
const DATE_LABEL_FORMATTER = new Intl.DateTimeFormat(DISPLAY_LOCALE, {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: APP_TIME_ZONE
});
const SYNC_LABEL_FORMATTER = new Intl.DateTimeFormat(DISPLAY_LOCALE, {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: APP_TIME_ZONE
});

function dateKey(date = new Date()) {
  const parts = Object.fromEntries(
    DATE_KEY_FORMATTER.formatToParts(date).map(({ type, value }) => [type, value])
  );

  return `${parts.year}-${parts.month}-${parts.day}`;
}

function dateLabel(date = new Date()) {
  return DATE_LABEL_FORMATTER.format(date);
}

function dateFromKey(targetDateKey) {
  const [year, month, day] = targetDateKey.split('-').map(Number);

  return new Date(Date.UTC(year, month - 1, day));
}

function nextDateKey(targetDateKey) {
  const date = dateFromKey(targetDateKey);
  date.setUTCDate(date.getUTCDate() + TOMORROW_DAY_OFFSET);

  return date.toISOString().slice(0, targetDateKey.length);
}

function canonicalName(name) {
  return String(name || '').replace(BOOKING_SUFFIX, '').trim();
}

const RAFAEL_PROPERTIES = new Set([
  'Antero A7',
  'Pardais 205',
  'Silchoro 404',
  'Silchoro 1205',
  'Rua do Tenis'
]);

// Check if property belongs to Albufeira (Rafael).
function isRafaelProperty(name) {
  return RAFAEL_PROPERTIES.has(canonicalName(name));
}

// Resolve Airbnb message URL for a property name.
// Example: messageUrlFor('Pardais 205', map) => 'https://airbnb.com/...'
function messageUrlFor(name, messageMap = {}) {
  const clean = canonicalName(name);

  return messageMap[clean] || messageMap[name] || '';
}

function eventDateKey(rawDate) {
  if (!rawDate || typeof rawDate.value !== 'string') {
    return null;
  }

  if (rawDate.type === 'date') {
    return rawDate.value;
  }

  const parsed = new Date(rawDate.value);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  return dateKey(parsed);
}

function hasCheckout(events, targetDateKey) {
  if (!Array.isArray(events)) {
    return false;
  }

  return events.some((event) => eventDateKey(event?.end) === targetDateKey);
}

function activitiesForDate(events, targetDateKey) {
  if (!Array.isArray(events)) {
    return [];
  }

  const activities = new Set();
  for (const event of events) {
    if (eventDateKey(event?.start) === targetDateKey) {
      activities.add(ENTRY_LABEL);
    }

    if (eventDateKey(event?.end) === targetDateKey) {
      activities.add(EXIT_LABEL);
    }
  }

  return [ENTRY_LABEL, EXIT_LABEL].filter((label) => activities.has(label));
}

function countLabel(stays) {
  const labels = stays.flatMap((stay) => stay.activities);
  const entries = labels.filter((label) => label === ENTRY_LABEL).length;
  const exits = labels.filter((label) => label === EXIT_LABEL).length;
  const parts = [];

  if (entries > 0) {
    parts.push(`${entries} ${entries === 1 ? 'entrada' : 'entradas'}`);
  }

  if (exits > 0) {
    parts.push(`${exits} ${exits === 1 ? 'saída' : 'saídas'}`);
  }

  return parts.join(' · ');
}

// Render title as link if messageUrl exists, otherwise plain text.
function renderTitle(stay) {
  if (!stay?.messageUrl) {
    const title = document.createElement('span');
    title.className = 'today-item-name';
    title.textContent = stay?.name || '';

    return title;
  }

  const link = document.createElement('a');
  link.className = 'today-item-name today-item-name-link';
  link.href = stay.messageUrl;
  link.target = LINK_TARGET_BLANK;
  link.rel = LINK_REL_EXTERNAL;
  link.textContent = stay.name;
  link.title = 'Abrir mensagens Airbnb';
  link.setAttribute('aria-label', `${stay.name}, abrir mensagens Airbnb numa nova aba`);

  return link;
}

function renderDay(prefix, stays, warningCount) {
  const list = document.getElementById(`${prefix}List`);
  const emptyState = document.getElementById(`${prefix}EmptyState`);
  const count = document.getElementById(`${prefix}Count`);

  list.innerHTML = '';
  for (const stay of stays) {
    const item = document.createElement('li');
    item.className = 'today-item';

    const name = renderTitle(stay);
    item.appendChild(name);

    const activities = document.createElement('span');
    activities.className = 'today-item-activities';
    activities.textContent = stay.activities.join(' · ');
    item.appendChild(activities);

    list.appendChild(item);
  }

  list.hidden = stays.length === 0;
  emptyState.hidden = stays.length > 0 || warningCount > 0;
  count.textContent = countLabel(stays);
}

function mergeResults(results) {
  const stays = new Map();

  // Multiple booking feeds for one property produce one combined entry.
  for (const result of results) {
    if (result.error) {
      continue;
    }

    if (!stays.has(result.name)) {
      stays.set(result.name, {
        name: result.name,
        today: new Set(),
        tomorrow: new Set()
      });
    }

    const stay = stays.get(result.name);
    result.today.forEach((label) => stay.today.add(label));
    result.tomorrow.forEach((label) => stay.tomorrow.add(label));
  }

  return [...stays.values()];
}

// Format stays for a specific day key.
function formatDayStays(stays, dayKey, messageMap) {
  return stays
    .filter((stay) => stay[dayKey].size > 0)
    .map((stay) => ({
      activities: [...stay[dayKey]],
      messageUrl: messageUrlFor(stay.name, messageMap),
      name: stay.name
    }));
}

function filterStays(stays, group) {
  if (group === STAY_GROUP_RAFAEL) {
    return stays.filter((stay) => isRafaelProperty(stay.name));
  }

  return stays.filter((stay) => !isRafaelProperty(stay.name));
}

async function loadToday(todayDateKey = dateKey()) {
  const stayGroup = document.documentElement.dataset.stayGroup || '';
  const tomorrowDateKey = nextDateKey(todayDateKey);
  const manifest = await calendarData.readManifest();
  if (!calendarData.canUseSnapshot(manifest.generatedAt)) {
    throw new Error('Dados atualizados indisponíveis');
  }

  const staleSourceIds = new Set(manifest.staleCalendars.map((calendar) => calendar?.id));
  const [calendars, messageMap] = await Promise.all([
    calendarData.readIndex(),
    calendarData.readMessages().catch(() => ({}))
  ]);
  const pageCalendars = filterStays(calendars, stayGroup);
  const results = await Promise.all(pageCalendars.map(async (calendar) => {
    try {
      if (staleSourceIds.has(calendar.id)) {
        throw new Error('Dados atualizados indisponíveis');
      }
      const events = await calendarData.readSnapshot(calendar.sourcePath);

      return {
        error: false,
        name: canonicalName(calendar.name),
        today: activitiesForDate(events, todayDateKey),
        tomorrow: activitiesForDate(events, tomorrowDateKey)
      };
    } catch {
      return { error: true, name: '', today: [], tomorrow: [] };
    }
  }));

  const stays = mergeResults(results);
  const warnings = [];
  if (calendarData.isStale(manifest.generatedAt)) {
    warnings.push(`Última atualização: ${SYNC_LABEL_FORMATTER.format(manifest.generatedAt)} (desatualizado).`);
  }
  if (results.some((result) => result.error)) {
    warnings.push('Não foi possível verificar alguns calendários.');
  }

  renderDay('today', formatDayStays(stays, 'today', messageMap), warnings.length);
  renderDay('tomorrow', formatDayStays(stays, 'tomorrow', messageMap), warnings.length);
  const banner = document.getElementById('errorBanner');
  banner.hidden = warnings.length === 0;
  banner.textContent = warnings.join(' ');
}

async function initToday() {
  const todayDateKey = dateKey();
  const tomorrowDateKey = nextDateKey(todayDateKey);
  document.getElementById('todayDate').textContent = dateLabel(dateFromKey(todayDateKey));
  document.getElementById('tomorrowDate').textContent = dateLabel(dateFromKey(tomorrowDateKey));

  try {
    await loadToday(todayDateKey);
  } catch {
    const banner = document.getElementById('errorBanner');
    banner.hidden = false;
    banner.textContent = 'Não foi possível carregar as entradas e saídas.';

    const lists = [
      'todayList',
      'tomorrowList',
      'todayEmptyState',
      'tomorrowEmptyState'
    ];
    for (const id of lists) {
      const el = document.getElementById(id);
      if (el) {
        el.hidden = true;
      }
    }

    const counts = ['todayCount', 'tomorrowCount'];
    for (const id of counts) {
      const el = document.getElementById(id);
      if (el) {
        el.textContent = '';
      }
    }
  } finally {
    document.getElementById('loadingMsg').hidden = true;
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => calendarData.startRefresh(initToday));
}

if (typeof module !== 'undefined') {
  module.exports = {
    activitiesForDate,
    canonicalName,
    dateKey,
    filterStays,
    hasCheckout,
    isRafaelProperty,
    messageUrlFor,
    nextDateKey,
    renderTitle
  };
}
