# PRD：点击标签改为编辑标签 v1

| 项目 | 内容 |
| --- | --- |
| 产品名 | 个人档案库（QuickTags） |
| 版本 | v1.4.0 候选（基于 v1.3.0 文件夹界面） |
| 文档日期 | 2026-12-25 |
| 形态 | Electron 桌面应用（单窗口、纯本地、无服务端） |
| 状态 | **已实现**（`npm run smoke` 64/64 通过，含 17 项本次新增检查） |
| 目标页面 | 文档页（`mode = docs`）：右列纸面头部 `#paperTags` 里的标签胶囊 |
| 面板形态 | **方案 A**：复刻「编辑」里的标签区（已选胶囊 + 斜杠路径输入 + 自动补全），允许现场新建标签 |

---

## 1. 背景与目标

文档页正文上方的标签胶囊（形如 `#咨询工程师/工程项目组织与管理`）目前是"按该标签搜索"的快捷入口（`app.js:799-805`）。实际使用中，这条胶囊更常见的诉求是**发现分类放错了、就地改掉**；改一次要走「编辑」→ 打开整个录入面板 → 在标签区改路径 → 保存（正文/标题也一起重写），路径太长且容易误改正文。

本期把这一处胶囊的点击行为改为**弹出「修改标签」小面板**：面板复刻编辑面板里的标签区（一条可替换的已选胶囊 + 斜杠路径输入 + 自动补全，允许现场新建标签），点「确定」即保存；**视图留在原地**，只刷新当前页的列表与计数，并用 Toast 告知记录已改到哪、是否已移出当前视图；点「取消」不改动。原"点击胶囊触发搜索"的行为在这一处取消（搜索仍可从底部「搜索」与 `⌘K` 进入）。

### 成功标准

1. 文档页点击任一标签胶囊，弹出的不是搜索面板，而是「修改标签」小面板；面板内已显示该胶囊对应的路径（chip）并在输入框预填该路径。
2. 面板内可通过斜杠路径输入 + 自动补全改选任意一级 / 二级 / 三级路径，也可以直接新建一段新路径；点「确定」后该记录这一条标签变为新路径，其余标签不动。
3. 确定后**不跳转**：面包屑、左列所属分页签都不变；当前分页签的三级标签归属与计数立即正确，正文上方胶囊同步更新。
4. 若记录已不属于当前视图：它从当前列表消失，当前选中位置落到当前分组的第一条（分组为空则显示现有空态），Toast 明确提示"已改到 #…，已移出当前视图"。
5. 点「取消」/ `Esc` / 点遮罩 / 点右上角 ×：不发任何 IPC 请求，记录标签、列表、计数、面包屑均无变化。
6. 保存失败时面板不关闭、记录标签不变，底部红色 Toast 提示可重试。
7. 文档页胶囊不再触发搜索；底部「搜索」、`⌘K`、搜索结果跳转等既有入口与行为全部照旧。

---

## 2. 现状核对（读码结论）

> 结论均来自现有实现：`src/renderer/index.html`、`src/renderer/app.js`、`src/renderer/style.css`、`src/store.js`、`main.js`、`preload.js`。

### 2.1 标签胶囊的渲染与点击

- DOM：文档页右列 `article.panel--paper` → `header.paper-head` → `.paper-meta` → `div.tag-line#paperTags`（`index.html:62-75`）。
- 渲染：`renderDocs()`（`app.js:732-815`）在 `hasNote` 时遍历 `note.tags`（**完整路径数组**），为每条生成一个 `button`：
  - 文案 `#${path}`（`app.js:800`）；
  - `title = '按这个标签搜索'`（`app.js:802`）；
  - `click → openSearch(path)`（`app.js:803`）。
- 样式：`.tag-line button` 是浅底胶囊，hover 变强调色（`style.css:1391-1405`），不带任何"可编辑"暗示。
- `els.paperTags` 每次 `renderDocs()` 整块清空重建（`app.js:794`），不保留事件与滚动位置。

### 2.2 现有搜索调用点

| 入口 | 位置 | 是否受影响 |
| --- | --- | --- |
| 文档页胶囊 | `app.js:803` → `openSearch(path)` | **本期取消（改为开面板）** |
| 底部菜单「搜索」 | `app.js:1800` → `openSearch()` | 不变 |
| `⌘K` / `Ctrl+K` | `app.js:1972-1978` → `openSearch()` | 不变 |
| 搜索结果点击 | `app.js:1211-1218` → `revealNote(note)` | 不变 |

`openSearch(presetPath)` 的预置分支在 `app.js:1146-1149`。取消胶囊入口后，**全项目再没有任何调用方传 `presetPath`**（已核对仅 4 处调用，其余 3 处均无参），该形参与预置分支成为死代码（见 §10 步骤 3）。

### 2.3 本期要复刻的「编辑」标签区

面板形态已定：**照搬录入 / 编辑面板里的标签区**。它由三部分组成，全部在 `index.html:169-175`：

| 构件 | 位置 | 行为 |
| --- | --- | --- |
| DOM | `<ul id="draftTags" class="chips">` + `.tag-input-wrap`（`<input id="tagInput" class="tag-input">` + `<div id="tagMenu" class="tag-menu">`） | 结构简单，可整段照抄，类名与样式直接复用 |
| 已选胶囊 | `app.js:996-1010`（`renderDraftTags`） | 每个标签一个 `#path` 胶囊 + `×` 删除按钮；数据是 `state.draftTags: string[]` |
| 路径输入 + 补全 | `app.js:1461-1524` | `showTagMenu(query)` 自由输入斜杠路径；浮层最多 6 条匹配既有标签（带合计条数）+ 一条「新建『路径』」；`↑↓` 移动、`Enter` 提交、`Esc` 收起；`input`/`focus` 开浮层，`blur` 120ms 后收起 |
| 提交与校验 | `app.js:1012-1032`（`addDraftTag`）、`271-293` | `normalizeTag` 去 `#`、按 `/` 分段、每段 ≤24 字；`tagPathError` 拦 >3 级与空层级；`sameTag` 大小写不敏感去重；单条记录最多 12 个标签 |
| 自动候选 | `app.js:1040-1091` | 按正文给 3–5 个候选，依赖 `contenteditable`，**与改标签无关，不复刻** |
| 预填 | `app.js:894-913`、`957-963` | 新增时按当前位置预填，逻辑不涉及本期 |

