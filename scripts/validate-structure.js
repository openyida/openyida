const fs = require('fs');
const path = require('path');

const requiredDirs = ['bin', 'lib', 'project', 'yida-skills', 'scripts'];
const requiredFiles = [
  'bin/yida.js',
  'package.json',
  'project/config.json',
  'README.md',
  'LICENSE',
  'CONTRIBUTING.md',
  '.eslintrc.json',
];

let hasError = false;

for (const dir of requiredDirs) {
  if (!fs.existsSync(dir)) {
    console.error('Missing directory: ' + dir);
    hasError = true;
  }
}

for (const file of requiredFiles) {
  if (!fs.existsSync(file)) {
    console.error('Missing file: ' + file);
    hasError = true;
  }
}

if (hasError) {
  process.exit(1);
}

// Validate package.json engines field
const packageJson = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const nodeEngine = packageJson.engines && packageJson.engines.node;
if (!nodeEngine) {
  console.error('package.json missing engines.node field');
  process.exit(1);
}
console.log('engines.node: ' + nodeEngine);

if (fs.existsSync('package-lock.json')) {
  const packageLock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));
  const lockVersions = [
    ['package-lock.json version', packageLock.version],
    ['package-lock root package version', packageLock.packages && packageLock.packages[''] && packageLock.packages[''].version],
  ];
  for (const pair of lockVersions) {
    if (pair[1] !== packageJson.version) {
      console.error(`${pair[0]} (${pair[1] || 'missing'}) does not match package.json version (${packageJson.version})`);
      process.exit(1);
    }
  }
  console.log('package-lock version: ' + packageLock.version);
}

const skillsDir = 'yida-skills/skills';
if (fs.existsSync(skillsDir)) {
  const skills = fs.readdirSync(skillsDir).filter(function(name) {
    return fs.statSync(path.join(skillsDir, name)).isDirectory();
  });
  console.log('yida-skills sub-skills: ' + skills.length);
}

function countJsFiles(dir) {
  let count = 0;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') { continue; }
      count += countJsFiles(path.join(dir, entry.name));
    } else if (entry.name.endsWith('.js')) {
      count++;
    }
  }
  return count;
}
console.log('lib/ modules: ' + countJsFiles('lib'));
console.log('Project structure OK');
