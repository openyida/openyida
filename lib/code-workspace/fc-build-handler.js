'use strict';

const { zipSync } = require('fflate');
const { capabilities, buildTemporarySources } = require('./build-worker');
const { verify, sha256, fail } = require('./files');

/** Compose with the existing recoverApproved handler when installing the Node builder in FC. */
function createBuildHandler({ createStorage, recoverApproved } = {}) {
  return async function handle(event) {
    const request = Buffer.isBuffer(event) || typeof event === 'string' ? JSON.parse(event.toString()) : event;
    if (request?.action === 'recoverApproved' && recoverApproved) { return recoverApproved(event); }
    if (request?.action === 'buildCapabilities') { return { success: true, ...capabilities() }; }
    if (request?.action !== 'buildTemporary') { fail('Unsupported build worker action', 'CODE_WORKSPACE_INVALID_INPUT'); }
    try {
      const build = request.build;
      if (!build || !/^[A-Za-z0-9_-]{1,128}$/.test(build.ownerCorpId) || !/^[A-Za-z0-9_-]{1,128}$/.test(build.appType) ||
          !/^[a-f0-9]{32}$/.test(build.buildRequestId) || !/^[a-f0-9]{64}$/.test(build.inputDigest)) {
        fail('Invalid temporary build identity');
      }
      const storage = (createStorage || createOssStorage)(request.oss);
      const prefix = `code-workspace/v1/${build.ownerCorpId}/${build.appType}/temporary/${build.buildRequestId}/`;
      const input = JSON.parse((await storage.read(prefix + 'input.json', 3 * 1024 * 1024)).toString('utf8'));
      if (input.appType !== build.appType || input.inputDigest !== build.inputDigest ||
          !Number.isSafeInteger(input.expiresAt) || input.expiresAt <= Date.now() || !input.files ||
          Object.keys(input.files).length > 1000) { fail('Temporary build input is missing or expired'); }
      const files = Object.create(null);
      let total = 0;
      for (const [name, descriptor] of Object.entries(input.files)) {
        if (!Number.isSafeInteger(descriptor.size) || descriptor.size < 0 || !/^[a-f0-9]{64}$/.test(descriptor.sha256) ||
            (total += descriptor.size) > 64 * 1024 * 1024) { fail('Temporary sources exceed the size limit'); }
        const bytes = await storage.read(prefix + 'source/' + descriptor.sha256, descriptor.size);
        verify(bytes, descriptor); files[name] = bytes;
      }
      const built = await buildTemporarySources({ ...input, files });
      if (Object.values(built.artifacts).reduce((size, bytes) => size + bytes.length, 0) > 64 * 1024 * 1024) {
        fail('Temporary build exceeds the size limit');
      }
      const archive = Buffer.from(zipSync({ 'build.json': Buffer.from(JSON.stringify(built.metadata, null, 2) + '\n'),
        ...Object.fromEntries(Object.entries(built.artifacts).map(([name, bytes]) => ['files/' + name, bytes])) }));
      if (archive.length > 64 * 1024 * 1024) { fail('Temporary build exceeds the size limit'); }
      await storage.put(prefix + 'build.zip', archive);
      return { success: true, inputDigest: built.inputDigest, buildId: built.buildId, buildRequestId: build.buildRequestId,
        archiveSize: archive.length, archiveSha256: sha256(archive) };
    } catch (error) {
      const code = ['CODE_WORKSPACE_DEPENDENCY_INVALID', 'CODE_WORKSPACE_ENVIRONMENT_UNAVAILABLE',
        'CODE_WORKSPACE_BUILD_INPUT_MISMATCH'].includes(error.code) ? error.code : 'CODE_WORKSPACE_BUILD_FAILED';
      const diagnostics = (Array.isArray(error.errors) ? error.errors : []).slice(0, 100)
        .filter(item => item.location && typeof item.location.file === 'string')
        .map(item => ({ path: item.location.file.replace(/^(working-copy|frozen-dependency):/, ''),
          line: Math.max(1, Number(item.location.line) || 1), column: Math.max(1, (Number(item.location.column) || 0) + 1),
          message: String(item.text || 'Build failed').slice(0, 2000), severity: 'error' }));
      return { success: false, code, diagnostics };
    }
  };
}

/** FC's OSS layer supplies ali-oss; application dependencies never supply or configure this client. */
function createOssStorage(credentials) {
  const OSS = require('ali-oss');
  const client = new OSS({ region: 'oss-cn-zhangjiakou', bucket: 'yida-code-bundle-private', secure: true,
    accessKeyId: credentials.accessKeyId, accessKeySecret: credentials.accessKeySecret, stsToken: credentials.securityToken });
  return {
    async read(key, limit) {
      const { stream } = await client.getStream(key);
      const chunks = []; let size = 0;
      try {
        for await (const chunk of stream) {
          if ((size += chunk.length) > limit) { fail('Build input exceeds the declared size'); }
          chunks.push(chunk);
        }
        return Buffer.concat(chunks);
      } finally { stream.destroy(); }
    },
    put: (key, bytes) => client.put(key, bytes, { headers: { 'x-oss-forbid-overwrite': 'true' } }),
  };
}

module.exports = { createBuildHandler };