**参数化障碍（本期主要改造点）**：这套补全逻辑目前**硬编码**在录入面板上——`showTagMenu` / `hideTagMenu` / `setMenuIndex` / `commitMenuItem` 直接引用 `els.tagMenu`、`els.tagInput`、`state.draftTags`、`state.menuItems`、`state.menuIndex`（`app.js:1461-1524`、`218-220`），事件绑定也只挂在 `els.tagInput` 上（`app.js:1904-1929`），全局"点空白收起浮层"只判断 `els.tagInput.parentElement`（`app.js:1965-1969`）。要在第二个面板复用，必须先把它改成"可传入上下文"的形式（§6.2），否则只能复制一份，两处行为必然漂移。

### 2.4 保存接口

- 唯一写标签通道：`notes:update` → `main.js:174` → `store.updateNote`（`store.js:305-317`）。
- 入参是**整条记录**：`{ title, content, tags: string[] }`（`tags` 为路径数组）。正文 `trim().slice(0,20000)` 后不能为空；`tags` 走 `ensureTags()`（`store.js:217-231`）→ `parseTagPath()` 校验层级 → 按路径逐段 `findChild`（大小写不敏感），**缺哪一段就新建**（`store.js:198-215`）；成功后 `updatedAt = new Date().toISOString()`。
- 没有"只改标签"的细粒度接口，也没有返回受影响计数（`preload.js:13-15` 只有 `updateNote(id, input)`）。
- 其它可复用通道：`tags:list`（树 + `count` / `totalCount`，`store.js:327-376`）。

### 2.5 标签路径与条目的关联方式

- 数据：`notes[].tagIds: number[]`（≤12）；标签树 `tags[].parentId`，最多三级（原 PRD §6.2）。
- DTO：`toNoteDTO` 把 `tagIds` 解析成**完整路径数组** `note.tags`（`store.js:233-245`），胶囊展示与分组都基于路径。
- 分组：`buildGroups()`（`app.js:671-717`）按"路径 → 标签 → `parentId === 当前二级标签`"把记录塞进三级标签组；同一条记录带多个同级三级标签会同时出现在多个组；另有派生组 `direct`（直接归档，`app.js:699-710`）与 `untagged`（未归档，`app.js:676-681`）。
- 层级落到哪一段，决定了记录出现在哪一页：一级 → 文件夹下的「未分页」页签（`app.js:351-353`）；二级 → 「直接归档」组（`app.js:708-713`）；三级 → 左列对应三级标签组。

| 计数位置 | 来源 | 刷新方式 |
| --- | --- | --- |
| 左列三级标签条数 / 「直接归档」条数 | `group.notes.length`（`app.js:715`） | 需 `openDocs()` 重新 `loadTabNotes()` + `buildGroups()` |
| 当前分页签本身是否存在（「直接归档」页签随直接记录归零而消失） | `buildFolders()`（`app.js:351-356`） | 需 `refreshData()` + `syncTabRefs()` |
| 文件夹名称牌、分页签条数 | `tags:list` 的 `totalCount`（`app.js:344-350`、`483`） | 需 `refreshData()` |
| 设置面板「自身 / 共 N」 | `count` / `totalCount`（`app.js:1248-1254`） | 需 `refreshData()` |
| 面包屑 | `folder.name / tab.name / group.name`（`app.js:738-743`） | `renderDocs()` 内派生；本期不跳转即保持原导航位置 |

**本地真实数据**（`data/quicktags.json`，version 3）：9 条记录、6 个标签，路径 `咨询工程师` / `咨询工程师/工程项目组织与管理` / `…/合同` / `…/进度计划`；**9 条记录全部只有 1 个标签**，其中 6 条挂二级、2 条挂三级 `合同`、1 条挂三级 `进度计划`。当前页面上被点击的胶囊，绝大多数就是需求示例里的二级路径 `#咨询工程师/工程项目组织与管理`。

### 2.6 与本期相关的既有能力

- `revealNote(note)`（`app.js:843-890`）：`refreshData()` 后按 `note.tags` 的**第一条**路径反查 一级 → 二级 → 三级并跳转。**本期不跳转，因此不复用它**；但"改标签后重载当前视图"的刷新顺序仍与 `refreshView()`（`app.js:1445-1457`）一致：`refreshData()` → `syncTabRefs()` → `openDocs(tabIndex, { instant: true })`。
- `closeTopOverlay()`（`app.js:1753-1775`）：`Esc` 的关闭顺序靠这里手动枚举，新面板必须补一个分支，否则面板打开时按 `Esc` 会直接"返回文件夹"。
- `anyOverlayOpen()`（`app.js:1749-1751`）按 `.overlay` 通用查询，新面板只要用同一套 `.overlay` / `.sheet` 结构就自动纳入。
- 小面板模板：`#tagDialogOverlay`（`index.html:226-249`）+ `.sheet--sm`（`style.css:907`）；标签区样式可整套复用：`.chips`（`style.css:1111-1120`）、`.chip`（`1122-1147`）、`.tag-input-wrap`（`1149`）、`.tag-input`（`1151-1162`）、`.tag-menu`（`1164-1208`）。

---

## 3. 范围

### 3.1 本期做

- 文档页 `#paperTags` 胶囊点击 → 打开「修改标签」小面板（模态、遮罩、`Esc` / 取消 / 点遮罩 / × 关闭）。
- 面板复刻编辑面板的标签区：一条**可替换**的已选胶囊 + 斜杠路径输入 + 自动补全（含「新建『路径』」项），允许现场新建一级 / 二级 / 三级标签。
- 面板内「确定」→ 替换该记录的这一条标签路径 → `notes:update` 落库 → **留在当前视图**刷新列表与计数 → Toast 告知结果。
- 「取消」不发请求、不改任何状态。
- 文档页胶囊不再触发搜索（`title` / `aria-label` 文案同步改）。
- 把补全逻辑参数化，供录入面板与改标签面板共用（不改变录入面板的现有行为）。

### 3.2 明确不做

