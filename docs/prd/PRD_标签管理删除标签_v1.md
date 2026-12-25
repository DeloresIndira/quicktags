# PRD：标签管理增加删除标签 v1

| 项目 | 内容 |
| --- | --- |
| 产品名 | 个人档案库（QuickTags） |
| 版本 | v1.5.0 候选（在 v1.4.0 候选的文件夹界面与标签管理之上） |
| 文档日期 | 2026-12-25 |
| 形态 | Electron 桌面应用（单窗口、纯本地、无服务端） |
| 状态 | **已实现**（2026-12-25：`npm run smoke` 80/80 通过；未提交 git） |
| 目标页面 | 设置面板（`#settingsOverlay`，`mode` 不变，任意视图下均可打开） |
| 入口位置 | 设置 · 标签管理每行操作区新增第 4 个按钮（＋ / ✎ / ⇄ / 垃圾桶图标） |

---

## 1. 背景与目标

标签目前只能**新建、重命名、合并**（`src/renderer/app.js:1426-1448`），没有任何删除入口；原 PRD 也明确写过"不做单独删除标签（只能通过合并收编）"（`docs/prd/PRD_快速标签归档_v1.md` §3.2、§8 决策 12）。实际使用中，误建的层级、临时标签或录错的试验标签会永久留在标签树里：改名只是换个名字，合并又会把记录塞进一个"替身"标签，树只会越来越脏。

本期在设置面板的标签管理里增加**删除标签**：删除一个标签时连同它的整棵子树一起删除；**记录本身与正文一律保留**，只是被摘掉这些标签，失去全部标签的记录回到「未归档」；删除前必须二次确认，确认框用**打开时现算的数字**说明影响范围（连带删除多少个子标签、多少条记录会变成未归档、多少条记录仍保留其他标签）；删除不可撤销。

### 成功标准

1. 设置面板每一行（一级 / 二级 / 三级）都有删除入口，`title` / `aria-label` 与既有 ＋ / ✎ / ⇄ 保持同一套写法。
2. 点击删除入口先弹出确认框，标题为「删除标签」，明确显示：标签完整路径、将连带删除的子标签数量、受影响的记录数、其中会变成未归档的记录数；确认按钮为危险色「删除」。
3. 数字为**点击时现算**：包含子树内所有标签；多标签记录只按"是否还有别处标签"归入"未归档"或"仍保留其他标签"，不重复计数。
4. 确认后：该标签及其所有下级从标签树与设置面板消失；`notes` 数组条数不变、正文不变；只挂被删标签的记录出现在「未归档」，仍带其他标签的记录留在其剩余标签的归属处。
5. 删除后设置状态行、文件夹名称牌、分页签、三级标签计数、当前视图列表与正文立即与库一致；若当前浏览位置落在被删子树内，视图自动回落到可用位置，不出现空白页或残留旧正文。
6. 取消（「取消」/ × / 点遮罩 / `Esc`）不发任何请求，库与界面均无变化；重新打开确认框，数字与上次一致。
7. 落库失败时不删除任何标签、不摘任何记录标签，确认框保持打开，红色 Toast 提示可重试。
8. 不提供撤销 / 回收站；重启后标签仍为删除后的状态（持久化）。

---

## 2. 现状核对（读码结论）

> 结论均来自现有实现：`src/renderer/index.html`、`src/renderer/app.js`、`src/renderer/style.css`、`src/store.js`、`main.js`、`preload.js`、`src/export.js`、`test/smoke.js`。

### 2.1 设置页标签管理的结构与交互

| 构件 | 位置 | 现状 |
| --- | --- | --- |
| 入口 | `#dockSettings` → `openSettings()`（`app.js:1394-1397`） | 仅 `renderSettings()` 后显示遮罩，**不会重新拉数据**（依赖上一次 `refreshData()` 的 `state.tags` / `state.allNotes`） |
| 面板 | `#settingsOverlay` → `.sheet.sheet--settings`（`index.html:209-223`，`style.css:931`） | 宽 600px；提示行文案目前只写了"新建 / 重命名 / 合并"（`index.html:216`） |
| 树 | `#settingsTree`（`app.js:1403-1451`） | 遍历 `state.tags`（`tags:list` 已拍平的先序数组），按 `depth` 缩进；每行 `dataset.path` / `dataset.tagId` |
| 计数 | 同一循环（`app.js:1418-1424`） | 行尾 `tag.count`（自身），`totalCount > count` 时再显示「共 N」（含下级去重合计） |
| 操作区 | `app.js:1426-1448` | 三个 `icon-btn icon-btn--tiny`：`＋`（新建子标签，三级禁用）、`✎`（重命名）、`⇄`（合并；`state.tags.length < 2` 时禁用）；`aria-label` 形如「新建子标签 {path}」「重命名标签 {path}」「合并标签 {path}」 |
| 共用小对话框 | `#tagDialogOverlay`（`index.html:225-249`） | 三种模式共用：`rename` / `create-child` / `merge`；`#tagRenameRow` 与 `#tagMergeRow` 互斥显示；底部「取消 / 保存（或 创建 / 合并）」 |
| 对话框状态 | `state.tagDialog`（`app.js:227`） | `{ mode, tagId, mergeTargetId }`；`closeTagDialog()`（`1549-1552`）复位 |
| 打开逻辑 | `openTagRename` / `openTagChild` / `openTagMerge`（`app.js:1453-1511`） | 各自设置标题、提示、行可见性、按钮文案；**没有统一的"重置对话框"函数** |
| 提交逻辑 | `confirmTagDialog()`（`app.js:1560-1613`） | 按 `mode` 分支；成功后统一 `closeTagDialog()` → `refreshData()` → `renderSettings()` → `refreshView()`；失败 Toast、按钮在 `finally` 复位 |
| 事件绑定 | `app.js:2114-2132` | 关闭 / 取消 / 确认 / 遮罩点击 / 合并搜索 / 重命名回车；**没有删除分支** |
| `Esc` 顺序 | `closeTopOverlay()`（`app.js:1923-1945`） | `composer → tagDialog → settings → search → exportMenu`；确认框先于设置关闭，层级正确，删除复用同一对话框即可 |

`test/smoke.js:360-374` 通过 `dataset.path` 与 `aria-label` 定位设置行与按钮（`settingsAction(path, label)`），新增按钮只需沿用同一套 `aria-label` 约定即可被测试驱动。

### 2.2 标签树与条目的关联方式

