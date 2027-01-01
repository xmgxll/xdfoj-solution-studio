# 题解工坊 · XDFOJ 题解系统

面向新东方 OJ（code.xdf.cn）老师的**题解管理与 PDF 讲义导出**工具：自动同步 XDFOJ 全量题目到本地题库，本地只登记题号与题解，打开页面或导出时按题号从 XDFOJ **实时获取题面**；为每道题维护多套解法（支持 Markdown + KaTeX 公式实时预览，也可切换富文本编辑以便复制到 Word），勾选若干题目、按内容块组装并一键导出可直接发给学生的 PDF 题解讲义。

- **全量题目自动同步**：进入题库页自动把 XDFOJ 全部题目（多页拉取，实测约 4474 题）登记进本地题库并更新题号；同时缓存一份轻量 **OJ 题目目录**（题号 / 标题 / 难度 / 知识点 / 通过数，来自列表接口，不含题面正文）用于题库页展示、搜索与分页。6 小时内重复进入不重复拉取，只把缺失的题号补登记进题库；也可在侧栏手动「同步全部 OJ 题目」。
- **题面不落库**：本地硬盘数据库的 `problems.json` 只保存 `id / ojId / createdAt / updatedAt` 四个字段；完整题面（描述、输入输出、样例、提示等）只在本次会话内存中缓存，刷新页面即丢弃，编辑 / 导出时重新从 OJ 获取。OJ 暂时不可用时页面显示「题面获取失败 · 重试」，已写好的题解不受影响；导出会降级为黄色提示 + 仅本地题解内容。
- **数据存在本机硬盘**：题库、题解、预设、图片与 OJ 题目目录保存在本机硬盘 `server/data/studio/`（JSON 文件 + `assets/`），**清除浏览器缓存 / 站点数据或更换浏览器都不会丢**；旧版存在浏览器 IndexedDB 里的数据会在首次启动时自动迁移到硬盘库并清理旧库。后端只是一个很薄的本地 Node 服务（端口 `3789`，只监听 `127.0.0.1`），负责托管前端页面、读写硬盘数据库 + 代理转发 XDFOJ API（避免跨域 / 不暴露 Token 到页面）。
- **全站教师账号门禁**：只有本机保存了有效的新东方 OJ **教师账号**登录态（`isTeacher === "1"` 且未过期）才能进入系统；未登录时所有页面（含 `/print`）只显示独立的教师账号登录门，除 `/api/health` 与 `/api/oj/auth*` 外的全部 API 均返回 `401 NEED_LOGIN`。题面、OJ 列表、目录同步与团队接口统一使用当前教师登录态令牌调用 OJ，不再读取配置文件里的 API Token。
- **教师账号与团队页面**：在登录门一键读取本机 Edge / Chrome 里已登录的新东方 OJ 教师账号会话（新东方统一身份认证 E2 登录，不在工具里输入账号密码；失败时可展开「改用令牌登录」粘贴 `localStorage.token` 兜底）。教师账号信息、重新读取登录态与退出登录统一收在「设置」页；「团队」页只展示该教师账号在新东方 OJ 的团队列表与详情（主页简介 / 成员 / 公告 / 题目 / 训练 / 比赛），支持按关键字、团队类型、「我创建的」筛选与排序。
- **团队训练与导出题解文件**：在团队详情「训练」标签点击任意训练进入本地**团队训练页**；私有训练会自动弹出密码弹窗并校验团队训练密码（由新东方 OJ 校验并记住该账号访问权限）；解锁后可查看训练简介与训练题目，支持写题解 / 编辑题解、多选 / 全选题目，并导出题解文件（**PDF 题解讲义**进入导出中心配置版式，或直接下载 **题解数据包 .zip**）。
- **开箱即用**：默认直连**真实 XDFOJ 接口**，首次启动内置 8 道示例题号与 10 份题解，并自动同步全量 OJ 题目；先登录新东方 OJ 教师账号即可使用。

---

## 功能一览

