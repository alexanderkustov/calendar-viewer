const { createHash } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const ASSETS = new Set(['calendar-data.js', 'main.js', 'today.js', 'style.css', 'favicon.png', 'manifest.webmanifest']);
const ASSET_LINK = /(\b(?:src|href)="(?:\.\.?\/)+)([^/"?]+)(?:\?v=[\da-f]+)?"/g;
const APP_HTML = /<html\b[^>]*\bdata-app-root="[^"]*"[^>]*>/i;
const PUBLISHED_POLICY = 'data-snapshot-policy="published"';
const siteDir = process.argv[2];

async function versionAssets() {
  const files = await fs.readdir(siteDir, { recursive: true });
  const versions = new Map();

  for (const file of files.filter((name) => ASSETS.has(name))) {
    const content = await fs.readFile(path.join(siteDir, file));
    versions.set(file, createHash('sha256').update(content).digest('hex'));
  }

  // A new asset URL keeps a newly published page from loading older code or styles.
  for (const page of files.filter((name) => path.basename(name) === 'index.html')) {
    const filename = path.join(siteDir, page);
    const html = await fs.readFile(filename, 'utf8');
    const versioned = html.replace(ASSET_LINK, (link, prefix, asset) => {
      if (!versions.has(asset)) {
        return link;
      }

      return prefix + asset + '?v=' + versions.get(asset) + '"';
    });
    // Only the staged Pages HTML opts into displaying stale snapshots.
    const published = versioned.replace(APP_HTML, (tag) => {
      if (tag.includes(PUBLISHED_POLICY)) {
        return tag;
      }

      return tag.slice(0, -1) + ' ' + PUBLISHED_POLICY + '>';
    });
    await fs.writeFile(filename, published);
  }
}

versionAssets().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