- 数据：`tags[] = { id, name, parentId, createdAt }`，`parentId = null` 为一级，最多三级（`store.js:12-15`、`35-42`）；`notes[].tagIds: number[]`，最多 12 个（`store.js:13`），**没有 tagIds 侧索引**。
- DTO：`toNoteDTO` 把 `tagIds` 逐条解析成**完整路径** `note.tags`，找不到的 id 会被静默丢弃（`store.js:233-245`）。
- 树工具：`collectSubtreeIds(rootId)` 用 BFS 收整棵子树（`store.js:247-260`）；`childrenOf` / `findChild` / `tagPath`（`store.js:152-185`）。
- 统计：`listTags()` 返回 `count`（直接挂在该标签上的去重记录数）与 `totalCount`（子树内至少命中一个标签的去重记录数）（`store.js:327-376`）。
- 页面派生：一级 → 文件夹、二级 → 分页签、三级 → 左列分组（`app.js:337-382`、`674-735`）；没有标签的记录进入合成的「未归档」文件夹（`app.js:370-380`）。
- **多标签是合法状态**：一条记录带多个标签时，会同时出现在多个分组里（`app.js:719-729`）；本地数据目前 11 条记录全部只有 1 个标签，多标签分支只能靠造数据（`test/smoke.js:602-604` 的「跨标签记录」）。

### 2.3 现有标签写通道（可直接参照的范式）

| 能力 | 位置 | 关键行为 |
| --- | --- | --- |
| 重命名 | `store.renameTag`（`store.js:456-479`） | 只改 `tags[].name`；路径由父链派生，**不动 `notes`**；同级同名转合并 |
| 合并 | `store.mergeTag`（`store.js:429-453`）→ `mergeSubtree`（`416-427`）→ `replaceTagInNotes`（`378-394`） | 递归搬子树；`replaceTagInNotes` 改 `note.tagIds`、去重、截到 12、把 `updatedAt` 改成当前时间；最后删源标签并 `persist()` |
| 新建子标签 | `store.createChildTag`（`store.js:481-508`） | 校验层级 / 重名 |
| 持久化 | `persist()`（`store.js:103-116`） | 临时文件 + 原子 `rename`；写前把旧文件复制成 `quicktags.bak.json`（只保留上一版） |
| ID 分配 | `nextId(list)`（`store.js:144-146`） | `max(id) + 1`；**删除最大 id 后再新建会复用该 id** |
| 删除标签 | —— | **不存在**：store 返回值里只有 `renameTag / mergeTag / createChildTag`（`store.js:522-535`）；`main.js:171-196` 与 `preload.js:11-27` 也没有对应通道 |

> 重要差异：现有"改记录标签"的通用通道是 `notes:update`（要求整条 `title/content/tags`，会重写正文并在 `store.updateNote` 里更新 `updatedAt`，`store.js:305-317`）。**本期删除不应走这条通道**：标签删除是库级整理，若走 `notes:update` 需要把每条受影响记录整条回写，正文会被 `trim().slice(0,20000)` 重写，`updatedAt` 也会全部变化。参照 `mergeTag` 的库级写法更合适（`store.js:378-394`）。

### 2.4 计数与刷新链路

| 展示项 | 数据来源 | 删除后如何变正确 |
| --- | --- | --- |
| 设置行「自身 / 共 N」、状态行「N 个标签 · M 条记录」 | `tags:list` 的 `count/totalCount`、`state.tags.length`、`state.allNotes.length`（`app.js:1405-1424`） | `refreshData()` 后重渲染设置 |
| 文件夹名称牌、分页签条数 | `state.folders` 由 `tags:list` 派生（`app.js:337-382`） | `refreshData()` + `renderCarousel()` |
| 左列三级标签 / 「直接归档」计数 | `buildGroups()` 派生的 `group.notes.length`（`app.js:674-735`） | `openDocs()` 重新 `loadTabNotes()` + `buildGroups()` |
| 右列正文与标签胶囊 | `state.tabNotes` 里的 `note.tags`（`app.js:958-975`） | 同上 |
| 「未归档」文件夹 | `state.allNotes.filter((n) => !n.tags.length)`（`app.js:370-380`） | `refreshData()` 重建 `state.folders` |
| 搜索已选标签 | `state.search.tagIds`（`app.js:1331-1353`） | `refreshData()` 已有"剔除已消失标签 id"的兜底（`app.js:328-332`） |

统一刷新入口：`refreshView()`（`app.js:1615-1627`）按 `state.mode` 分别 `renderCarousel()` / `loadFrontNotes()+renderFront()` / `syncTabRefs()+openDocs(tabIndex,{instant:true})`；`refreshData()` 内部已调 `syncFolderIndex()`（`app.js:333`、`384-397`），当前文件夹消失时会按索引回落。

### 2.5 相关接口

| 通道 | 入参 | 现状用途 | 本期 |
| --- | --- | --- | --- |
| `tags:list` | — | 标签树 + `count/totalCount` | 复用（删除后刷新） |
| `tags:rename` / `tags:merge` / `tags:createChild` | 见 `main.js:188-190` | 标签整理 | 不变 |
| `notes:list` | `{ tagIds, keyword }` | 拉记录（含 `tags` 路径） | 复用 |
| `notes:update` / `notes:delete` | — | 编辑 / 删除记录 | **不用于删除标签** |
| `tags:deletePreview`（新增） | `tagId` | 现算影响范围 | 新增 |
| `tags:delete`（新增） | `tagId` | 删子树 + 摘记录标签 + 落盘 | 新增 |

### 2.6 本地真实数据

`data/quicktags.json`（version 3）：6 个标签、11 条记录。标签为 `咨询工程师`(4) → `工程项目组织与管理`(5) → `进度计划`(6) / `合同`(7) / `招标投标`(8) / `概述`(9)；记录全部单标签，`5` 挂 6 条、`6` 挂 3 条、`7` 挂 2 条，`8/9` 为 0 条。删除一级 `咨询工程师` 的实测影响应为：连带 5 个子标签、11 条记录全部变为未归档；删除三级 `招标投标` 应为：0 个子标签、0 条记录受影响。这两个场景可直接作为手工验收样本。

---

## 3. 范围

### 3.1 本期做

- 设置 · 标签管理每行新增删除按钮（一级 / 二级 / 三级均可），复用 `#tagDialogOverlay` 作为二次确认框。
- 确认框显示现算影响：连带删除的子标签数、受影响记录数、变为未归档的记录数。
- 新增库级删除：删除标签整棵子树；把落在子树内的 `tagIds` 从记录上摘掉；`persist()` 一次落盘。
- 删除后刷新设置树、文件夹 / 分页签 / 三级标签计数、当前视图；当前浏览位置失效时按既有逻辑回落。
- 成功 / 失败 Toast、取消零副作用、危险色确认按钮。
- `store.js` / `main.js` / `preload.js` 各增加一小段删除与预览代码；文档同步（原 PRD 的"不提供单独删除"口径、`settings` 提示行）。

### 3.2 明确不做

