# Calendar Viewer

A lightweight vanilla JavaScript calendar timeline viewer published as a static site.

## How it works

- GitHub Actions schedules `npm run sync:calendars` hourly and then deploys GitHub Pages.
- `scripts/sync-static-data.js` fetches each remote iCal feed, converts it to `data/calendar-<id>.json`, and updates `data/calendars.json` plus `data/manifest.json`.
- The browser only reads those generated JSON files.
- Calendar requests bypass browser caches. A retiring service worker removes old offline copies.
- `server.js` is only a tiny local preview server for `npm start`.

## Files

- `calendar-sources.js` — source iCal feed list.
- `calendar-snapshot.js` — Node helpers for fetching feeds and converting iCal to JSON snapshots.
- `main.js` — browser-side loading, rendering, and occupancy calculations.
- `server.js` — local static preview server.
- `scripts/sync-static-data.js` — scheduled/manual snapshot generator.

## Run locally

Run in one command (sync first, then start server):

```bash
npm run dev
```

Or run manually:

```bash
npm run sync:calendars
npm start
```

Then open:

- `http://localhost:3000`
- `http://localhost:3000/albufeira/`
- `http://localhost:3000/mama/1/`
- `http://localhost:3000/mama/2/`
- `http://localhost:3000/aljezur/`
- `http://localhost:3000/today/`
- `http://localhost:3000/data/stays.json`

## Local stays JSON

The local preview serves `/data/stays.json` after a sync. Each property has a `name`, a URL-friendly `slug` (e.g. `pardais-205`), and stays with `checkIn`, `checkOut` (both `YYYY-MM-DD`), and `nights`. The file includes the sync timestamp (`generatedAt`) and is excluded from Git and GitHub Pages.

The feed includes active and upcoming reservations, including checkouts on the Lisbon date of the sync. `incomplete: true` means a property has an unavailable feed.

## Configuration

- Edit `CALENDARS` in `calendar-sources.js` to change source feeds.
- Set `shortName` on a feed to rename its property in the stays JSON. Feeds with the same property name share one entry.
- Edit `CALENDARS_META` in `main.js` to map source feeds onto property rows.
- Keep `CALENDARS` and `CALENDARS_META` in sync when adding or removing sources.
- Edit `LOCATION_ROUTES` in `main.js` to control tabs and route views. Routes with the same `tabGroup` appear together.
- `/mama/` redirects to `/mama/1/`.
- `/mama/3/` redirects to `/aljezur/`.
- Edit `MAX_DAYS_AHEAD` and `INITIAL_VISIBLE_MONTHS` in `main.js` to tune the default horizon.

## Refreshing data

- Run `npm run sync:calendars` to refresh the committed snapshots manually.
- The sync stages a new `data/` directory. Failed feeds are marked unavailable in the manifest and omitted from the published files.
- Snapshots expire after 75 minutes. Visible tabs check for updates every minute and on return or reconnection.
- GitHub schedules the source sync at :17 UTC each hour and may delay runs.

## Deploy

Scheduled refreshes and manual deploys share one workflow. It syncs and commits snapshots, reports unavailable feeds, then publishes the artifact in a separate job.

The workflow versions asset URLs by content. GitHub Pages controls cache headers for published files. The local preview sends `Cache-Control: no-store`.

## Notes

- The calendar viewer's source snapshots are public on GitHub Pages.
- On smaller screens, the month grid uses larger labels and rows, with a swipe hint for additional properties. Dates stay visible while scrolling horizontally; tap bookings for stay details.
- Each month exposes table semantics, and every stay has one keyboard-accessible details control.
- The interface labels and dates are shown in Portuguese (`pt-PT`).
