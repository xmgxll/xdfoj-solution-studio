# 题解工坊 · XDFOJ 题解系统

面向新东方 OJ（code.xdf.cn）老师的**题解管理与 PDF 讲义导出**工具：本地只登记题号与题解，打开页面或导出时按题号从 XDFOJ **实时获取题面**；为每道题维护多套解法（支持 Markdown + KaTeX 公式实时预览，也可切换富文本编辑以便复制到 Word），勾选若干题目、按内容块组装并一键导出可直接发给学生的 PDF 题解讲义。

- **题面不落库**：本地数据库（IndexedDB v2）的 `problems` 表只保存 `id / ojId / listName / createdAt / updatedAt` 五个字段；题面（标题、难度、描述、输入输出、样例、提示、标签）只在本次会话内存中缓存，刷新页面即丢弃，下次打开页面 / 导出时重新从 OJ 获取。OJ 暂时不可用时页面显示「题面获取失败 · 重试」，已写好的题解不受影响；导出会降级为黄色提示 + 仅本地题解内容。
- **本地优先**：题库、题解、图片存在浏览器 IndexedDB 里，不依赖云端；后端只是一个很薄的本地 Node 服务（端口 `3789`，只监听 `127.0.0.1`），负责托管前端页面 + 代理转发 XDFOJ API（避免跨域 / 不暴露 Token 到页面）。
- **开箱即用**：默认直连**真实 XDFOJ 接口**（题面接口公开可读，无需 Token），内置 8 道示例题号与 10 份题解，打开即实时显示真实题面；在「设置」里打开「演示模式」可切到内置示例题面（内置 6 题）。

---

## 功能一览

| 页面 | 路径 | 能力 |
| --- | --- | --- |
| 题库 | `/problems` | 顶部导航收敛为 **题库 / 导出中心 / 设置** 三项（题解编辑页只从题库对应题目进入，数据包在设置页内，不在导航单独占一项）；8 道种子题（实时题面）；搜索（题号 / 实时标题 / 题单 / 标签）/ 按题单 / 按状态筛选；**进入题库页自动按题号同步全部题面**（侧栏显示「正在同步 x/N…」，完成后提示「已自动同步 N 题题面」，仅更新内存缓存、不写库、不动题解），也可手动点「刷新全部题面（N）」再次同步；表格勾选多题后底部悬浮条直接「导出 PDF 题解」；「题面（实时）」列显示 获取中 / `HH:MM 实时` / `获取失败 · 重试`；「从 OJ 导入」弹窗两个页签：**浏览 OJ 题库**（实时搜索 `/get-problem-list`、翻页、勾选登记题号，「已在题库」有标记）、**按题号批量拉取**（每行一个题号/链接，只登记题号并校验可取到题面）；「手动添加」只填题号+题单，保存前实时向 OJ 校验题号并查重 |
| 题解编辑 | `/problems/:id/edit` | 左侧**实时题面**（从 OJ 获取，含加载中 / 失败重试 / 刷新题面；显示题面实时来自 XDFOJ 的获取时间）；右侧多解法标签页（新增 / 删除 / 重命名解法）；每个解法包含思路（Markdown）、复杂度、C++ / Python 参考代码（CodeMirror 语法高亮 + 语言切换）、易错点 / 备注；**Markdown 与富文本（Word 友好）两种编辑模式可切换**（wangEditor，内容互相转换）；输入即自动保存，顶部显示「已自动保存 HH:MM」 |
| 导出中心 | `/export` | 默认对题库勾选的题生成讲义；逐题勾选要包含的内容块：**题目信息、题目描述、输入输出、样例、提示，以及每个解法的思路 / 复杂度 / 参考代码 / 易错点**；导出模板：学生版 / 完整版 / 仅题解；「封面与版式」弹窗可改讲义标题、副标题、署名、日期、水印文字、页眉文字及开关；右侧实时分页预览（Paged.js 排版时实时拉取题面；封面全出血、自动目录带页码、页眉页脚、水印）；导出 PDF（走打印对话框）或保存为预设 |
| 数据包与设置 | `/settings` | 顶部导航「设置」直达本页（数据包 + API 在同一页左右两栏，不再单独设「数据包」导航）；数据包 v2（zip = manifest + problems + assets，**只含题号 / 题单 / 题解，不含题面**）**导出 / 导入（合并或覆盖）**，兼容读取 v1 旧包（忽略旧包题面字段）；XDFOJ API 配置（Base URL、鉴权方式、请求头/Query、Token、题面接口路径、题号参数名等）与「测试连接」；演示模式开关；恢复示例数据 |
| PDF 排版 | `/print` | 独立打印页面，供导出预览 iframe 与直接打印使用（`/print?run=1` 自动弹出打印框）；排版前按 job 中的本地题目 id 找到题号，并发实时请求题面；失败时在题解上方显示黄色 `.stmt-warn` 提示并继续排版本地题解 |

