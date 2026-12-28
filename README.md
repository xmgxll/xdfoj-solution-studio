# 题解工坊 · XDFOJ 题解系统

面向新东方 OJ（code.xdf.cn）老师的**题解管理与 PDF 讲义导出**工具：从 OJ 拉取题目（或粘贴题面兜底），为每道题维护多套解法（支持 Markdown + KaTeX 公式实时预览，也可切换富文本编辑以便复制到 Word），勾选若干题目、按内容块组装并一键导出可直接发给学生的 PDF 题解讲义。

- **本地优先**：题库、题解、图片全部存在浏览器 IndexedDB 里，不依赖云端；后端只是一个很薄的本地 Node 服务（端口 `3789`，只监听 `127.0.0.1`），负责托管前端页面 + 代理转发 XDFOJ API（避免跨域 / 不暴露 Token 到页面）。
- **开箱即用**：默认直连**真实 XDFOJ 接口**（题面接口公开可读，无需 Token），内置 8 道示例题（P1010 等）和 10 份题解；在「设置」里打开「演示模式」可切回离线内置题面。

---

## 功能一览

| 页面 | 路径 | 能力 |
| --- | --- | --- |
| 题库 | `/problems` | 8 道种子题；搜索 / 按题单（CSP-J 冲刺班等）/ 按状态（已有题解、待写题解）筛选；表格勾选多题后底部悬浮条直接「生成题解 PDF」；每题可进入编辑、删除；「从 OJ 导入」弹窗三个页签：**浏览 OJ 题库**（实时搜索 `/get-problem-list`、翻页、勾选导入，「已在题库」有标记）、**按题号批量拉取**（每行一个题号/链接）、**粘贴题面兜底**；侧栏「同步全部题面（N）」按题号重新拉取本库全部题面，**只更新题面快照，题解保持绑定不丢**；手动新建 / 编辑题面 |
| 题解编辑 | `/problems/:id/edit` | 左侧题目信息 + 题面（可编辑）；右侧多解法标签页（新增 / 删除 / 重命名解法）；每个解法包含思路（Markdown）、复杂度、C++ / Python 参考代码（CodeMirror 语法高亮 + 语言切换）、易错点 / 备注；**Markdown 与富文本（Word 友好）两种编辑模式可切换**（wangEditor，内容互相转换）；输入即自动保存，顶部显示「已自动保存 HH:MM」 |
| 导出中心 | `/export` | 默认对题库勾选的题生成讲义；逐题勾选要包含的内容块：**题目描述、样例、参考代码、解法（思路 / 复杂度 / 易错点）**；导出模板：学生版 / 完整版 / 仅题解；「封面与版式」弹窗可改讲义标题、副标题、署名、日期、水印文字、页眉文字及开关；右侧实时分页预览（Paged.js 排版、封面全出血、自动目录带页码、页眉页脚、水印）；导出 PDF（走打印对话框）或保存为预设 |
| 数据包与设置 | `/settings` | 数据包（zip = manifest + problems + solutions + assets）**导出 / 导入（合并或覆盖）**；XDFOJ API 配置（Base URL、鉴权方式 Bearer/Header/Query、Token、题面接口路径、题号参数名、题单接口路径等）与「测试连接」；演示模式开关；恢复示例数据 |
| PDF 排版 | `/print` | 独立打印页面，供导出预览 iframe 与直接打印使用（`/print?run=1` 自动弹出打印框） |

---

## 技术栈

- **前端**：Vue 3（`<script setup>`）+ Vite 8 + Vue Router；无 UI 框架，纯手写 CSS 设计系统（`src/styles/base.css`）
- **存储**：Dexie 4（IndexedDB，库名 `xdfoj-solution-studio`，表 `problems / solutions / assets / presets`）
- **编辑**：
  - Markdown：`md-editor-v3`（分栏实时预览，`markdown-it` + `katex` 渲染公式，`highlight.js` 代码高亮）
  - 富文本（Word 友好）：`@wangeditor/editor`，与 Markdown 之间用 `turndown` / 自写转换互转
  - 代码：`codemirror` 6 + `@codemirror/lang-cpp` / `@codemirror/lang-python` + `one-dark` 主题
