'use strict';

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function decodeJsonPointerSegment(segment) {
  return String(segment).replace(/~1/g, '/').replace(/~0/g, '~');
}

function splitJsonPointer(pointer) {
  if (pointer === '') {
    return [];
  }
  if (!String(pointer).startsWith('/')) {
    throw new Error('JSON Pointer 必须以 / 开头: ' + pointer);
  }
  const segments = String(pointer).split('/').slice(1).map(decodeJsonPointerSegment);
  if (segments.some(segment => UNSAFE_KEYS.has(segment))) {
    throw new Error('JSON Pointer 包含不允许的属性: ' + pointer);
  }
  return segments;
}

function deepMerge(target, source) {
  Object.keys(source || {}).forEach(function (key) {
    if (UNSAFE_KEYS.has(key)) {
      return;
    }
    const value = source[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      if (!Object.hasOwn(target, key) || !target[key] || typeof target[key] !== 'object' || Array.isArray(target[key])) {
        target[key] = {};
      }
      deepMerge(target[key], value);
    } else {
      target[key] = value;
    }
  });
  return target;
}

module.exports = {
  decodeJsonPointerSegment,
  deepMerge,
  splitJsonPointer,
};