- 不改录入 / 编辑面板的标签区行为（参数化只是抽取，视觉与交互零变化）。
- 不复刻"自动标签建议"（依赖正文，与改标签无关）。
- 不在面板里做标签管理（重命名 / 合并 / 删除标签子树）；不做"清空标签变未归档"。
- 不改搜索面板、搜索入口与 `⌘K`；不动文件夹正面、设置面板、搜索结果里的任何标签胶囊。
- 不做撤销、二次确认；不因改标签而改变记录排序（仍按 `createdAt`）。
- 不做**跳转**到新归属（已定：留在原地）。
- 不新增 IPC 通道、不改数据文件结构（仍为 `version = 3`）、不改 `src/store.js` / `preload.js` / `main.js` / `src/export.js`。
- 不做拖拽改标签（那是另一份 PRD `PRD_条目拖动变更三级标签_v1.md` 的范围）。

---

## 4. 交互设计

### 4.1 入口

- 位置：文档页正文上方 `.tag-line` 的每个胶囊；仅在 `hasNote` 时存在（`app.js:791-805`）。
- 文案：保持 `#完整路径` 不变，避免与左侧 / 设置面板的展示口径分叉。
- `title` 改为「修改这条记录的标签」，`aria-label` 同为该文案（替代现在的「按这个标签搜索」）。
- 视觉：沿用现有胶囊样式，hover 从"变强调色"改为"内描边 + 变强调色"（`box-shadow: inset 0 0 0 1px var(--accent)`），暗示可点开编辑；不新增图标。

### 4.2 面板结构（方案 A）

复用 `.overlay` + `.sheet.sheet--sm`，新增独立 `#tagEditOverlay`（结构照抄 `#tagDialogOverlay`）：

```
┌ 修改标签 ──────────────────────────────── × ┐
│ 这一条记录当前挂在这个标签下，改完只影响这一条。        │
│                                                │
│ 当前标签                                       │
│ [#咨询工程师/工程项目组织与管理]                    │
│ 其他标签将保留：#xxx（仅当记录有多个标签时显示）        │
│                                                │
│ [输入新的标签路径，可用 / 分层…          ]           │
│  ┌──────────────────────────────────┐          │
│  │ 咨询工程师/工程项目组织与管理/合同   2│          │
│  │ 咨询工程师/工程项目组织与管理/进度计划 1│         │
│  │ 新建「咨询工程师/质量」               │          │
│  └──────────────────────────────────┘          │
│                                                │
│                              [取消]  [确定]      │
└────────────────────────────────────────────────┘
```

- 已选胶囊区 `#tagEditChips` 复用 `.chips` / `.chip`，**只显示一条**（当前要改的路径），**不带 `×` 删除按钮**（本期不允许清空，见 §8 决策 6）。
- 输入框 `#tagEditInput` 复用 `.tag-input`，打开时**预填旧路径并全选**（便于直接覆盖末段）。
- 补全浮层 `#tagEditMenu` 复用 `.tag-menu`，行为与编辑面板完全一致（最多 6 条既有路径 + 1 条新建项、带 `totalCount`、`↑↓` / `Enter` / `Esc`）。
- 底部「确定」在 `chip 路径 === 旧路径` 时置灰（空操作）。

### 4.3 面板内操作细则

| 操作 | 结果 |
| --- | --- |
| 输入文字 | 打开 / 更新浮层：模糊匹配既有标签**完整路径**，最多 6 条，末列显示合计条数；若输入不空、无完全同名、且层级合法，追加「新建『路径』」项 |
| 点 / `Enter` 选中既有项 | 该路径**替换** chip（面板始终只有一条）；输入框清空、浮层收起、焦点回到输入框；「确定」随即可用 |
| 点 / `Enter` 选中新建项 | 同上；提交时才真正建标签（`ensureTags` 按路径逐段创建） |
| 输入非法路径（4 级 / 空层级） | 浮层只显示灰字提示（「最多支持三级标签」/「标签路径不能有空层级」），不出现新建项；`Enter` 不提交 |
| `Esc`（浮层打开时） | 仅收起浮层，不关面板（与编辑面板一致） |
| `Esc`（浮层已收起） | 关闭面板 = 取消（经 `closeTopOverlay()`，不得穿透为"返回文件夹"） |
| 「确定」 | 提交；请求期间按钮禁用，面板保持打开直到成功 / 失败 |
| 「取消」/ × / 点遮罩 | 关闭，不发请求 |

- 不提供 `Backspace` 删除 chip 的行为（编辑面板里 `Backspace` 删最后一个已选标签，这里是"清空"，不在口径内）。
- 面板不显示自动标签候选，也不提示"保存后归档到…"这类新增场景文案。

### 4.4 确定之后的视图行为（留在原地）

**不跳转**：`folderIndex` / `tabIndex` 不变，面包屑保持当前导航位置（`app.js:738-743`），只是列表与计数按新数据重渲染。

| 情形 | 表现 |
| --- | --- |
| 新路径仍在该记录当前分页签的子树内（或当前是三级 → 同一分页签内的另一条三级） | 面板关闭；Toast `已改到 #新路径`；当前分页签的左列按三级标签重新分组，原分组少一条、新分组多一条；若当前选中项被改走，则选中当前分组的第一条（没有则显示现有空态） |
| 新路径落到其他分页签 / 其他文件夹 | 面板关闭；Toast `已改到 #新路径，已移出当前视图`；当前分页签列表不再包含该条，选中落到当前分组第一条；面包屑与页签不变（用户可自行去新位置找） |
| 新路径是本次新建的标签 | Toast 在路径后追加「（新建标签）」，即 `已改到 #新路径（新建标签）[，已移出当前视图]`；新建的层级在下次回阵列 / 设置面板时出现 |
| 当前分页签因计数归零而消失（如「直接归档」页签） | `syncTabRefs()` 回落到同索引处的可用页签，再 `openDocs(instant)`；提示语不变 |
| 当前三级分组变空 | 该组仍保留（组由子标签派生），展开区显示「这条标签下还没有记录」；「直接归档」空组会消失（`app.js:708-713`） |
| 请求失败 | 面板不关闭、选中态保留、记录与列表均不变，Toast 红色「修改标签失败，请重试」 |