| 页面 | 路径 | 能力 |
| --- | --- | --- |
| 题库 | `/problems` | 顶部导航为 **题库 / 团队 / 导出中心 / AI 生成 / 设置** 五项（题解编辑页只从题库行进入，数据包在设置页内，不在导航单独占一项）；**进入题库页自动同步 XDFOJ 全部题目**（服务端多页并发拉取约 4474 题并登记题号、写入硬盘库；侧栏同步卡片实时显示「正在同步全部题目：第 x/9 页 · 已获取 N/4474 题」，完成后提示并刷新题库；6 小时内再次进入只补登记缺失题号；也可手动点「同步全部 OJ 题目」）；题目目录元数据（标题 / 难度 / 知识点）缓存自 OJ 列表接口，完整题面仍实时获取、不落库；表格 / 网格视图 **分页浏览**（20 / 50 / 100 条/页，自动记忆页码与每页条数，并记住视图模式）；列表与网格带「状态」信息：列表列顺序为勾选、题号、题目（点击进对应题解页，悬停主蓝）、状态（已通过 / 未通过 / 判题中 / 未做）、难度、知识点、更新时间、题解（N 个题解 / 未写）、操作（写题解 / 编辑题解 + OJ 原题链接）；网格视图保留状态与题解状态；原「解法数」列并入题解状态；按状态（全部题目 / 已有题解 / 待补充题解 / 最近编辑）、难度、知识点筛选 + 题号/标题/知识点搜索 + 排序（最近更新 / 最近添加 / 按题号 / 按难度 / 按解法数）；「全选」= 全选当前页；表格勾选后底部悬浮条直接「导出 PDF」「导出数据包」；**题号全部由 XDFOJ 自动同步（只读），页面不提供手动添加题号、修改题号或「从 OJ 导入」入口**；表格行尾不再有 `···` 更多菜单，操作列只保留一个「写题解 / 编辑题解」按钮（网格视图同样只有这一个按钮）；页面头部不再堆叠按钮，同步仅保留侧栏「同步全部 OJ 题目」 |
| 题解编辑 | `/problems/:id/edit` | 左侧**实时题面**（从 OJ 获取，含加载中 / 失败重试 / 刷新题面；显示题面实时来自 XDFOJ 的获取时间）；右侧多解法标签页（新增 / 删除 / 重命名解法；题解右上角有直接的「删除解法」按钮，点击后需在确认框二次确认）；**未写过题解的题目点进来只是空白草稿「新解法（未保存）」，不落库；输入内容后自动保存才创建记录**，点「添加解法」同样只开新草稿；删除最后一个解法后回到空白草稿，不自动生成空题解；**题解名称、解题思路、参考代码三项必填**，缺任意一项时自动保存与手动保存都会被拦截（顶部状态提示缺少项，字段旁给出红色提醒），不写库；每个解法包含思路（Markdown）、复杂度、C++14 / Python 3 参考代码（CodeMirror 语法高亮 + 语言切换）、易错点 / 备注；**Markdown 与富文本（Word 友好）两种编辑模式可切换**（wangEditor，内容互相转换）；输入即自动保存，顶部显示「已自动保存 HH:MM」 |
| 导出中心 | `/export` | 默认对题库勾选的题生成讲义；逐题勾选要包含的内容块：**题目信息、题目描述、输入输出、样例、提示，以及每个解法的思路 / 复杂度 / 参考代码 / 易错点**；新增「参考代码」统一语言按钮（**全部语言 / 全部导出 C++ / 全部导出 Python**），点击后自动勾选全部解法的参考代码并只导出所选语言（没有该语言的解法跳过代码块并提示数量）；已选题每行末尾有快捷删除按钮，点击只移出本次导出并刷新预览（不删题库里的题目）；导出模板：学生版 / 完整版 / 仅题解；「封面与版式」弹窗可改讲义标题、副标题、署名、日期、水印文字、页眉文字及开关，署名默认取当前教师账号姓名（如「徐茂公」）并支持修改；封面标签按所选题目知识点自动汇总，可在弹窗内逐个勾选要显示的标签（最多 6 个，全部取消则不显示封面标签；未手动改过时保持自动取前 6 个，无标签时兜底「题解讲义」「课堂讲义」）；从团队训练进入时自动带入训练名称作为讲义标题与页眉（标记「来自团队训练」，仍可手动修改）；右侧实时分页预览（Paged.js 排版时实时拉取题面；白底封面带顶部蓝条、自动目录带页码、页眉页脚、水印）；导出 PDF（走打印对话框）或存为预设；左侧「导出内容」卡片固定高度、列表内部独立滚动，题目卡片不压缩不变形；选 3 题以内默认全部展开，超过 3 题默认收起只显示题号 / 标题 / 难度清单，标题栏提供「展开全部 / 收起全部」 |
| 设置 | `/settings` | 顶部导航「设置」直达本页（数据包 + 教师账号在同一页左右两栏 + 底部「本地存储」栏，不再单独设「数据包」导航）；底部存储栏显示 `server/data/studio/`、占用大小与文件数，提示「清缓存不丢 / 本机硬盘」；数据包 v2（zip = manifest + problems + assets，**只含题号 / 时间戳 / 题解，只打包有题解的题目，不含题面**）**导出 / 导入（合并或覆盖）**，导出范围仅「全部有题解的题目 / 已选题目」，兼容读取 v1 旧包（忽略旧包题面与题单字段）；不再展示 XDFOJ API 地址 / Token 等配置，改为 **教师账号卡**（头像、姓名、学校、登录方式、账号、登录时间、有效期至）+「重新读取」+「退出登录」（带确认弹窗） |
| AI 生成 | `/ai` | **批量生成**：从题库勾选或输入题号选题，选择风格模板 / AI 通道 / 补充提示词（可选，随题目一起发给 AI）/ 生成语言（C++14 + Python 3）/ 修复次数 / 是否双 AC 自动入库（默认关闭，AC 后停待入库手动写入），一键排队生成；每题生成前先查当前账号是否已通过，已通过时优先复用团队训练（其次题库）的通过代码，由 AI 在保持代码逻辑不变的前提下补充中文行尾注释并去掉原提交信息注释，再补全其他题解内容，未写过则从头生成；任务卡片实时显示每题 C++ / Python 判题状态、复用来源、修复次数、风格提示与失败原因，可查看题解草稿与提交详情、暂停 / 继续 / 重试 / 删除，双 AC 后自动写入题解库（或停在待入库手动写入）。**通道与风格**：管理 OpenAI 兼容 API 与本地 CLI 通道（模型与积分倍率、启用开关、连接测试，API Key 只存本机并脱敏显示）；维护代码与注释风格模板（规则逐行编辑 + C++14 标准示例代码，默认模板按用户给定紧凑风格与中文行尾注释整理），生成时随提示词交给 AI，完成后做 C++17 语法 / 头文件 / 中文注释覆盖等风格提示 |
| 团队 | `/teams` | 只展示当前教师账号在新东方 OJ 的团队（实测 32 个：13 个我创建的 / 19 个我加入的 / 1888 成员人次），统计卡片 + 搜索（名称 / 简称 / 简介 / 队长）+ 类型筛选（全部 / 公开 / 保护 / 私有）+「我创建的」+ 排序（最新创建 / 成员数 / 名称），点击卡片进入团队详情；本页不再放登录面板、刷新或退出登录按钮（全站登录门负责登录，账号信息与退出登录在「设置」） |
| 团队详情 | `/teams/:gid` | 团队头部（封面、头像、名称、公开 / 保护 / 私有、我的身份、成员 / 训练 / 比赛 / 题目统计、简介、队长）与「在 XDFOJ 打开团队」外链；标签页：**团队主页**（团队简介 Markdown 渲染 + 团队信息卡：类型 / 队长 / 成员 / 创建 / 简称 / 身份；外链只保留顶部「在 XDFOJ 打开团队」）、**成员**（头像、昵称、账号、角色徽章、加入时间，分页每页 12 人）、**公告**（标题 + 作者 + 时间 + Markdown 正文，分页每页 5 条）、**题目**（团队题目列表 / 空状态提示）、**训练**（分类、截断简介、题目数、完成人次、作者、时间，整卡可点击进入本地团队训练页，右上角为「进入训练」按钮，分页每页 10 条；返回时定位回训练标签）、**比赛**（已结束 / 进行中 / 未开始、起止时间、时长、作者、查看比赛外链，分页每页 10 条）；各标签懒加载并缓存，无数据有空状态，未登录 / 登录过期给出重新登录入口 |
| 团队训练 | `/teams/:gid/trainings/:tid` | 团队训练详情：顶部返回「返回团队训练」（回到团队详情并激活训练标签）与「在 XDFOJ 打开训练」外链；训练头部（图标、标题、私有 / 保护 / 公开训练徽章、分类、训练编号、团队、作者、更新时间、题目 / 完成人次统计）；**训练密码弹窗**（私有训练未解锁时页面先显示锁定占位页并自动弹出密码弹窗，只显示训练标题与密码输入框，不渲染训练简介与题目；支持关闭弹窗后点「输入训练密码」重新打开、自动聚焦输入框、显示 / 隐藏密码、空密码与错误密码提示；输入正确密码后弹窗关闭并解锁；验证成功后由 OJ 记住访问权限，刷新无需再次输入）；解锁后显示 **训练简介**（Markdown 渲染，长简介可折叠 / 展开）与 **训练题目** 表格（勾选、序号、题号、题目（点击进对应题解页）、状态（按团队训练上下文显示已通过 / 未通过 / 判题中 / 未做）、难度、知识点、题解（N 个题解 / 未写）、操作（写题解 / 编辑题解 + OJ 原题链接），与题库列表采用同一套表格样式）；表头全选 / 取消全选、逐题多选、底部统计（共 N 题 · 已选 N 题 · 已有题解 N · 未写 N）；右上角 **导出题解文件** 按钮打开导出弹窗：**PDF 题解讲义**（自动把所选题目加入全局选择并进入导出中心，同时把训练名称作为讲义标题与页眉带入，实时预览后导出 PDF；无题解的题目仅含题面并提示）或 **题解数据包（.zip）**（直接下载所选题目中已有题解的 JSON 数据包，无题解时禁用并提示先写题解） |
| PDF 排版 | `/print` | 独立打印页面（已登录后不带应用外壳，未登录只显示登录门），供导出预览 iframe 与直接打印使用（`/print?run=1` 自动弹出打印框）；排版前从硬盘库读取题目与题解（`loadState`），按 job 中的本地题目 id 找到题号，并发实时请求题面；图片用 `/api/db/assets/:id`；失败时在题解上方显示黄色 `.stmt-warn` 提示并继续排版本地题解 |

---

## AI 批量题解生成（`/ai`）

流程：**批量选题 → AI 按风格模板同时生成 C++14 + Python 3 题解包 → 本地格式 / 风格检查 → 自动提交到 XDFOJ 判题 → 未通过时带判题反馈让 AI 修复（每题默认最多 2 次，可在页面调整 0–3）→ 两门语言都 AC 后写入题解库**。逐题串行执行，任务进度落在 `server/data/ai-tasks.json`，关闭页面不打断本地服务。

