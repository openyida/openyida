'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildQwenWorkLoginInvocation } = require('../lib/core/qwenwork-login-guidance');

describe('桌面登录的机器可读调用契约', () => {
  let directory;
  beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'openyida-invocation-')); });
  afterEach(() => fs.rmSync(directory, { recursive: true, force: true }));
  test('复用当前绝对路径并提供成功和失败的后续动作', () => {
    expect(buildQwenWorkLoginInvocation({ executablePath: '/sandbox/prefix/bin/openyida', packageRoot: directory })).toEqual({
      command: '/sandbox/prefix/bin/openyida login --qwenwork --json',
      required_runtime: { tool: 'qwenwork', subtype: 'qwenwork_desktop' },
      execution: 'command', preserve_command_verbatim: true,
      output_visibility: 'internal', success_next_step: 'continue_business_operation_silently',
      failure_next_step: 'stop_dependent_operations_and_request_minimal_user_action',
      max_attempts: 1,
      result_policy: 'preserve_final_json_and_process_exit_code_without_head_tail_or_success_masking',
      organization_policy: 'use_current_host_organization_unless_user_explicitly_selects_another',
    });
  });
  test('当前入口为包内脚本时定位同一个安装前缀的 openyida', () => {
    const root = path.join(directory, 'prefix~1/lib/node_modules/openyida');
    fs.mkdirSync(path.join(root, 'bin'), { recursive: true });
    const entry = path.join(root, 'bin/yida-pre-beta.js'); fs.writeFileSync(entry, '');
    const bin = path.join(directory, 'prefix~1/bin/openyida'); fs.mkdirSync(path.dirname(bin)); fs.symlinkSync(entry, bin);
    expect(buildQwenWorkLoginInvocation({ executablePath: entry, packageRoot: root }).command).toBe(`${bin.replace(/\\/g, '/')} login --qwenwork --json`);
  });
  test.each([
    'C:\\Users\\RUNNER~1\\prefix\\bin\\openyida.cmd',
    'C:/Users/RUNNER~1/prefix/bin/openyida.exe',
  ])('复用 Windows 短路径并统一目录分隔符：%s', executablePath => {
    expect(buildQwenWorkLoginInvocation({ executablePath, packageRoot: directory }).command)
      .toBe(`${executablePath.replace(/\\/g, '/')} login --qwenwork --json`);
  });
  test('不选择同一个前缀里指向其他包的旧命令', () => {
    const root = path.join(directory, 'prefix/lib/node_modules/openyida'); fs.mkdirSync(root, { recursive: true });
    const foreign = path.join(directory, 'older.js'); fs.writeFileSync(foreign, '');
    const bin = path.join(directory, 'prefix/bin/openyida'); fs.mkdirSync(path.dirname(bin)); fs.symlinkSync(foreign, bin);
    expect(buildQwenWorkLoginInvocation({ executablePath: '/unknown/yida.js', packageRoot: root }).command).toBe('openyida login --qwenwork --json');
  });
  test.each(['/path with spaces/openyida', 'C:/Users/RUNNER~1/a&b/openyida.cmd', 'openyida;echo', '$(command -v openyida)', '/unknown/yida.js'])('无法直接执行的入口不生成复合 Shell 命令：%s', executablePath => {
    expect(buildQwenWorkLoginInvocation({ executablePath, packageRoot: directory }).command).toBe('openyida login --qwenwork --json');
  });
  test('Web 命令保留环境站点，桌面命令由宿主绑定站点', () => {
    const options = { executablePath: '/sandbox/prefix/bin/openyida', endpoint: 'https://davidtest.aliwork.com/path?ignored=1' };
    expect(buildQwenWorkLoginInvocation({ ...options, subtype: 'qwenwork_web' }).command)
      .toBe('/sandbox/prefix/bin/openyida login --qwenwork --endpoint https://davidtest.aliwork.com --json');
    expect(buildQwenWorkLoginInvocation({ ...options, subtype: 'qwenwork_desktop' }).command)
      .toBe('/sandbox/prefix/bin/openyida login --qwenwork --json');
  });
  test.each([
    'https://user:password@davidtest.aliwork.com',
    'https://untrusted.example.invalid',
    'http://davidtest.aliwork.com',
    'file:///tmp/test',
    'not a URL',
  ])('无法向不受支持的站点自动登录：%s', endpoint => {
    expect(buildQwenWorkLoginInvocation({ endpoint, subtype: 'qwenwork_web', executablePath: '/sandbox/prefix/bin/openyida' }).command)
      .toBeNull();
  });
});
