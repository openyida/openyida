'use strict';

// Use a test process form with an instance and no custom detail. Run form-detail layout
// with {}, publish it and save the --apply JSON result. With a Chinese PC session run:
// node scripts/e2e-real/process/detail-tabs.js <publish-result.json> <process-instance-id>
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createAuthRef } = require('../../../lib/core/yida-client');
const { verify } = require('../../../lib/app/form-detail-verify');

async function checkProcessDetailTabs(page) {
  let updateLoop = false;
  page.on('console', message => {
    if (message.text().includes('Maximum update depth exceeded')) { updateLoop = true; }
  });
  // Scope clicks to the tab strip to avoid the separate comment action.
  const tabs = page.locator('.yida-detail-tabs');
  const selected = name => tabs.getByRole('tab', { name, exact: true, selected: true });
  const visible = { state: 'visible', timeout: 5000 };
  await selected('审批进度').waitFor(visible);
  for (let round = 0; round < 2; round++) {
    for (const name of ['评论', '变更记录', '审批进度']) {
      await tabs.getByRole('tab', { name, exact: true }).click({ timeout: 5000 });
      await selected(name).waitFor(visible);
      await tabs.getByRole('tabpanel').waitFor(visible);
      assert.ok(!updateLoop, 'Repeated React state updates in process detail');
    }
  }
}

async function run(file, instance) {
  assert.ok(file && instance, 'Expected publish-result.json and process instance ID');
  const result = JSON.parse(fs.readFileSync(file, 'utf8'));
  const { appType, formUuid, formType, current } = result;
  assert.ok(result.action === 'publish' && result.readbackVerified && formType === 'process' && current?.enabled);
  assert.ok(/^APP_[A-Za-z0-9_-]+$/.test(appType) && /^FORM-[A-Za-z0-9_-]+$/.test(formUuid));
  const { designId, version } = current;
  return verify(createAuthRef(), { appType, formUuid }, instance,
    { formType, designId, version, blocks: ['DetailTabs', 'DetailFlowButtonGroup'] }, checkProcessDetailTabs);
}

if (require.main === module) {
  run(...process.argv.slice(2)).then(() => console.log('Process detail tabs passed two rounds.')).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { checkProcessDetailTabs, run };