> 说明：成功提示是本期的必要反馈——因为不跳转、记录还会从当前列表消失，没有提示用户无法确认操作已生效。这与拖动 PRD"成功不提示"的差异是口径决定的（§8 决策 10）。

### 4.5 与既有交互的共存

- 面板打开期间底层页面不禁止滚动（与 `#tagDialogOverlay` 一致）；`anyOverlayOpen()` 已会拦住阵列方向键等快捷键。
- 胶囊原来的"按此标签搜索"取消后，文档页不再有搜索入口，但底部「搜索」常驻、`⌘K` 全局可用（同步修订原 PRD §4.3，见 §10 步骤 8）。
- 文档页 `Esc` 仍是"返回文件夹"，仅在面板与浮层都收起时生效。
- 改完标签后 `updatedAt` 会变：文件夹正面的「最近更新 / 最近三条记录」（`app.js:590-610`）随之变化（副作用，见 §6.5）。

---

## 5. 功能需求

| 编号 | 需求 | 说明 / 验收口径 |
| --- | --- | --- |
| FR-1 | 入口 | 文档页每条标签胶囊点击均打开「修改标签」面板；不再调用 `openSearch`；`title` / `aria-label` 为「修改这条记录的标签」 |
| FR-2 | 面板形态 | 复刻编辑面板标签区：一条已选胶囊（无 ×）+ 路径输入 + 自动补全浮层；不含自动标签候选、不含标题 / 正文 |
| FR-3 | 预填 | chip 为该胶囊路径；输入框预填同一路径并全选；记录有其他标签时在提示行列出「其他标签将保留」 |
| FR-4 | 改选与新建 | 从浮层选中既有路径或「新建『路径』」项即替换 chip；也可直接输入后 `Enter` 提交；校验与编辑一致（`normalizeTag` / `tagPathError` / 大小写不敏感去重 / 最多三级 / 无空层级 / 每段 ≤24 字） |
| FR-5 | 空操作 | chip 路径与旧路径一致（大小写不敏感）时「确定」置灰；不发请求 |
| FR-6 | 替换规则 | 新标签列表 = 原 `note.tags` 去掉被点击的那条路径 + 追加新路径（`sameTag` 去重）；**其他标签保留**；总数不增加，不突破 12 |
| FR-7 | 落库 | 「确定」调用一次 `notes:update(id, { title, content, tags })`，`content` 原样回传；无二次确认；请求期间按钮禁用 |
| FR-8 | 不跳转 | 成功后 `folderIndex` / `tabIndex` / 面包屑不变；刷新顺序 `refreshData()` → `syncTabRefs()` → `openDocs(tabIndex, { instant: true })`（不传 `noteId`） |
| FR-9 | 刷新范围 | 当前分页签左列的三级标签归属与计数、右列胶囊与正文、「直接归档」计数、文件夹 / 分页签计数（下次进入时）均为最新；不播放纸张上浮动画 |
| FR-10 | 成功提示 | Toast（普通态）文案按 §4.4 三种情形输出，精确包含 `已改到 #路径`，移出时追加 `，已移出当前视图`，新建时追加 `（新建标签）` |
| FR-11 | 选中回落 | 记录被改走后不保留悬空选中：当前分组有记录则选第一条，无记录则显示现有空态（`#paperEmpty`）；不得出现"左列没有、右列仍显示旧正文" |
| FR-12 | 失败 | 请求失败：面板不关闭、记录与视图不变、Toast「修改标签失败，请重试」（错误色），可再次点「确定」 |
| FR-13 | 取消 | 任何取消方式都不发请求；重新点同一胶囊，chip 与输入框仍是库里的旧值 |
| FR-14 | 搜索行为 | 文档页胶囊不再触发搜索；其余搜索入口与行为不变；`openSearch` 的 `presetPath` 形参一并移除 |
| FR-15 | 补全复用 | 录入面板的标签补全行为与视觉零变化；两处共用同一套补全实现（参数化上下文），不复制代码 |
| FR-16 | 无障碍底线 | 面板 `role="dialog"` + `aria-modal="true"` + `aria-labelledby`；输入框沿用编辑面板的 `aria-autocomplete` / `aria-controls`；结果通过现有 `aria-live` Toast 播报 |

---

## 6. 实现方案

### 6.1 DOM 与状态

`index.html` 新增（照抄 `#tagDialogOverlay` 外壳 + 编辑面板的标签区）：

```html
<div class="overlay" id="tagEditOverlay" hidden>
  <section class="sheet sheet--sm" role="dialog" aria-modal="true" aria-labelledby="tagEditTitle">
    <header class="sheet-head">
      <h2 id="tagEditTitle">修改标签</h2>
      <button id="tagEditClose" class="icon-btn" type="button" aria-label="关闭">×</button>
    </header>
    <p class="sheet-tip" id="tagEditHint"></p>
    <div class="tag-area">
      <ul id="tagEditChips" class="chips" aria-label="当前标签"></ul>
      <div class="tag-input-wrap">
        <input id="tagEditInput" class="tag-input" type="text" maxlength="80" autocomplete="off"
               aria-autocomplete="list" aria-controls="tagEditMenu" placeholder="输入新的标签路径，可用 / 分层" />
        <div id="tagEditMenu" class="tag-menu" role="listbox" hidden></div>
      </div>
    </div>
    <footer class="sheet-actions">
      <button id="tagEditCancel" class="ghost-btn" type="button">取消</button>
      <button id="tagEditConfirm" class="primary" type="button">确定</button>
    </footer>
  </section>
</div>
```

状态：

```js
state.tagEdit = { noteId: null, oldPath: '', path: '', busy: false, menuItems: [], menuIndex: -1 }
```

`oldPath` 用于"空操作"判断与"替换哪一条"，`path` 是 chip 当前值；两者都用完整路径字符串。

### 6.2 补全逻辑参数化（方案 A 的核心改造点）

目标：一套实现同时服务录入面板与改标签面板，**录入面板行为零变化**。做法是把硬编码的四个函数改为接收上下文 `ctx`：

```js
// ctx = { input, menu, getItems(), getIndex(), setItems(list, index), getExcluded(), onPick(name) }
// 也可以更轻：ctx = { input, menu, picker }，picker 里带 menuItems / menuIndex 两个字段
```

