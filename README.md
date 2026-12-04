# Calendar Viewer

A lightweight vanilla JavaScript calendar timeline viewer published as a static site.

## How it works

- GitHub Actions runs `npm run sync:calendars` every 3 hours and deploys GitHub Pages in the same workflow.
- `scripts/sync-static-data.js` fetches each remote iCal feed, converts it to `data/calendar-<id>.json`, and updates `data/calendars.json` plus `data/manifest.json`.
- The browser only reads those generated JSON files.
- The root calendar page caches its app shell and generated snapshots for offline use.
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

## Configuration

- Edit `CALENDARS` in `calendar-sources.js` to change source feeds.
- Edit `CALENDARS_META` in `main.js` to map source feeds onto property rows.
- Keep `CALENDARS` and `CALENDARS_META` in sync when adding or removing sources.
- Edit `LOCATION_ROUTES` in `main.js` to control tabs and route views. Routes with the same `tabGroup` appear together.
- `/mama/` redirects to `/mama/1/`.
- `/mama/3/` redirects to `/aljezur/`.
- Edit `MAX_DAYS_AHEAD` and `INITIAL_VISIBLE_MONTHS` in `main.js` to tune the default horizon.

## Refreshing data

- Run `npm run sync:calendars` to refresh the committed snapshots manually.
- The sync writes into a staged directory and swaps `data/` only after the full refresh succeeds.
- If a source fails after retries, the previous snapshot is preserved and the failure is recorded in `data/manifest.json`.
- The calendar shows time since the last snapshot and a minute-by-minute countdown to the next scheduled refresh (every 3 hours at :17 UTC). Publication may be delayed; open tabs check for new snapshots hourly.

## Deploy

GitHub Pages is deployed from the checked-in static files. The refresh workflow syncs `data/`, commits any changed snapshots, and deploys the site in the same run. The separate Pages workflow can still be triggered manually for a redeploy without syncing.

## Notes

- The generated `data/` files are public on GitHub Pages.
- There is no production API or live proxy anymore.
- On smaller screens, the month grid uses larger labels and rows, with a swipe hint for additional properties. Dates stay visible while scrolling horizontally; tap bookings for stay details.
- Each month exposes table semantics, and every stay has one keyboard-accessible details control.
- The interface labels and dates are shown in Portuguese (`pt-PT`).
