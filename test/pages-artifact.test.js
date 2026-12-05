const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const PROJECT_DIR = path.join(__dirname, '..');
const ALJEZUR_STAGE_COMMAND = 'cp -R aljezur _site/';
const TODAY_STAGE_COMMANDS = [
  'cp today.js _site/',
  'cp airbnb-messages.json _site/',
  'cp -R today _site/',
  'cp -R rafael _site/'
];
const FRESHNESS_STAGE_COMMANDS = [
  'cp calendar-data.js _site/',
  'cp sw.js _site/',
  'node scripts/version-assets.js _site'
];
const REFRESH_WORKFLOW = '.github/workflows/refresh-calendars.yml';
const DEPLOY_WORKFLOWS = [REFRESH_WORKFLOW];

test('manual and hourly deployments use the same serialized refresh', async () => {
  const [refresh, manual] = await Promise.all([
    fs.readFile(path.join(PROJECT_DIR, REFRESH_WORKFLOW), 'utf8'),
    fs.readFile(path.join(PROJECT_DIR, '.github/workflows/deploy-pages.yml'), 'utf8')
  ]);

  assert.ok(manual.includes(`uses: ./${REFRESH_WORKFLOW}`));
  assert.match(refresh, /^  workflow_call:/m);
  assert.match(refresh, /cron: "17 \* \* \* \*"/);
  assert.match(refresh, /cancel-in-progress: false/);
  assert.ok(refresh.indexOf('npm run sync:calendars') < refresh.indexOf('actions/deploy-pages@'));
  assert.match(refresh, /^  deploy:\s+needs: refresh/m);
  assert.match(refresh, /artifact_name: \$\{\{ needs\.refresh\.outputs\.artifact_name \}\}/);
});

test('stays JSON is excluded from Git and Pages', async () => {
  const [workflow, gitignore] = await Promise.all([
    fs.readFile(path.join(PROJECT_DIR, REFRESH_WORKFLOW), 'utf8'),
    fs.readFile(path.join(PROJECT_DIR, '.gitignore'), 'utf8')
  ]);

  assert.match(gitignore, /^\/data\/stays\.json$/m);
  const copy = workflow.indexOf('cp -R data _site/');
  const exclude = workflow.indexOf('rm -f _site/data/stays.json');
  const upload = workflow.indexOf('actions/upload-pages-artifact@');
  assert.ok(copy >= 0 && copy < exclude && exclude < upload);
});

for (const workflowPath of DEPLOY_WORKFLOWS) {
  test(`${path.basename(workflowPath)} stages Aljezur`, async () => {
    const workflow = await fs.readFile(path.join(PROJECT_DIR, workflowPath), 'utf8');

    assert.ok(workflow.includes(ALJEZUR_STAGE_COMMAND), `${workflowPath} omits Aljezur`);
  });

  test(`${path.basename(workflowPath)} stages today`, async () => {
    const workflow = await fs.readFile(path.join(PROJECT_DIR, workflowPath), 'utf8');

    for (const command of TODAY_STAGE_COMMANDS) {
      assert.ok(workflow.includes(command), `${workflowPath} omits ${command}`);
    }
  });

  test(`${path.basename(workflowPath)} stages freshness changes`, async () => {
    const workflow = await fs.readFile(path.join(PROJECT_DIR, workflowPath), 'utf8');

    for (const command of FRESHNESS_STAGE_COMMANDS) {
      assert.ok(workflow.includes(command), `${workflowPath} omits ${command}`);
    }
  });
}

test('staged asset URLs change with the asset content on root and nested pages', async (t) => {
  const siteDir = await fs.mkdtemp(path.join(os.tmpdir(), 'calendar-site-'));
  t.after(() => fs.rm(siteDir, { recursive: true, force: true }));

  const asset = path.join(siteDir, 'main.js');
  const index = path.join(siteDir, 'index.html');
  const nested = path.join(siteDir, 'mama/1/index.html');
  await fs.mkdir(path.dirname(nested), { recursive: true });
  await fs.writeFile(asset, 'first version');
  await fs.writeFile(index, '<html data-app-root="."><script src="./main.js"></script></html>');
  await fs.writeFile(nested, '<html data-app-root="../.."><script src="../../main.js"></script></html>');

  const versionAssets = () => execFileSync(process.execPath, [
    path.join(PROJECT_DIR, 'scripts/version-assets.js'), siteDir
  ]);

  versionAssets();
  const rootUrl = await fs.readFile(index, 'utf8');
  const nestedUrl = await fs.readFile(nested, 'utf8');
  const [, version] = rootUrl.match(/main\.js\?v=([\da-f]+)"/);
  assert.ok(nestedUrl.includes(`../../main.js?v=${version}"`));
  assert.match(rootUrl, /data-snapshot-policy="published"/);
  assert.match(nestedUrl, /data-snapshot-policy="published"/);

  await fs.writeFile(asset, 'second version');
  versionAssets();
  const updated = await fs.readFile(index, 'utf8');
  assert.notEqual(updated, rootUrl);
  assert.equal(updated.match(/data-snapshot-policy="published"/g).length, 1);
});
