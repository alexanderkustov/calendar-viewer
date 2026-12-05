const fs = require("fs/promises");
const path = require("path");

const { CALENDARS } = require("../calendar-sources.js");
const { buildCalendarSnapshot, fetchUrl } = require("../calendar-snapshot.js");
const { buildStaySnapshot } = require("../stay-snapshot.js");

const DATA_DIR = path.join(__dirname, "..", "data");
const FETCH_TIMEOUT_MS = 30_000;
const FETCH_RETRIES = 2;
const FETCH_RETRY_DELAY_MS = 1_500;
const SOURCE_BATCH_SIZE = 4;
const STAYS_FILE = "stays.json";
const MANAGED_DATA_FILES = new Set(["calendars.json", "manifest.json", STAYS_FILE]);
const CALENDAR_FILE_PATTERN = /^calendar-\d+\.(ics|json)$/;

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function isManagedDataEntry(entryName) {
  return MANAGED_DATA_FILES.has(entryName) || CALENDAR_FILE_PATTERN.test(entryName);
}

function formatErrorMessage(error) {
  if (error && typeof error.message === "string" && error.message.trim()) {
    return error.message.trim();
  }

  if (typeof error === "string" && error.trim()) {
    return error.trim();
  }

  return "Unknown fetch error";
}

