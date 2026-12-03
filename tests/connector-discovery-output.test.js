'use strict';

jest.mock('../lib/connector/api', () => ({
  getAuthRef: jest.fn(() => ({ tenant: 'test' })),
  printTable: jest.fn(),
  listConnectors: jest.fn(),
  findConnectorById: jest.fn(),
  getConnectorDetail: jest.fn(),
}));

const api = require('../lib/connector/api');
const connectorList = require('../lib/connector/connector-list');
const connectorActions = require('../lib/connector/connector-list-actions');

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

test('connector list outputs one safe JSON payload with --json', async () => {
  api.listConnectors.mockResolvedValue({ total: 24, connectors: [{
    id: 12,
    connectorName: 'Http_orders',
    displayName: '订单',
    connectorMode: 5,
    creator: 'user',
    credentials: { token: 'unpublished' },
  }] });

  const result = await connectorList.run(['--json', '--keyword', '订单', '--page-size', '20']);

  expect(api.listConnectors).toHaveBeenCalledWith(expect.objectContaining({
    keyword: '订单', type: 'mine', pageSize: 20,
  }), { tenant: 'test' });
  expect(result).toEqual({ success: true, total: 24, connectors: [{
    id: 12, connectorName: 'Http_orders', displayName: '订单', connectorMode: 5,
  }] });
  expect(console.log.mock.calls).toEqual([[JSON.stringify(result)]]);
  expect(api.printTable).not.toHaveBeenCalled();
});

test('connector list preserves its human table by default', async () => {
  api.listConnectors.mockResolvedValue({ total: 1, connectors: [{ id: 12, displayName: '订单' }] });
  await connectorList.run([]);
  expect(api.printTable).toHaveBeenCalledTimes(1);
});

test('connector list-actions emits the previous JSON shape without table or status text', async () => {
  const operations = [{ operationId: 'find', summary: '查订单', method: 'GET' }];
  api.findConnectorById.mockResolvedValue({ connectorName: 'Http_orders' });
  api.getConnectorDetail.mockResolvedValue({ operations: JSON.stringify(operations) });

  const result = await connectorActions.run(['12', '--json']);

  expect(result).toEqual({ success: true, connectorId: '12', operations });
  expect(console.log.mock.calls).toEqual([[JSON.stringify(result)]]);
  expect(api.printTable).not.toHaveBeenCalled();
});
