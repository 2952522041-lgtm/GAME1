# 性能与验收基线记录

本文件对应 `OPTIMIZATION_TASKS.md` 各条目的验收数据与复测步骤。所有浏览器测量使用同一组固定条件,复测时请沿用。

## 固定测量条件

- 系统 Chromium(`google-chrome`,本机路径 `/home/yusicheng/.local/bin/google-chrome`,版本 158.0.8127.88),Playwright 驱动,`executablePath` 指定。
- 视口 **900 × 600**,`--use-angle=swiftshader`(**软件渲染**,与上次审查一致)。
- 每次冷启动使用**全新浏览器配置**(Playwright 每次创建临时 user-data-dir,无缓存无存储)。
- 目标为**生产构建**:`npm run build` 后 `npm run preview`(端口 4173);单文件版:`npm run build:single` 后对 `dist-single/` 起任意静态服务。
- 测量脚本依赖 `npm i --no-save playwright`(浏览器用系统 Chrome,无需下载)。

## 02 · 启动耗时(标题可见与按钮可用分别计时)

### 02a 基线(改动前:同步构建,标题在全部构建完成后才出现)

复测步骤:`npm run build && npm run preview &`,然后 `node scripts/measure-startup.mjs http://localhost:4173/ 3`。

| 指标(页面时间轴) | run1 | run2 | run3 | 中位 |
|---|---|---|---|---|
| 标题节点首次可见 | 3253 ms | 2173 ms | 2436 ms | **2436 ms** |
| 开始按钮可用(=标题出现,同步) | 3253 ms | 2173 ms | 2436 ms | **2436 ms** |
| 地下场景构建 | 2599 ms | 1727 ms | 1972 ms | **1972 ms** |
| 第五幕院落构建 | 373 ms | 375 ms | 390 ms | **375 ms**(启动时构建 1 次) |

与上次审查记录(标题 3.42 s、地下 2.96 s、院落 0.39 s)同一量级,条件可复现。

### 02b/02c 落地后复测(先绘制标题 + 院落按需构建)

| 指标 | run1 | run2 | run3 | 中位 |
|---|---|---|---|---|
| 标题节点首次可见 | 257 ms | 74 ms | 60 ms | **74 ms** |
| 标题完成首次绘制(titlePainted) | 290 ms | 98 ms | 81 ms | **98 ms** |
| FCP | 780 ms | 196 ms | 132 ms | **196 ms** |
| 开始按钮可用 | 3532 ms | 2113 ms | 2057 ms | **2113 ms** |
| 地下场景构建 | 3231 ms | 2007 ms | 1965 ms | **2007 ms** |
| 院落构建次数 | 0 | 0 | 0 | **0** |

结论:标题从「与构建完成同时」提前到 **74 ms** 出现并显示加载状态;按钮开放时点(2.1 s)只含地下构建;院落 0 次构建。run1 的构建耗时偏高来自冷缓存首次取包。另:单元测试 `tests/ui_qol.test.ts` 的 02b/02c 用例覆盖「加载态入口失效、就绪后一次点击开局、新开地下调查院落构建 0 次」,`tests/act5_integration.test.ts` 覆盖「正常进入第五幕 / 直读地表档 / 同实例重复进出只建一次院落」。

### 02d 地下场景分阶段计时(按房间与共用材质)

数据来自 `window.__SUB07_PERF__.bunkerStages`(复测同 02a 脚本输出末段)。冷启动 run3(总 1965 ms):

| 阶段 | 耗时 | 占比 |
|---|---|---|
| 共用材质 · PBR 贴图与几何原型 | 833 ms | 42.5% |
| ISO-06 · 隔离室 | 332 ms | 16.9% |
| ARC-05 · 监控档案室 | 173 ms | 8.8% |
| LOFT-08 · loftWorldBuilder 接入 | 132 ms | 6.7% |
| CR-01 · 观察窗与玻璃 | 104 ms | 5.3% |
| PWR-03 · 配电与旧泵房 | 90 ms | 4.6% |
| DOR-04 · 宿舍与医务角 | 76 ms | 3.9% |
| 其余(总控室/暗室/收尾合批/主廊/出口等) | 225 ms | 11.4% |