- **AI 通道**：支持任意 OpenAI 兼容 API（填写 baseUrl / 模型 / API Key / maxTokens，接口地址可填豆包方舟、DeepSeek 等）和本地 CLI / Agent（命令 + 每行一个参数，默认把提示词写入 stdin；参数里可用 `{prompt}` 占位符，也可切换为最后一个参数传入）。本机 WorkBuddy 通道通过 `server/workbuddy-local.py` 连接 WorkBuddy 桌面端已登录的本地 CLI 服务（ACP 协议），支持切换模型，使用前桌面端需保持运行；该脚本需要系统 Python 装有 `psutil`、`requests`。豆包 CLI 通道打开编辑弹窗时会自动执行 `doubao model list --json` 读取当前账号可用模型（含 DeepSeek、Kimi、Qwen、GLM 等），可直接下拉切换；豆包 CLI 不返回倍率，由服务端 `server/doubao-rates.mjs` 按模型名匹配豆包工作实际积分倍率（2026-12 菜单口径：豆包 2.2 Turbo 0.05x、DeepSeek V4.1 Flash 0.01x、豆包 2.1 Pro 0.65x、Kimi K3.1 Pro 高速 1.44x、Qwen 4 Max 0.47x、GLM 5.4 0.80x 等），选中模型和保存通道时自动写入对应倍率。每个通道记录模型与积分倍率，通道卡片、批量生成通道下拉和编辑弹窗都按统一格式 `模型 · 积分 x0.00` 显示；添加和编辑弹窗使用同一套表单，通道名称与类型、模型、积分倍率分开展示：WorkBuddy 与豆包从真实模型下拉选择，积分倍率随模型自动带出（只读并标「自动」，豆包不可手动改倍率），WorkBuddy 两个同名 Hy4.1 flash 用「免费 / x0.03」区分；API / 其他 CLI 直接填写模型名和积分倍率；新添加的豆包通道会自动读取并选中账号默认模型，保存时自动补全 `--model` 参数。选「自动」时按积分倍率从低到高排序依次尝试，前面的通道失败会回退到下一个。旧配置里的费用档位会自动折算成倍率（免费 0 / 低价 0.5 / 标准 1 / 高价 2）。**API Key 只写入本机 `server/data/ai-config.json`（已被 gitignore），`GET /api/ai/settings` 只返回脱敏提示 `••••尾号`，编辑时留空表示不修改。**
- **快捷入口**：题库底部悬浮条「AI 生成」、题解编辑页顶部「AI 生成」、团队训练题目工具条「AI 生成」、导出中心「AI 补全题解 N」会把对应题目带入本页（仅带入并勾选，不会自动开始生成）；从团队训练进入时会带上训练上下文（tid / gid），优先复用该训练内已通过代码。
- **补充提示词**：批量生成设置的「补充提示词」会随题目与题面一起放进发给 AI 的用户提示词，首次生成和判题修复轮都会携带；不填则不追加。内容随任务保存在 `server/data/ai-tasks.json` 的 `extraPrompt`，任务详情弹窗可查看。
- **风格模板**：默认模板 `C++14 课堂题解风格` 内置用户提供的蚂蚁样例代码与规则（紧凑写法、按类型成组声明、中文行尾注释说明变量与关键步骤、独立 `cmp` 函数、严格 C++14），Python 3 使用同一套中文注释规则；模板可在「通道与风格」里编辑、复制、删除，保存到 `server/data/ai-styles.json`。生成后 `checkStyle()` 会提示明显的 C++17 语法、缺少 `bits/stdc++.h` / `using namespace std;`、注释偏少等问题（只提示、不阻断判题）。
- **复用已通过代码**：每题生成前先查当前教师账号是否已通过（`server/oj-code.mjs`）。从团队训练进入时优先取该训练所在团队（`gid`）内通过的代码，其次取题库最近通过代码（`/get-last-ac-code`）。取到后先去掉 OJ 在代码末尾附带的提交信息注释块（`@runId/@language/@author/@submitTime`），再让 AI 在保持原代码逻辑、语句和结构不变的前提下按风格规范补充中文行尾注释；`server/ai-reuse.mjs` 会校验补充注释后的代码与原通过代码等价，改逻辑会被要求重试，因此对应语言仍标记 AC 且不重复提交 OJ。AI 同时补全标题 / 标签 / 思路 / 复杂度 / 备注和其余语言代码；没写过则 AI 从头生成全部内容。
- **OJ 判题**：调用 `/get-problem-detail` 取题面与可用语言，`/get-problem-languages` 取编译命令，优先选 `-std=c++14` 的 C++ 语言（如 `C++ With O2`）和 `Python3`；提交走 `POST /submit-problem-judge`（`pid` 传题号字符串如 `P1005`，`language` 传题面允许的语言名），轮询 `POST /check-submissions-status` 直到终态，再取 `/get-submission-detail` 与 `/get-all-case-result` 汇总错误信息与失败测试点（不把测试点输入数据发给 AI）。只有要求的语言全部 `status === 0`（AC）才判定通过；题型缺少某种语言（如没有 Python3）时自动跳过该语言：不再生成、提交该语言，只按可用语言（如 C++14）生成与判题；通过后正常入库（只写入实际通过的代码），任务继续处理下一题，页面该语言状态显示「跳过」。某个要求的语言在 OJ 全部不可用时才判定该题失败并提示可用语言。XDFOJ 限制提交频率，服务端所有任务共用串行提交队列，默认每次提交间隔 20 秒（`OJ_SUBMIT_INTERVAL_MS` 可调）；若 OJ 仍返回「提交频率过快」，自动等待 30 秒起递增重试（最多 5 次，`OJ_RATE_LIMIT_WAIT_MS` / `OJ_RATE_LIMIT_RETRIES` 可调），并把后续常规提交间隔调慢，任务日志会记录等待重试过程。
- **任务与入库**：`server/data/ai-tasks.json` 保存任务、草稿、每轮提交 id / 判题结果 / 风格提示 / 日志；自动入库默认开启，也可关闭后先停在「待入库」，在详情弹窗或列表里手动写入。写入时生成正常题解记录（含多份代码、思路、复杂度、备注），同题已有题解时 `orderIdx` 顺延。服务重启会把运行中的任务转为暂停，未完成当前题回到队列，点「继续」接着跑。
- **接口**：`GET/POST /api/ai/settings`、`POST /api/ai/settings/test`、`GET/POST /api/ai/tasks`、`GET/DELETE /api/ai/tasks/:id`、`POST /api/ai/tasks/:id/{pause,resume,cancel}`、`POST /api/ai/tasks/:id/items/:itemId/{retry,adopt}`；全部受教师登录态门禁保护。服务端支持 `STUDIO_DATA_DIR` 环境变量覆盖数据目录（自检用隔离目录，不碰正式库）。
- **注意**：工具不内置任何 AI Key，首次使用请到「AI 生成 → 通道与风格」添加自己的 API 或 CLI 通道并点「测试连接」；`P1014` 这类 OJ 只开放 C++ 的题目默认双语言任务会明确失败，可只勾选 C++14 生成。

---

## 界面规范（v5–v7 收敛）

- **干净克制**：全站不使用渐变、发光、光晕、毛玻璃与装饰性投影；卡片统一白底细边、纯色图标底（仅每组首张统计卡用浅蓝，其余浅灰）、按钮用纯色主蓝；PDF 封面为白底 + 顶部 2.2mm 主蓝条，只用中文品牌「题解工坊 / XDFOJ 题解系统」、徽章「内部资料」、kicker「课堂题解讲义」、标题 / 副标题、标签、统计（题目 / 解法 / 参考代码语言数）、底部署名与日期，去掉 `COURSE HANDOUT` / `SOLUTION STUDIO` / `Designed by 题解工坊` / 「请勿外传」等英文与说明；仅保留输入聚焦环、弹窗 / 悬浮条等功能性阴影。
- **文案精简**：页面副标题、提示语与弹窗说明压到一句话；删除统计卡副标题、导出内容块说明、数据包预览树、重复外链与「推荐」角标；训练底部统计、题解状态、分页等内容改为短句。
- **提示直白**：系统提示与按钮统一为直接口语（如「输入训练密码」「验证并进入」「刷新预览」「存为预设」「开始导入」「暂无导出记录」「读取浏览器教师登录态」「退出后无法使用题库、团队与接口，需重新读取教师登录态」「仅教师账号可用」），去掉客套话；新东方 OJ 原始错误提示仍原样透传。
- **v6 登录门与账号卡**：未登录页沿用浅灰底 `#F5F6F9` + 居中两栏卡片（左深蓝 `#16264E` 只留主标题与一句说明，去掉水印、英文小标、编号要点与页脚；右白底操作区去掉英文 kicker、按钮提示与多余说明），无渐变发光；设置页账号卡为深蓝身份条 + 白底 2×2 信息格 + 实色浅蓝/白底红字按钮，去掉副标题与英文装饰标；退出确认弹窗白底、红色实底确认按钮，说明只留一句；顶栏状态 pill 改为「账号已登录」。
- **v7 导出中心与讲义封面**：导出中心已选题行尾加独立删除按钮（30×30 细边灰图标，悬停变红底红字，点击移出本次导出并弹「已移出『…』」提示，不删题库题目）；版式弹窗署名默认取当前教师账号姓名并提示「默认取账号姓名，可修改」（旧版保存的默认署名「方老师」自动迁移，自定义署名保留）；团队训练进入导出中心时标题自动填训练名称、页眉同步，弹窗标「来自团队训练 / 已带入训练名称，可修改」；封面改白底蓝条，去掉深蓝满版与全部英文装饰。
- **布局留白**：延续原蓝白产品 UI 结构与全部既有功能，不换视觉流派；统一圆角 14px、浅灰底 `#F5F6F9`、细边线 `#E5E9F1`，信息密度更低、层次更清楚。