---

## 技术栈

- **前端**：Vue 3（`<script setup>`）+ Vite 8 + Vue Router；无 UI 框架，纯手写 CSS 设计系统（`src/styles/base.css`）
- **存储**：Dexie 4（IndexedDB，库名 `xdfoj-solution-studio`，当前 `version(2)`，表 `problems / solutions / assets / presets`）；`problems` 只存 `id / ojId / listName / createdAt / updatedAt`，从旧版 v1 升级时 `upgrade()` 会自动清除残留的题面快照字段
- **编辑**：
  - Markdown：`md-editor-v3`（分栏实时预览，`markdown-it` + `katex` 渲染公式，`highlight.js` 代码高亮）
  - 富文本（Word 友好）：`@wangeditor/editor`，与 Markdown 之间用 `turndown` / 自写转换互转
  - 代码：`codemirror` 6 + `@codemirror/lang-cpp` / `@codemirror/lang-python` + `one-dark` 主题
- **PDF 排版**：`pagedjs` 0.5（浏览器端 A4 分页预览）；实际导出走浏览器打印（`window.print()`，在 Edge/Chrome 打印框选「另存为 PDF」并勾选「背景图形」），Chromium 的 `page.pdf({ printBackground: true, preferCSSPageSize: true })` 实测一致
- **数据包**：`jszip`
- **本地服务**：原生 Node（`http`，无框架），`server/index.mjs`；只提供 `/api/health`、`/api/settings`、`/api/oj/test`、`/api/oj/problem`、`/api/oj/list`、`/api/oj/training`、`/api/proxy-image` 与静态资源托管
- **自检**：`playwright-core` 驱动本机 Edge 无头模式（脚本在 `.qc/`，已 gitignore，不进仓库）

---

## 目录结构

```
Solution Studio/
├─ index.html
├─ package.json
├─ vite.config.js            # dev 模式把 /api 代理到 127.0.0.1:3789
├─ public/                   # 站点图标、静态资源
├─ server/
│  ├─ index.mjs              # 本地薄服务：静态托管 + XDFOJ API 代理 + 配置持久化
│  ├─ demo-problems.mjs      # 演示模式 6 道 OJ 示例题面
│  ├─ config.example.json    # 配置样例（真实配置写到 server/data/config.json，已被 gitignore）
│  └─ data/                  # 运行时生成：config.json、server.log（不进仓库）
└─ src/
   ├─ main.js / router.js / App.vue     # 入口、路由、侧边栏布局
   ├─ views/
   │  ├─ ProblemsView.vue     # 题库
   │  ├─ EditView.vue         # 题解编辑
   │  ├─ ExportView.vue       # 导出中心
   │  ├─ SettingsView.vue     # 数据包与设置
   │  └─ PrintView.vue        # /print 独立排版页
   ├─ components/             # Modal、ImportOjModal、LayoutDialog、ProblemFormModal、
   │                          # MarkdownEditor、RichEditor、CodeEditor、ToastHost、Icon
   ├─ lib/
   │  ├─ db.js                # Dexie 表定义 + v1→v2 迁移（清除旧题面快照字段）
   │  ├─ store.js             # 全局响应式状态 + 读写封装；state.statements 为题面内存缓存（不落库）
   │  ├─ seed.js              # 8 道示例题号 + 10 份题解（不含任何题面）
   │  ├─ markdown.js          # markdown-it + KaTeX + highlight.js，图片转 blob 资产
   │  ├─ package.js           # 数据包 v2 zip 导出 / 导入（merge / overwrite，只含题号与题解）
   │  ├─ api.js               # 前端调本地 /api/oj/*、题面实时加载 loadStatement/refreshStatement、题号登记
   │  └─ utils.js
   └─ styles/
      ├─ base.css            # 应用内 UI 样式与设计变量
      └─ print.css           # PDF 讲义排版样式（见下方「排版约定」）
```

---

## 快速开始

环境：Node.js ≥ 20（实测 v22），Windows / macOS / Linux 均可。

```powershell
cd 'G:\Project\Solution Studio'
npm install
npm run build          # 构建前端到 dist/
npm start              # 启动本地服务 → http://127.0.0.1:3789
```

开发调试（前端热更新 + 本地服务）：

```powershell
npm run dev:all        # 同时起 server(3789) 与 vite(5173)，vite 把 /api 代理到 3789
```

