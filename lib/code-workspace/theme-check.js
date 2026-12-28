'use strict';

const { assertCanvasThemeStructure } = require('../app/canvas-theme-guard');

/** Inspect the bundled JSX graph so a Provider imported from a shared module is visible to the existing guard. */
async function checkWorkspaceTheme(compiler, options, entry) {
  const result = await compiler.build({ ...options, format: 'esm', globalName: undefined, jsx: 'preserve',
    minifyWhitespace: false, sourcemap: 'external' });
  const output = result.outputFiles.find(file => /\.(jsx?|tsx?)$/.test(file.path));
  if (!output) { return; }
  let source = output.text;
  const exported = /\b([A-Za-z_$][\w$]*)\s+as\s+default\b/.exec(source);
  if (exported) {
    source = source.replace(exported[0], '') + '\nexport default ' + exported[1] + ';';
    // A default export can be accompanied by named exports in esbuild's generated block.
    source = source.replace(/export\s*\{\s*,/g, 'export {').replace(/,\s*,/g, ',');
  }
  try { assertCanvasThemeStructure(source, { sourcePath: entry }); }
  catch (error) {
    const mapFile = result.outputFiles.find(file => file.path.endsWith('.map'));
    const location = mapFile && originalLocation(JSON.parse(mapFile.text), error.details?.line || 1);
    const file = location?.file || entry;
    const line = location?.line || 1;
    error.details = { ...error.details, sourcePath: file, line };
    error.errors = [{ text: error.message, location: { file, line, column: location?.column || 0 } }];
    throw error;
  }
}

/** Read source-map V3 deltas only up to the reported generated line; source content is never executed. */
function originalLocation(map, line) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let file = 0, originalLine = 0, column = 0;
  const lines = map.mappings.split(';');
  for (let row = 0; row < Math.min(line, lines.length); row++) {
    for (const segment of lines[row].split(',')) {
      const values = []; let value = 0, shift = 0;
      for (const char of segment) {
        const digit = alphabet.indexOf(char);
        value += (digit & 31) * 2 ** shift;
        if (digit & 32) { shift += 5; }
        else { values.push(value & 1 ? -(value >> 1) : value >> 1); value = 0; shift = 0; }
      }
      if (values.length < 4) { continue; }
      file += values[1]; originalLine += values[2]; column += values[3];
      if (row === line - 1) {
        return { file: map.sources[file].replace(/^(working-copy|frozen-dependency):/, ''), line: originalLine + 1, column };
      }
    }
  }
  return null;
}
module.exports = { checkWorkspaceTheme };
