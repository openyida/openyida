'use strict';

const { isDeepStrictEqual } = require('node:util');

const FORM_RULES_BLOCK_START = '/* openyida:form-rules:start */';
const FORM_RULES_BLOCK_END = '/* openyida:form-rules:end */';

function readGeneratedFormRules(source) {
  const start = source.indexOf(FORM_RULES_BLOCK_START);
  const end = source.indexOf(FORM_RULES_BLOCK_END);
  if (start === -1 && end === -1) {
    return { rules: [], hooks: {} };
  }
  const block = source.slice(start, end);
  const ruleJson = block.match(/^var OPENYIDA_RULES = ([\s\S]+?);\r?\nvar OPENYIDA_RULE_FIELD_MAP = /m)?.[1];
  const hooksJson = block.match(/^var OPENYIDA_RULE_HOOKS = (.+);\r?$/m)?.[1];
  if (start === -1 || end <= start || !ruleJson) {
    throw new Error('Cannot read existing generated form rules.');
  }
  const rules = JSON.parse(ruleJson);
  if (!Array.isArray(rules) || rules.some(rule => !rule || !rule.id) ||
      new Set(rules.map(rule => rule.id)).size !== rules.length) {
    throw new Error('Cannot read existing generated form rules.');
  }
  return { rules, hooks: hooksJson ? JSON.parse(hooksJson) : {} };
}

function mergeDraftFormRules(existing, incoming, rawRules) {
  const rules = new Map(existing.map(rule => [rule.id, rule]));
  const explicitIds = new Set(rawRules.map(rule => rule.id).filter(Boolean));
  const seenIds = new Set();
  const changes = incoming.map((rule, index) => {
    if (rawRules[index].id) {
      if (seenIds.has(rule.id)) {
        throw new Error('Duplicate form rule ID: ' + rule.id);
      }
      seenIds.add(rule.id);
      rules.set(rule.id, rule);
      return rule;
    }
    const { id, ...behavior } = rule;
    for (const existingRule of rules.values()) {
      const { id: existingId, ...existingBehavior } = existingRule;
      if (isDeepStrictEqual(behavior, existingBehavior)) {
        return rules.get(existingId);
      }
    }
    const prefix = id.replace(/\d+$/, '');
    let sequence = 1;
    while (rules.has(prefix + sequence) || explicitIds.has(prefix + sequence)) {
      sequence++;
    }
    const added = { ...behavior, id: prefix + sequence };
    rules.set(added.id, added);
    return added;
  });
  return { rules: [...rules.values()], changes };
}

module.exports = {
  FORM_RULES_BLOCK_END,
  FORM_RULES_BLOCK_START,
  mergeDraftFormRules,
  readGeneratedFormRules,
};