async function fetchWithTimeout(targetUrl, timeoutMs = FETCH_TIMEOUT_MS, fetchCalendar = fetchUrl) {
  const controller = new AbortController();
  let timeoutId;

  try {
    return await Promise.race([
      fetchCalendar(targetUrl, { signal: controller.signal }),
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
          const error = new Error(`Request timed out after ${timeoutMs}ms`);
          reject(error);
          controller.abort(error);
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timeoutId);
  }
}

function sleep(delayMs) {
  return new Promise((resolve) => {
    setTimeout(resolve, delayMs);
  });
}

async function fetchWithRetry(
  targetUrl,
  {
    timeoutMs = FETCH_TIMEOUT_MS,
    retries = FETCH_RETRIES,
    retryDelayMs = FETCH_RETRY_DELAY_MS,
    fetchCalendar = fetchUrl,
    label = "calendar",
  } = {}
) {
  let lastError = null;

  for (let attempt = 1; attempt <= retries + 1; attempt += 1) {
    try {
      return await fetchWithTimeout(targetUrl, timeoutMs, fetchCalendar);
    } catch (error) {
      lastError = error;

      if (attempt > retries) {
        break;
      }

      const reason = formatErrorMessage(error);
      const delayMs = retryDelayMs * attempt;
      console.warn(`Fetch attempt ${attempt} failed for ${label}; retrying in ${delayMs}ms. ${reason}`);
      await sleep(delayMs);
    }
  }

  throw lastError;
}

async function copyPreservedDataEntries(sourceDir, targetDir) {
  if (!(await pathExists(sourceDir))) {
    return;
  }

  const entries = await fs.readdir(sourceDir, { withFileTypes: true });
  for (const entry of entries) {
    if (isManagedDataEntry(entry.name)) {
      continue;
    }

    await fs.cp(path.join(sourceDir, entry.name), path.join(targetDir, entry.name), {
      force: true,
      recursive: true,
    });
  }
}

function buildCalendarsIndex(calendars) {
  return calendars.map((calendar, id) => ({
    id,
    name: calendar.name,
    sourcePath: `calendar-${id}.json`,
  }));
}

function assertUniqueCalendarNames(calendars) {
  const names = new Set();
  // The daily view merges feeds by name, so duplicate names can hide a property.
  for (const { name } of calendars) {
    if (names.has(name)) {
      throw new Error(`Duplicate calendar name: ${name}`);
    }

    names.add(name);
  }
}

function buildManifest(calendars, staleCalendars = [], now = new Date()) {
  return {
    generatedAt: now.toISOString(),
    calendarCount: calendars.length,
    staleCalendarCount: staleCalendars.length,
    staleCalendars,
  };
}

async function writeCalendarSnapshotFile(targetPath, snapshotEvents) {
  await fs.writeFile(targetPath, `${JSON.stringify(snapshotEvents, null, 2)}\n`, "utf8");
}

async function syncCalendar(id, calendar, targetDir, fetchCalendar) {
  const label = `[${id}] ${calendar.name}`;
  console.log(`Fetching ${label}`);
  let snapshot;

  try {
    // Invalid iCal is retried under the same budget as transport failures.
    snapshot = await fetchWithRetry(calendar.url, {
      fetchCalendar: async (url, options) => buildCalendarSnapshot(await fetchCalendar(url, options)),
      label,
    });
  } catch (error) {
    const reason = formatErrorMessage(error);
    console.warn(`Failed to refresh ${label}. ${reason}`);
    return { failure: { id, name: calendar.name, reason } };
  }

  await writeCalendarSnapshotFile(path.join(targetDir, `calendar-${id}.json`), snapshot);
  return { snapshot };
}

async function writeSnapshotSet(
  targetDir,
  { calendars = CALENDARS, fetchCalendar = fetchUrl, existingDataDir = DATA_DIR } = {}
) {
  await fs.mkdir(targetDir, { recursive: true });
  await copyPreservedDataEntries(existingDataDir, targetDir);
  const results = [];

  // Bound parallel requests to fit the workflow timeout.
  for (let start = 0; start < calendars.length; start += SOURCE_BATCH_SIZE) {
    const batch = calendars.slice(start, start + SOURCE_BATCH_SIZE);
    const batchResults = await Promise.all(batch.map((calendar, offset) =>
      syncCalendar(start + offset, calendar, targetDir, fetchCalendar)
    ));
    results.push(...batchResults);
  }

  // Publish the stay list with the same timestamp and inputs as the raw snapshots.
  const staleCalendars = results.map(({ failure }) => failure).filter(Boolean);
  const manifest = buildManifest(calendars, staleCalendars);
  const snapshots = results.map(({ snapshot }) => snapshot);
  const stays = buildStaySnapshot(calendars, snapshots, manifest.generatedAt);

  await writeCalendarSnapshotFile(path.join(targetDir, "calendars.json"), buildCalendarsIndex(calendars));
  await writeCalendarSnapshotFile(path.join(targetDir, "manifest.json"), manifest);
  await writeCalendarSnapshotFile(path.join(targetDir, STAYS_FILE), stays);
}

function buildSwapDirPath(dataDir, label) {
  return path.join(
    path.dirname(dataDir),
    `${path.basename(dataDir)}-${label}-${process.pid}-${Date.now()}`
  );
}

async function replaceDataDirectory(stagedDir, dataDir = DATA_DIR) {
  const existingDataDir = await pathExists(dataDir);
  const backupDir = existingDataDir ? buildSwapDirPath(dataDir, "backup") : null;

  try {
    if (existingDataDir) {
      await fs.rename(dataDir, backupDir);
    }

    await fs.rename(stagedDir, dataDir);

    if (backupDir && (await pathExists(backupDir))) {
      await fs.rm(backupDir, { force: true, recursive: true });
    }
  } catch (error) {
    if (backupDir && (await pathExists(backupDir)) && !(await pathExists(dataDir))) {
      await fs.rename(backupDir, dataDir);
    }

    throw error;
  }
}

async function syncStaticData({
  calendars = CALENDARS,
  fetchCalendar = fetchUrl,
  dataDir = DATA_DIR,
} = {}) {
  assertUniqueCalendarNames(calendars);

  const dataParentDir = path.dirname(dataDir);
  const stagedDir = buildSwapDirPath(dataDir, "staged");

  await fs.mkdir(dataParentDir, { recursive: true });
  console.log(`Syncing ${calendars.length} calendar snapshots into ${dataDir}`);

  try {
    await writeSnapshotSet(stagedDir, { calendars, fetchCalendar, existingDataDir: dataDir });
    await replaceDataDirectory(stagedDir, dataDir);
    console.log("Calendar snapshot set generated.");
  } catch (error) {
    await fs.rm(stagedDir, { force: true, recursive: true });
    throw error;
  }
}

if (require.main === module) {
  syncStaticData().catch((error) => {
    console.error(`Sync failed: ${error.message}`);
    process.exitCode = 1;
  });
}

module.exports = {
  DATA_DIR,
  FETCH_RETRIES,
  FETCH_RETRY_DELAY_MS,
  FETCH_TIMEOUT_MS,
  assertUniqueCalendarNames,
  buildCalendarsIndex,
  buildManifest,
  copyPreservedDataEntries,
  fetchWithRetry,
  fetchWithTimeout,
  formatErrorMessage,
  isManagedDataEntry,
  pathExists,
  replaceDataDirectory,
  sleep,
  syncStaticData,
  writeCalendarSnapshotFile,
  writeSnapshotSet,
};
