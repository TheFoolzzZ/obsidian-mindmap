# 复盘：真机渲染断层（144 测试全绿但插件不可用）

日期：2026-08-17
范围：M0–M5 全部验收门通过后，首次装入真实 Obsidian 库暴露的渲染/生命周期缺陷。
结论：**数据链路（字节保真、事务、路由、历史）在真机上经受住了考验；断的是「渲染层与宿主生命周期」这一侧，而这一侧恰恰是 jsdom + mock 测不到的。**

## 1. 现象

**第一轮（安装后）**：视图标题为「Mind map」而非「文件名 (mind map)」；正文完全空白；工具栏按钮呈浏览器默认样式；「Open Markdown source」点击无反应。

**第二轮（修复 D1/D2 后）**：文件加载成功、工具栏样式正确，但 Outline 视图树形结构横向散开——子节点出现在父节点右侧而非下方（如「牛肉」排在「肉类」右边），「Add child」按钮漂移到行最右端，缩进层级全部失效。

## 2. 缺陷清单

| # | 缺陷 | 直接原因 | 触发条件 |
| --- | --- | --- | --- |
| D1 | 文件不加载，正文空白 | `MindmapTextView.setState()` 覆写后未调 `super.setState(state, result)`。真实 Obsidian 中 `TextFileView.setState` 是文件加载入口（state.file → open → setViewData） | 仅真机；mock 在 leaf 层直接给 `view.file` 赋值并读盘，掩盖了该路径 |
| D2 | 工具栏/外壳零样式 | shell 类（`native-mindmap-toolbar/mode-switch/body/error-banner/empty/diagnostics` 等约 10 个）在 styles.css 中从未写过规则。M2 只写了 token 层，M3/M4 只写了组件层 | 任何环境；jsdom 测试只断言 DOM 结构与行为，不看样式 |
| D3 | Outline 树横向散开 | `.nmm-outline-row` 设为 `display: flex`，而子节点容器 `.nmm-outline-group` 是行的**子元素**——flex 布局把它排到 `row-main` 右侧；嵌套层级越深横向铺开越甚 | 任何真实布局引擎；jsdom 不计算布局，永不暴露 |
| D4 | `createSvg` 等 API 全局/模块归属反复 | Obsidian 把 `createSvg` 声明为全局函数而非模块导出；eslint `--fix` 按模块导出改写后 mock 缺失全局实现 | 真机可运行，但暴露 mock 与真实 typings 的表面对齐成本 |

## 3. 为什么 144 个测试没有拦住

1. **jsdom 没有布局引擎**。Outline 的 DOM 结构、ARIA、键盘/拖拽行为断言全部正确——「子行嵌在父行元素里」这一结构本身是对的；错的是行容器的 `display` 计算值。测试无法断言「子节点应出现在父节点下方」。
2. **mock 生命周期 ≠ 真实生命周期**。mock 的 `leaf.openFile` 直接给 `view.file` 赋值并驱动 `setViewData`；真实 Obsidian 走 `leaf.setViewState → view.setState → TextFileView.setState → 文件加载`。两条路径在 mock 里被合并了，D1 因此全绿。
3. **visual QA proxy 只验证存在性**。M4 的样式覆盖测试断言「每个渲染出的类都有对应规则」，不验证规则语义（display、flex 方向、层叠结果）。
4. **门禁缺一环**：M0–M5 的验收全部是自动化的逻辑/字节断言，没有任何「真实渲染结果」检查点（截图、布局计算、computed style）。

## 4. 影响评估

- **用户数据零风险**。四轮缺陷全部位于渲染/生命周期层；字节保真事务链（解析 → 命令 → 事务 → reparse 校验 → 落盘）未受影响，fail-closed 行为在真机同样生效（空白而非乱写）。
- 可用性受损：D1+D2 使插件完全不可用；D3 使 Outline 不可读。Mind map 模式尚未在真机验证（绝对定位 + transform 架构风险较低，但未证实）。

## 5. 教训与预防清单（待决策，未实施）

1. **真机 smoke 纳入里程碑门禁**：每个涉及 DOM/CSS 的里程碑，门禁用「真实 Obsidian 加载 + 截图比对」收尾，而非仅靠 jsdom。Obsidian CLI（dev:screenshot / dev:dom / dev:css）可脚本化；当前环境 CLI 二进制未安装，需先在应用内启用（Settings → CLI）。
2. **mock 与真实生命周期对齐审查**：针对 `TextFileView` 的 `load/setState/setViewData/getState` 四条路径，逐条核对真实 d.ts 注释中的职责归属；mock 不得合并路径（如 leaf 直接赋值 file）。
3. **CSS 布局前提的静态断言**：对「结构-样式契约」写测试，例如「`.nmm-outline-row` 的 `display` 不得为横向 flex」「嵌套容器必须为块级」。可用 computed-style 无关的 CSSOM 静态检查实现（解析规则键值断言）。
4. **visual proxy 升级**：从「类存在性」升级为「关键盒模型属性断言」（position/flex 方向/尺寸来源），覆盖行容器、画布 stage、卡片定位三类。
5. **截图回归**：为 Outline/Mind map 各存一张基准截图（真实 Obsidian，CLI 截取），渲染改动必过比对。
6. **真机验收记录补录**：`docs/acceptance-record.md` 的「visual QA」行应从「proxy」改为「真机截图证据」，补录后再称 gate 达成。

## 6. 后续修复顺序建议（未执行）

1. D3：`.nmm-outline-row` 改块级（`display: block`），flex 只保留在 `.nmm-outline-row-main`；缩进语义不变。
2. 真机复验 Outline → Mind map 两模式截图；重点查 stage 高度链（`.native-mindmap-body` → stage `flex:1` → canvas 绝对定位）。
3. 顺手清理 rescope 脚本在选择器中遗留的行内注释（如 `.native-mindmap /* Group guide line */\n.nmm-outline-group`），合法但有碍阅读。
4. 按第 5 节清单落地 1/2/5 后，更新验收记录并重新宣布 M4/M5 gate 达成。

## 7. 本轮修复结果（2026-08-17）

上述建议中的桌面真机链路已经落地，但本轮又发现两个比 D3 更底层的
问题：

1. **视觉 token 的根选择器被错误 rescope**：样式表中出现
   `.native-mindmap .native-mindmap`，导致 canvas、surface、branch
   变量没有挂到真实 view root；SVG path 和卡片 DOM 都存在，却没有
   stroke/background。已清理悬空 scope 前缀，并新增
   `tests/m4-visual-css-contract.test.ts` 检查根 token、重复 scope 和
   Outline 块级结构。
2. **真实 TextFileView 与文件打开时序**：Obsidian 1.13.7 在 `onload`
   阶段会短暂把 `data` 设为 `null`，且 `file-open` 发生在本次原生导航
   的最后一个 `layout-change` 之前。前者造成 `indexOf` 空指针，后者
   使同步 `setViewState` 被原生打开流程覆盖。现在 `onload` 先把未初始
   化 data 规范为 `""`，router 在 `file-open` 记录文件，并在紧随其后
   的 `layout-change` 中用公开 API 完成 Tag 路由；同时用
   `getMostRecentLeaf()` 覆盖焦点暂时不在文件 leaf 的情况。

最终证据：`pnpm build`、`pnpm lint` 通过；11 个测试文件、148 个测试
全部通过；Obsidian 1.13.7 真机确认 Tag 自动路由、Outline 纵向层级和
Whimsical 风格 Mind map 均正常。暗色、弹窗、移动端和屏幕阅读器仍是
发布前待执行的人工 gate。
