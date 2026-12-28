'use strict';

const fs = require('fs');
const path = require('path');
const { collectFiles, verify, readState } = require('./files');
const { canonical, runtimeBuildId } = require('./build-identity');

/** A cache hit requires current input identity and verified bytes for every declared output. */
function readCachedBuild(options, identity) {
  const root = path.join(options.directory, '.openyida');
  if (!fs.existsSync(root) || fs.lstatSync(root).isSymbolicLink()) { return null; }
  const candidates = options['build-dir'] ? [path.resolve(options['build-dir'])] : fs.readdirSync(root)
    .filter(name => /^build-[a-f0-9]{32}$/.test(name)).map(name => path.join(root, name));
  for (const directory of candidates) {
    try {
      const output = collectFiles(directory);
      const metadata = JSON.parse(output['build.json'].toString());
      const manifest = metadata.manifest;
      if (metadata.inputDigest !== identity.inputDigest || metadata.builderDigest !== identity.builderDigest ||
          metadata.sourceDigest !== identity.sourceDigest || manifest?.formatVersion !== 2 || !manifest.entries ||
          !/^[a-f0-9]{32}$/.test(manifest.buildId) || !Array.isArray(manifest.files) || !manifest.files.length) { continue; }
      const state = readState(options.directory, options.appType);
      const saved = !!state && JSON.stringify(canonical(state.files)) === JSON.stringify(canonical(metadata.sourceFiles));
      if (saved !== metadata.registerable || (saved && (state.workspaceId !== manifest.workspaceId ||
          state.sourceSnapshotId !== manifest.sourceSnapshotId))) { continue; }
      if (manifest.buildId !== runtimeBuildId(identity.inputDigest, saved ? state.sourceSnapshotId : null,
        manifest.runtimeAbi, manifest.files, manifest.entries)) { continue; }
      const artifacts = {};
      for (const descriptor of manifest.files) {
        if (!/^(shared|entries)\/[A-Za-z0-9_-]+\.(js|css)$/.test(descriptor.path) || artifacts[descriptor.path]) { throw new Error('Invalid cache'); }
        const bytes = output['files/' + descriptor.path];
        verify(bytes, descriptor);
        artifacts[descriptor.path] = bytes;
      }
      for (const entry of Object.values(manifest.entries)) {
        if (![entry.runtimeFiles, entry.cssFiles, entry.assetFiles].every(Array.isArray) || !entry.runtimeFiles.length ||
            [...entry.runtimeFiles, ...entry.cssFiles, ...entry.assetFiles].some(name => !artifacts[name])) { throw new Error('Invalid cache'); }
      }
      if (saved && !output['runtime.manifest.json']?.equals(Buffer.from(JSON.stringify(manifest, null, 2) + '\n'))) { continue; }
      return { appType: options.appType, ...identity, buildId: manifest.buildId, buildDirectory: directory,
        registerable: saved, compilationVerified: true, entries: manifest.entries, manifest, artifacts,
        cacheHit: true, published: false };
    } catch { /* An absent/corrupt/foreign build is never accepted as a successful compilation. */ }
  }
  return null;
}

module.exports = { readCachedBuild };