- 不删除记录、不改正文、不移动记录到别的标签（只摘掉被删标签）。
- 不做批量删除 / 一键清空标签 / 删除后自动清理空的上层标签（删二级后，一级空壳仍按"0 条标签也展示"的既有规则保留，见 §8 决策 5）。
- 不做撤销、回收站、软删除、误删恢复入口（与 `PRD_条目拖动变更三级标签_v1.md` §3.2、原 PRD §3.2 的"不做操作撤销"一致）。
- 不做"迁移到其他标签"的删除方式（那是既有「合并」）。
- 不改数据文件结构（仍为 `version = 3`）、不改 `src/export.js`、不改 `src/tagging.js`。
- 不做删除确认的"输入标签名才能确认"、不做长按 / 二次点击确认。
- 不做标签拖拽删除、不做记录列表里的删除标签入口。
- 不做删除影响的分页 / 虚拟化（本地数据量下 `O(记录数)` 足够）。

---

## 4. 交互设计

### 4.1 入口

- 位置：设置面板每行 `.settings-actions` 的最后一个按钮，顺序为 `＋`（新建子标签）→ `✎`（重命名）→ `⇄`（合并）→ 垃圾桶图标（删除）。
- 图标：沿用项目现有 SVG 写法——`viewBox="0 0 16 16"`、`fill: none`、`stroke: currentColor`、`stroke-width: 1.5`、`stroke-linecap/linejoin: round`；在 `.icon-btn--tiny` 内按 12px 渲染（与 12px 文字字形同尺寸），`aria-hidden="true"`，语义由按钮的 `aria-label` 承担。
- 文案：`title="删除标签"`；`aria-label="删除标签 {完整路径}"`（与既有按钮同一写法，便于 `test/smoke.js` 的 `settingsAction` 驱动）。
- 视觉：沿用 `.icon-btn--tiny`（`style.css:998-1004`），hover 用危险色（`--danger`，`style.css:25`）而非强调蓝；不引入第三方图标库或新的图标体系。
- 可用性：任何层级都可删除，**不设禁用条件**（与"合并"要求至少 2 个标签不同）；不因计数为 0 而禁用（0 条记录的空标签同样需要清理）。

### 4.2 二次确认框

复用 `#tagDialogOverlay` + `.sheet--sm`（`index.html:225-249`、`style.css:928`），只增加一个 `#tagDeleteRow`：

```
┌ 删除标签 ───────────────────────────────────── × ┐
│ #咨询工程师/工程项目组织与管理 · 删除后不可撤销        │
│                                                  │
│ • 将删除「咨询工程师/工程项目组织与管理」及 4 个子标签   │
│   （共 5 个标签）                                  │
│ • 11 条记录会失去全部标签，变为未归档                  │
│                                                  │
│ 此操作不可撤销；记录本身与正文不会被删除。             │
│                                                  │
│                                  [取消]  [删除]    │
└──────────────────────────────────────────────────┘
```

- 标题：`删除标签`；提示行（`#tagDialogHint`）：`#{path} · 删除后不可撤销`。
- 数字列表（`#tagDeleteList`，`<ul>`）三条，按实际取值动态显示：
  1. `将删除「{path}」及 {n} 个子标签（共 {n+1} 个标签）`；`n = 0` 时改为 `将删除「{path}」`（不出现"0 个子标签"）。
  2. `{m} 条记录会失去全部标签，变为未归档`；`m = 0` 时改为 `没有记录会变为未归档`。
  3. `{k} 条记录仍保留其他标签`；`k = 0` 时整条不显示。
- 警告行（`#tagDeleteWarn`，红色）：`此操作不可撤销；记录本身与正文不会被删除。`
- 底部：左侧「取消」，右侧「删除」（`primary primary--danger`，新增危险变体）。不使用"确认"这种中性词。
- 默认焦点放在「取消」上（破坏性操作不默认聚焦确认键）；`Esc`、×、点遮罩均等同取消。
- 数字必须在**点击删除按钮时**由主进程现算（§6.1），而不是用设置树里已有的 `count/totalCount` 拼接：后者不含"是否会变成未归档"的信息，且多标签记录的去重口径容易算错。

### 4.3 数字口径（唯一定义）

设被删标签为 `T`，`S = collectSubtreeIds(T.id)`（含 `T` 自身）。

| 数字 | 定义 | 说明 |
| --- | --- | --- |
| 子标签数 `n` | 子树标签总数减 1（`S.size - 1`） | 包含所有层级的后代，不只直接子级 |
| 受影响记录数 `affected` | `tagIds` 中至少有一个 id 属于 `S` 的记录数 | 每条记录只计一次 |
| 变为未归档 `untagged` | `tagIds` 全部属于 `S` 且 `tagIds` 非空的记录数 | 删除后 `tags` 为空 → 进入「未归档」 |
| 仍保留其他标签 `kept` | `affected - untagged` | 删除后仍有至少一个标签，停留在剩余标签的归属处 |

示例（本地数据）：删除 `咨询工程师` → `n = 5`、`affected = 11`、`untagged = 11`、`kept = 0`；删除 `招标投标` → `n = 0`、`affected = 0`、`untagged = 0`。
多标签示例（`test/smoke.js` 造的数据）：记录同时挂 `工作/项目/排期` 与 `归档/项目`，删除 `工作` → `affected` 含该条，`untagged` 不含（它仍保留 `归档/项目`）。
零标签记录（`tagIds = []`）**不计入** `affected`。

### 4.4 删除之后

| 情形 | 表现 |
| --- | --- |
| 成功 | 确认框关闭；`refreshData()` → `renderSettings()` → `refreshView()`；Toast 普通态 `已删除「{path}」及 {n} 个子标签，{m} 条记录已变为未归档`（`n = 0` 省略"及 n 个子标签"，`m = 0` 省略后半句） |
| 记录只挂被删标签 | 记录条数不变、正文不变；`note.tags` 变空；出现在「未归档」文件夹（该文件夹此前不存在则新增在阵列末尾） |
| 记录还挂其他标签 | 只摘掉 `S` 内的 id；记录留在剩余标签的分组里；不产生重复、不突破 12 |
| 当前浏览位置落在被删子树内 | `refreshData()` 的 `syncFolderIndex()` 与 `refreshView()` 的 `syncTabRefs()` 自动回落到相邻可用文件夹 / 分页签；分组失效则退到首个非空分组（`app.js:649-652`）；不额外提示跳转 |
| 当前视图彻底变空 | 左列无记录、右列显示既有空态 `#paperEmpty`；不残留已删记录的正文 |
| 设置面板 | 保持打开；被删行及其子树消失；状态行「N 个标签 · M 条记录」同步；树滚动位置尽量保留（可选，见 §6.3） |
| 上层留下空壳 | 删二级后一级文件夹可能只剩「空文件夹」页签；删三级后二级分页签仍以 0 条展示（`app.js:347-359`、"0 条标签仍保留展示"）。**不自动级联清理空的祖先**（§8 决策 5） |
| 失败 | 确认框不关闭、库与界面均不变；红色 Toast「删除标签失败，请重试」；按钮复位可重试 |
| 取消 | 不发请求；设置树、计数、当前视图、库全部不变 |

