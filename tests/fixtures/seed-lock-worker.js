'use strict';

const fs = require('fs');
const { acquireSeedReceiptLock } = require('../../lib/core/seed-receipt-lock');
const { run } = require('../../lib/core/data-seed');
const { buildWriteContract } = require('../../lib/app/form-data-contract');
const [mode, source] = process.argv.slice(2);
let release;
process.on('message', message => {
  if (message === 'release') {release?.(); process.exit(0);}
});

async function main() {
  if (mode === 'lock') {
    release = acquireSeedReceiptLock(source);
    process.send({ status: 'held' });
    return;
  }
  const contract = buildWriteContract({ content: { pages: [{ componentsTree: [
    { componentName: 'TextField', props: { fieldId: 'name' } },
  ] }] } });
  await run({ appType: 'APP_LOCK', formUuid: 'FORM-LOCK',
    options: { records_file: source, expect_form_name: '锁恢复验收' },
    identity: { baseUrl: 'https://example.test', corpId: 'corp', userId: 'user' },
    prepare: async () => contract,
    write: async record => {
      fs.appendFileSync(`${source}.writes`, record.name + '\n');
      if (record.name === 'B' && mode === 'unknown') {
        process.send({ status: 'paused' });
        await new Promise(() => {});
      }
      return { idVerified: true, formInstId: `ID-${record.name}` };
    },
    verify: async id => {
      if (id === 'ID-B' && mode === 'known') {
        process.send({ status: 'paused' });
        await new Promise(() => {});
      }
    },
  });
}
main().catch(error => process.send({ status: 'blocked', reason: error.lockReason || error.code || error.message }));