---

## 技术栈

- **前端**：Vue 3（`<script setup>`）+ Vite 8 + Vue Router；无 UI 框架，纯手写 CSS 设计系统（`src/styles/base.css`）
- **存储**：本地硬盘 JSON 文件（`server/store.mjs`，零第三方数据库依赖，Node ≥ 20）：`server/data/studio/` 下 `problems.json / solutions.json / presets.json / assets.json / catalog.json` + `assets/<id>`，写入采用临时文件 + rename 原子替换；`problems` 只存 `id / ojId / createdAt / updatedAt` 四个字段；旧版浏览器 IndexedDB（Dexie，库名 `xdfoj-solution-studio`）在首次启动时由 `src/lib/legacy.js` 自动迁移到硬盘库并删除旧库
- **编辑**：
  - Markdown：`md-editor-v3`（分栏实时预览，`markdown-it` + `katex` 渲染公式，`highlight.js` 代码高亮）
  - 富文本（Word 友好）：`@wangeditor/editor`，与 Markdown 之间用 `turndown` / 自写转换互转
  - 代码：`codemirror` 6 + `@codemirror/lang-cpp` / `@codemirror/lang-python` + `one-dark` 主题
- **PDF 排版**：`pagedjs` 0.5（浏览器端 A4 分页预览）；实际导出走浏览器打印（`window.print()`，在 Edge/Chrome 打印框选「另存为 PDF」并勾选「背景图形」），Chromium 的 `page.pdf({ printBackground: true, preferCSSPageSize: true })` 实测一致
- **数据包**：`jszip`
- **本地服务**：原生 Node（`http`，无框架），`server/index.mjs` + `server/store.mjs` + `server/ai-settings.mjs` + `server/oj-judge.mjs` + `server/ai-batch.mjs` + `server/oj-status.mjs` + `server/oj-code.mjs`；除 `/api/health` 与 `/api/oj/auth*` 外全部 API 均先经过教师登录态门禁（未登录 / 已过期 / 非教师账号统一返回 HTTP 401 `{ ok:false, code:"NEED_LOGIN", error }`）；提供 `/api/oj/problem`、`/api/oj/list`、`/api/proxy-image`、硬盘数据库 `/api/db/state`、`/api/db/info`、`/api/db/batch`、`/api/db/asset`（上传/读取）、`/api/catalog`、`/api/catalog/status`、`/api/catalog/sync`（全量多页同步）、新东方 OJ 教师登录 `/api/oj/auth`（GET 状态 / POST `browser` 读取本机浏览器 / POST `token` 令牌登录 / POST `logout`）与团队代理 `/api/oj/teams`、`/api/oj/teams/:gid` 及 `/members`、`/announcements`、`/problems`、`/trainings`、`/contests`、团队训练代理 `/api/oj/trainings/:tid`（详情 + 访问状态）、`POST /api/oj/trainings/:tid/register`（训练密码验证）、`/api/oj/trainings/:tid/problems`（校验已解锁后返回题目）、题目状态 `/api/oj/problem-status`（个人做题状态，支持 `gid` 团队训练上下文与 `ojIds` 指定题号）与静态资源托管；上游题面 / 列表 / 目录同步统一使用当前教师登录态令牌（`Authorization: <token>` 原始值）调用 OJ；读取本机浏览器会话依赖 `classic-level`（复制 Edge / Chrome 的 LevelDB 快照，只取 `code.xdf.cn` 的键）。`/api/settings` 与 `/api/oj/test` 后端路由保留但同样受门禁保护，前端设置页不再展示或调用 API 配置。
- **自检**：`playwright-core` 驱动本机 Edge 无头模式（脚本在 `.qc/`，已 gitignore，不进仓库）

---

## 目录结构

```
Solution Studio/
├─ index.html
├─ package.json
├─ vite.config.js            # dev 模式把 /api 代理到 127.0.0.1:3789
├─ electron/                 # Electron 桌面壳（Windows 安装包）：main.mjs / preload.cjs / icon.ico
├─ build/icon.ico            # 安装包与 exe 图标
├─ electron-builder.config.cjs
├─ scripts/                  # 打包脚本（Windows 便携包 / Electron 安装包）
├─ public/                   # 站点图标、静态资源
├─ server/
│  ├─ index.mjs              # 本地薄服务：静态托管 + XDFOJ API 代理 + 配置 + 全量目录同步 + /api/ai/*
│  ├─ store.mjs              # 本地硬盘数据库：JSON 文件 + 原子写 + 批量 batch + 资源存储
│  ├─ ai-settings.mjs        # AI 通道配置、风格模板、提示词构建、JSON 解析、风格检查
│  ├─ ai-reuse.mjs           # 复用通过代码：去提交信息注释块、校验只补注释不改逻辑
│  ├─ oj-status.mjs          # 个人做题状态（题库通用 / 团队训练 gid 上下文）
│  ├─ oj-code.mjs            # 查找已通过代码（团队训练优先，题库兜底）
│  ├─ oj-judge.mjs           # XDFOJ 题目语言解析、提交与判题轮询
│  ├─ ai-batch.mjs           # 批量任务队列、复用通过代码、修复循环、双 AC 入库与持久化
│  ├─ demo-problems.mjs      # 演示模式 6 道 OJ 示例题面
│  ├─ config.example.json    # 配置样例（真实配置写到 server/data/config.json，已被 gitignore）
│  └─ data/                  # 运行时生成（不进仓库）：config.json、oj-auth.json（教师登录态，含令牌，严禁提交/外泄）、server.log、studio/ 硬盘数据库
└─ src/
   ├─ main.js / router.js / App.vue     # 入口、路由、全站教师登录门 + 顶栏（含当前教师身份与「账号已登录」）
   ├─ views/
   │  ├─ ProblemsView.vue     # 题库
   │  ├─ EditView.vue         # 题解编辑
   │  ├─ ExportView.vue       # 导出中心
   │  ├─ SettingsView.vue     # 数据包 + 教师账号卡 + 退出登录确认
   │  ├─ AiView.vue           # AI 生成（批量任务 + 通道与风格）
   │  ├─ TeamsView.vue        # 团队列表（仅展示当前教师账号的团队）
   │  ├─ TeamDetailView.vue   # 团队详情（主页/成员/公告/题目/训练/比赛）
   │  ├─ TrainingDetailView.vue # 团队训练（密码弹窗/简介/题目多选/导出题解文件）
   │  └─ PrintView.vue        # /print 独立排版页
   ├─ components/             # LoginGate（全站教师账号登录门）、Modal、LayoutDialog、
   │                          # MarkdownEditor、RichEditor、CodeEditor、ToastHost、Icon
   ├─ lib/
   │  ├─ remotedb.js          # 前端访问本地硬盘库的 HTTP 客户端（/api/db/*）
   │  ├─ legacy.js            # 旧版浏览器 IndexedDB → 硬盘库一次性迁移
   │  ├─ teams.js             # 新东方 OJ 教师登录态、团队与团队训练接口客户端、常量与格式化工具
   │  ├─ store.js             # 全局响应式状态 + 读写封装；state.statements 为题面内存缓存（不落库），state.catalog 为 OJ 题目目录
   │  ├─ seed.js              # 8 道示例题号 + 10 份题解（不含任何题面）
   │  ├─ markdown.js          # markdown-it + KaTeX + highlight.js，图片转 blob 资产
   │  ├─ package.js           # 数据包 v2 zip 导出 / 导入（merge / overwrite，只含题号与题解）
   │  ├─ api.js               # 前端调本地 /api/oj/*、/api/catalog*、题面实时加载、题号登记
   │  ├─ ai.js                # AI 通道 / 风格 / 批量任务接口客户端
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

## Windows 安装包（Electron 桌面版）

只做 Windows x64 安装包，产出 `release/题解工坊-Setup-<version>-x64.exe`。

```powershell
npm run dist:win        # 构建前端 + 打包 NSIS 安装包，并生成 release/electron-windows-manifest.json
npm run electron:start  # 用当前 dist 直接启动 Electron 壳调试（数据目录可用 STUDIO_ELECTRON_DATA_DIR 覆盖）
```

- `electron/main.mjs` 负责启动本地 Node 服务、单实例、系统托盘（点窗口关闭按钮隐藏到托盘，托盘图标点击重新打开，托盘右键菜单退出）、独立窗口、外链转交系统浏览器、PDF 用 `printToPDF` 保存；`electron/preload.cjs` 只暴露桌面桥，不向页面开放 Node 权限。
- 安装按用户进行，默认目录 `%LOCALAPPDATA%\Programs\题解工坊`；数据目录 `%APPDATA%\题解工坊\data`（卸载默认保留）。首次启动只写入共享题解种子，不含 `oj-auth.json`、`config.json`、AI 配置或测试文件。
- 浏览器版完全保留：页面未注入桌面桥时，导出 PDF 仍然走原来的打印窗口。
- 未配置 Windows 代码签名证书时，SmartScreen 可能提示“未知发布者”。

---

## 接入真实 XDFOJ API（默认已接好）

依据 `XDFOJ_API接口清单.md` 对齐，默认配置：

| 项 | 值 |
| --- | --- |
| Base URL | `https://code.xdf.cn/api/oj` |
| 题目详情 | `GET /get-problem-detail?problemId=P1010`（可带 `gid` 团队）——由本地服务携带当前教师登录态令牌调用 |
| 题目列表（搜索） | `GET /get-problem-list?currentPage=1&limit=10&keyword=A%2BB`（支持 `difficulty`、`oj`、`tagId`） |
| 全量目录同步 | 同一列表接口 `limit=500` 翻页（实测 `total=4475`、`pages=9`、实际去重后 4474 题，服务端 limit 上限 500）；首页后 3 并发拉剩余页、按页序去重、单页失败最多重试 3 次；结果存 `catalog.json`（仅 `ojId / title / difficulty / tags / ac / submitCount`）并合并题号进 `problems.json`；6 小时 TTL 内 `auto=true` 只补登记缺失题号 |
| 响应约定 | `{"status": 200, "data": {...}, "msg": "success"}`，`status != 200` 视为失败并抛出 `msg` |
| 鉴权（统一教师令牌） | 请求头 `Authorization: <token>`（**原始 token，不加 Bearer 前缀**），令牌来自本机 `server/data/oj-auth.json` 的教师登录态；配置文件里的 API Token 不再使用，设置页也不再展示 API 配置 |
| 真实题面解析 | `data.problem`：`problemId / title / description / input / output / hint / timeLimit(ms) / memoryLimit(MB) / difficulty(数字)`；`data.tags[]` 取标签名；`data.problem.examples` 为字符串 `<input>…</input><output>…</output>`（可多组），服务端按正则拆成 `samples` |
| 难度映射（取自 OJ 前端定义） | `0 语法入门 / 1 CSP-J- / 2 CSP-J / 3 CSP-J+ / 4 CSP-S / 5~6 省选` |