### 4.5 与既有交互的共存

- 删除确认框与重命名 / 合并共用 `#tagDialogOverlay`，`closeTopOverlay()` 已把它排在设置之前（`app.js:1923-1945`），`Esc` 只关确认框、不会穿透回上一级页面。
- `anyOverlayOpen()`（`app.js:1919-1921`）按 `.overlay` 通用判断，设置打开时底层快捷键已被禁用，删除不新增快捷键。
- 设置面板是模态遮罩：录入面板 / 搜索面板不会同时可操作，`state.draftTags` / 搜索结果不会在删除期间被写入。
- 删除只改 `tagIds` 与 `tags`，不重写 `content`，因此不会触发 Markdown 往返转换，也不会改变记录排序（仍按 `createdAt`）。
- 若某个标签此前被选进搜索条件，`refreshData()` 会把它从 `state.search.tagIds` 剔除（`app.js:328-332`）；已渲染的 `state.search.results` 属于上次查询结果，下次搜索即与库一致（搜索面板与设置面板无法同时操作）。

---

## 5. 功能需求

| 编号 | 需求 | 说明 / 验收口径 |
| --- | --- | --- |
| FR-1 | 删除入口 | 设置面板每行有垃圾桶图标按钮（SVG，12px，无文字），`title="删除标签"`、`aria-label="删除标签 {path}"`；一级 / 二级 / 三级均可用 |
| FR-2 | 二次确认 | 点击入口先调 `tags:deletePreview`，成功后才显示确认框；标题「删除标签」、提示行含完整路径与不可撤销说明 |
| FR-3 | 影响数字 | 确认框必须显示子标签数、受影响记录数、变为未归档记录数（口径见 §4.3），全部由 store 现算；0 值按 §4.2 的文案降级，不出现"0 个子标签"这类呆板句式 |
| FR-4 | 危险确认 | 确认按钮文案为「删除」并使用危险色；默认焦点在「取消」；请求期间按钮禁用 |
| FR-5 | 删除范围 | 删除 `T` 及其全部后代（`collectSubtreeIds`）；不删除其他分支、不清理空祖先、不删除记录 |
| FR-6 | 记录处理 | 对每条记录执行 `tagIds = tagIds.filter(id => !S.has(id))`；不重写 `title/content`，不改变 `updatedAt`（§8 决策 4），不改变 `createdAt` |
| FR-7 | 防脏引用 | 必须把被删 id 从所有记录上**物理删除**，不能只靠 `toNoteDTO` 过滤（`store.js:233-245` 会静默丢弃找不到的 id）；否则残留 id 会在 `nextId`（`store.js:144-146`）复用 id 时"复活" |
| FR-8 | 现算一致性 | 预览与真正删除都走同一套 `deletionPlan`，删除返回值中的 `affected/untagged` 与预览口径一致；Toast 用删除返回值，不用预览值 |
| FR-9 | 刷新 | 成功后 `closeTagDialog()` → `refreshData()` → `renderSettings()` → `refreshView()`；设置树、文件夹 / 分页签 / 三级标签计数、右列正文与胶囊、未归档文件夹均为最新 |
| FR-10 | 视图回落 | 当前文件夹 / 分页签 / 分组属于被删子树时，沿用 `syncFolderIndex` / `syncTabRefs` / `openDocs` 的既有回落逻辑，不出现空白页、不残留旧正文、不抛出未捕获异常 |
| FR-11 | 成功提示 | Toast 普通态，文案按 §4.4 模板；不弹系统对话框、不播放额外动画 |
| FR-12 | 失败 | 请求失败：不删除任何数据、确认框不关、按钮复位，红色 Toast「删除标签失败，请重试」 |
| FR-13 | 取消 | 「取消」/ × / 点遮罩 / `Esc` 均不发请求；库、设置树、计数、当前视图无任何变化 |
| FR-14 | 持久化 | 删除一次只 `persist()` 一次（原子写）；重启后被删标签不再出现，记录仍在新归属（未归档或剩余标签） |
| FR-15 | 对话框复用 | 删除模式必须隐藏 `#tagRenameRow` / `#tagMergeRow`、显示 `#tagDeleteRow`；切回重命名 / 合并 / 新建时必须反向复位，确认按钮的危险样式与文案也要复位，不能串味 |
| FR-16 | 文案安全 | 标签名是用户输入，确认框与 Toast 一律用 `textContent` 拼接，不得用 `innerHTML` 拼路径 |
| FR-17 | 无障碍底线 | 对话框沿用 `role="dialog"` + `aria-modal="true"` + `aria-labelledby`；结果通过现有 `aria-live="polite"` Toast 播报；危险按钮有明确文案而非仅图标 |

---

## 6. 实现方案

### 6.1 存储层：`src/store.js`

新增一个内部计划函数 + 两个对外函数（放在 `mergeTag` 附近，复用 `collectSubtreeIds` / `tagPath` / `persist`）：

```js
// 删除计划：一次遍历算出子树、受影响记录与"会变成未归档"的记录
function deletionPlan(tagId) {
  const tag = db.tags.find((item) => item.id === Number(tagId));
  if (!tag) throw new Error('标签不存在');
  const ids = collectSubtreeIds(tag.id);
  let affected = 0;
  let untagged = 0;
  for (const note of db.notes) {
    const own = note.tagIds || [];
    if (!own.some((id) => ids.has(id))) continue; // 与这棵子树无关
    affected += 1;
    if (own.every((id) => ids.has(id))) untagged += 1; // 摘完就空了
  }
  return { tag, ids, affected, untagged, path: tagPath(tag) };
}

// 供确认框使用：只读，不落盘
function describeTagDeletion(tagId) {
  const plan = deletionPlan(tagId);
  return {
    id: plan.tag.id,
    path: plan.path,
    tagCount: plan.ids.size,
    descendantCount: plan.ids.size - 1,
    affected: plan.affected,
    untagged: plan.untagged,
  };
}

// 真正删除：摘记录标签 → 删标签 → 落盘（失败回滚内存）
function deleteTag(tagId) {
  const plan = deletionPlan(tagId);
  const previousTags = db.tags;
  const previousTagIds = new Map(db.notes.map((note) => [note.id, note.tagIds]));
  for (const note of db.notes) {
    const own = note.tagIds || [];
    const next = own.filter((id) => !plan.ids.has(id));
    if (next.length !== own.length) note.tagIds = next; // 不碰 content / updatedAt
  }
  db.tags = db.tags.filter((item) => !plan.ids.has(item.id));
  try {
    persist();
  } catch (err) {
    db.tags = previousTags;
    for (const note of db.notes) note.tagIds = previousTagIds.get(note.id);
    throw err;
  }
  return {
    removedPath: plan.path,
    removedTagCount: plan.ids.size,
    descendantCount: plan.ids.size - 1,
    affected: plan.affected,
    untagged: plan.untagged,
  };
}
```