| 函数 / 位置 | 现状 | 改法 |
| --- | --- | --- |
| `hideTagMenu()`（`app.js:1461-1466`） | 固定清 `els.tagMenu` + `state.menuItems` / `menuIndex` | 改为 `hideTagMenu(ctx)`，只清该 ctx 的 `menu` 与它自己的 `menuItems` / `menuIndex` |
| `showTagMenu(query)`（`app.js:1468-1508`） | 固定用 `state.draftTags` 做排除、`els.tagMenu` 渲染、写 `state.menuItems` / `menuIndex` | 改为 `showTagMenu(ctx, query)`，排除集合来自 `ctx.getExcluded()`（录入 = `state.draftTags`，改标签 = `[state.tagEdit.path]`），渲染到 `ctx.menu`，选中项写回 `ctx` |
| `setMenuIndex(index)`（`app.js:1510-1515`） | 固定 `els.tagMenu.querySelectorAll` | 改为 `setMenuIndex(ctx, index)` |
| `commitMenuItem(index)`（`app.js:1517-1524`） | 固定 `addDraftTag` + 清 `els.tagInput` + `hideTagMenu` + `els.tagInput.focus()` | 改为 `commitMenuItem(ctx, index)` → `ctx.onPick(name)`，其余（清输入、收浮层、回焦）按 `ctx.input` 做 |
| 事件绑定（`app.js:1904-1929`） | 5 个监听器直接挂在 `els.tagInput` | 抽 `bindTagInput(ctx)`，录入面板与改标签面板各调一次；`input` / `focus` / `blur` / `keydown`（`↑` `↓` `Enter` `Esc`）逻辑全部复用 |
| 全局"点空白收起"（`app.js:1965-1969`） | 只判断 `els.tagInput.parentElement` | 改为遍历已注册的 picker 列表，各自的输入框包裹区都不包含目标时才收起对应浮层 |
| `state.menuItems` / `state.menuIndex`（`app.js:218-220`） | 全局单份 | 迁移到各 picker 上（`state.composerPicker` / `state.tagEdit`），删除全局字段 |

两个 picker 的配置：

```js
const composerPicker = createTagPicker({
  input: els.tagInput,
  menu: els.tagMenu,
  getExcluded: () => state.draftTags,        // 已选的不能重复选
  onPick: (name) => addDraftTag(name),        // 追加
});

const tagEditPicker = createTagPicker({
  input: els.tagEditInput,
  menu: els.tagEditMenu,
  getExcluded: () => [state.tagEdit.path],    // 当前值不进候选
  onPick: (name) => setTagEditPath(name),     // 替换唯一一条
});
```

- `createTagPicker` 只是把 `showTagMenu` / `hideTagMenu` / `setMenuIndex` / `commitMenuItem` / `bindTagInput` 收进闭包，**不改任何 DOM 结构与样式**，录入面板的表现与现在完全一致（此点需在 smoke 里回归：录入面板补全仍可用）。
- `setTagEditPath(name)`：`normalizeTag` + `tagPathError` 校验 → 写 `state.tagEdit.path` → 重渲染 chip → 清空输入 → 刷新「确定」可用态。

### 6.3 提交与"留在原地"刷新

```js
async function commitTagEdit() {
  const t = state.tagEdit;
  const note = state.tabNotes.find((n) => n.id === t.noteId);
  if (!note || !t.path || sameTag(t.path, t.oldPath)) return;

  const next = note.tags.filter((p) => !sameTag(p, t.oldPath));
  if (!next.some((p) => sameTag(p, t.path))) next.push(t.path);

  const existed = state.tags.some((tag) => sameTag(tag.path, t.path));
  const tabBefore = currentTab();                       // 用于判断是否将移出当前视图
  const stays = tabBefore && tabBefore.kind === 'tag' &&
    (t.path === tabBefore.path || t.path.startsWith(`${tabBefore.path}/`));

  t.busy = true; renderTagEdit();
  try {
    await window.api.updateNote(note.id, {
      title: note.title,
      content: note.content,        // Markdown 原文，store 会 trim，属无损重写
      tags: next,
    });
    closeTagEdit();

    let message = `已改到 #${t.path}`;
    if (!existed) message += '（新建标签）';
    if (!stays) message += '，已移出当前视图';
    toast(message);

    await refreshData();            // 标签树 / 计数 / 文件夹 全部重建（新建标签在此出现）
    syncTabRefs();                  // 当前分页签若因计数归零消失，回落到同索引页签
    await openDocs(state.tabIndex, { instant: true });   // 不传 noteId → 选中落到当前组第一条
  } catch (err) {
    toast('修改标签失败，请重试', true);   // 面板不关、busy 复位
  } finally {
    t.busy = false; renderTagEdit();
  }
}
```

要点：

1. **不调用 `revealNote`**：它会把视图跳到 `note.tags[0]` 的归属，与"留在原地"冲突。
2. `openDocs` 不传 `noteId`：`setGroup()` 会按 `state.groupKey` 找回原分组并选第一条；分组消失则退到首个非空分组（`app.js:645-649`、`719-730`），天然满足 FR-11。
3. `syncTabRefs()` 必须在 `openDocs` 之前：若原分页签（如「直接归档」）消失，直接按 `tabIndex` 会指到别的页签（`app.js:402-413`）。
4. `stays` 只用字符串前缀判断，不需要新标签已入库；`existed` 用改前的 `state.tags` 判断"是否本次新建"。
5. `currentTab()` 必须在 `refreshData()` **之前**取，否则原名可能已被重建（实际 `tabKind`/`tabId` 仍在，但先取更稳）。

### 6.4 涉及的代码位置

| 文件 | 改动点 | 说明 |
| --- | --- | --- |
| `src/renderer/index.html` | 新增 `#tagEditOverlay`（`sheet--sm` + 复用 `.tag-area` 结构） | 见 §6.1 |
| `src/renderer/app.js` | `renderDocs()`（`794-805`） | 胶囊 `title` / `aria-label` 改文案；`click` 改为 `openTagEdit(note, path)` |
| `src/renderer/app.js` | 新增 `openTagEdit` / `renderTagEdit` / `setTagEditPath` / `closeTagEdit` / `commitTagEdit` | §6.1–6.3 |
| `src/renderer/app.js` | `hideTagMenu` / `showTagMenu` / `setMenuIndex` / `commitMenuItem`（`1461-1524`）、事件绑定（`1904-1929`）、全局点击（`1965-1969`） | 抽 `createTagPicker` / `bindTagInput`，两处共用（§6.2） |
| `src/renderer/app.js` | `els`（`8-94`）、`state`（`190-232`） | 新面板元素引用、`state.tagEdit`；移除全局 `menuItems` / `menuIndex` |
| `src/renderer/app.js` | `closeTopOverlay()`（`1753-1775`） | 增加 `tagEditOverlay` 分支（**必须**，否则 `Esc` 会穿透为返回文件夹） |
| `src/renderer/app.js` | `openSearch()`（`1143-1155`） | 删除 `presetPath` 形参与预置分支（全项目已无调用方） |
| `src/renderer/style.css` | `.tag-line button:hover`（`1405`） | 改为内描边提示；其余样式全部复用，无需新增 |
| `main.js` / `preload.js` / `src/store.js` | 不改 | 复用 `notes:update` / `tags:list`，无新 IPC、无数据模型变更 |
| `test/smoke.js` | 新增检查项 | 见 §9 |