> 只改前端代码时重新 `npm run build` 即可，`npm start` 的本地服务读盘托管 `dist/`，**不用重启**；只有改了 `server/index.mjs` 才需要重启服务。
> 端口可用环境变量覆盖：`$env:PORT=4000; npm start`。

---

## 接入真实 XDFOJ API（默认已接好）

依据 `XDFOJ_API接口清单.md` 对齐，默认配置：

| 项 | 值 |
| --- | --- |
| Base URL | `https://code.xdf.cn/api/oj` |
| 题目详情 | `GET /get-problem-detail?problemId=P1010`（可带 `gid` 团队）——公开可读，**无需 Token** |
| 题目列表（搜索） | `GET /get-problem-list?currentPage=1&limit=10&keyword=A%2BB`（支持 `difficulty`、`oj`、`tagId`） |
| 响应约定 | `{"status": 200, "data": {...}, "msg": "success"}`，`status != 200` 视为失败并抛出 `msg` |
| 鉴权（如需登录态） | 请求头 `Authorization: <token>`（**原始 token，不加 Bearer 前缀**，设置里鉴权方式选「Authorization 请求头」）；默认「无需鉴权」 |
| 真实题面解析 | `data.problem`：`problemId / title / description / input / output / hint / timeLimit(ms) / memoryLimit(MB) / difficulty(数字)`；`data.tags[]` 取标签名；`data.problem.examples` 为字符串 `<input>…</input><output>…</output>`（可多组），服务端按正则拆成 `samples` |
| 难度映射（取自 OJ 前端定义） | `0 语法入门 / 1 CSP-J- / 2 CSP-J / 3 CSP-J+ / 4 CSP-S / 5~6 省选` |

**题号绑定规则**：题目以题号 `ojId`（如 `P1010`）为业务唯一键，本地内部 `id` 与 `ojId` 分离；题解挂在题目记录的本地 `id` 上（`solutions.problemId`）。**本地数据库不保存题面**：

- `state.statements[题号大写] = { loading, data, error, fetchedAt }` 只存在于内存；`loadStatement(ojId)` 并发去重，`refreshStatement(ojId)` 强制重新请求；
- 服务端 `/api/oj/problem` 返回的 `data.problem` 使用 `input / output`，前端在 `loadStatement` 与 `PrintView.fetchLiveStatement` 中统一适配为 `inputDesc / outputDesc`；
- 再次导入同一题号只做存在性确认、不重复添加，原题解保留；手动添加 / 修改题号时先 `refreshStatement(ojId)` 校验，取不到题面则拦截保存；
- 题面请求失败时保留上次内存缓存（若有）并在页面显示失败原因与重试入口；导出时失败则每道题前置黄色提示「题面实时获取失败：… 以下仅包含本地题解内容」，其余题解 / 代码照常排版。

设置页（「数据包与设置 → XDFOJ API 连接」）可修改 API 地址、鉴权方式、Token、接口路径，点「测试连接」会用真实 `P1010` 验证连通与题面解析；API 不可用时可稍后重试，或打开「演示模式」用内置 6 道示例题面离线演示。

---

## 数据存储与数据包

- **IndexedDB（库 `xdfoj-solution-studio`，Dexie v2）**：`problems` 只存题号（`ojId`）、题单（`listName`）与时间戳；题解在 `solutions` 表、图片在 `assets` 表、导出预设在 `presets` 表。**题面不在数据库里**。换浏览器或清站点数据会丢题解，重要内容请在设置页「导出数据包」备份。
- **数据包 v2**（zip，`manifest.version = 2`）：`manifest.json` + `problems/<ojId>.json`（`{ ojId, listName, createdAt, updatedAt, solutions }`）+ 可选 `assets/*`；`manifest.note` 注明「题面不随包导出，按题号从 XDFOJ 实时获取」。导入时可选：
  - **合并**：同一题号已存在则保留本地题解与题单，按解法标题去重后追加新解法；
  - **覆盖**：用数据包内题解整体替换本地同题号题解（保留本地 `id` 与题号）；
  - **兼容 v1 旧包**：旧包中携带的标题 / 描述 / 样例等题面字段一律忽略，只读取题号与题解；无 `ojId` 的旧条目跳过并在 `summary.skipped` 计数。
- 首次打开会自动种入 8 道示例题号与 10 份题解；设置里可「恢复示例数据」或清空。

---

## PDF 导出说明与排版约定（改样式前必读）

排版用 Paged.js 0.5 在浏览器里实时分页，样式集中在 `src/styles/print.css`，改之前请留意踩过的坑（已在文件头注释）：