要点：

1. **必须物理摘除 id**（FR-7）：`toNoteDTO` 会过滤未知 id，界面看起来"正确"，但 JSON 里残留脏 id；`nextId` 取 `max+1`，删除最大 id 后再建标签会复用该 id，残留引用会让记录"幽灵挂载"到新标签。
2. 不更新 `updatedAt`（§8 决策 4）；不重写 `content`；不需要 `ensureTags`。
3. `deletionPlan` 的 `untagged` 判断必须用 `every`（全部属于子树）而不是 `some`，否则多标签记录会被误计入未归档。
4. 空 `tagIds` 的记录不进入 `affected`（`some` 为假），避免"未归档记录被计为受影响"。
5. 一次 `persist()` 完成全部改动；失败时先把 `db.tags` 与各记录的 `tagIds` 回滚再抛错给 IPC（`main.js:116-125` 会包成 `{ ok:false, error }`），避免"界面已删、内存已删、磁盘没写"的三方不一致。
6. 返回对象加进 `createStore` 的公开方法（`store.js:522-535`）：`describeTagDeletion, deleteTag`。

### 6.2 IPC 与 preload

```js
// main.js：registerIpc() 内，tags:* 一组的末尾（main.js:188-190 之后）
handle('tags:deletePreview', (id) => store.describeTagDeletion(id));
handle('tags:delete', (id) => store.deleteTag(id));
```

```js
// preload.js：tags 一组
previewTagDelete: (id) => invoke('tags:deletePreview', id),
deleteTag: (id) => invoke('tags:delete', id),
```

- 不让渲染层"自己算数字"：前端只有 `note.tags`（路径），要按 id 子树统计需再做一次路径 → id 映射，且与 `untagged` 的 `every` 口径容易写偏；由 store 算等于与真正删除共用同一份逻辑。
- 两个通道都只需 `tagId`，返回结构与 §6.1 一致；错误由既有 `invoke` 包装抛成 `Error`（`preload.js:5-9`）。

### 6.3 渲染层：`src/renderer/app.js`

1. `els` 增补（`app.js:75-92`）：`tagDeleteRow`、`tagDeleteList`、`tagDeleteWarn`。
2. 设置行增加按钮（`renderSettings()`，`app.js:1426-1448`）：

```js
const deleteBtn = el('button', 'icon-btn icon-btn--tiny icon-btn--danger');
deleteBtn.type = 'button';
deleteBtn.title = '删除标签';
deleteBtn.setAttribute('aria-label', `删除标签 ${tag.path}`);
deleteBtn.innerHTML =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6 4.5V3.2h4v1.3M4.3 4.5l.6 8.2h6.2l.6-8.2M6.7 7v3.4M9.3 7v3.4" /></svg>';
deleteBtn.addEventListener('click', () => openTagDelete(tag));
actions.append(childBtn, renameBtn, mergeBtn, deleteBtn);
```

3. 新增 `openTagDelete(tag)`：

```js
async function openTagDelete(tag) {
  let info;
  try {
    info = await window.api.previewTagDelete(tag.id);
  } catch (err) {
    toast(err?.message || '读取删除影响失败', true);
    return;
  }
  state.tagDialog = { mode: 'delete', tagId: tag.id, mergeTargetId: null };
  els.tagDialogTitle.textContent = '删除标签';
  els.tagDialogHint.textContent = `#${info.path} · 删除后不可撤销`;
  els.tagRenameRow.hidden = true;
  els.tagMergeRow.hidden = true;
  els.tagDeleteRow.hidden = false;
  renderDeleteSummary(info);
  els.tagDialogConfirm.textContent = '删除';
  els.tagDialogConfirm.classList.add('primary--danger');
  els.tagDialogOverlay.hidden = false;
  els.tagDialogCancel.focus();          // 破坏性操作默认不聚焦确认键
}
```

4. 新增 `renderDeleteSummary(info)`：只用 `textContent`，按 §4.2 的三条规则拼 `li`（`descendantCount`、`affected`、`affected - untagged`），0 值降级。
5. 统一的"对话框复位"：在 `openTagRename` / `openTagChild` / `openTagMerge` 开头补

```js
els.tagDeleteRow.hidden = true;
els.tagDialogConfirm.classList.remove('primary--danger');
```

并保持各自对 `tagRenameRow` / `tagMergeRow` 的显隐（避免删除模式的行或红色按钮串到别的模式）。
6. `confirmTagDialog()`（`app.js:1560-1613`）在合并分支前插入：

```js
} else if (mode === 'delete') {
  const result = await window.api.deleteTag(tagId);
  toast(deletionToast(result));   // 见下
}
```

成功后沿用函数末尾既有的 `closeTagDialog()` → `refreshData()` → `renderSettings()` → `refreshView()`，不另写刷新路径。`deletionToast`：

```js
function deletionToast(result) {
  const head = result.descendantCount > 0
    ? `已删除「${result.removedPath}」及 ${result.descendantCount} 个子标签`
    : `已删除「${result.removedPath}」`;
  return result.untagged > 0 ? `${head}，${result.untagged} 条记录已变为未归档` : head;
}
```

7. `index.html`：在 `#tagMergeRow` 之后加 `#tagDeleteRow`（§6.4），并把设置提示行（`index.html:216`）补一句"删除（连带子标签，记录变为未归档）"。
8. 可选 2 行改动：`renderSettings()` 前后保存 / 恢复 `#settingsTree.scrollTop`，避免连续删除时列表跳回顶部（重命名 / 合并目前也会跳，属于小体验缺口，不做不影响验收）。

### 6.4 DOM 与样式

`index.html`（`#tagDialogOverlay` 内、`#tagMergeRow` 之后）：

```html
<div id="tagDeleteRow" hidden>
  <ul id="tagDeleteList" class="delete-list" aria-label="删除影响"></ul>
  <p id="tagDeleteWarn" class="delete-warn">此操作不可撤销；记录本身与正文不会被删除。</p>
</div>
```

`style.css`（放在「合并列表」段之后，`style.css:1376-1408` 附近）：

