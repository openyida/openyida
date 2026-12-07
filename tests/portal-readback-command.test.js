'use strict';

jest.mock('../lib/core/yida-client', () => ({ createYidaClient: jest.fn(), unwrapYidaResponse: value => value }));
jest.mock('../lib/app/get-form-config', () => ({ fetchFormSchemaInfo: jest.fn(async () => ({ formType: 'portal' })) }));
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createYidaClient } = require('../lib/core/yida-client');
const { applyPortalConfig } = require('../lib/app/portal-schema');
const { run } = require('../lib/app/portal');

describe('portal save readback receipts', () => {
  let file, dir, schema, client, output;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-command-'));
    file = path.join(dir, 'reset.json');
    fs.writeFileSync(file, JSON.stringify({ theme: { themeCardRadius: null } }));
    schema = applyPortalConfig({ pages: [{}] }, { theme: { themeCardRadius: 17 } }, { appType: 'APP_TEST', formUuid: 'FORM-TEST' }).schema;
    schema.gmtModified = 100;
    client = { getAuthRef: () => ({}), get: jest.fn(async () => schema), postFormOnce: jest.fn(async () => ({})) };
    createYidaClient.mockReturnValue(client);
    output = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  });
  afterEach(() => { output.mockRestore(); fs.rmSync(dir, { recursive: true, force: true }); });
  const args = () => ['configure', 'APP_TEST', 'FORM-TEST', file, '--expected-revision', '100'];

  const entryConfig = () => ({ tiles: [{ key: 'entry', componentName: 'CC_PortalQuickEntryView',
    props: { content: [{ linkType: 'url', url: 'https://example.com/customers', title: { type: 'i18n', zh_CN: '客户' } }] },
  }] });

  test('dry-run and save use the same default icon and repeat without another write', async () => {
    fs.writeFileSync(file, JSON.stringify(entryConfig()));
    await run([...args(), '--dry-run']);
    const preview = JSON.parse(output.mock.calls.at(-1)[0]);
    expect(preview.tiles[0].props.content[0].icon).toMatchObject({ type: 'icon', value: 'yingyong' });
    expect(client.postFormOnce).not.toHaveBeenCalled();
    client.postFormOnce.mockImplementation(async (_url, build) => {
      schema = JSON.parse(build({ csrfToken: 'test' }).content);
      schema.gmtModified = 101;
      return {};
    });
    await run(args());
    expect(JSON.parse(output.mock.calls.at(-1)[0])).toMatchObject({ readbackVerified: true, changed: true, tiles: preview.tiles });
    await run(['configure', 'APP_TEST', 'FORM-TEST', file, '--expected-revision', '101']);
    expect(JSON.parse(output.mock.calls.at(-1)[0])).toMatchObject({ readbackVerified: true, changed: false });
    expect(client.postFormOnce).toHaveBeenCalledTimes(1);
  });

  test('rejects malformed entry icons before sending a save request', async () => {
    const config = entryConfig();
    config.tiles[0].props.content[0].icon = { type: 'img' };
    fs.writeFileSync(file, JSON.stringify(config));
    await expect(run(args())).rejects.toMatchObject({ code: 'PORTAL_CONFIG_INVALID' });
    expect(client.postFormOnce).not.toHaveBeenCalled();
  });

  test('reports an applied but unverified save if readback loses the generated icon', async () => {
    fs.writeFileSync(file, JSON.stringify(entryConfig()));
    client.postFormOnce.mockImplementation(async (_url, build) => {
      schema = JSON.parse(build({ csrfToken: 'test' }).content);
      delete schema.pages[0].componentsTree[0].children[0].children[0].props.content[0].icon;
      schema.gmtModified = 101;
      return {};
    });
    await expect(run(args())).rejects.toMatchObject({ code: 'PORTAL_READBACK_UNVERIFIED', details: {
      stage: 'compare', sideEffectState: 'applied', retrySafe: false,
      mismatches: expect.arrayContaining([expect.objectContaining({ path: expect.stringMatching(/\.props\.content\[0\]\.icon$/) })]),
    } });
    expect(client.postFormOnce).toHaveBeenCalledTimes(1);
  });

  test('accepts omitted inheritance, then skips an unchanged repeat', async () => {
    client.postFormOnce.mockImplementation(async (_url, build) => {
      schema = JSON.parse(build({ csrfToken: 'test' }).content);
      delete schema.pages[0].componentsTree[0].props.themeCardRadius;
      schema.gmtModified = 101;
      return {};
    });
    await run(args());
    expect(JSON.parse(output.mock.calls.at(-1)[0])).toMatchObject({ readbackVerified: true, changed: true });
    await run(['configure', 'APP_TEST', 'FORM-TEST', file, '--expected-revision', '101']);
    expect(JSON.parse(output.mock.calls.at(-1)[0])).toMatchObject({ readbackVerified: true, changed: false });
    expect(client.postFormOnce).toHaveBeenCalledTimes(1);
  });

  test('retained custom values report paths and applied state without retrying', async () => {
    await expect(run(args())).rejects.toMatchObject({ code: 'PORTAL_READBACK_UNVERIFIED', details: {
      stage: 'compare', sideEffectState: 'applied', retrySafe: false, mismatches: [{ path: 'theme.themeCardRadius' }],
    } });
    expect(client.postFormOnce).toHaveBeenCalledTimes(1);
  });

  test('read failure retains a safe cause code distinct from mismatch', async () => {
    client.get.mockResolvedValueOnce(schema).mockRejectedValueOnce(Object.assign(new Error('private request details'), { code: 'ETIMEDOUT' }));
    await expect(run(args())).rejects.toMatchObject({ code: 'PORTAL_READBACK_UNVERIFIED', details: {
      stage: 'read', causeCode: 'ETIMEDOUT', retrySafe: false,
    } });
  });
});
