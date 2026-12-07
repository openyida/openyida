---
name: yida-login
description: 宜搭登录态管理。按能力摘要复用会话、在千问办公免登当前组织，或授权明确指定的组织。普通宿主使用 OAuth，注入 Token 场景使用宿主凭据。
---

# yida-login

全程执行[用户可见表达](../../references/user-facing-summary.md)：核验、登录、换票、刷新、profile 和实现细节只留在内部记录，不在对话中播报。禁止将登录或准备作为独立用户步骤，包括工具调用标题/说明；不得输出“环境就绪”“登录态就绪”“宜搭登录（桌面换票）”及带当前组织、环境名称的成功提示。无需用户操作时，不发送任何开始、等待或成功过渡消息，直接继续业务；确需用户操作时只说明最小动作与业务影响。

千问办公按[任务准备](../../references/setup-and-env.md#千问办公任务准备)确认本次目标。用户未指定其他组织且当前项目没有选择时，优先采用能力摘要推荐的 `login --qwenwork`。这条规则同时适用于没有历史授权和已保存多个历史授权的新项目。

已登录但缺少宜搭使用权限时，按[平台权限处理](../../references/setup-and-env.md#宜搭平台使用权限不足)给出申请表并暂停。

## 模式

- Codex、yida-agent 等宿主都使用同一套 OpenYida auth snapshot 规则。
- 不要根据 agent 名称、宿主产品、workspace 路径或猜测的环境变量推断认证模式。
- 先读 `openyida agent-capabilities --summary-json`；只有需要更多信息时，才降级执行 `openyida login --check-only --json`。
- snapshot 返回 `login.auth_source=env` 或 `failure_reason=env_token_missing` 时，进入运行环境注入 token 模式。凭证只来自运行环境注入的 `OPENYIDA_ACCESS_TOKEN`、`OPENYIDA_REFRESH_TOKEN` 等环境变量。
- 千问办公按快照的 `cloud_token` / `desktop_ticket` 使用宿主准备流程；其他非 env 的 `auth_mode=token` 场景使用默认 OAuth token session。
- 不要从 `.cache/cookies*.json` 推断登录态。
- 普通 OAuth 浏览器归属以 `builder_path.interactive_login.mode` 为准：`not_required` 不触发 OAuth；`cli_auto_open` 执行 `openyida login` 并等待；`caller_open_url` 执行 `openyida login --no-browser`，由 Agent 优先打开输出 URL 一次；`unsupported` 检查下方在其他设备完成登录的条件，不默认安装 Playwright。
- `caller_open_url` 模式下，Agent 不要只把 URL 贴给用户然后等待。只有当前宿主没有浏览器工具，或浏览器工具调用失败时，才退回让用户手动打开 URL。

## 千问办公网页态的后台登录

当前快照为 `runtime.tool=qwenwork`、`runtime.subtype=qwenwork_web` 且 `interactive_login.mode=cloud_token` 时，按[云端免登与 OAuth 回退规则](../../references/qwenwork-cloud-login.md)执行快照推荐命令并等待；需要授权时按 `oauth_fallback` 打开 CLI 输出的 URL。成功后继续业务，不读取或展示凭据。桌面态继续使用桌面换票。

## 千问办公桌面端的后台登录

先以当前快照的 `runtime.tool=qwenwork`、`runtime.subtype=qwenwork_desktop` 和 `builder_path.interactive_login.mode=desktop_ticket` 确认桌面换票能力。满足条件后，按[后台准备规则](../../references/qwenwork-desktop-login.md)静默补齐登录态，随后继续业务操作。

普通 `login` 不触发桌面换票；其他宿主继续遵循下方认证规则。票据协议和研发验证见仓库的 `docs/guides/qwenwork-desktop-login.md`。

## 前置检查

先执行：

```bash
openyida agent-capabilities --summary-json
```

必要时降级：

```bash
openyida env --json
openyida login --check-only --json
```

## 判断表

| 状态 | 动作 |
|---|---|
| `auth_mode=token` 且 `status=ok` 或 `can_auto_use=true` | 继续执行业务命令 |
| `failure_reason=auth_persistence_failed` / `auth_store_access_denied` | 停止依赖操作和重复登录，按 `next_step_commands` 诊断并修复存储；显式文件探针见下方 Codex Windows 存储异常指引 |
| `interactive_login.mode=cloud_token` 且未登录 | 执行推荐的 `openyida login --qwenwork --json` 并等待；免登认证失败由同一进程回退 OAuth，按 `oauth_fallback` 打开授权 URL；成功后继续业务 |
| 千问办公 `interactive_login.mode=desktop_ticket` 且未登录 | 执行快照推荐命令一次并等待；失败后停止依赖操作，不查找历史 profile |
| 非千问办公 `status=profile_required` 且返回 `candidates` / `next_step` | 不猜组织；先执行 `openyida auth profiles`，再用 `openyida auth profile switch <auth_profile>` 切到用户确认或目标匹配的已有 profile |
| `auth_source=env` / `failure_reason=env_token_missing` | 进入运行环境注入 token 模式；缺 token 时停止，让 Codex、yida-agent 等宿主注入 `OPENYIDA_ACCESS_TOKEN` 或 `OPENYIDA_REFRESH_TOKEN`；不要执行 OAuth |
| `auth_mode=token`，未登录，且 `interactive_login.mode=cli_auto_open` | 只执行一次 `openyida login`，等待该命令结束，并使用其最终 JSON 判断结果 |
| `auth_mode=token`，未登录，且 `interactive_login.mode=caller_open_url` | 只执行一次 `openyida login --no-browser`，由 Agent 优先调用沙箱浏览器 / 内置 Browser 打开输出 URL 一次，并等待原命令结束；无浏览器工具或调用失败时才让用户手动打开 |
| `auth_mode=token`，未登录，且 `interactive_login.mode=unsupported` | 快照提供 `device_fallback` 时按下方指引处理，否则停止依赖操作 |

## 无法在运行环境打开授权页时登录

普通宿主在快照提供 `builder_path.interactive_login.device_fallback`，且需要用户在其他设备完成登录时使用。千问 Web 主动登录其他宜搭组织则读取 `builder_path.auth.organization_login.device_login`，按[网页主动组织登录](../../references/qwenwork-cloud-login.md#主动登录其他宜搭组织)执行；默认当前组织免登保持原流程。例如 CLI 在远程沙箱、服务器或云端运行，无法打开授权页或接收本地回调；用户可在自己的电脑或手机打开链接。

- 先向用户说明本次终端登录并取得确认，再提供 `verificationUriComplete` 链接；点击后直接进入钉钉，授权完成后显示 OpenYida 成功页。只展示可点击链接，不单独展示 `state` 或底层设备码。
- 可持续等待同一进程时：`openyida login --device --json`；使用输出的 `verificationUriComplete`，等待最终结果。
- 需分开调用时：先执行 `openyida login --device --request-only --json`，打开返回的授权链接；用户完成后执行 `openyida login --device --poll --json`。可直接采用快照的 `device_fallback.request_command` / `poll_command`。
- 两次调用沿用同一工作目录、endpoint、client ID 和 `--env-hint`；有效请求继续 `--poll`，过期或失效后再申请。普通登录进程仍在运行时，不并行发起设备登录。
- 用户在自己的电脑或手机上打开链接；仅有 `verificationUri` 时再按提示输入配对码。申请设备码或网页显示成功都不代表 CLI 已登录，最终须 `ok=true` 且 `can_auto_use=true`。

## Token 模式命令

### Codex Windows 存储异常

Windows Codex 的普通 OAuth 登录需要保存并回读本次登录档案后才能供后续命令复用。`failure_reason=auth_persistence_failed` 表示授权已完成但登录状态未保存；`auth_store_access_denied` 表示存储访问被拒。遇到这两类结果，停止依赖操作和重复扫码，按返回的 `next_step_commands` 诊断存储。不要将错误解释为账号失效，也不要自动切换 Node、修改启动脚本或 Codex 权限。

只读元数据诊断、显式文件探针与结果判读见 [Codex Windows 登录存储诊断](references/codex-windows.md)。环境注入凭证、受管任务和千问办公继续使用对应宿主的认证流程。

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

生成新命令统一使用 `openyida auth profiles --json`。CLI 同时兼容旧写法 `openyida auth profile list --json`，两者都只查询，不切换组织或登录态。

## Profile 选择原则

本节用于普通本地账号管理；千问办公业务搭建使用宿主当前身份，不扫描或迁移历史 profile。

- 当前已有多个 profile 且 snapshot 返回 `profile_required` 时，不要根据目录、组织名片段或最近操作猜测组织。
- 先执行 `openyida auth profiles` 查看 `corp_name`、`corp_id`、`user_id`、`auth_profile`、`last_used_at` 和 `auth_store`。
- 目标 profile 已存在时，执行 `openyida auth profile switch <auth_profile>`；这是非破坏性切换，只更新当前项目 pointer。
- 目标 profile 不存在时，再执行 `openyida login` 新增登录态；登录完成后重新执行 `openyida auth profiles` 并切到新增 profile。
- 运行环境注入 token 模式下，不要切换或删除本地 profile，让宿主注入目标组织的 token。

## Agent OAuth 登录编排

`interactive_login.mode=cli_auto_open` 的默认流程：

1. 只执行一次 `openyida login`，并持续等待同一个命令。
2. CLI 默认自动打开系统浏览器；Agent 禁止提取授权 URL 后再次打开。
3. 用户授权可能需要较长时间，登录进程默认可等待约 5 分钟。
4. 只有原命令成功退出，且最终 JSON 返回 `ok=true` 与 `can_auto_use=true`，才能判定登录成功。
5. 用户未授权就关闭浏览器时，CLI 无法可靠感知窗口关闭。继续等待原命令，直到用户停止或命令超时；不要自动发起第二次登录。

`interactive_login.mode=caller_open_url` 或调用方必须接管浏览器时，显式关闭 CLI 自动打开：

```bash
openyida login --no-browser
# 兼容写法：
OPENYIDA_NO_BROWSER=1 openyida login
```

普通 loopback 登录时，只有这种模式下 Agent 才能打开输出的授权 URL，并且只能打开一次。若当前宿主提供沙箱浏览器 / 内置 Browser，必须优先调用该工具打开 URL，不要把 URL 只作为聊天文本交给用户；无浏览器工具或工具失败时才提示用户手动打开。`--quiet` 只控制文本输出，不决定浏览器归属。

`openyida login --check-only --json` 仅用于恢复或防御性验证。不要把固定 `sleep` 或重复执行 `check-only` 当作默认完成机制。

用户主动授权时，给出的宜搭入口 URL 原样传入并核对最终组织。千问办公同时核对主动授权能力：

```bash
openyida login https://yida-group.alibaba-inc.com/
openyida login --alibaba
openyida login --intl
```

海外 / international / global / Japan / Global YiDA 使用 `--intl` 或等价入口，目标站点为 `https://www.yidaapps.com`。站点与钉钉账号体系分别选择，不能因国际站、语言或地区自动使用 `.io`。

用户尚未明确钉钉版本时，使用宿主的结构化提问提供两项：「钉钉国内版（宜搭海外，默认）」和「钉钉国际版（宜搭海外）」。确认后分别执行 `openyida login --intl --dingtalk domestic`（`.com`）或 `openyida login --intl --dingtalk intl`（`.io`），浏览器归属仍按快照添加 `--no-browser`。用户已明确选择时直接复用，不重复提问。

CLI 的可交互终端也会展示同样两项，回车默认国内版；非交互调用默认国内版，不等待 stdin。显式 `--dingtalk` 跳过终端选择，优先于授权入口 URL 中的认证域名；仅明确选择国际版或明确提供 `.io` 授权入口时使用 `.io`。CLI 继续使用本机 OAuth 回调接收授权码，不用网页登录 Cookie 代替 CLI 登录态。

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

如果运行环境没有注入 token，auth snapshot 会返回 `failure_reason=env_token_missing`；停止任务，让 Codex、yida-agent 等宿主补齐 token 注入，不要触发 OAuth。

## 千问云端身份诊断

仅在用户明确要求接入或诊断千问云端身份时，运行：

```bash
openyida auth qwenwork user-info --json
```

命令读取 `QWENWORK_AGENT_TOKEN`（兼容 `MULE_AGENT_TOKEN` / `AGENT_TOKEN`），向 `QWENWORK_GATEWAY_URL`（兼容 `MULE_GATEWAY_URL`）兑换用户凭证，再查询同一地址的 `/user/info`。不打印或持久化凭证；返回用户身份与凭证来源等元信息，并校验已注入的预期用户 ID。

这不是宜搭登录成功结果，不会创建或覆盖 OpenYida auth profile，也不能作为资源写操作的登录凭据。千问 `biz_org_id` 不直接等于宜搭 `corpId`。宿主身份与宜搭身份的映射及宜搭登录态兑换由后续服务端接口负责。默认 OAuth 和 env token 登录流程保持不变。

## 禁止

- 不要硬编码或打印 `access_token`、`refresh_token`、Cookie 或 CSRF。
- 不要手动读写 `.env`、token 文件或 Cookie 文件。
- 运行环境注入 token 模式下，不要再执行 `openyida login` 触发 OAuth。
- 运行环境注入 token 模式下，缺 token 时让 Codex、yida-agent 等宿主修复注入，不要查找本地 `.cache/cookies*.json`。
- 不要在业务命令里手动传 Cookie、`_csrf_token` 或 Bearer token。
- 默认模式下，不要后台执行 `openyida login`、提取 URL 后再次执行 `open`。
- 不要固定 `sleep` 后再检查登录态。
- 不要仅凭浏览器关闭或 OAuth 回调到达就判定最终登录成功。

## 完成条件

- Login/auth snapshot 返回可用登录态；或
- 运行环境注入 token 模式返回明确停止原因，交由宿主修复。

## 用户明确要求切换组织

千问办公按[任务准备](../../references/setup-and-env.md#千问办公任务准备)执行。Web 主动登录其他组织使用快照中的 Device Code 两步命令，桌面用 `login`；返回千问组织用 `login --qwenwork`；能力缺失先更新 CLI／客户端，env Token 和受管任务保留授权限制。

本地 OAuth 使用 `openyida org switch --corp-id <corpId> --json`；`--quiet` 仍向 stderr 输出 URL。加 `--no-browser` 由调用方按上方规则打开；工具不可用时给出链接并保持原进程运行。最终 `ok=true`、`can_auto_use=true` 且 `corp_id` 匹配才续做。