```css
.delete-list {
  margin: 4px 0 10px;
  padding-left: 18px;
  font-size: 12.5px;
  line-height: 1.9;
  color: var(--ink2);
}
.delete-list li::marker { color: var(--danger); }
.delete-warn { margin: 0; font-size: 11.5px; color: var(--danger); }

.icon-btn--tiny svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.icon-btn--danger:hover { color: var(--danger); background: rgba(176, 70, 58, 0.1); }

.primary--danger {
  background: linear-gradient(#c4554a, var(--danger));
  box-shadow: 0 6px 14px -8px rgba(176, 70, 58, 0.7);
}
```

- 颜色复用现有 `--danger`（`style.css:25`），不新增令牌；`.primary--danger` 必须写在 `.primary` 之后（同为单类选择器，靠顺序覆盖底色）；`.primary:hover` 只改 `filter`，不影响底色。
- 行内按钮增加第 4 个后，`.settings-name` 仍是 `flex: 1`（`style.css:1354-1362`），600px 面板下不会挤压；若路径过长仍按既有省略号处理。

### 6.5 涉及的文件

| 文件 | 改动点 | 说明 |
| --- | --- | --- |
| `src/store.js` | 新增 `deletionPlan` / `describeTagDeletion` / `deleteTag`，并加入返回值 | 复用 `collectSubtreeIds` / `tagPath` / `persist`；不改版本 |
| `main.js` | `registerIpc()` 增 `tags:deletePreview` / `tags:delete` | 走既有 `handle()` 错误包装 |
| `preload.js` | 暴露 `previewTagDelete` / `deleteTag` | 与既有标签方法并列 |
| `src/renderer/index.html` | `#tagDeleteRow`（列表 + 警告）；设置提示行补删除说明 | 复用 `#tagDialogOverlay` |
| `src/renderer/app.js` | `els`、`renderSettings()` 按钮、`openTagDelete`、`renderDeleteSummary`、`deletionToast`、`confirmTagDialog` 分支、三种既有模式复位 | 不新增独立遮罩与状态机 |
| `src/renderer/style.css` | `.delete-list` / `.delete-warn` / `.icon-btn--tiny svg` / `.primary--danger` / `.icon-btn--danger` | 令牌复用 `--danger`；SVG 尺寸与描边沿用 `.dock svg` 的写法 |
| `test/smoke.js` | 新增删除相关检查 | 见 §9 |
| `docs/prd/PRD_快速标签归档_v1.md` | §3.2 / §8 决策 12 / §14 后续候选 同步修订 | 原"不提供单独删除"口径作废 |

### 6.6 已知副作用与取舍

1. **`updatedAt` 不变**：删除后记录的"最近更新"与排序都不变（排序本就按 `createdAt`）；与 `mergeTag`（会更新 `updatedAt`）不同，属有意为之（§8 决策 4）。
2. **备份只有一版**：`persist()` 写前把旧文件复制成 `quicktags.bak.json`（`store.js:103-116`），但下一次任意写操作就会覆盖；删除后若继续操作，手工恢复价值有限。真正的全量恢复依赖用户自己导出的 JSON 备份。
3. **标签 id 复用**：删除最大 id 后新建标签会复用该 id（`nextId`），因此"物理摘除记录上的 id"是硬要求，不是优化。
4. **空祖先保留**：删二级后一级文件夹仍存在（「空文件夹」页签），删三级后二级分页签仍以 0 条展示；需要用户继续删除，符合"只删该标签及其子树"的口径。
5. **搜索面板的上次结果**：`state.search.results` 不会因删除而重算，下次搜索自动一致；不影响库。
6. **设置树滚动位置**：`renderSettings()` 重建后回到顶部（既有行为）；可选修复（§6.3 第 8 点）。

---

## 7. 边界与异常

| # | 场景 | 期望 |
| --- | --- | --- |
| B-1 | 删除一级标签，其下有多级子标签与记录 | 整棵子树删除；所有只挂子树标签的记录变为未归档；数字与 §4.3 一致 |
| B-2 | 删除二级标签 | 连带删除其三级子标签；一级文件夹保留，可能只剩「空文件夹」页签 |
| B-3 | 删除三级标签 | 0 个子标签；二级分页签保留且计数减为 0（仍展示） |
| B-4 | 记录同时挂被删标签与其他分支标签 | 只摘被删 id；记录仍在其他分支；`untagged` 不增加；`affected` 增加 |
| B-5 | 记录同时挂父标签与子标签（冗余） | 两者都在子树内 → 全部摘除 → 若没有其他标签则变未归档；计数不重复 |
| B-6 | 记录有 0 个标签 | 不属于 `affected`；删除任何标签都不影响它 |
| B-7 | 标签及其子树都没有记录 | 数字为 0 / 0 / 0；仍允许删除（清理空标签） |
| B-8 | 删除的是一级标签且它是当前打开的文件夹 | 视图回落到相邻文件夹（或「未归档」）；不出现空白页；设置面板保持打开 |
| B-9 | 删除的是当前分页签对应的二级标签 | 分页签消失；`syncTabRefs()` 回落；右列显示新分页签内容，不残留旧正文 |
| B-10 | 删除的是当前选中的三级标签 | 分组消失；`openDocs` 退到首个非空分组；若整个分页签为空则显示 `#paperEmpty` |
| B-11 | 删除后库中不再有任何标签 | 设置树显示「还没有标签」；阵列只剩「未归档」；`settingsStatus` 为「0 个标签 · N 条记录」 |
| B-12 | 删除时记录正被编辑 | 设置遮罩与录入遮罩互斥，正常不可达；若通过外部文件改动构造，下次 `refreshData` 后一致，不做额外处理 |
| B-13 | 预览后、确认前标签被外部改动 | 单实例 + 模态，正常不可达；`deleteTag` 会重新 `deletionPlan`，标签已不存在则报「标签不存在」，Toast 失败提示 |
| B-14 | 连续快速点「删除」 | `tagDialogConfirm` 在请求期间 `disabled`（既有逻辑），只提交一次 |
| B-15 | 写盘失败 / 数据文件只读 | 内存改动不会落盘，界面不变，确认框不关，红色 Toast「删除标签失败，请重试」 |
| B-16 | 取消 / × / 点遮罩 / `Esc` | 零请求；重新打开确认框数字一致；设置树与当前视图不变 |
| B-17 | 标签名含 `<`、`&`、引号等 | 确认框与 Toast 正常显示原文，不产生 HTML 注入（统一 `textContent`） |
| B-18 | 删除最大 id 的标签后又新建标签 | 新标签复用 id，但由于记录上的旧 id 已被摘除，不会出现"幽灵挂载" |
| B-19 | 既有孤立标签（`parentId` 指向不存在的标签） | `listTags` 已把它按一级兜底展示（`store.js:361-374`），删除时只删它自己的子树，不额外修复数据 |

---

## 8. 设计决定

