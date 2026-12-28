# API Key 鉴权与旧配置修补

新建 API Key 连接器时，CLI 为 `ApiKeyAuth` 同时保存 `name/location/type/in`。账号密钥以 `name` 为键保存；例如 `name=Authorization` 对应 `{"Authorization":"Bearer ..."}`。Header 和 Query 均遵循此规则，不添加或删除用户提供的 Bearer 前缀。

已有旧连接器若缺少 `type/in/location`，普通 `create-connection` 会在写入前停止。先通过 `openyida connector detail <id> --json` 核对 `name` 和位置，再显式修补并创建替代账号：

```sh
openyida connector create-connection <id> "替代账号" --api-key "FAKE_PROBE" --repair-api-key-scheme --json
```

上例仅为假值示例。修补保留已有动作与其他连接器定义，经完整回读核对后才创建新账号。缺失 name、冲突位置或不支持的类型不会被猜测修复。修补失败时不会创建账号。

**旧账号不会自动更新。** 账号保存了创建时的鉴权配置副本；修补连接器后，仍需将自动化、Canvas 或其他调用方重新绑定至本次返回的新账号 ID，再验证上游确实收到鉴权信息。CLI 不会自动删除、更新或重绑旧账号。若修补成功而后续账号创建失败，先查询已有账号，再决定后续操作。

本修复不修改平台超时语义、运行时 Header 默认值或 DingAuth 行为。上传配置读回成功不等同于上游鉴权已通过。