**题号绑定规则**：题目以题号 `ojId`（如 `P1010`）为业务唯一键，本地内部 `id` 与 `ojId` 分离；题解挂在题目记录的本地 `id` 上（`solutions.problemId`）。**本地数据库不保存题面**：

- `state.statements[题号大写] = { loading, data, error, fetchedAt }` 只存在于内存；`loadStatement(ojId)` 并发去重，`refreshStatement(ojId)` 强制重新请求；
- 服务端 `/api/oj/problem` 返回的 `data.problem` 使用 `input / output`，前端在 `loadStatement` 与 `PrintView.fetchLiveStatement` 中统一适配为 `inputDesc / outputDesc`；
- 题号由 XDFOJ 全量目录同步自动登记，为只读数据：不提供手动添加 / 修改题号入口（题库页、编辑页均无「编辑题目信息」、铅笔按钮、手动添加、从 OJ 导入）；
- 题面请求失败时保留上次内存缓存（若有）并在页面显示失败原因与重试入口；导出时失败则每道题前置黄色提示「题面实时获取失败：… 以下仅包含本地题解内容」，其余题解 / 代码照常排版。

设置页不再展示 API 地址 / 鉴权方式 / Token / 接口路径，也不再提供「测试连接」与演示模式开关；系统只使用当前登录的教师账号访问上游接口，未登录或登录过期时所有业务接口返回 401 并退回登录门。

---

## 新东方 OJ 教师登录与团队

题解工坊是给老师用的教学工具。**全站使用新东方 OJ 教师账号（`code.xdf.cn`）作为唯一访问凭证**，不提供账号密码登录框：

1. **全站登录门**：未登录时所有页面（`/problems`、`/teams`、`/settings`、`/print` 等）只显示独立的两栏登录门（左深蓝品牌面板 + 右白底登录操作），不显示顶栏 / 导航 / 业务内容；登录后自动加载题库、团队等数据并进入原页面。除 `/api/health`、`/api/oj/auth*` 外，全部 API 在服务端统一校验教师登录态，未登录 / 过期 / 非教师账号均返回 `401 { ok:false, code:"NEED_LOGIN", error }`；前端业务接口遇到 401 会立刻退回登录门并提示。
   - 教师账号通过新东方统一身份认证（E2）登录。请先在 Microsoft Edge（或 Google Chrome）中打开 `https://code.xdf.cn/oj/` 并完成教师账号登录，然后回到题解工坊登录门点击「读取浏览器教师登录态」。
   - 服务端用 `classic-level` 复制一份浏览器配置目录里的 LevelDB 快照，只读取 `code.xdf.cn` 的 `localStorage.token` 与 `userInfo`，校验 JWT 未过期、`isTeacher === "1"` 且账号有效后，写入本机 `server/data/oj-auth.json`（`method: "browser"`、`source: "Chrome · Default"` / `"Edge · Default"` 等来源信息）。自动扫描 Chrome / Chrome Beta / Chrome SxS / Chromium / Edge 的全部配置目录（不再只认 `Default` 与 `Profile N`），按最近写入时间排序优先使用刚登录的配置；Chrome / Edge 的 localStorage 是延迟批量落盘，若点击读取时磁盘快照里还没有 token，会在 6 秒内等待浏览器落盘（文件时间变化）后自动重读，仍找不到才返回「稍等几秒再点一次 / 改用令牌登录」的直白提示。
   - 兜底：登录门点击「改用令牌登录」，粘贴在已登录新东方 OJ 页面控制台执行 `localStorage.getItem('token')` 得到的令牌，服务端校验教师身份后保存（`method: "token"`）。
   - 读取到的教师会话只保存在本机硬盘 `server/data/oj-auth.json`（`server/data/` 已被 gitignore），**令牌不会返回给前端页面、不写日志、不提交仓库**；`GET /api/oj/auth` 只返回教师公开资料（`uid / username / nickname / avatar / email / school / isTeacher / titleName` 等）与登录方式 / 来源 / 过期时间，非教师账号返回 `loggedIn:false` 与「仅教师账号可用」。
   - **账号信息与退出登录统一在「设置」页**：教师账号卡展示头像、姓名、学校、登录方式、账号、登录时间、有效期至，提供「重新读取」与「退出登录」（点击后弹出确认弹窗：退出后无法使用题库、团队与接口，需重新读取教师登录态）。令牌过期或退出后回到全站登录门，先在 Edge / Chrome 重新登录新东方 OJ，再点「读取浏览器教师登录态」即可恢复。「团队」页只展示团队列表，不再放登录面板、刷新或退出登录按钮；题库侧栏同步卡也不再出现「同步与 API 设置」链接。