结论:最值得延后或复用的是**共用材质准备(42.5%,`createConcretePBR` 等 PBR 贴图生成)**,其次是 **ISO-06 隔离室(16.9%)**;loftWorldBuilder 接入(6.7%)也可以像院落一样推迟到第四幕。房间自身组装(收尾合批 41 ms、主廊 25 ms)已很便宜。

## 03 · WebGL 启动失败的恢复入口

复测步骤:`node scripts/verify-webgl-recovery.mjs http://localhost:4173/`。

- 禁用路径(页面脚本运行前 stub `HTMLCanvasElement.prototype.getContext` 对 webgl/webgl2 返回 null,等价于浏览器关闭 WebGL):
  - 只显示**一份**错误界面(`.boot-error` 计数 1);
  - 页面内可读到中文原因「浏览器未能创建 WebGL 渲染上下文。」与图形加速提示(chrome://gpu / 硬件加速);
  - 「重试」按钮可用;连续重试两次后仍只有一份错误界面 → **PASS**。
- 仅 WebGL 1 路径(R5b 新增分支 A2:stub 仅对 `webgl2` 返回 null,`webgl` 保留可用):
  - 错误原因为「浏览器仅支持 WebGL 1,本游戏需要 WebGL 2 渲染上下文。」,提示含 WebGL 2 与图形加速;
  - 连续重试两次仍只有一份错误界面;
  - 同一页面写入 sessionStorage 恢复标记后重载(等价于恢复 WebGL 2),进入标题并开局到 CR-01 → **PASS**。
- 恢复路径(正常 WebGL):进入标题页并可开始调查(HUD 出现、CR-01)→ **PASS**。
- 真实浏览器手动复现:Chrome 设置关闭「硬件加速」(或 `--disable-webgl --disable-webgl2`,部分版本需配合 chrome://gpu 确认 WebGL: Disabled),打开站点即见错误页。
- R5a 附带修正:启动探测创建的 WebGL 上下文用 `WEBGL_lose_context` 立即释放,避免反复重试堆积 GPU 上下文;渲染器创建阶段的 WebGL 异常也会得到图形兼容提示,其余初始化异常保留完整堆栈诊断。

## 04 · 检视物证时的渲染开销

复测步骤:`node scripts/measure-inspect.mjs http://localhost:4173/`(QA 入口开新夜班,固定检视 CR-01 桌面派工单 DOC-ORDER,每状态 60 帧)。

### 04a 基线(改动前:检视期间主场景照常每帧绘制)

| 状态 | 窗口内主场景绘制增量 | 物证绘制增量 | 中位帧 | p95 帧 |
|---|---|---|---|---|
| 现场静置 | +67 | 0 | 817 ms | 2067 ms |
| 检视静置 | **+61** | +62 | 883 ms | 967 ms |
| 检视拖动 | **+60** | +122 中的 +60 | 900 ms | 1450 ms |
| 退出后现场 | +62 | 0 | 867 ms | 1300 ms |

两个渲染器都在满负荷工作;主场景被检视面板完全遮挡,绘制纯属浪费。

### 04b 落地后复测(检视期间保留现场最后一帧)

| 状态 | 主场景绘制增量 | 物证绘制增量 | 中位帧 | p95 帧 |
|---|---|---|---|---|
| 现场静置 | +67 | 0 | 817 ms | 1000 ms |
| 检视静置 | **0(冻结)** | +63 | **50 ms** | 100 ms |
| 检视拖动 | **0(冻结)** | +60 | **50 ms** | 83 ms |
| 退出后现场 | +62(恢复) | 0 | 817 ms | 833 ms |

结论:检视稳定后主场景绘制计数停止增长;检视帧耗时 883→50 ms(-94%),检视器自身动画与输入不受影响,退出后恢复现场绘制。单元测试(`tests/act5_integration.test.ts` 的 04b 用例)覆盖绘制冻结/恢复与现场、卷宗两条进入路径。

## 05 · Pages 工作流的测试门禁

### R6a 运行记录(2026-12-12)

`.github/workflows/deploy-pages.yml` 在 `npm ci` 后、构建前运行 `npm test`;测试退出状态非零时 build 任务失败,后续 `Setup Pages`、`Upload Pages artifact` 与 `deploy` 均跳过。

**成功路径** — 提交 `dbae68d`(main,首次记录)运行 [48841883170](https://github.com/2952522041-lgtm/GAME1/actions/runs/48841883170);放宽超时后的最终提交 `2b731e9` 运行 [48844498166](https://github.com/2952522041-lgtm/GAME1/actions/runs/48844498166)(均为 `push`,步骤状态一致):

| 步骤 | 结果 |
|---|---|
| Install dependencies | success |
| Run regression tests | success |
| Build | success |
| Setup Pages | success |
| Upload Pages artifact | success |
| deploy 任务 / Deploy to GitHub Pages | success |

**失败路径** — 隔离探针分支 `pages-gate-failure-check`,提交 `25e9ad5`(仅加入一个故意失败的 `tests/pages_gate_probe.test.ts`,不合并),运行 [48841988308](https://github.com/2952522041-lgtm/GAME1/actions/runs/48841988308)(`workflow_dispatch`):

| 步骤 | 结果 |
|---|---|
| Install dependencies | success |
| Run regression tests | **failure** |
| Build | skipped |
| Setup Pages | skipped |
| Upload Pages artifact | skipped |
| deploy 任务 | skipped |

结论:测试通过后才执行构建与产物上传并部署;测试失败时构建任务失败,上传与部署全部跳过。失败路径用同一仓库的隔离分支验证,未改动 main 的工作流与测试。

补充:首次以提交 `dbae68d` 记录成功运行后,仅文档提交再次触发运行时,2 核 runner 上两项程序化纹理用例因并行负载超过 vitest 默认的 5 s / 10 s 超时被误判失败。已新增 `vitest.config.ts`,把 `testTimeout` / `hookTimeout` 放宽到 60 s(本地 916 项仍全过),避免慢机器把 CPU 密集用例变成门禁假阴性。

## 01 / 06 · 行为验收(vitest)

- 01a/01b/01c:`tests/ui_qol.test.ts`(标题按钮排序与主按钮、共用覆盖确认默认聚焦「取消」、Esc/取消保留原界面与旧档、写档失败保留旧档与当前进度、恢复后重试、跨周目案卷保留)。
- 06a/06b:`tests/ui_qol.test.ts`(Tab 打开卷宗并把焦点移入、Tab/Shift+Tab 在控件间循环、备忘录内 Tab 移动焦点、Esc 退出);`tests/act5_integration.test.ts` 原先「第二次 Tab 关卷宗」的路径改为 Esc;README、标题页与 HUD 提示同步更新。

## 本轮修复复验(R1–R5,2026-12-12)

共用条件同「固定测量条件」(系统 Chromium + SwiftShader 软件渲染、900 × 600、生产构建)。浏览器回归脚本:`node scripts/verify-save-ui-fixes.mjs <url>`(R1/R2/R4 共 24 项);单元测试:`npm test`(23 个文件 / 916 项,含本轮新增 4 项)。

### R1 · 地表存档冷启动读档

- 修复:`continueSavedInvestigation` 在恢复行走高度、位置与碰撞之前调用 `ensureAct5World()`(src/game/GameApp.ts),与接近出口、活体撤离共用同一院落初始化入口。
- 单元回归(`tests/act5_integration.test.ts` 的 R1b 用例):实例 A 保存 SUR-08 → 销毁 A → 实例 B 仅凭存档从标题读取。**修复前复现** `Cannot read properties of null (reading 'getGroundHeight')`(outdoorFloor → setWalkingSurface);修复后通过:构建次数 0 → 1、房间与位置一致、可走动并按 E 交互、同实例再读仍为 1。
- 真实浏览器三载体:网站版(:4173)、单文件静态服务(:4174)、**file:// 直开** `dist-single/index.html`。「地表保存 → 刷新 → 继续」各 9 项全 PASS:继续前院落构建 0、继续后恰 1、位置逐分量一致、可行走、可与院落灯闸交互、同实例返回标题再继续仍为 1、控制台无 null 读取异常。

### R2 · 跨标签页覆盖保护

- 修复:`beginNewShift` 在点击时经 `hasSaveNow()`(即 `hasSavedGame()`)重新读取有效存档决定是否弹确认,不再沿用标题渲染时的缓存判断(src/ui/overlays.ts、src/game/GameApp.ts)。
- 单元回归(`tests/ui_qol.test.ts` 的 R2b 用例):修复前复现 A 静默覆盖 B 的存档;修复后分别断言确认前、取消后、确认后的存档内容,A 取消后留在标题页、确认后进入新局,B 的调查不受影响。
- 真实浏览器(同一 context 两个同源页面共享存储,A 全程保持打开且不刷新):6 项全 PASS——B 写「来自 B」并保存;A 直接点开局即弹确认;Esc 后 A 仍在标题页且存档**逐字节不变**;明确确认后才写入新夜班。两页均无档时首次开局仍一次点击(R1 首项与 01a/02b 用例覆盖)。

### R3 · 存储不可写时的首次开局

- 修复:`startNewInvestigation` 区分「无旧档」与「覆盖失败」:前者允许在内存中继续并提示「本次夜班进度尚未保存,可在暂停菜单『立即存档』重试」;后者保留写入成功后再切换的顺序(01c)。
- 单元回归(`tests/ui_qol.test.ts` 的 R3a/R3b 用例):空档 + `setItem` 抛配额异常时,一次点击进入 CR-01、可移动、可打开卷宗,屏幕可见失败提示;写备忘录后恢复存储、手动保存成功,新实例(等价刷新)读回备忘录一致。有旧档失败路径由 01c 用例覆盖:原界面、调查进度与旧档保留,恢复后重试成功,跨周目案卷保留。

### R4 · 覆盖确认框的键盘焦点

- 修复:确认框打开期间全局 Tab 交给 `moveOverwriteFocus`,在「取消 (Esc)」与「确认覆盖并重开」之间正/反向循环;`requestOverwriteConfirm` 记录触发控件,取消/Esc 时归还焦点(src/ui/overlays.ts、src/game/GameApp.ts)。
- 单元回归(`tests/ui_qol.test.ts` 的 R4a/R4b 用例):标题与暂停菜单两个入口各走一整圈 Tab/Shift+Tab 不逃逸;Esc 与「取消」分别把焦点还给「开始夜班清场」/「重开本夜班」,旧档不变。
- 真实浏览器(`document.activeElement`):9 项全 PASS——默认聚焦「取消」;Tab × 2 + Shift+Tab × 2 循环正确;Esc 恢复暂停触发钮、取消恢复标题触发钮且旧档不变;Enter 落在「取消」上不覆盖、落在「确认」上进入 CR-01。

### R5 · 仅 WebGL 1 环境

见上文 03 小节 A2 分支:错误页说明需要 WebGL 2、两次重试均单面板、恢复 WebGL 2 后重载进入标题并开局到 CR-01。A / A2 / B 三条路径全 PASS。

### 构建与全量回归

- `npm run typecheck`、`npm test`(916 项)、`npm run build:all` 全部通过。
- 最终走查 `verify-final-walkthrough.mjs` 对网站版与单文件版复跑:各 9/9 PASS(见下节)。

## 最终走查(交付清单第 3 步)

`node scripts/verify-final-walkthrough.mjs <url>`,对两个产物各跑一遍「开始夜班 → 打开卷宗 → 检视物证 → 返回现场 → 存档返回标题 → 继续同一调查」:

- 网站版(`http://localhost:4173/?qa=1`):9/9 PASS。
- 单文件离线版(`dist-single/index.html`,静态服务 `:4174`):9/9 PASS。