### 6.5 已知副作用（需接受）

1. `notes:update` 会把 `updatedAt` 改成当前时间：文件夹正面的「最近更新 / 最近三条记录」（`app.js:590-610`）会变；排序仍按 `createdAt`。若要消除，只能新增 `notes:setTags` 通道（本期不做，与拖动 PRD 决策 5 一致）。
2. 记录 `content` 会被 `trim().slice(0,20000)` 重写一遍，内容不变，属存储层既有行为。
3. **现场新建标签**：`ensureTags` 会按路径逐段创建缺失层级；新建的标签随后出现在文件夹阵列、分页签、设置面板中（`count` 为 1，中间层级 `count` 为 0），且不可撤销（标签只能通过合并收编，原 PRD §3.2）。
4. 多标签记录改完仍会出现在其他分支的分组里（数据模型多对多，本期不顺手清理）。

---

## 7. 边界与异常

| # | 场景 | 期望 |
| --- | --- | --- |
| B-1 | 记录有多个标签，点了其中一条 | 只替换该条，其他保留；面板提示行列「其他标签将保留」 |
| B-2 | 新路径与记录其他标签重名 | `sameTag` 去重，不产生重复，也不报错 |
| B-3 | 被点胶囊是一级 / 二级路径 | 正常打开；chip 预填该级；可直接确定（空操作置灰），也可改成更深或别的分支 |
| B-4 | 新建路径与既有标签仅大小写不同 | `findChild` 大小写不敏感，复用既有标签，不重复创建 |
| B-5 | 输入 4 级 / 空层级 | 浮层灰字提示，无新建项，`Enter` 不提交；「确定」保持原 chip |
| B-6 | 新建路径的一级 / 二级不存在 | 允许：`ensureTags` 逐段创建（与编辑面板一致），Toast 带「（新建标签）」 |
| B-7 | 记录在「未归档」文件夹（无标签） | 没有胶囊可点，本期无从进入（需先经「编辑」加标签） |
| B-8 | 改到其他分页签 / 文件夹 | 不跳转；记录从当前列表消失，Toast 追加「已移出当前视图」；选中落到当前分组第一条 |
| B-9 | 当前分页签是「直接归档」且被改走最后一条 | 该页签消失；`syncTabRefs()` 回落，`openDocs` 正常渲染 |
| B-10 | 当前三级分组被改空 | 组保留（由子标签派生），显示「这条标签下还没有记录」；「直接归档」空组消失 |
| B-11 | 当前分页签整个变空 | 左列无记录，右列显示现有空态 `#paperEmpty`；Toast 已说明原因 |
| B-12 | 目标标签在此期间被设置面板合并 / 重命名 | 提交按**路径**解析，`ensureTags` 会按当前树重建；极小概率，不做额外处理，失败即 Toast |
| B-13 | 连续快速点「确定」 | `busy` 串行化，第二次忽略；按钮禁用 |
| B-14 | 落库失败（磁盘只读 / 数据文件异常） | 面板不关、视图不变、红色 Toast「修改标签失败，请重试」 |
| B-15 | 面板打开时 `Esc` / 点遮罩 / 点 × | 浮层打开时先收浮层，再按一次才关面板；关闭均不发请求 |
| B-16 | 面板打开期间记录被外部改动 / 删除 | 单实例应用，概率极低；删除后提交报「记录不存在」→ 失败 Toast，`refreshData()` 后自然消失 |

---

## 8. 设计决定（含与既有口径的对照）