| # | 问题 | 现状 / 冲突 | 决定 |
| --- | --- | --- | --- |
| 1 | 删除语义 | 原 PRD 明确"不做单独删除，只能合并收编"（§8 决策 12） | 本期正式推翻该口径：删除只清标签树，记录一律保留；只挂被删标签的记录变未归档。原 PRD 同步修订。 |
| 2 | 是否需要移除记录 | 用户已确认"记录保留在库里，变为未归档" | 只摘 `tagIds`，不删记录、不改正文、不动 `createdAt` |
| 3 | 确认框数字来源 | 设置树已有 `count/totalCount`，但前者是"直接挂"，后者是"子树内任意命中"，都无法直接推出"多少条会变未归档" | **由 store 现算**（`tags:deletePreview`），与真正删除共用 `deletionPlan`，避免前端按路径二次推导出错 |
| 4 | 是否更新 `updatedAt` | 合并会更新（`store.js:378-394`）；删除是整理动作 | **不更新**：内容未变，避免一批记录集体跳到"最近更新"；与重命名（不动 notes）一致。若后续希望"删除也算一次整理"，改一行即可 |
| 5 | 是否级联清理空祖先 | 删二级后一级会剩「空文件夹」页签；删三级后二级仍以 0 条展示 | **不清理**：严格只删被点标签的子树；"0 条标签仍保留展示"是既有规则（原 PRD FR-8），自动删祖先会扩大影响范围、让确认数字失真。用户可继续删除空壳 |
| 6 | 为什么新增 IPC 而不是复用 `notes:update` | `notes:update` 要求整条记录，会重写正文并更新 `updatedAt`，且没有"删标签"语义 | 新增库级 `tags:delete`，参照 `mergeTag` 的写法；一次遍历 + 一次落盘 |
| 7 | 删除是否可撤销 | 原 PRD §3.2 不做操作撤销；`quicktags.bak.json` 只有上一版 | **不提供撤销 / 回收站**；确认框明确"不可撤销"，警告行红色强调；全量恢复依赖用户自行导出的 JSON 备份 |
| 8 | 确认框是否需要输入标签名 | 需求只要求说清影响范围 | 不做输入校验；用"危险色按钮 + 默认焦点在取消 + 明确数字"控制误操作 |
| 9 | 删除后是否跳转 | 用户可能正在被删文件夹里 | 不主动跳转；沿用既有回落逻辑到相邻可用位置，避免"删除后无页可看" |
| 10 | 是否提示成功 | 删除是破坏性且不可撤销 | **提示**：Toast 说明删了哪个标签、连带多少子标签、多少条变未归档，让用户确认范围符合预期 |
| 11 | 与 `PRD_点击标签改为编辑标签_v1.md` 的关系 | 那份 PRD 明确"不做删除标签子树"（§3.2） | 两份互不依赖：本期只在设置面板做删除；文档页改标签仍不提供删除入口，不需要改动其方案 |
| 12 | 与 `PRD_条目拖动变更三级标签_v1.md` 的关系 | 拖动的失败 Toast 是「移动失败，请重试」 | 文案风格保持一致（动作 + 失败 + 可重试），成功态拖动不提示、删除提示，原因不同（删除不可逆且影响多条记录） |

---

## 9. 验收方案

### 9.1 自动化（沿用 `test/smoke.js` 的 CDP 方式）

现有 `settingsAction(path, ariaLabel)`（`test/smoke.js:362-374`）可直接点删除按钮；数字断言可读 `readDb()`（`test/smoke.js:535-537`）与 `#tagDeleteList` 文本。

| # | 检查 |
| --- | --- |
| 1 | 设置面板每行有垃圾桶图标按钮（`<svg viewBox="0 0 16 16">`、12px、无文字），`aria-label` 为「删除标签 {path}」；三级行同样可用 |
| 2 | 点三级空标签（0 条）的删除 → 确认框可见；列表第一条为「将删除「X」」（无"0 个子标签"），第二条为「没有记录会变为未归档」 |
| 3 | 点一级标签的删除 → 列表含子标签数（如 4）与「共 5 个标签」；`affected` / `untagged` 与 `readDb()` 手算一致 |
| 4 | 确认删除 → `readDb()` 中该标签及全部后代消失；`notes.length` 不变；受影响记录 `tagIds` 不含被删 id；其他标签的记录只少了被删 id |
| 5 | 删除后设置树不再含被删路径；`#settingsStatus` 标签数减少、记录数不变 |
| 6 | 只挂被删标签的记录出现在「未归档」（阵列多出或该文件夹计数增加；文档页标签胶囊为空） |
| 7 | 删除后重启 Electron：标签未复活、记录归属与删除后一致（持久化） |
| 8 | 取消（分别用「取消」、×、点遮罩、`Esc`）→ `readDb()` 前后完全一致；`#tagDeleteList` 重新打开后数字不变 |
| 9 | 多标签记录（造数据）：删除其中一个分支后，记录仍在另一分支；`untagged` 不包含它；`affected` 包含它 |
| 10 | 删除当前正在浏览的文件夹 / 分页签 → 视图回落到可用位置，`#paper` 不残留被删记录的正文，无异常抛出 |
| 11 | 失败替身：把 `window.api.deleteTag` 替换为 reject → 确认框仍可见、`readDb()` 不变、Toast 精确为「删除标签失败，请重试」 |
| 12 | 对话框串味回归：先打开删除（红色按钮 + 删除行），取消后再打开重命名 / 合并 / 新建 → 删除行隐藏、按钮恢复蓝色与「保存 / 创建 / 合并」文案 |
| 13 | 既有 47 项 smoke 回归全部通过（重命名、合并、新建子标签、搜索、导出未受影响） |

### 9.2 手工清单

1. 设置里删除空的三级标签：确认框显示 0 子标签、0 条未归档；确认后行消失，其余不变。
2. 删除本地一级 `咨询工程师`：确认框显示 5 个子标签、11 条记录变为未归档；确认后阵列只剩「未归档」，11 条记录都能打开、正文完整。
3. 在「未归档」文件夹里打开发记录，标签胶囊为空，不被误删。
4. 打开某个文件夹 → 设置里删除该文件夹 → 关闭设置：视图落在相邻文件夹，不白屏；再从阵列进入原位置确认已不存在。
5. 删除二级标签后一级留下「空文件夹」页签，符合预期（不自动清理）。
6. 四种取消方式逐一验证：数字、树、当前视图、库均无变化。
7. 只读数据目录模拟失败（或替身）：确认框不关 + 红色 Toast；恢复可写后重试成功。
8. 删除后导出 JSON / CSV / Markdown：被删标签不再出现，未归档记录的标签为空，条数正确。

---

## 10. 落地步骤概要

