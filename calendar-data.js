const calendarData = (() => {
  const MINUTE_MS = 60_000;
  const SYNC_INTERVAL_HOURS = 1;
  const MINUTES_PER_HOUR = 60;
  const SYNC_GRACE_MINUTES = 15;
  const MAX_SNAPSHOT_AGE_MS = (SYNC_INTERVAL_HOURS * MINUTES_PER_HOUR + SYNC_GRACE_MINUTES) * MINUTE_MS;
  const REQUEST_TIMEOUT_MS = 15_000;
  const STATIC_DATA_DIR = 'data';
  const appRoot = document.documentElement.dataset.appRoot || '.';
  const publishedSnapshots = document.documentElement.dataset.snapshotPolicy === 'published';
  const rootUrl = new URL(appRoot.endsWith('/') ? appRoot : appRoot + '/', window.location.href);

  async function readJson(relativePath) {
    const url = new URL(relativePath, rootUrl);
    // Use a new URL to bypass shared caches and detect the old offline fallback.
    url.searchParams.set('_cb', Date.now() + '-' + Math.random().toString(36).slice(2));
    const response = await fetch(url, {
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });

    if (!response.ok) {
      throw new Error('HTTP ' + response.status);
    }
    if (response.url !== url.href) {
      throw new Error('Resposta atualizada indisponível');
    }

    return response.json();
  }

  async function readManifest() {
    const manifest = await readJson(STATIC_DATA_DIR + '/manifest.json');
    const generatedAt = new Date(manifest.generatedAt || NaN);

    return {
      generatedAt: Number.isNaN(generatedAt.getTime()) ? null : generatedAt,
      staleCalendars: Array.isArray(manifest.staleCalendars) ? manifest.staleCalendars : []
    };
  }

  function isStale(generatedAt, now = new Date()) {
    return !generatedAt || now.getTime() - generatedAt.getTime() > MAX_SNAPSHOT_AGE_MS;
  }

  // Pages schedules can slip, so keep the last published snapshot visible.
  function canUseSnapshot(generatedAt) {
    return Boolean(generatedAt) && (publishedSnapshots || !isStale(generatedAt));
  }

  function readSnapshot(filename) {
    return readJson(STATIC_DATA_DIR + '/' + filename);
  }

  function readIndex() {
    return readJson(STATIC_DATA_DIR + '/calendars.json');
  }

  function readMessages() {
    return readJson('airbnb-messages.json');
  }

  async function updateOldWorker() {
    const workers = navigator.serviceWorker;
    if (!workers) {
      return;
    }

    const registration = await workers.getRegistration();
    const legacyUrl = new URL('sw.js', rootUrl).href;
    if (registration?.scope === rootUrl.href && registration.active?.scriptURL === legacyUrl) {
      await registration.update();
    }
  }

  // Refresh visible tabs and coalesce events while a request is in flight.
  function startRefresh(load) {
    let pending = null;
    function refresh() {
      if (document.hidden || pending) {
        return;
      }

      pending = load().catch((error) => {
        console.error('A atualização automática falhou:', error);
      }).finally(() => {
        pending = null;
      });
    }

    updateOldWorker().catch((error) => {
      console.error('Não foi possível desativar o modo offline:', error);
    });
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) {
        refresh();
      }
    });
    window.addEventListener('online', refresh);
    window.addEventListener('offline', refresh);
    window.setInterval(refresh, MINUTE_MS);
    refresh();

    return refresh;
  }

  return {
    rootUrl,
    SYNC_INTERVAL_HOURS,
    isStale,
    canUseSnapshot,
    readManifest,
    readSnapshot,
    readIndex,
    readMessages,
    startRefresh
  };
})();
