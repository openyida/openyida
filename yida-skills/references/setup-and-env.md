## 千问办公网页态的后台登录

当前快照为 `runtime.tool=qwenwork`、`runtime.subtype=qwenwork_web` 且 `interactive_login.mode=cloud_token` 时，按[云端免登与 OAuth 回退规则](qwenwork-cloud-login.md)执行快照推荐命令并等待；需要授权时按 `oauth_fallback` 打开 CLI 输出的 URL。成功后继续业务，不读取或展示凭据。桌面态继续使用桌面换票。

## 千问办公桌面端

当前快照确认运行于千问办公桌面端时，遵循[后台准备规则](qwenwork-desktop-login.md)，静默完成下述准备，不向用户逐项播报。

# 环境准备与登录检测

按[用户可见表达](user-facing-summary.md)静默完成准备与恢复，只展示业务进度和必需动作。千问办公优先执行[任务准备](#千问办公任务准备)；下方普通本地 profile 和目标 URL 规则不用于绕过宿主身份隔离。

## 千问办公任务准备

千问办公网页端与客户端均执行本规则。对话始终遵循[用户可见表达](user-facing-summary.md)，只展示业务进度、结果和必需的用户动作。

1. 用户明确指定组织时，以该目标为准，即使当前项目的会话仍有效。用户未指定组织时，复用当前项目有效的宜搭会话，已选会话失效时按原组织恢复。项目没有选择时默认免登当前千问办公组织，本地保存的历史授权数量不影响这个决定。
2. 首次访问宜搭前读取一次完整的 `openyida agent-capabilities --summary-json`。查应用和读表单等只读任务也执行这一步，无需澄清的请求直接准备。直接消费 JSON，不用 `head`、`tail`、`grep` 或管道截断结果，不用 `|| true` 掩盖退出码。有效会话与本次目标一致时直接执行业务命令，不默认追加 env、profiles 或 check-only 查询。
3. 准备千问办公当前组织的登录态时，执行 `builder_path.interactive_login.recommended_command` 一次，等待同一进程结束。如果已经从 `auth status` 或业务命令回执取得了明确的千问免登建议，也可直接采用其结构化命令。千问免登使用 `login --qwenwork`，不因本地未登录或存在多个历史授权而改用普通 `login` 或追问组织。CLI 内部处理换票、刷新和允许的 OAuth 回退。按快照指定的浏览器归属打开实际返回的页面一次，仅需用户操作时给一句动作提示。
4. 以命令退出码和最终 `ok=true`、`can_auto_use=true` 共同确认完成，不以 profile 切换成功或浏览器打开作为成功。这只是内部执行判断，禁止输出环境、登录态或当前组织已就绪的提示，也不生成登录/准备待办及工具调用标题；直接继续业务。身份约束未通过时，不继续写入目标应用。
5. 需要切换到其他宜搭组织时，核对 `organization_login.version=1` 后，按用户指定的组织执行 `openyida org switch --corp-id <corpId> --json`。需要首次授权时，Web 按 `builder_path.auth.organization_login.device_login` 的两步命令执行，由用户在自己的浏览器授权，详见[网页主动组织登录](qwenwork-cloud-login.md#主动登录其他宜搭组织)。桌面主动登录执行 `openyida login --json`，由用户在 OAuth 页面选择组织。切换命令已启动授权时，等待原进程完成。读取或修改应用前，核对实际会话组织与目标一致。用户明确返回千问办公组织时执行 `openyida login --qwenwork --json`。
6. 命令失败、策略拒绝、身份不匹配或 `retryable=false` 时停止本次自动恢复。不要翻查 CLI 源码、安装目录、全局认证文件、历史记忆或环境变量来寻找恢复办法；不要移除宿主变量或换命令形式重试。仅在用户完成所需操作或宿主状态发生明确变化后，开始新一次准备。

千问 Web 中，用户或测试环境明确指定了宜搭站点时，使用 `openyida auth status --endpoint <站点> --json` 在该站点检查默认登录准备，并执行其返回的免登命令。显式返回千问办公组织时，在已确认的千问宜搭站点执行 `openyida login --qwenwork --endpoint <站点> --json`。

`runtime.subtype` 决定宿主执行路径；`acp` 只是传输方式。千问账号决定认证存储的隔离范围，同一账号可以保存用户主动授权的多个宜搭组织。已有当前项目选择时持续使用，按该会话刷新。能力版本缺失或 `organization_login.client_supported=false` 时说明需要更新 CLI 与客户端。显式 env Token 和受管任务授权仍按其能力限制处理；不要手写 env、复制凭据或修改隔离目录。

## 宜搭平台使用权限不足

CLI 明确返回 `YIDA_PLATFORM_ACCESS_REQUIRED` 时，先说明当前组织缺少宜搭使用权限，将 `details.permissionLinkMarkdown` 原样放进回复正文，让“申请宜搭使用授权”本身可点击。旧回执按 [具名链接规则](../skills/yida-create-app/SKILL.md#创建权限不足时的处理) 使用返回的名称和地址组成链接，再暂停业务操作。旧版只返回“未在宜搭授权范围内”或“没有宜搭使用权限”等明确的平台授权提示时，用本次已确认的宜搭服务地址展示同源官方页面 `/defaultPage.html?type=unauth`。地址不明或权限类型不明确时，不猜申请入口。

用户处理授权后可继续原任务。也可由用户明确选择在其他组织测试，再走宿主支持的切换流程。权限拒绝时不重复登录或重试写入。若缺少的是应用创建权限，使用 [应用创建权限申请](../skills/yida-create-app/SKILL.md#创建权限不足时的处理)。

## 先执行

常规任务只读取 `openyida agent-capabilities --summary-json`。摘要的 `workdir` 对应完整快照中的 `active.projectRoot`；只有诊断命令或能力差异时才读取完整 `--json`，不把完整快照放进普通搭建流程。

```bash
openyida agent-capabilities --summary-json
```

必要时降级：

```bash
openyida env --json
openyida login --check-only --json
```

## 认证模式

- Codex、yida-agent 等宿主都使用同一套 OpenYida auth snapshot 规则。
- 不要根据 agent 名称、宿主产品、workspace 路径或猜测的环境变量推断认证模式。
- 先执行 `openyida agent-capabilities --summary-json`；只有简版快照不可用或信息不足时，才降级执行 `openyida login --check-only --json`。
- snapshot 返回 `login.auth_source=env` 或 `failure_reason=env_token_missing` 时，进入运行环境注入 token 模式。凭证只来自运行环境注入的 `OPENYIDA_ACCESS_TOKEN`、`OPENYIDA_REFRESH_TOKEN` 等环境变量。
- 千问办公按快照的 `cloud_token` / `desktop_ticket` 使用宿主准备流程；其他非 env 的 `login.auth_mode=token` 场景使用默认 OAuth token session。
- 不要从 `.cache/cookies*.json` 推断登录态。
- 普通 OAuth 浏览器归属以 `builder_path.interactive_login.mode` 为准：`not_required` 不触发 OAuth；`cli_auto_open` 执行 `openyida login`；`caller_open_url` 执行 `openyida login --no-browser`，由 Agent 优先打开输出 URL 一次；`unsupported` 检查 [在其他设备完成登录](../skills/yida-login/SKILL.md#无法在运行环境打开授权页时登录) 条件，不默认安装 Playwright。

## 判断表

| Snapshot | 下一步 |
|---|---|
| command not found | 安装或更新 `openyida`；不要创建资源 |
| `workdir_exists=false` 或 `active.projectRootExists=false` | 先执行 `openyida copy`；工作目录存在前不要创建资源 |
| `auth_mode=token` 且 `status=ok` 或 `can_auto_use=true` | 继续执行 |
| `interactive_login.mode=cloud_token` 且未登录 | 执行推荐的 `openyida login --qwenwork --json` 并等待；免登认证失败由同一进程回退 OAuth，按 `oauth_fallback` 打开授权 URL；成功后继续业务 |
| 千问办公 `interactive_login.mode=desktop_ticket` 且未登录 | 执行快照推荐命令一次并等待；失败后停止依赖操作 |
| 非千问办公 `auth_mode=token` 且 `status=profile_required` | 不猜组织；执行 `openyida auth profiles`，再用 `openyida auth profile switch <auth_profile>` 切换已有 profile |
| snapshot 返回 `auth_source=env` / `failure_reason=env_token_missing` | 进入运行环境注入 token 模式；缺 token 时停止，让 Codex、yida-agent 等宿主注入 `OPENYIDA_ACCESS_TOKEN` 或 `OPENYIDA_REFRESH_TOKEN`；不要执行 OAuth |
| `auth_mode=token`，未登录，且 `interactive_login.mode=cli_auto_open` | 只执行一次 `openyida login`，等待该命令结束，并使用其最终 JSON 判断结果 |
| `auth_mode=token`，未登录，且 `interactive_login.mode=caller_open_url` | 只执行一次 `openyida login --no-browser`，由 Agent 优先调用沙箱浏览器 / 内置 Browser 打开输出 URL 一次，并等待原命令结束；无浏览器工具或调用失败时才让用户手动打开 |
| `auth_mode=token`，未登录，且 `interactive_login.mode=unsupported` | 快照提供 `device_fallback` 时按对应指引处理，否则停止依赖操作 |
| `auth_mode=token`，access token 过期 | 执行 `openyida auth refresh`；仍失败且 snapshot 未返回 env 注入时，再执行 `openyida login` |

## Token 模式命令

只有 auth snapshot 未返回 env 注入模式时，才使用 OAuth 登录。

```bash
openyida login
openyida login --check-only --json
openyida auth status
openyida auth profiles
openyida auth profile switch <auth_profile>
openyida auth refresh
openyida auth logout
```

用户主动选择其他宜搭组织时，优先使用匹配的已授权 profile；同组织存在多个账号时请用户选择。目标不存在时按 `organization_login` 的授权方式登录，再检查当前项目会话和目标组织一致。千问 Web 使用两步 Device Code；普通本地宿主继续执行 `openyida login --json`。

## Agent OAuth 登录编排

- `openyida login` 默认自动打开系统浏览器。等待原登录命令结束，不要提取授权 URL 后再次打开。
- `interactive_login.mode=caller_open_url` 时，先执行 `openyida login --no-browser`，再用宿主沙箱浏览器 / 内置 Browser 打开 CLI 输出 URL；不要只把 URL 贴给用户然后等待。只有无浏览器工具或工具调用失败时，才退回手动打开。
- 用户授权可能持续到 OAuth 超时（默认约 5 分钟）。原命令仍运行时，不要固定 `sleep`，也不要重复执行 `login --check-only`。
- 只有原命令成功退出，且最终 JSON 包含 `ok=true` 与 `can_auto_use=true`，才能判定登录成功。
- 用户未授权就关闭浏览器时，CLI 无法可靠感知窗口关闭。继续等待原命令，直到用户停止或命令超时；不要自动发起第二次登录。
- 只有调用方明确接管浏览器时才使用 `openyida login --no-browser`（兼容环境变量：`OPENYIDA_NO_BROWSER=1`），并且只打开一次输出的 URL。
- `--quiet` 只控制文本输出，不会关闭自动打开浏览器。

用户主动授权时，给出的目标入口 URL 或环境原样传入，并核对最终组织。千问办公同时要求 CLI 与客户端支持主动授权能力：

```bash
openyida login https://yida-group.alibaba-inc.com/
openyida login --alibaba
openyida login --intl
```

海外 / international / global / Japan / Global YiDA 使用 `--intl` 或等价入口。

## 运行环境注入 Token 模式命令

只有 auth snapshot 返回 `auth_source=env` 或 `failure_reason=env_token_missing` 后，才进入本模式。

```bash
openyida agent-capabilities --summary-json
openyida env --json
openyida login --check-only --json
openyida auth status
openyida auth refresh
```

可继续执行的结果：

```json
{
  "auth_mode": "token",
  "auth_source": "env",
  "status": "ok",
  "can_auto_use": true
}
```

如果运行环境没有注入 token，snapshot 会返回 `failure_reason=env_token_missing`；停止任务，让 Codex、yida-agent 等宿主补齐 token 注入。snapshot 已进入运行环境注入 token 模式后，不要再执行 `openyida login`。

## 禁止

- snapshot 已进入运行环境注入 token 模式后，不要执行 `openyida login`。
- 不要读取 `.cache/cookies*.json` 作为登录态。
- 不要要求用户导出浏览器 Cookie。
- 不要打印 Cookie、CSRF、`access_token` 或 `refresh_token`。

环境检测后按[本地浏览器验收](execution-rules.md#本地浏览器验收)核对 `builder_path.browser_verification`；验收位置与 OAuth 登录浏览器分别判定。