1. **不要使用 CSS 命名页**（`page: cover` + `@page cover`）。Paged.js 0.5 的命名页存在上游 bug，会让其后内容被拆成多张空白页、且 `margin: 0` 不生效。封面现在的做法是：正文流里放一个空占位 `<section class="cover-spacer">`（`height: 250mm; break-after: page`）占住第 1 页，分页完成后由 `PrintView.vue` 的 `attachCover()` 把封面节点绝对定位整页盖上去（`.cover-layer`，`210mm × 297mm`，z-index 30，带底色兜底）。
2. **禁止在分页边界附近写 `break-after: avoid` / `break-inside: avoid`**（也不要用旧式 `page-break-*`，Paged.js 会把它转成 `break-*`）。Paged.js 0.5 在「完整版」模板下遇到这些规则会进入死循环，渲染线程卡死。现已全部移除。
3. 每道题用 `.problem-block { break-before: page }` 另起一页；目录页码在分页后由 `fillToc()` 写入。
4. 页眉 / 页脚 / 水印由 `decoratePages()` 追加，封面页跳过。
5. 浏览器打印时勾选「背景图形」才能把封面色块与代码块底色打出来；用 Chromium `page.pdf` 对应参数是 `printBackground: true`。
6. 已知小限制：当某个解法代码块较长、后面剩不下下一段内容时，题解页尾会留一些空白（题解 / 下一题另起页导致）。

---

## 自检情况

`.qc/` 下是 Playwright 无头 Edge 自检脚本（不进仓库），全部通过、0 控制台错误：

- `qa1.mjs` 基础五页面渲染与独立 `/print` 渲染
- `qa2.mjs` 3 题导出预览 / 逐页截图 / PDF 实测 12 页（真实题面）/ 编辑页自动保存提示
- `qa3.mjs` 新增解法、富文本切换、模板切换（完整版增加提示与备注内容块、仅题解模板页数更少）、取消勾选题目描述、数据包 zip 导出与 merge/overwrite 导入、设置页测试连接
- `qa4.mjs` 演示模式下的 OJ 导入（6 题只保留不重复）、手动添加无效题号被校验拦截、封面与版式弹窗保存后在预览生效、保存预设
- `qa5.mjs` **真实接口**：设置页测试连接、「刷新全部题面（8）」后 P1010 显示真实 `还是A+B` 且 IndexedDB 仅 5 个字段、编辑页真实题面 Markdown/LaTeX（KaTeX）渲染、浏览 OJ 题库（共 4474 题，搜索 `A+B` 命中 8 条/页）勾选 P1010（已在题库·题解保留）+ P1011（已导入·仅登记题号·依旧A+B）、刷新持久化、翻页、真实题面导出预览 6 页 7 处 KaTeX 无报错
- `qa6.mjs` **实时题面重构专项**：旧版 v1 IndexedDB 升级到 v2（自动清除题面快照字段、题解保留、页面实时显示真实题面）；题库 8 题全部实时标题 / 难度 / 标签 / 时限，DB 中 problems 仅 `id/ojId/listName/createdAt/updatedAt`；编辑页实时题面 + KaTeX + 2 解法 + 刷新题面（重新发请求）；手动添加只填题号+题单、无效题号 `ZZZ9999` 被 OJ 校验拦截且不入库、`p1011` 登记为 `P1011` 仅存 5 字段并实时显示「依旧A+B」、重复题号内联报错并禁用保存、导入弹窗仅两个页签；数据包 v2 zip 无任何题面字段且合并 / v1 旧包兼容读取；导出预览实时拉取 6 页 7 处 KaTeX；拦截 `/api/oj/problem` 模拟 OJ 不可用时：题库逐行「题面获取失败 · 重试」、编辑页错误态可重试且 2 份题解完好、导出仍生成 5 页并带 `.stmt-warn` 黄色提示与本地题解
- `qa7.mjs` **导航精简与自动同步**：顶部导航仅 `题库 / 导出中心 / 设置` 三项（无「题解编辑」「数据包」）；点击「设置」直接进入含数据包与 API 的设置页；首次进入题库页不点任何按钮即自动同步全部 8 题（每个题号恰好 1 次请求、toast「已自动同步 8 题题面」、8 行全部 `实时`、DB 仍仅 5 字段）；切到设置再回题库会再次自动同步全部 8 题（每个题号请求数 +1）；编辑页只能从题库行点击进入、进入后导航仍为 3 项、直接使用内存中的实时题面不重复请求且 2 份题解与 KaTeX 完好；0 控制台错误

---

## 待办 / 后续可做

- 题目列表筛选面板（按 OJ 难度 / 标签 / 题单拉取训练 `get-training-problem-list` 整张题单）
- 题解页尾留白优化（跨页拆分代码块 / 智能换页）
- 数据包增量合并的冲突可视化对比
- 导出预设（目前已可保存预设，尚未做预设管理界面）