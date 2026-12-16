'use strict';

const { isDeepStrictEqual } = require('node:util');
const { portalCatalog } = require('./portal-schema');

// Only these native theme bindings define null as inheritance. Missing values
// elsewhere, zero spacing and an empty background-image object remain distinct.
const inheritedFields = new Set(Object.keys(portalCatalog().theme.bindings.fields));

function portalSchemasEqual(first, second) {
  const normalize = schema => {
    const copy = JSON.parse(JSON.stringify(schema));
    const props = copy.pages?.[0]?.componentsTree?.[0]?.props;
    if (props) {
      for (const key of inheritedFields) { if (props[key] === null) { delete props[key]; } }
    }
    return copy;
  };
  return isDeepStrictEqual(normalize(first), normalize(second));
}

function findPortalReadbackMismatches(result, inspection) {
  const mismatches = [];
  function compare(expected, actual, path, inherit = false) {
    if (inherit && expected === null && actual === undefined) { return; }
    if (Array.isArray(expected)) {
      if (!Array.isArray(actual) || actual.length !== expected.length) { mismatches.push({ path }); return; }
      expected.forEach((value, index) => compare(value, actual[index], `${path}[${index}]`));
    } else if (expected && typeof expected === 'object') {
      if (!actual || typeof actual !== 'object') { mismatches.push({ path }); return; }
      // {} explicitly disables the image; it must not match an existing URL.
      if (path === 'theme.topPcImg' && !Object.keys(expected).length) {
        if (!isDeepStrictEqual(expected, actual)) { mismatches.push({ path }); }
        return;
      }
      for (const [key, value] of Object.entries(expected)) {
        compare(value, actual[key], `${path}.${key}`, path === 'theme' && inheritedFields.has(key));
      }
    } else if (!isDeepStrictEqual(expected, actual)) { mismatches.push({ path }); }
  }
  const saved = new Map(inspection.tiles.map(tile => [tile.fieldId, tile]));
  for (const tile of result.tiles) { compare(tile, saved.get(tile.fieldId), `tiles.${tile.fieldId}`); }
  if (Object.keys(result.theme).length) { compare(result.theme, inspection.theme, 'theme'); }
  if (result.mobileLayout && !isDeepStrictEqual(result.mobileLayout, inspection.mobileLayout)) {
    mismatches.push({ path: 'mobileLayout' });
  }
  return mismatches.slice(0, 50);
}

module.exports = { findPortalReadbackMismatches, portalSchemasEqual };
