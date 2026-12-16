'use strict';

const fs = require('fs');
const path = require('path');
const { validateReportConfig } = require('../lib/report/validation');
const { assertReportLayout, packReportLayout } = require('../lib/report/layout');

test('the shared report field guide contains executable chart configurations', () => {
  const guide = fs.readFileSync(path.join(__dirname, '..', 'yida-skills', 'references', 'report-field-config-guide.md'), 'utf8');
  const examples = [...guide.matchAll(/```json\s*\n([\s\S]*?)\n```/g)]
    .filter(([, source]) => source.trim().startsWith('['))
    .map(([, source]) => JSON.parse(source));

  expect(examples.length).toBeGreaterThan(0);
  for (const charts of examples) {
    expect(validateReportConfig(charts)).toEqual({ ok: true, issues: [] });
    const layout = packReportLayout(charts.map((chart, index) => ({
      i: `example-${index}`,
      w: chart.w,
      h: chart.h,
    })));
    expect(() => assertReportLayout(layout)).not.toThrow();
  }
});