| # | 口径 / 问题 | 现状或冲突 | 决定 |
| --- | --- | --- | --- |
| 1 | 「复用编辑里的分类选择逻辑」 | 编辑里没有三级级联，只有"胶囊 + 自由路径 + 补全"（§2.3） | **已定：方案 A**——复刻这套标签区，并允许现场新建标签；为此把补全逻辑参数化（§6.2）。字面满足"复用"，也让用户不必先跑设置面板。 |
| 2 | 「只做改标签」 | 数据模型允许 ≤12 个标签；本地数据均为单标签 | 只替换**被点击的那一条**路径，其他标签保留（与拖动 PRD 决策 3 一致）。单标签记录下等价于"整体替换"。 |
| 3 | 「面包屑、左侧三级标签栏的归属与计数立即刷新」 | 记录若改到别的分页签，就再不属于当前视图 | **已定：不跳转，留在原地**——面包屑保持当前导航位置不变，只刷新当前列表与计数，并用 Toast 明确告知"已改到 #…，已移出当前视图"。刷新顺序见 §6.3。 |
| 4 | 「取消点击标签触发搜索」（仅这一处） | 文档页胶囊是"按标签筛选搜索"的最短入口 | 严格只取消这一处；`openSearch` 的 `presetPath` 成为死代码，一并删除；原 PRD §4.3 描述同步修订。 |
| 5 | 「确定即保存」 | 唯一写通道 `notes:update` 需要整条记录，且会更新 `updatedAt` | 复用该通道，不新增 IPC；明示 `updatedAt` 副作用。 |
| 6 | 面板里"重选一级 / 二级 / 三级" | 允许清空会造出"没有分类"的非法态，而"清空 → 未归档"不在口径内 | 一级（至少一段路径）必选；chip 不带 `×`；`Backspace` 不删 chip；不支持改成未归档。 |
| 7 | 目标分类不存在 | 编辑面板本来就能现场新建 | **已定：允许现场新建**（走「新建『路径』」项 + `ensureTags`），Toast 标注「（新建标签）」；不额外做新建后的层级管理。 |
| 8 | 「点确定即保存」+「取消不改动」 | `#tagDialogOverlay` 的 `Esc` 依赖 `closeTopOverlay()` 手动枚举 | 新面板必须加进 `closeTopOverlay()`，否则 `Esc` 会穿透为"返回文件夹"，属必须覆盖的回归点。 |
| 9 | 与 `PRD_条目拖动变更三级标签_v1.md` 的关系 | 两份 PRD 都从文档页改"某条路径 → 另一条路径" | 抽出 `updateNoteTags(note, fromPath, toPath)`（含 §6.3 的替换算法）供两处共用；拖动实现时只替换落库后的刷新策略（拖动是跟随到目标组，本期是留在原地）。 |
| 10 | 成功是否提示 | 拖动 PRD 的成功是"不提示" | 本期**必须提示**：不跳转 + 记录从当前列表消失，没有 Toast 用户无法确认操作生效。口径按场景分三档（§4.4），仅失败用红色。 |
| 11 | 改完后是否跟随选中 | `openDocs(noteId)` 可跟随 | 不跟随：记录已不在当前分组，跟随会与"留在原地"矛盾；改为选中当前分组第一条（FR-11）。 |
| 12 | 输入框是否预填 | 编辑面板是空输入框 | **预填旧路径并全选**：改标签多为"改末段"，预填后可只改一段；未做任何改动时 chip 仍等于旧路径，确定置灰。 |

---

## 9. 验收方案

### 9.1 自动化（沿用 `test/smoke.js` 的 CDP 方式）

面板全部是真实 DOM 点击 / 输入，可沿用现有 `cdp.evaluate` 驱动；`window.api` 可替换为计数 / reject 替身。

| # | 检查 |
| --- | --- |
| 1 | 点 `#paperTags button`：`#searchOverlay` 保持 `hidden`、`#tagEditOverlay` 可见；`#tagEditChips` 文案 = 该胶囊路径；`#tagEditInput.value` 同路径 |
| 2 | 输入「进度」→ 浮层出现 `咨询工程师/工程项目组织与管理/进度计划`；点选后 chip 更新；「确定」→ 胶囊变为新路径，左列「进度计划」+1、原「合同」-1；Toast 精确为 `已改到 #咨询工程师/工程项目组织与管理/进度计划`（无「已移出」） |
| 3 | 不跳转：检查 `#crumbs` 文本与操作前一致、`location` 无关状态不变；当前分页签仍为原分页签 |
| 4 | 改到其他分页签（如三级 → `咨询工程师` 一级路径）→ 当前列表不再包含该条；Toast 含 `，已移出当前视图`；`#paperEmpty` 或"下一条正文"按 FR-11 呈现，不出现旧正文残留 |
| 5 | 现场新建：输入 `测试/子/深` → 点「新建『测试/子/深』」→ 确定；`tags:list` 出现三级新标签，记录挂在该路径；Toast 含 `（新建标签）` |
| 6 | 输入四级路径：浮层灰字「最多支持三级标签」，无新建项；`Enter` 后 chip 不变 |
| 7 | 空操作：不改 chip 直接点「确定」→ 按钮 `disabled`，`updateNote` 替身调用次数为 0 |
| 8 | 取消：分别用「取消」、×、点遮罩、`Esc`（浮层已收起）关闭 → `updateNote` 调用次数始终为 0；胶囊、计数、面包屑与操作前快照一致 |
| 9 | `Esc` 只收浮层：浮层打开时按 `Esc` → 浮层收起、面板仍在 |
| 10 | `Esc` 关面板后仍在文档页（`state.mode === 'docs'`，未返回文件夹） |
| 11 | 失败：`window.api.updateNote` 替换为 reject → Toast 精确为「修改标签失败，请重试」、面板仍可见、chip 与胶囊未变 |
| 12 | 多标签记录（造数据）：只换被点的一条，其他 `#paperTags button` 文案不变；左列其他分组仍有该条 |
| 13 | 点击胶囊后 `#searchInput` 不出现、不获得焦点（FR-14 回归） |
| 14 | 录入面板回归：打开「新增」，标签输入补全、`↑↓`/`Enter`/`Esc`、点空白收起全部照旧（参数化未破坏原行为） |
| 15 | 重启进程后记录仍在新路径下（持久化） |

### 9.2 手工清单

1. 点二级胶囊 → chip 与输入框均为该路径；输入「合同」选中 → 确定 → 左列「合同」组 +1、原「直接归档」-1，Toast 正确。
2. 改到另一个一级标签 → 当前页条目消失、Toast 带「已移出当前视图」，面包屑不变；去那个文件夹能看到该条。
3. 只输入一级路径并确定 → 记录进该文件夹「未分页」，Toast 不带「已移出」当且仅当它就是当前分页签。
4. 新建 `A/B/C` 后回阵列：出现新文件夹 / 分页签 / 三级标签，计数为 1（中间层级 count 0、totalCount 1）。
5. 四种取消方式与 `Esc` 两级行为（先收浮层、再关面板）逐一验证。
6. 记录被改走后右侧不残留旧正文；当前分组空时提示文案符合预期。
7. 快速双击确定只有一次请求。

---

## 10. 落地步骤概要

