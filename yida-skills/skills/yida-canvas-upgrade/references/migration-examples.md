# Canvas 升级：转换模式示例与报告模板

本文件承载 `yida-canvas-upgrade` 的完整代码示例与升级报告模板，SKILL.md 只保留步骤与链接。

## 转换模式示例

平台 JSX 组件页面（`.oyd.jsx`，`_customState` + `forceUpdate` + `renderJsx`）：

```jsx
var _customState = { count: 0 };

export function add() {
  _customState.count += 1;
  this.forceUpdate();
}

export function renderJsx() {
  var self = this;
  return <button onClick={(e) => { self.add(); }}>{_customState.count}</button>;
}
```

YidaCodeCanvas（真 React18 hooks，导出 `YidaComp`）：

```jsx
import React, { useState } from 'react';

function YidaComp(props) {
  var state = useState(0);
  var count = state[0];
  var setCount = state[1];

  return (
    <button onClick={() => { setCount(count + 1); }}>
      {count}
    </button>
  );
}

export default YidaComp;
```

转换要点：
- `_customState` 字段 → `useState`；复杂派生数据 → `useMemo`。
- `didMount` / `didUnmount` → `useEffect(() => { ...; return cleanup; }, [])`。
- `this.forceUpdate()` / `setCustomState` 强刷 → 删除，靠 hooks 自然重渲染。
- `this.utils.yida.*` / `this.dataSourceMap.*` 改为已验证的 props 或数据桥调用。YidaCodeCanvas 没有平台 JSX 组件实例桥；缺少等价能力时保留原页面，不交付占位调用。

## 升级报告模板

迁移完成或受阻时，按以下模板保存内部记录。用户总结遵循[用户可见总结](../../../references/user-facing-summary.md)，只说明本轮实际变化和结果；此模板仅在用户明确要求技术报告时展示。

```markdown
## Canvas Upgrade Report

- Source page: project/pages/src/xxx.oyd.jsx
- Target page: APP_XXX / FORM-XXX
- Upgrade status: ready | blocked | partially-ready
- Generated canvas source: project/pages/src/xxx.canvas.jsx
- Required dependencies: react, antd, ...
- Schema write path: designer | verified-api | not-available
- Blockers:
  - ...
- Verification:
  - [ ] YidaCodeCanvas exists in schema
  - [ ] importedModules contains required dependencies
  - [ ] first screen renders
  - [ ] core interactions work
```
