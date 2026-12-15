'use strict';

jest.mock('../lib/app/analysis', () => ({ execute: jest.fn() }));
jest.mock('../lib/core/yida-client', () => ({ createYidaClient: () => ({}) }));
const { execute } = require('../lib/app/analysis');
const { planReportLayout } = require('../lib/report/content-layout');
const { buildReportSchema } = require('../lib/report/chart-builder');

const chart = {
  type: 'funnel', title: '转化', cubeCode: 'FORM_TEST', w: 3,
  xField: { fieldCode: 'stage', dataType: 'STRING', aliasName: '阶段', orderType: 'ASC' },
  yField: [{ fieldCode: 'value', dataType: 'DOUBLE', aliasName: '人数', aggregateType: 'SUM' }],
};
function sample(count, label = '阶段') {
  execute.mockResolvedValueOnce({ result: { rows: Array.from({ length: count }, (_, i) => ({ category: label + i })) } });
}
const plan = charts => planReportLayout({}, 'APP_TEST', charts);
beforeEach(() => execute.mockReset());

test.each([[3, 26], [9, 40], [60, 51]])('sizes paired funnels for %i stages with a bounded shared query', async (count, height) => {
  sample(count);
  const cards = await plan([chart, { ...chart, type: 'analysis', layoutHint: { kind: 'funnel' } }]);
  expect(cards.map(item => item.h)).toEqual([height, height]);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute.mock.calls[0][0].config.limit).toBe(32);
  expect(chart.h).toBeUndefined();
  expect(JSON.stringify(cards)).not.toContain('阶段0');
});

test('reserves more axis space for long categories at the same width', async () => {
  const bar = { ...chart, type: 'bar' };
  sample(9, '短');
  const [short] = await plan([bar]);
  sample(9, '这是很长的渠道名称');
  const [long] = await plan([bar]);
  expect(long.h).toBeGreaterThan(short.h);
});

test('skips explicit heights and aligns similar automatic heights', async () => {
  const manual = { ...chart, h: 27 };
  expect(await plan([manual])).toEqual([manual]);
  expect(execute).not.toHaveBeenCalled();
  sample(7);
  const [a, b, c] = await plan([chart, { ...chart, layoutHint: { headerHeight: 64 } }, manual]);
  expect(a.h).toBe(b.h);
  expect(c.h).toBe(27);
});

test('falls back for unavailable sampling but propagates identity errors', async () => {
  execute.mockRejectedValueOnce({ code: 'ANALYSIS_API_ERROR' });
  expect((await plan([chart]))[0].h).toBeGreaterThan(0);
  execute.mockRejectedValueOnce({ code: 'IDENTITY_CHANGED' });
  await expect(plan([chart])).rejects.toMatchObject({ code: 'IDENTITY_CHANGED' });
});

test('emits viewer-only container layout and ordered stages', () => {
  const page = buildReportSchema('对比', [chart], 'REPORT_TEST', 'tenant').pages[0].componentsTree[0];
  expect(page.css).toContain('.render-engine-container .' + page.props.className + ' > .vc-rootcontent');
  expect(page.css).toContain('@container report-grid (max-width: 700px)');
  expect(page.css).toContain('flex-direction: column');
  expect(JSON.stringify(page)).toMatch(/"orderByList":\[\{[^}]*"orderType":"ASC"/);
});
