# 千问办公网页态免登与普通登录回退

先执行[任务准备](setup-and-env.md#千问办公任务准备)的当前组织和停止规则。后台实现不进入用户对话；需要用户操作时仅说明动作和业务影响。

1. 以当前能力快照的 `runtime.tool=qwenwork`、`runtime.subtype=qwenwork_web`、`builder_path.interactive_login.mode=cloud_token` 确认环境。
2. 已登录直接继续业务；首次默认免登执行 `openyida login --qwenwork --json` 并等待结束。用户主动登录其他宜搭组织时使用下方 Device Code 两步流程。
3. CLI 消费宿主凭据并向宜搭换取登录态。模型不读取、复制或打印凭据。
4. 成功后直接继续创建应用等用户任务，只展示业务结果和链接；不展示安装、登录、Token、用户、组织、环境或凭据路径。
5. 缺少或无效凭据、服务端解密或身份兑换被拒绝、网络失败和超时，由同一个 CLI 进程回退现有普通 OAuth。命令会保持运行直到授权完成；不要另起一个登录进程。云端无桌面浏览器时，按能力快照的 `interactive_login.oauth_fallback` 使用 Agent Browser 打开 CLI 输出的授权 URL；没有可用浏览器或回调不可达时说明阻塞，不要求用户粘贴 Token。
6. `--check-only` 只检查既有登录态，不兑换、不触发 OAuth。endpoint 不合法、签发响应不符合协议或显式组织／用户不匹配时仍报错；OAuth 回退继续保留原 endpoint、profile 和身份约束，完成服务端校验后才保存。
7. 桌面态仍走桌面换票；其他宿主继续采用其快照中的认证规则；已注入宜搭 Token 的运行环境保持原规则，包括显式 `OPENYIDA_AUTH_MODE=token` 的限制。

## 云端身份协议

登录命令直接从宿主读取 Agent Token 与网关 URL，经 HTTPS 提交给宜搭 `/openapi/cli/v1/auth/qwenwork/token`。由宜搭服务端调用该受信任网关的固定 `/api/agent-gw/yida/user_info`，取得钉钉 UID 和组织关联后签发宜搭会话。CLI 不再调用旧的 `/api/agent-gw/token/exchange` 或 `/user/info`；保留的 `auth qwenwork user-info` 是独立诊断命令，不用于本次自动登录。

网关来源由宜搭服务端配置校验；免登认证失败后仅回退正常 OAuth，不改 URL 猜环境、不调用旧兑换协议。OAuth 也失败时停止，保留脱敏云端诊断和回退失败标记，不回显授权参数、异常原文或凭据。成功后继续用户业务。


## 宜搭业务域名

认证入口和业务域名可以不同。成功响应含 base_url 时，由宜搭服务端按当前环境 Diamond hosts 和集团专属域名规则决定；CLI 校验纯 HTTPS origin，在该域名用宜搭 Token 验证同一组织与用户后才保存登录态。缺少该字段则沿用原入口，不由模型猜域名。Agent Token 仅交给最初选定的宜搭认证入口。

客户端在原签票地址消费兑换票，再从受信的消费响应取得业务域名；后续刷新沿用保存的业务地址，并消费服务端返回的合法域名更新。普通用户流程仍只展示业务结果。

## 主动登录其他宜搭组织

用户明确要求登录或切换到另一个宜搭组织时，保持千问办公账号与组织不变。消费 `builder_path.auth.organization_login.device_login`，不把当前个人空间的 `org list` 结果解释为只能切换千问办公组织。

1. 已授权的目标组织先执行 `openyida org switch --corp-id <corpId> --json` 复用。返回 `ORG_SWITCH_DEVICE_LOGIN_REQUIRED` 时使用错误中的两步命令；不启动沙箱 loopback。
2. 首次授权执行 `openyida login --device --request-only --endpoint <目标入口> --corp-id <目标组织> --json`。仅取得设备码不表示已登录，当前项目继续保留原组织。
3. 将事件中的 `verificationUriComplete` 作为可点击链接交给用户，在用户自己的电脑或手机完成钉钉授权和目标组织选择。不使用沙箱浏览器、静态二维码截图或本机 `127.0.0.1` 回调。用户已明确要求登录目标组织时沿用该授权，不重复询问是否开始登录。
4. 用户完成后，在原工作目录执行 `openyida login --device --poll --endpoint <同一入口> --corp-id <同一组织> --json`，保留相同 client ID、`--env-hint`、`--user-id`（如已指定）。有效授权继续 poll，不重新申请链接。
5. 以 poll 原命令退出码为 0、最终 `ok=true`、`can_auto_use=true` 和目标 `corp_id` 一致判定成功，再继续用户业务。网页显示成功只表示授权页面完成。
6. 拒绝、超时、目标不匹配或会话校验失败时停止依赖操作，保留原选择。两步之间若当前项目选择或千问宿主身份变化，申请匹配新上下文的授权，不兑换旧请求。

用户明确返回千问办公当前组织时执行 `openyida login --qwenwork --endpoint <原入口> --json`；后续再次选择已授权宜搭组织仍用 `org switch`。默认业务请求继续当前项目的有效选择，不重复登录。