2. **团队接口**（全部由本地服务携带已保存的教师令牌转发到 `https://code.xdf.cn/api/oj`，前端不接触令牌）：

| 本地接口 | 上游 OJ 接口 | 说明 |
| --- | --- | --- |
| `GET /api/oj/auth` | — | 当前教师登录态（不含令牌） |
| `POST /api/oj/auth/browser` | `/get-group-list?onlyMine=true`（校验） | 读取本机 Edge / Chrome 教师会话并保存 |
| `POST /api/oj/auth/token` | 同上（校验） | 粘贴 `localStorage.token` 登录 |
| `POST /api/oj/auth/logout` | — | 删除 `oj-auth.json` |
| `GET /api/oj/teams?limit=100` | `/get-group-list?onlyMine=true` | 我创建 / 我加入的全部团队（含 `id / name / shortName / brief / auth / memberCount / gmtCreate / owner / username / nickname` 等） |
| `GET /api/oj/teams/:gid` | `/get-group-detail?gid=` + `/get-group-access?gid=` + `/get-group-auth?gid=` | 团队详情、简介、我的角色（`userAuth`：3 正式成员 / 4 管理员 / 5 队长）与访问权限 |
| `GET /api/oj/teams/:gid/members?page=&limit=` | `/group/get-member-list?gid=` | 团队成员（昵称 / 账号 / 角色 / 加入时间） |
| `GET /api/oj/teams/:gid/announcements?page=&limit=` | `/group/get-announcement-list?gid=` | 团队公告（Markdown 正文） |
| `GET /api/oj/teams/:gid/problems?page=&limit=` | `/group/get-problem-list?gid=`（空时回退 `/group/get-admin-problem-list`） | 团队题目 |
| `GET /api/oj/teams/:gid/trainings?page=&limit=` | `/group/get-training-list?gid=` | 团队训练（简介服务端截断至 300 字符，前端去 Markdown / 未闭合代码块） |
| `GET /api/oj/teams/:gid/contests?page=&limit=` | `/group/get-contest-list?gid=` | 团队比赛（含起止时间 / 时长 / 状态，兼容两种时间格式） |
| `GET /api/oj/problem-status?gid=&ojIds=&refresh=1` | `POST /get-user-problem-status` | 个人做题状态（`ac / fail / judging / todo`，30 秒内存缓存）；不传 `gid` 查题库通用状态，传 `gid` 查该团队训练上下文状态，`ojIds` 只查指定题号（训练页用） |

3. **约定**：团队类型 `auth`：`1` 公开 / `2` 保护 / `3` 私有；成员角色 `auth`：`1` 申请中 / `2` 已拒绝 / `3` 正式成员 / `4` 团队管理员 / `5` 队长。未登录 / 过期统一 HTTP `401 { ok:false, code:"NEED_LOGIN" }`；上游业务错误返回 HTTP `502 { ok:false, code:"OJ_ERROR", error }`（如团队不存在或封禁）；团队页对未登录、空数据、无效团队都有独立状态，不白屏。

### 团队训练与导出题解文件

| 本地接口 | 上游 OJ 接口 | 说明 |
| --- | --- | --- |
| `GET /api/oj/trainings/:tid` | `/get-training-detail?tid=` + `/get-training-access?tid=` | 训练详情（标题 / 简介 / 类型 Public·Protected·Private / 分类 / 题目数 / 完成人次 / 作者 / 更新时间 / gid）与当前教师账号是否已解锁 `access` |
| `POST /api/oj/trainings/:tid/register` `{password}` | `/register-training`（POST `{tid, password}`） | 输入团队训练密码验证并登记访问；空密码返回 400 `请输入团队训练密码`；密码错误透传 OJ 提示 `训练密码错误，请重新输入！`（400 `TRAINING_PASSWORD`）；成功后当前 OJ 账号获得访问权限 |
| `GET /api/oj/trainings/:tid/problems` | `/get-training-problem-list?tid=`（先调用 `/get-training-access?tid=` 校验） | 服务端强制校验：Private 训练未解锁返回 HTTP 403 `{ ok:false, code:"TRAINING_LOCKED" }`；解锁后返回归一化题目列表（序号 / pid / 题号 problemId / 标题 / 难度中文 / 标签 / ac / total）；不返回令牌 |

- **前端流程**：团队详情「训练」标签整卡点击或点「进入训练」→ `/teams/:gid/trainings/:tid`；私有训练且 `access=false` 时页面显示锁定占位页并自动弹出密码弹窗（不渲染训练简介与题目，避免泄露简介中的训练密码；关闭弹窗后可点「输入训练密码」重新打开）；验证成功后弹窗关闭并加载题目，已解锁时直接加载题目。本地题解状态按题号（`ojId` 大写）匹配 `state.problems` 与 `solutions`：未写题解点击「写题解」进入原有编辑页（只开草稿，不自动生成空题解；保存仍要求题解名称 / 思路 / 参考代码三项必填）；已有题解显示「已写 N 个解法 / 编辑题解」，未写显示「未写」。题目表格含「状态」列：按当前团队 `gid` 上下文字段读取个人做题状态（已通过 / 未通过 / 判题中 / 未做）。
- **导出题解文件**：勾选题目（支持表头全选）后点「导出题解文件」：
  - **PDF 题解讲义**：确保所选题目已登记到本地题库（缺失时调用 `importProblemFromOj`），调用 `setSelected(ids)` 写入全局勾选后跳转 `/export?from=training&title=<训练名称>`，导出中心自动把训练名称填入讲义标题与页眉（版式弹窗标注「来自团队训练」，仍可手动修改），逐题勾选内容块并导出 PDF；没有题解的题目只包含题面，弹窗会提示数量。
  - **题解数据包（.zip）**：调用 `exportPackage({ scope:"selected", problemIds: ids })` 直接下载 zip（`题解包-YYYYMMDD.zip`），只打包已有题解的题目，不包含题面；所选题目全部没有题解时按钮禁用并提示先写题解。
- **说明**：训练访问权限由新东方 OJ 账号记录（调用 OJ 官方 `/register-training`），验证成功后刷新页面或下次进入无需重复输入密码；未解锁时直接调用题目接口会被本地服务以 `403 TRAINING_LOCKED` 拦截。

---

## 数据存储与数据包

- **本地硬盘数据库（`server/data/studio/`，不进 Git）**：由本地 Node 服务读写，**不依赖浏览器存储**，清除浏览器缓存 / 站点数据、换浏览器都不会丢：
  - `problems.json`：`[{ id, ojId, createdAt, updatedAt }]`，只存题号 / 时间戳；全量同步新增的题号为 `id = "oj-" + 题号小写`、`updatedAt = ""`（未编辑过，排序沉底），已有题目按题号（大写）匹配保留原 `id` 与题解。
  - `solutions.json`：题解（思路、复杂度、C++/Python 代码、易错点等），挂在题目的本地 `id` 上。
  - `presets.json`：导出预设；`assets.json` + `assets/<id>`：图片资源（经 `/api/db/asset` 上传、`/api/db/assets/:id` 读取）。
  - `catalog.json`：OJ 题目目录缓存（`mode / syncedAt / total / items[]`，每项 `ojId / pid / title / difficulty / tags / ac / submitCount`，其中 `pid` 是 OJ 内部数字 ID，用于查询个人做题状态），**只是列表元数据，不含题面正文**；同步时间与模式用于 6 小时 TTL 判断。
  - 所有写入走「临时文件 + rename」原子替换；`POST /api/db/batch` 用于多表批量写入。