1. `index.html` 增加 `#tagEditOverlay`（照抄 `#tagDialogOverlay` 外壳 + 复用 `.tag-area` 结构），`app.js` 的 `els` 增补引用。
2. 抽 `createTagPicker` / `bindTagInput`，把 `showTagMenu` / `hideTagMenu` / `setMenuIndex` / `commitMenuItem` 与 5 个事件监听参数化；录入面板改为走同一套（先回归录入面板，再动新面板）。
3. `app.js` 新增 `state.tagEdit` 与 `openTagEdit / renderTagEdit / setTagEditPath / closeTagEdit / commitTagEdit`（§6.1–6.3）。
4. `renderDocs()` 改胶囊点击与 `title` / `aria-label`（`794-805`）；`openSearch()` 删除 `presetPath`（`1143-1155`）。
5. `closeTopOverlay()`（`1753-1775`）与 `bindEvents()`（`1944-1962` 附近）补面板关闭与按钮绑定；确认 `Esc` 不会穿透。
6. `style.css` 调整 `.tag-line button:hover`（`1405`）为内描边；其余样式复用，如需微调只加 `.tag-edit-*` 一两行。
7. `test/smoke.js` 按 §9.1 增补 15 项（含录入面板补全回归、四次取消、失败替身）；`npm run smoke` 全绿后过手工清单。
8. 同步文档：本文件状态改为「已实现」；`PRD_快速标签归档_v1.md` 的 §4.3（"点胶囊打开按该标签筛选的搜索"）、§5 FR 表与 §15 变更记录（v1.4.0）一并修订。

---

## 11. 风险

1. **补全参数化回归**：`showTagMenu` / `commitMenuItem` 与全局"点空白收起"三处硬编码最容易漏改，漏一处就会出现"两个浮层互相干扰"或"点空白无法收起"。必须先跑录入面板回归，再接新面板。
2. **新建标签的不可撤销**：现场新建会污染标签树（尤其误建中间层级），而标签只能合并收编；Toast 的「（新建标签）」是唯一提示。若后续出现误建，需要另做"空标签清理"。
3. **留在原地的"空落感"**：记录从当前列表消失后，用户可能不知道去了哪；提示文案必须包含目标路径，不能只写"已保存"。
4. **`updatedAt` 副作用**：一次改标签会改变文件夹正面的「最近更新」，与拖动 PRD 同源；彻底解决需新增 `notes:setTags`。
5. **`Esc` 穿透**：`closeTopOverlay()` 是手动枚举，遗漏新面板会让 `Esc` 直接返回文件夹，必须由 smoke 覆盖。
6. **与拖动 PRD 并行实施**：两处都写同一字段、都刷同一套计数；若不共用 `updateNoteTags`，容易出现"一处跟随、一处不跟随"的行为分叉。
7. **`data/quicktags.json` 实际只有单标签记录**：多标签分支只能靠造数据验证，容易漏测。

---

## 12. 口径确认记录

| # | 问题 | 结论 |
| --- | --- | --- |
| 1 | 面板形态 | **A：复刻编辑里的标签区**（胶囊 + 斜杠路径输入 + 自动补全），允许现场新建标签 |
| 2 | 改到其他文件夹 / 分页签 | **不自动跳转**，留在原地，只刷新当前视图并提示已改走 |
| 3 | 清空标签变未归档 | 不做（一级必选，chip 无 ×） |
| 4 | 成功提示 | 需要（不跳转 + 列表变化，必须有反馈）：`已改到 #路径`[`（新建标签）`][`，已移出当前视图`] |

以下为实现层默认，无需再确认：输入框预填旧路径并全选；改完后选中落到当前分组第一条；新建标签只在提交时创建；`Esc` 两级行为（先收浮层、再关面板）。

---

## 13. 变更记录

### v1.2 — 2026-12-25（已实现）

- 按 §6 落地：新增 `#tagEditOverlay`（复用 `.tag-area` / `.chips` / `.tag-menu` 样式）；`renderDocs()` 的胶囊改为 `openTagEdit(note, path)` 并更新 `title` / `aria-label`。
- 补全逻辑参数化为 `createTagPicker({ input, menu, getExcluded, onPick, onBackspaceEmpty, stopEscape })`：录入面板（追加、`Backspace` 删最后一条）与改标签面板（替换唯一一条、`Esc` 只收浮层）共用同一实现，`state.menuItems` / `state.menuIndex` 随之移除。
- 确定后不跳转：`refreshData()` → `syncTabRefs()` → `openDocs(tabIndex, { instant: true })`，Toast 按「已改到」/「（新建标签）」/「，已移出当前视图」三档提示；`closeTopOverlay()` 增加面板分支。
- `openSearch()` 删除 `presetPath` 形参与预置分支；`.tag-line button:hover` 增加内描边提示。
- 验证：`npm run smoke` 64/64（新增 17 项：面板取代搜索、预填与置灰、`Esc` 两级、四级拦截、取消不改、补全替换、同页签移动计数/不跳转/无残留正文、跨页签新建标签与「已移出」提示、落库校验、清理后数据口径）。

### v1.1 — 2026-12-25（定稿）

- 面板形态定为**方案 A**：复刻录入 / 编辑面板的标签区（一条已选胶囊 + 斜杠路径输入 + 自动补全），允许现场新建标签；据此补充 `showTagMenu` / `hideTagMenu` / `setMenuIndex` / `commitMenuItem` / 事件绑定 / 全局点击收起六处参数化的改造清单（§6.2）。
- 确定后**不跳转**：保持当前文件夹 / 分页签 / 面包屑，只刷新当前列表与计数；记录离开当前视图时从列表消失、选中落到当前分组第一条，Toast 分「已改到」/「（新建标签）」/「已移出当前视图」三档（§4.4、FR-8～FR-11）。
- 移除上一版的 `focusNoteAtPath` 跳转方案与"跨页签跟随跳转"口径；补充分页签消失（`syncTabRefs`）、分组变空、空态残留等边界（B-8～B-11）。
- 验收项由 8 项扩到 15 项，新增"已选 chip 预填/预选"、"现场新建标签"、"不跳转与面包屑不变"、"`Esc` 两级"、"多次取消不发请求"、"录入面板补全回归"等检查。

### v1 — 2026-12-25（方案稿）

- 首次立项：文档页标签胶囊由"点击搜索"改为"点击弹面板改标签"；取消不改动；该处搜索行为取消。
- 读码结论：胶囊渲染与点击在 `app.js:794-805`（`openSearch` 预置路径）；"编辑里的分类选择"实为 `#draftTags` + `#tagInput` + `#tagMenu` 的自由路径输入，**并不存在三级级联选择器**；唯一写通道 `notes:update` 要求整条记录且会更新 `updatedAt`；记录与标签是多对多（`tagIds[]` ≤12），本地 9 条数据均为单标签。