1. `src/store.js`：新增 `deletionPlan` / `describeTagDeletion` / `deleteTag`，复用 `collectSubtreeIds` 与 `persist`，并加入 `createStore` 返回值。
2. `main.js` / `preload.js`：注册并暴露 `tags:deletePreview` / `tags:delete`（`previewTagDelete` / `deleteTag`）。
3. `index.html`：加 `#tagDeleteRow`（`#tagDeleteList` + `#tagDeleteWarn`），设置提示行补删除说明。
4. `app.js`：`els` 增补；`renderSettings()` 加第 4 个按钮；新增 `openTagDelete` / `renderDeleteSummary` / `deletionToast`；`confirmTagDialog()` 增 `delete` 分支；三种既有模式复位删除行与危险样式。
5. `style.css`：`.delete-list` / `.delete-warn` / `.primary--danger` / `.icon-btn--danger`。
6. `test/smoke.js`：按 §9.1 增补 12 项，跑 `npm run smoke` 全绿后再过 §9.2 手工清单。
7. 文档同步：`PRD_快速标签归档_v1.md` 的 §3.2、§5 FR、§8 决策 12、§14 后续候选；本文件状态改为「已实现」并补变更记录。

---

## 11. 风险

1. **不可逆的批量影响**：删一级可能一次性摘掉全部记录的标签；确认框数字是唯一防线，文案必须清楚区分"受影响"与"变未归档"。
2. **脏引用导致 id 复用**：若实现图省事只依赖 `toNoteDTO` 过滤、不摘 `tagIds`，删除最大 id 后新建标签会"继承"旧记录，属于数据层隐性错误，必须由 smoke 直接读 `readDb()` 断言。
3. **空祖先保留的预期差**：用户可能以为删二级会顺带清掉空的一级；PRD 已定为不清理，需在确认框/提示中通过"只删本标签及其子标签"的措辞降低误解。
4. **视图回落后的方向感**：当前文件夹被删后自动切到相邻文件夹，用户可能一时找不到记录；本期不额外提示跳转，若后续反馈强烈再加一句 Toast 后缀。
5. **数字口径分歧**：把"多少条受影响"误当"多少条变未归档"会高估影响；实现必须共用 `deletionPlan`，测试同时覆盖单标签与多标签样本。
6. **对话框模式串味**：`#tagDialogOverlay` 被四种模式复用，删除行与危险按钮若未复位，会让"重命名"出现红色按钮或残留删除列表；需专门回归（§9.1 第 12 项）。
7. **备份窗口很短**：`quicktags.bak.json` 只保留上一版，删除后任何一次写操作即覆盖；建议在确认框文案中保留"不可撤销"提示，并依赖用户自有 JSON 备份。
8. **无事务的整批改内存**：`deleteTag` 在内存里遍历所有记录后才 `persist()`；若中途抛出异常（如 `db.tags` 被并发改），内存可能与磁盘暂时不一致，但单实例下不可达，失败路径以"未落盘"为准。

---

## 12. 口径确认记录

| # | 问题 | 结论 |
| --- | --- | --- |
| 1 | 删除标签后记录怎么处理 | **记录保留在库里，失去全部标签的记录变为未归档**；不删记录、不改正文 |
| 2 | 删除一级 / 二级标签的子标签 | **整棵子树一并删除**；子树内标签下的记录同样按 §4.3 处理 |
| 3 | 删除前是否确认 | **必须二次确认**；确认框说明连带删除的子标签数、受影响记录数、会变为未归档的记录数（现算） |

以下为实现层默认，无需再确认：确认按钮为危险色「删除」、默认焦点在「取消」；不提供撤销；不更新 `updatedAt`；删除后视图按既有逻辑回落；空祖先不自动清理；成功 Toast 按 §4.4 模板。

---

## 13. 变更记录

### v1.1 — 2026-12-25（实现完成，本地验证通过）

- 实现：`src/store.js` 新增 `deletionPlan` / `describeTagDeletion` / `deleteTag`；`main.js` 增 `tags:deletePreview` / `tags:delete`；`preload.js` 暴露 `previewTagDelete` / `deleteTag`；`app.js` 设置行增垃圾桶 SVG 按钮、`openTagDelete` / `renderDeleteSummary` / `deletionToast`、`confirmTagDialog` 增 `delete` 分支并在三种既有模式复位删除行与危险样式；`index.html` 增 `#tagDeleteRow`；`style.css` 增 `.delete-list` / `.delete-warn` / `.icon-btn--tiny svg` / `.primary--danger` / `.icon-btn--danger`。
- 口径执行：删除整棵子树、记录保留、失去全部标签者变未归档；不更新 `updatedAt`；不自动清理空的祖先（删二级后一级「空文件夹」页签保留，已由 smoke 验证）；取消零请求；无撤销。
- 图标：按补充口径把方案稿的减号按钮改为垃圾桶 SVG（`viewBox="0 0 16 16"`、12px、`currentColor` 描边，沿用 `.dock svg` 的写法），不引入新图标体系；smoke 增加图标断言。
- 相对方案稿的加固：
  - `deleteTag` 在 `persist()` 失败时回滚内存中的 `tags` / `note.tagIds`，避免"界面已删、重启又回来"。
  - 删除分支的失败 Toast 固定为「删除标签失败，请重试」，不再把 `EACCES` 等底层错误直接暴露给用户。
- 验证：`test/smoke.js` 新增第三阶段 12 项删除检查（现算数字、取消、三级 / 二级子树、多标签部分未归档、空一级「空文件夹」保留、只读目录失败回滚与重试、未归档计数、落盘与重启后不再出现）；全量 80/80 通过。
- 说明：`PRD_点击标签改为编辑标签_v1.md` 同期落地后 `app.js` 行号整体后移，本文 §2 的引用行号以设计时读码为准，函数名与结构未变。

### v1 — 2026-12-25（方案定稿，未开发）

- 首次立项：设置 · 标签管理每行新增删除入口，删除标签整棵子树；记录保留，失去全部标签者变未归档；二次确认框展示现算的子标签数、受影响记录数、变为未归档数。
- 读码结论：设置面板只有 ＋ / ✎ / ⇄（`app.js:1426-1448`），没有删除；标签写通道是库级的 `renameTag` / `mergeTag` / `createChildTag`（`store.js:416-508`），`notes:update` 会重写正文并更新 `updatedAt`，不适合删除；`toNoteDTO` 会静默丢弃未知 `tagIds`（`store.js:233-245`），而 `nextId` 会复用被删的最大 id（`store.js:144-146`），因此删除必须物理摘除记录上的 id。
- 方案要点：新增 `tags:deletePreview` / `tags:delete` 两个通道，store 内 `deletionPlan` 统一预览与删除口径；确认框复用 `#tagDialogOverlay`；删除后 `refreshData → renderSettings → refreshView` 复用既有刷新链路。
- 明确不做：删除记录 / 正文、批量清空、撤销 / 回收站、自动清理空祖先、迁移到其他标签（用既有合并）、数据版本变更。