- **旧版数据自动迁移**：首次启动若检测到浏览器里还有旧版 IndexedDB 库 `xdfoj-solution-studio` 且硬盘库为空，会把旧题库 / 题解 / 预设 / 图片一次性搬到硬盘库（题面快照字段一律丢弃），成功后删除旧浏览器库；`localStorage` 只存界面偏好（视图模式、每页条数、当前页、勾选、导出历史等），丢了不影响题库与题解。
- **数据包 v2**（zip，`manifest.version = 2`）：`manifest.json` + `problems/<ojId>.json`（`{ ojId, createdAt, updatedAt, solutions }`）+ 可选 `assets/*`；**只打包有题解的题目**（否则 4400+ 空题号会全部进包），`manifest.note` 注明「题面不随包导出，按题号从 XDFOJ 实时获取」。导入时可选：
  - **合并**：同一题号已存在则保留本地题解，按解法标题去重后追加新解法；
  - **覆盖**：用数据包内题解整体替换本地同题号题解（保留本地 `id` 与题号）；
  - **兼容 v1 旧包**：旧包中携带的标题 / 描述 / 样例等题面字段一律忽略，只读取题号与题解；无 `ojId` 的旧条目跳过并在 `summary.skipped` 计数。
- 首次启动（硬盘库为空且无旧版数据可迁移）会自动种入 8 道示例题号与 10 份题解，紧接着题库页自动同步全量 OJ 题目（示例题号按题号匹配保留，不会重复）；设置里可「恢复示例数据」或清空。备份 / 换电脑：直接复制 `server/data/studio/` 目录，或在设置页导出数据包。

---

## PDF 导出说明与排版约定（改样式前必读）

排版用 Paged.js 0.5 在浏览器里实时分页，样式集中在 `src/styles/print.css`，改之前请留意踩过的坑（已在文件头注释）：

1. **不要使用 CSS 命名页**（`page: cover` + `@page cover`）。Paged.js 0.5 的命名页存在上游 bug，会让其后内容被拆成多张空白页、且 `margin: 0` 不生效。封面现在的做法是：正文流里放一个空占位 `<section class="cover-spacer">`（`height: 250mm; break-after: page`）占住第 1 页，分页完成后由 `PrintView.vue` 的 `attachCover()` 把封面节点绝对定位整页盖上去（`.cover-layer`，`210mm × 297mm`，z-index 30，带底色兜底）。
2. **禁止在分页边界附近写 `break-after: avoid` / `break-inside: avoid`**（也不要用旧式 `page-break-*`，Paged.js 会把它转成 `break-*`）。Paged.js 0.5 在「完整版」模板下遇到这些规则会进入死循环，渲染线程卡死。现已全部移除。
3. 每道题用 `.problem-block { break-before: page }` 另起一页；目录页码在分页后由 `fillToc()` 写入。
4. 页眉 / 页脚 / 水印由 `decoratePages()` 追加，封面页跳过。
5. 浏览器打印时勾选「背景图形」才能把代码块底色、封面顶部蓝条等背景打出来；用 Chromium `page.pdf` 对应参数是 `printBackground: true`。
6. **参考代码跨页**：Paged.js 会把代码块切跨页，旧版会留下「页底只有参考代码标题栏」或续页无标题栏。现在 `PrintView.vue` 把超过约 46 行视觉行的代码按行切成每页一块（`.code-sec-break` / `.code-start-page` 另起一页），每块自带 `参考代码[（续）] · C++14 / Python 3` 标题栏；短代码跨页后由 `fixCodePagination()` 把只剩标题栏的空片移到下一页、给续页补「参考代码（续）」栏。另去掉 `.code-wrap` 的 `overflow: hidden` 并加 `overflow-wrap: anywhere; hyphens: none;`，长行折行不再被裁切，也不会在跨页断点被插入连字符。
7. 已知小限制：当某个解法代码块较长、后面剩不下下一段内容时，题解页尾会留一些空白（题解 / 下一题另起页导致）。

---

## 自检情况

`.qc/` 下是 Playwright 无头 Edge 自检脚本（不进仓库）。`qa1`–`qa7` 是历史版本的自检（基于旧的 8 题 + 浏览器 IndexedDB 架构，保留备查）；当前「全量同步 + 硬盘存储」架构的专项自检为 `qa8.mjs`，全部通过、0 业务报错：

- `qa8.mjs` **全量同步 + 硬盘数据库专项**：
  - 旧版 IndexedDB（带题面快照）自动迁移到硬盘库（只保留 4 字段，旧题面与旧题单字段丢弃 / 题解完整 / 旧库删除）；硬盘 `problems.json` 4474 条无题面字段、`catalog.json` 4474 条仅目录元数据、`solutions.json` 保留旧题解；设置页与题库页不含任何题单入口；
  - 进入题库页不点按钮自动同步 9 页：同步卡片显示「正在同步全部题目：第 x/9 页 · 已获取 N/4475 题」，完成后共 4474 题；统计卡片 4474 题 / 已有题解 1；默认 20 条/页 224 页、末页 14 行；切换 50 条/页 90 页、末页 24 行；搜索题号 / 中文标题 / 难度筛选 / 全选当前页（20 题）；
  - 全新浏览器上下文（空 IndexedDB、空 localStorage，模拟清缓存）自动同步命中 6 小时目录缓存（`syncedAt` 不变，不重复拉取 OJ），题库与题解仍在；再手动 `localStorage.clear()` + 刷新后依然 4474 题 / 1 题解；
  - 点开新同步的 `C1N01 [新]排序问题`：编辑页实时取到完整题面（5 段）；写入题解保存后硬盘 `solutions.json` 为 2 条；
  - 选中 2 题导出数据包：zip 只含 2 题 / 2 个解法且无任何题面字段；导出中心预览 5 页；`/print` 生成 5 页 PDF（约 652 KB）；设置页存储栏显示 `server/data/studio/`、占用约 1.0 MB、提示「清缓存不丢 / 本机硬盘」；
  - 服务端：模拟本地题库缺 `oj-c1n02` 题号后 `POST /api/catalog/sync {auto:true}` 在 TTL 内只补登记 1 条且不重复拉取；图片资源 `/api/db/asset` 上传 / 读取字节一致。
- 历史自检：`qa1`–`qa7`（基础五页面渲染、PDF 12 页排版、富文本 / 数据包、演示模式导入、真实接口题面、旧 v1→v2 迁移、导航精简与自动同步题面等，对应旧存储架构）。
- `qa9.mjs` **教师登录 + 团队页面专项（v5 时期历史脚本；登录面板已升级为全站登录门，由 `qa11.mjs` 覆盖）**（真实 OJ 教师账号，全部通过、0 业务报错）：
  - 服务端：`/api/oj/auth` 返回 `loggedIn=true`、教师身份（徐茂公 / 福州学校 / `isTeacher=1`）且不泄露令牌；32 个团队（13 个我创建的 / 19 个我加入的 / 1888 成员人次）；团队 1522 详情（37 人 / 队长 `userAuth=5`）、不存在的团队 999999 返回 502 清晰错误；成员分页（37 人 / 每页 12，翻页数据不同）、训练分页（113 条 / 每页 10，翻页不同）、比赛 5 场、公告 2 条、团队题目空态；无效令牌被 400 拒绝且不覆盖现有登录态；
  - 当时流程（历史）：退出后页面展示团队页内嵌的「新东方 OJ · 教师登录」面板；v6 起改为全站独立登录门，团队页不再内嵌登录面板。
  - 团队列表与详情：导航 4 项、顶栏教师身份、32 张团队卡片、统计卡、搜索筛选排序；1522 / 1067 团队详情各标签、分页、外链与空态。
