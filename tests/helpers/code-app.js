'use strict';

const path = require('path');
const { createRequire } = require('module');

const scaffoldRoot = path.resolve(__dirname, '../../lib/code-workspace/scaffold');
const projectRequire = createRequire(path.join(scaffoldRoot, 'package.json'));

module.exports = { scaffoldRoot, projectRequire };
