'use strict';

/** Keep input order and existing Dividers; group annotations add headings, never containers. */
function dividerFields(fields) {
  const result = [];
  let previous;
  for (const field of fields) {
    const group = field.group || '';
    if (group && group !== previous && !['Divider', 'divider'].includes(field.type)) {
      result.push({ type: 'Divider', title: group });
    }
    result.push(field);
    previous = group;
  }
  return result;
}

module.exports = { dividerFields };