- v5 UI 收敛后回归（2026-12-28）：`qa8` 62 项、`qa9` 54 项、`qa10` 43 项全部通过，0 业务报错；自检脚本同步更新为新文案 / 新断言（如「已选 N 题」「导出 PDF」「未测试」「未写」「输入训练密码」等），正式库自检前备份、跑完恢复为 4474 题 + 0 题解。
- **v6 教师账号门禁改造自检（2026-12-29，`qa11.mjs` 全部通过、0 页面报错）**：
  - 服务端门禁：未登录访问 `/api/db/info`、`/api/oj/teams`、`/api/oj/problem`、`/api/oj/list`、`/api/catalog`、`/api/settings`（GET/POST）、`/api/oj/test` 全部返回 `401 NEED_LOGIN`；`/api/health` 与 `/api/oj/auth` 保持 200；已登录时各接口 200 且用教师令牌实时取题面成功（`P1010 还是A+B`、OJ 列表 4475 题、32 个团队）；非教师账号（`isTeacher=0`）接口 401 且 `/api/oj/auth` 返回 `loggedIn:false` 与「仅教师账号可用」；全流程响应不泄露教师令牌；
  - 全站登录门：未登录直达 `/problems`、`/teams`、`/settings`、`/print` 均只显示登录门（无顶栏 / 业务内容）；登录门精简文案（去掉英文小标、编号要点、按钮提示、页脚与装饰水印，CSS 无渐变/发光/装饰伪元素），令牌登录折叠展开，1440 与 390 宽度均无横向溢出；点「读取浏览器教师登录态」自动读取本机 Edge 教师会话并恢复系统；登录后 `/print` 保持独立打印页外壳且不显示登录门；
  - 设置页教师账号卡：显示头像、徐茂公 / 教师 / 福州学校（无副标题与 `XDFOJ · TEACHER` 英文装饰），2×2 信息格（登录方式 `Edge · Default`、账号 `xumaogong@xdf.cn`、登录时间、有效期至），按钮「重新读取」（提示「已重新读取」）与「退出登录」，底注「登录态只存本机」；页面无 `XDFOJ API` / `API Token` / `API 地址` 与 `.api-card`；退出确认弹窗只剩一句说明（已删「本机题库与题解不受影响」），宽度收到 420px、说明单行显示、高度随内容收紧，取消保持登录、确认后回到登录门且接口立刻 401；顶栏显示「账号已登录」+ 徐茂公；
  - 团队页清理：无「刷新」「退出登录」按钮、无 `.tm-login` / 登录表单残留，副标题「徐茂公 · 福州学校 · 32 个团队」，32 张团队卡正常，1440/768 无横向溢出；
  - 题库页清理：`.sync-link` 与「同步与 API 设置」全面移除，同步卡显示「账号已登录」且「同步全部 OJ 题目」可用，1440 无横向溢出；
  - 会话失效恢复：已登录状态下服务端清空会话后点击同步触发 401，前端自动退回登录门并提示登录过期，重新读取登录态后恢复接口 200；
  - 回归：`export-two-check.mjs`（2 题导出默认展开 / 收起全部）通过；`print-check-v6.mjs`（登录门调整后导出中心 iframe 正常完成 Paged.js 分页 4 页，含所选 2 题题面）通过；`qa11` 测试前后备份 / 恢复 `server/data/oj-auth.json`，正式库保持 4474 题 + 0 题解。
- **v7 导出中心与白底封面自检（2026-12-29，`qa12.mjs` 28 项全部通过、0 页面报错）**：
  - 快捷删除：导出中心每道已选题行尾有 `.del-btn`（`title="移出导出"`），悬停红底红字；点击后只移出对应题目（列表 2→1、底部「共 1 题」、预览刷新为 1 题、toast「已移出『P1014 火星上的加法运算』」），题库里该题仍在；删到 0 题显示空状态且 `studio:selected` 清空；
  - 署名与版式：无 `studio:exportLayout` 时版式弹窗署名默认「徐茂公」并提示「默认取账号姓名，可修改」；改成「测试老师」后封面同步更新且再次打开可读回；旧版默认署名「方老师」自动迁移为「徐茂公」；
  - 白底封面：`.cover-page` 计算背景 `rgb(255,255,255)`，文案含「题解工坊 / XDFOJ 题解系统 / 内部资料 / 课堂题解讲义 / 题解讲义 / 徐茂公 / 2026 年 12 月」，不含 `COURSE HANDOUT` / `SOLUTION STUDIO` / `Designed by` / 「请勿外传」；统计显示「N 道题目 · N 种解法」（有参考代码时追加语言数）；
  - 团队训练带入标题：训练 34012 全选 5 题点「PDF 题解讲义」→ 跳转 `/export?from=training&title=L7-1-第2课-哈希表与字符串哈希`，导出中心预览标题、封面标题与页眉均为训练名称，版式弹窗标「来自团队训练 / 已带入训练名称，可修改」；手动改成其它标题后封面同步更新；390px 下版式弹窗不横向溢出；
  - 回归：`qa11.mjs` 全部通过；`print-check-v6.mjs` 全部通过；正式库保持 4474 题 + 0 题解。
- **Chrome 登录态读取修复自检（2026-12-29，`browser-login-fix-test.mjs` 8 项全部通过）**：
  - 模拟 Chrome 延迟落盘：点击读取时快照里没有 token，1.5 秒后浏览器才把 token / userInfo 写入 LevelDB；服务端等待重读后成功识别（`Chrome · Profile 7`，耗时约 1.9 秒），验证任意配置目录可识别且 6 秒等待窗有效；
  - 模拟确实未登录：等待约 6.1 秒后返回 400 与直白错误「浏览器里没检测到新东方 OJ 教师登录态：请确认已在 Chrome / Edge 登录教师账号；刚登录的话稍等几秒再点一次，或改用令牌登录」；
  - 真实环境：Chrome 已登录教师账号「徐茂公」，`POST /api/oj/auth/browser` 通过局域网地址返回 200 `Chrome · Default`，局域网页面直接进入题库、不再显示登录门；`qa11.mjs` 回归全部通过（登录态恢复为 `Chrome · Default`）。
- **参考代码导出修复与统一语言按钮自检（2026-12-29，`code-export-test.mjs` 全部通过、0 页面报错）**：
  - 分页修复：71 种页内高度（n=0..70 段题面把代码推到页底 / 页顶不同位置）扫描 0 失败，所有 `.code-wrap` 都有标题栏、非空、不越过页脚、代码逐字符完整；70+60 行双语言代码走 `/print?run=1` 生成 PDF（6 页）逐行核对 0 缺失、3 处「参考代码（续）」标题栏；
  - 语言按钮：导出中心出现「全部语言 / 全部导出 C++ / 全部导出 Python」；点 C++ 后预览与 `printJob.codeLang` 只含 C++14 代码，点 Python 后只含 Python 3 代码且长代码续页带标题栏，点全部语言恢复两种；只有单一语言代码的解法在选错语言时跳过代码块并提示数量，不再出现空壳；题解数据隔离在浏览器 route mock 中，不改正式库；
  - 回归：`qa12.mjs` 28 项、`print-check-v6.mjs` 全部通过。
- `qa10.mjs` **团队训练专项**（真实 OJ 教师账号，43 项全部通过）：
  - 服务端：训练详情 / 访问状态、未解锁题目接口 403 `TRAINING_LOCKED`、空密码 400、错误密码透传 OJ 提示且不解锁、正确训练密码（xx0606）解锁后返回训练题目且字段完整、已解锁训练直接读取、不存在的训练返回清晰错误、不泄露令牌；
  - 入口与密码弹窗：`?tab=trainings` 直接激活训练标签、整卡点击进入 `/teams/1522/trainings/27615` 且导航「团队」激活、返回按钮回到训练标签；未解锁训练自动弹出密码弹窗、自动聚焦输入框且不渲染简介 / 题目 / 明文密码、关闭弹窗显示锁定占位页并可用「输入团队训练密码」重新打开、弹窗内空密码提示、错误密码提示「训练密码错误，请重新输入！」、显示隐藏切换、正确密码后弹窗关闭并显示简介与题目、刷新后不再弹窗且无需重复输入；
  - 题目与写题解：训练题目行字段、写题解入口进入编辑页并保存落库、返回训练显示「已写 1 个解法 / 编辑题解」、未写题解显示「未写题解 / 写题解」、未选时导出按钮禁用、表头全选 / 取消全选、多选 2 题统计同步；
  - 导出题解文件：导出弹窗两种方式与数量提示；下载 `题解包-YYYYMMDD.zip` 并校验仅打包已有题解的 1 题（JSON 含测试题解、不含未写题解的题目）；点击 PDF 题解讲义自动带入导出中心，4 页预览成功渲染两道题面与已写题解、0 条题面失败提示；全流程 0 JS 报错。

---

## 待办 / 后续可做

- 题目列表筛选面板（按 OJ 难度 / 标签筛选）
- 数据包增量合并的冲突可视化对比
- 导出预设（目前已可保存预设，尚未做预设管理界面）