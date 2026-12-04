# Codex Windows 登录存储诊断

适用于 Windows Codex 的普通 OAuth 登录保存失败或已选登录档案访问被拒。

## 先读取元数据

在发生错误的同一执行环境运行：

```bash
openyida doctor --auth --json
```

输出实际 Node 可执行文件、Node/CLI 版本、CLI 入口、工作目录及存储路径。不读取或显示凭证，不发网络请求，不创建探针文件。`effective_permissions=not_observable_from_cli` 表示 CLI 无法确认 Codex 执行器的实际沙箱权限，不能用环境变量或磁盘配置替代现场执行结果。

## 显式文件探针

用户要求验证目录读写能力时运行：

```bash
openyida doctor --auth --json --probe-auth-store
```

探针只创建随机命名的临时目录和固定无凭证文本，依次测试创建、写入、重命名、读取及清理。失败后的依赖步骤标记 `skipped`，不能当成已测试失败。清理失败时保留 `residual_directory`，仅处理本次探针留下的目录，不删除认证档案。

目标目录不存在时，输出 `target_exists=false` 和实际测试的 `probed_directory`。父目录测试成功不能证明完整目标路径可创建。千问办公、环境注入及受管任务不探测个人认证存储。

目录元数据访问被拒时，`target_exists=null` 并保留 `lookup_error`；探针仍尝试该路径，不把拒绝访问当成目录不存在。

## 判读与恢复

- `auth_persistence_failed`：普通登录无法跨进程保存或回读，修复存储访问后再登录。合法的宿主内存凭证不按此规则判失败。
- `auth_store_access_denied`：保留既有档案，停止重复登录；检查同一运行时对目标目录的访问。不要自动选择另一组织的档案。
- 对照不同执行方式时固定 Node 绝对路径、CLI、工作目录及目标路径；只按版本号无法确认运行时一致。
- 网络授权和文件写权限分别核对。诊断不自动改 Codex 配置、系统 PATH、目录权限或第三方启动器。
- 恢复后启动新的 CLI 进程读取登录状态，再执行用户授权的只读业务查询。单次授权回调或进程内可用不代表后续命令能复用。