- **PDF 排版**：`pagedjs` 0.5（浏览器端 A4 分页预览）；实际导出走浏览器打印（`window.print()`，在 Edge/Chrome 打印框选「另存为 PDF」并勾选「背景图形」），Chromium 的 `page.pdf({ printBackground: true, preferCSSPageSize: true })` 实测一致
- **数据包**：`jszip`
- **本地服务**：原生 Node（`http`，无框架），`server/index.mjs`；只提供 `/api/health`、`/api/settings`、`/api/oj/test`、`/api/oj/problem`、`/api/oj/training`、`/api/proxy-image` 与静态资源托管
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
   │  ├─ db.js                # Dexie 表定义
   │  ├─ store.js             # 全局响应式状态 + 读写封装（写库前 toPlain 去 Proxy，防 DataCloneError）
   │  ├─ seed.js              # 8 道示例题 + 10 份题解
   │  ├─ markdown.js          # markdown-it + KaTeX + highlight.js，图片转 blob 资产
   │  ├─ package.js           # 数据包 zip 导出 / 导入（merge / overwrite）
   │  ├─ api.js               # 前端调本地 /api/oj/* + 字段归一化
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

**题号绑定规则**：题目以题号 `ojId`（如 `P1010`）为业务唯一键，本地内部 `id` 与 `ojId` 分离；题解挂在题目记录的本地 `id` 上（`solutions.problemId`）。再次导入 / 同步同一题号时只更新题面快照字段（标题、题面、输入输出、样例、时限、标签、`snapshotAt`），不改本地 `id`、不触碰 `solutions` 表，因此**题解永远跟着题号走，题面随时可以从 OJ 刷新**。数据包导入（合并/覆盖）也按题号保留这一关系。

设置页（「数据包与设置 → XDFOJ API 连接」）可修改 API 地址、鉴权方式、Token、接口路径，点「测试连接」会用真实 `P1010` 验证连通与题面解析；API 不可用时随时可用「粘贴题面兜底」手动建题，或打开「演示模式」离线使用。

---

## 数据存储与数据包

- 所有题库 / 题解 / 图片都在浏览器 IndexedDB（库名 `xdfoj-solution-studio`）。**换浏览器或清站点数据会丢**，重要内容请在设置页「导出数据包」备份。
- 数据包是 zip：`manifest.json` + `problems/*.json` + `solutions/*.json` + `assets/*`。导入时可选：
  - **合并**：同一题号已存在则合并，解法按 id 去重，只补不改；
  - **覆盖**：以数据包为准整题替换。
- 首次打开会自动种入 8 道示例题；设置里可「恢复示例数据」或清空。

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
- `qa2.mjs` 3 题导出预览 / 逐页截图 / PDF 实测 11 页 / 编辑页自动保存提示
- `qa3.mjs` 新增解法、富文本切换、模板切换（完整版 9 页）、取消勾选内容块、数据包 zip 导出与 merge/overwrite 导入、设置页测试连接
- `qa4.mjs` 演示模式下的 OJ 导入（6 题只更新不重复）、粘贴题面建题并持久化、封面与版式弹窗保存后在预览生效、保存预设
- `qa5.mjs` **真实接口**：设置页测试连接（真实接口/延迟）、「同步全部题面（8）」后 P1010 标题变为真实 `还是A+B` 且 2 份题解保留、编辑页真实题面 Markdown/LaTeX（KaTeX）渲染、浏览 OJ 题库（共 4473 题，搜索 `A+B` 命中 13 题）勾选 P1010（已更新题面快照·题解已保留）+ P1011（已导入·依旧A+B）、刷新持久化、翻页、真实题面导出预览 6 页 7 处 KaTeX 无报错

---

## 待办 / 后续可做

- 题目列表筛选面板（按 OJ 难度 / 标签 / 题单拉取训练 `get-training-problem-list` 整张题单）
- 题解页尾留白优化（跨页拆分代码块 / 智能换页）
- 数据包增量合并的冲突可视化对比
- 导出预设（目前已可保存预设，尚未做预设管理界面）