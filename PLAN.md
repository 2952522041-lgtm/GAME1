# 《七号封存站：夜班清场》Unity 迁移与换机开发计划

**暂停交接　2026-12-12　｜　M1 在制分支　`unity/m1-handoff`　｜　已验 M0　`unity/bootstrap` · `242930a`**

### 本次停点

- **M0 已通过。** 正式工程可从干净克隆导入并构建 Windows x64 Player。在本机 RTX 5070 Laptop / D3D11 上，独立程序完成标题、进入总控室、返回标题和退出，中文标题、URP 材质及地板碰撞检查通过。M0 PlayMode 1/1 通过。Web 参照的 941 项测试、类型检查、快照校验和三种构建均通过。
- **M1 已出首包，待验收。** 工程已接入 CR-01 / COR-02 灰盒、第一人称移动与白光、派工单和纸条双面检视、广播三分支、记录仪配对和单局存读。本机包在 `Unity/StationSub07/Builds/Windows/StationSub07.exe`，整目录一起使用。该包早于最后的源码和测试微调。构建产物和原始日志保留在本机。
- **已知失败。** 正式工程第一轮 PlayMode 为 17/19。路线测试中以 E 拿派工单后未出现检视面板，独立 Player 的 `cooperate/save` 路径也找不到「翻到另一面」。目前未定位是输入、射线还是交互切换的问题。另一项失败是恢复探索后 F 键按下沿未被测试读到；测试已调整输入设置，尚未复跑。日志见工程 `Logs/m1-play.xml` 和 `Logs/m1-build.log`。
- **接手顺序。** 换机执行 `git fetch origin`、`git switch --track origin/unity/m1-handoff`，用团结 Cowork 打开 `Unity/StationSub07`。先运行 Test Runner 中的 `OpeningRouteTests` 与 `FirstPersonPlayerTests`，再跑全部 EditMode / PlayMode。重新打包后用三个开场回应逐一完成退出并重启续玩，检查实际广播播放。M1.6 的三档实机帧时间采集、第一人称录屏和第二台机器验收均待做。

> 保留 3D 第一人称调查、自由移动、潜行、取证和多结局。优先解决转动视角卡顿、场景切换停顿和输入延迟。第一份交付物是能在另一台机器独立运行的总控室与主廊。文末含剧情答案。

| 已经可以取用 | 仍需在目标机完成 |
| --- | --- |
| [Web 参照版的固定提交](https://github.com/2952522041-lgtm/GAME1/tree/030d0d7bf25438e2adc95b8f7c1b07dcf1c9fcac)、全部 TypeScript 源码、12 张 PBR 贴图、24 个测试文件 | 保留完整五幕参照版，扩展桌面版的后续房间和剧情 |
| [可打开的桌面工程](Unity/StationSub07)、[迁移快照](migration/sub07.reference.json)、[开场数据生成器](scripts/export-unity-opening.mjs) | 更换机器时复测独立包、中文字体、系统语音和性能 |

**先读第 1、2 节即可开工。** [迁移地图](#3-代码与内容迁移) · [里程碑](#4-分阶段交付) · [性能验收](#5-性能验收) · [换机续接](#6-每次换机与交接) · [剧情验收（含剧透）](#7-剧情回归与结局)

## 1. 新机器起步

### 1.1 拉取并核对仓库

安装 Git。要运行 Web 参照版、执行测试或重新导出数据，再安装 Node.js 22.12+ 的 22.x 或 24.x。以下命令适用于 PowerShell 和 Bash，逐行执行。

```bash
git clone https://github.com/2952522041-lgtm/GAME1.git
cd GAME1
git branch --show-current
git log -2 --oneline
git status --short
```

首次克隆默认在 `main`。检查根目录有本文件、`src/`、`tests/` 和 `migration/sub07.reference.json`。已经有工作副本时，先看 `git status`，将本机修改提交到自己的分支，再用 `git fetch origin`、`git switch main` 和 `git pull --ff-only` 同步主分支。若历史已分叉，先比较提交。保留两端工作，避免直接强制重置。

**只想开始 Unity 的同学可直接跳到 1.2。** 建议第一次先走一次 Web 流程，给后面核对手感和剧情留依据。

```bash
npm ci
npm run typecheck
npm run unity:check
npm test -- --maxWorkers=4
npm run build:all
npm run dev
```

打开 Vite 打印的根地址，选「开始夜班清场」。`/preview/` 是第五幕的独立文字选段，省略了走路和潜行。第一人称移植以**根地址**为准。按 Esc 可切到「流畅优先」。Web 基线共 941 个测试，主要覆盖规则和界面。测试通过不能代替显卡上的帧率测量。

| 本机需要什么 | 从哪里取 |
| --- | --- |
| 离线完整调查 | 构建后用浏览器打开 `dist-single/index.html` |
| 快速复查录音与分支 | 构建后打开 `dist/preview/index.html`，不会读写主存档 |
| 无编辑器先看人物和道具 | 直接读 `migration/sub07.reference.json`，UTF-8，含剧透 |
| 可选浏览器回归 | 见 [PERF_BASELINES.md](PERF_BASELINES.md)。额外安装 Playwright，按本机 Chrome 路径设置 `SUB07_CHROME`。这些脚本会强制使用软件渲染 |

### 1.2 锁定工具链

本分支实际使用团结引擎 **1.11.3（2022.3.62t20 / cb1d03ff0a43）**、URP **14.2.0-t1**、Input System **1.14.4-t1**、Windows x64、Mono 和 D3D11。本机已用全新克隆从零导入并打包 M0。换机请先检出 `unity/bootstrap`，用团结 Cowork 的「打开本地项目」选择 `Unity/StationSub07`。旧计划中关于 Unity 6.3 LTS 的条目保留作工具链决策背景。

- **首选** Unity 6.3 LTS、Universal 3D 模板（URP）、C#、键鼠、桌面离线单机。用 [Unity Hub](https://unity.com/download) 安装目标操作系统对应的编辑器及构建模块。第一次安装选目标机可用的稳定补丁，具体版本以首次提交的 `ProjectSettings/ProjectVersion.txt` 为准。[Unity LTS 支持周期](https://unity.com/releases/unity-6/support)
- **地区可用性**　[Unity 中国的版本说明](https://developer.unity.cn/projects/67ee5a4bedbc2a001e9ec5e3) 涉及中国大陆、香港、澳门。若目标地区无法取得上述编辑器，先在空工程验证[团结引擎](https://unity.cn/tuanjie/help-center)或可获得的 Unity LTS 的 URP、输入、导航、中文字体及桌面打包，再记录选定发行版。各机器用同一个编辑器与包版本。不同发行版的工程兼容性需要实测。
- **首发环境假设**　有 Windows 开发机时先交付 Windows x64。只有 Linux 机器时先跑通 Linux x86_64 Player，Windows 包另用相应构建模块和目标机验证。目标机型号、操作系统和最终发行平台尚未指定，在 M0 实填。[Unity 系统要求](https://docs.unity3d.com/cn/current/Manual/system-requirements.html)
- 首轮只加 Input System、Unity Test Framework、TextMesh Pro 所需的 UI 包。后续按需使用 AI Navigation、Timeline。用 Package Manager 选当前编辑器兼容版本，保留锁文件。首版无付费插件、联网后端或云存档依赖。

### 1.3 创建或打开工程

1. 先查 `Unity/StationSub07/ProjectSettings/ProjectVersion.txt`。若存在，直接用 Hub 的 Add/Open 指向 **`Unity/StationSub07`**，并安装文件中记录的版本，不要再创建同名子目录。
2. 若该文件不存在且目标目录为空，从已更新的 `main` 执行 `git switch -c unity/bootstrap`，在仓库根目录新建 `Unity` 文件夹。在 Hub 选择 **New project → Universal 3D**，Location 选仓库内的 `Unity`，项目名填 `StationSub07`。若目标目录已有未提交文件，先确认来源并保留。
3. 项目设置启用可见 `.meta` 文件和文本序列化（Force Text）。建立 `Boot`、`CR-01` 两个场景，加入当前构建配置的场景列表，`Boot` 放首位。放一个有碰撞的平面、相机和写有「七号封存站」的中文文本。确认中文无方框，关闭重开后引用完整。
4. 主机打包一次。确认可从空存档进入场景并退出。记录编辑器完整版本、渲染 API、操作系统、显卡、驱动、内存、分辨率和初始帧时间，再提交工程。提交前看一遍文件清单。

```bash
git add Unity/StationSub07/Assets Unity/StationSub07/Packages Unity/StationSub07/ProjectSettings
git diff --cached --stat
git commit -m "chore(unity): bootstrap URP project and smoke scene"
git push -u origin unity/bootstrap
```

提交资源及所有对应的 `.meta`、`Packages/manifest.json`、`Packages/packages-lock.json`、`ProjectSettings/`。根目录 [忽略规则](.gitignore) 已覆盖此工程的 Library、Temp、Logs、Obj、UserSettings、Builds 等目录。将 Player 输出放在 `Unity/StationSub07/Builds/`。公开仓库中不得加入许可证、账号令牌、签名密钥、个人存档或无再分发权的商店素材。

## 2. 第一份可玩版本

**验收路线**　从许明的眼睛看见值班桌 → 走近派工单 → 按 E 拿起、旋转、看背面 → 听广播并回应 → 按 Tab 核对第一段摘录 → 开白光穿过总控室进入主廊 → 发现门缝纸条 → 回到桌边 → 存档、退出进程、重新启动后续玩。用三种回应各跑一次，检查人物信任和记录仪没有串档。

| 工作项 | 实现要点 | 通过条件 |
| --- | --- | --- |
| M0 工程基线 | 按 1.3 建工程，分离编辑器脚本和运行时代码 | 另一份干净克隆可以直接导入、打开、打包。无缺失脚本或粉色材质 |
| M1.1 灰盒 | 用 1 Unity 单位对应 1 米。只搭 CR-01、COR-02 和门窗、地面、工作台、第一处桌下藏点 | 直行、斜行、贴墙、门框和下蹲均不穿模。能原路返回 |
| M1.2 玩家 | CharacterController 管胶囊，子相机管俯仰，角色根节点管水平朝向。移动读取连续输入，交互只消费一次按键 | 视角锁定与释放稳定，鼠标灵敏度在不同帧率下相近，暂停后没有残留移动 |
| M1.3 交互 | 视线射线先判墙体遮挡。实现纸张两面、广播、一个白光手电、卷宗和暂停面板 | 隔墙不能拿取，没翻面时不泄露背文。检视时鼠标操作物证，关闭后回到原朝向 |
| M1.4 剧情 | 加载 DOC-ORDER、ACT1_CHEN_INTRO、DOC-SLOT-NOTE。首段可核对、撤下、重选，第二幕入口只触发一次 | 三个开场回答产生与 Web 一致的下一节点及信任变化。未取得物证不能配对 |
| M1.5 续玩 | 写入位置、朝向、房间、证据、翻面记录、已听节点、对话游标和待外放片段 | 重启后接着调查，回到标题再开新局时不会错误清空跨周目案卷 |
| M1.6 性能 | 按第 5 节采集同一路线的独立包数据，分别切换手电阴影和分辨率 | 保存测量表、构建版本和一段真实第一人称录屏，确认目标机可接受后扩建 |

操作对照以 [README](README.md) 为准。起步参数取自 [FPS 控制器](src/player/fpsController.ts) 和 [游戏主循环](src/game/GameApp.ts)，手感调整需保留前后测试数据。

| 参数 | Web 参考值 |
| --- | --- |
| 碰撞半径、站立眼高、蹲姿眼高 | 0.35 m、1.65 m、1.05 m |
| 步行、疾跑、蹲行 | 2.45、4.25、1.12 m/s |
| 相机垂直视野、交互默认距离 | 68°、2.8 m |
| 藏身屏息 | 满气 7.5 秒，耗尽喘息 0.6 秒，松开后方可再次屏息，换藏点不补满 |
| 出口手轮 | 按住 E 持续 3.5 秒，松手按每秒 0.35 的进度回退 |

**最初阶段暂缓**　先用灰盒和原有文本验收。完整角色模型、过场精修、体积雾、大量动态阴影及地表雨夜排在后续里程碑。交付始终保留玩家可控制的第一人称空间。

## 3. 代码与内容迁移

### 3.1 工程边界

建议按下面的依赖拆分。每次修改一个玩法，先写纯 C# 测试，再连接场景。卸载场景后仍要保留调查进度。

```text
Unity/StationSub07/
  Assets/Sub07/
    Domain/            纯 C#，RunState、CaseArchive、规则与命令
    Content/           导入后的只读数据、文本、声音、材质、模型
    Runtime/           输入、存档、角色、场景加载、AI、声音、镜头
    Presentation/      抬头提示、卷宗、检视、电话、字幕、暂停
    Scenes/            Boot、地下房间、北阁、院落、值班亭
    Prefabs/           玩家、交互物、藏点、灯具、角色
    Editor/            导入器、缺失引用和重复 ID 检查
    Tests/             EditMode、PlayMode
  Packages/
  ProjectSettings/
```

- `Domain` 使用独立 asmdef，禁用引擎引用。输入为当前状态、命令、时间增量，输出为新状态及一次性事件。以报警为例，依次处理 `ChooseDialogue → StatementHeard → CueStatement → CallPolice → ReportFiled`。命令无效时不改变状态，也不重播声音或重复归档。
- `Boot` 只创建一份会话和存档服务。视图从状态读取选项、证据与进度，发送命令。场景组件通过稳定 ID 找到数据，不依赖层级名称或临时物体编号。卸载房间时解除事件订阅。
- 交互、卷宗、通话、监控、暂停和演出由一个输入模式管理。切换时释放正在持续的摇柄、屏息和移动输入。明确每个模式能否推进巡逻、倒计时、声音和存档，以现有实测与回归用例为准。
- 地下与地表各自只有一个活动对话来源。出井时关掉地下通话，保留已听摘录。回井不能重启落闸前的对话。任何演出跳过只发已越过的音效事件，写档和结局登记幂等。

### 3.2 参照代码查找表

| Web 源文件（以仓库根为起点） | Unity 目标及保留行为 |
| --- | --- |
| `src/main.ts`、`src/game/GameApp.ts`、`src/types.ts` | Boot、GameSession、SceneLoader，分离时钟、输入、推进、视图与存档。入口由一个状态机协调 |
| `src/player/fpsController.ts`、`src/graphics/fpsController.ts`、`src/graphics/flashlightViewmodel.ts` | 玩家 Prefab、视野与碰撞、白光与 UV、手部表现、交互射线和体力 |
| `src/graphics/worldBuilder.ts`、`loftWorldBuilder.ts`、`act5WorldBuilder.ts` | 分区场景与预制件。先搭地面、门、碰撞、交互锚点和遮挡，再复刻材质与细节 |
| `src/data/storyData.ts`、`expansionData.ts`、`testimonies.ts` | 文本和静态配置导入器。延续原始 ID，编剧改台词不会改变存档键 |
| `src/systems/storyEngine.ts`、`conversation.ts`、`trustEffects.ts` | 供电、幕次、对话前置条件、信任阈值与动态档案。键鼠选项与 UI 共享一次判定 |
| `src/systems/caseFile.ts`、`recorder.ts`、`dossierArchive.ts` | 物证、推断、待查问题、记录仪和跨周目归档。未拿到的物证不会被候选项泄露 |
| `src/systems/horrorDirector.ts`、`loftEngine.ts`、`act5Engine.ts` | 地下搜查、北阁时限、司机巡逻与两路报警。NavMesh 只负责移动，感知和剧情仍由规则判断 |
| `src/systems/cctv.ts`、`src/graphics/cctvScreen.ts`、`inspectViewer.ts` | RenderTexture 监控、物证专用相机与灯层，区分实时画面、录像、镜像、UV 正反面 |
| `src/audio/`、`src/graphics/bodycamPost.ts`、两个 `*Choreography.ts` | AudioMixer、空间音源、URP Volume、结局镜头和时间点。保留减晃、亮度、静音和字幕选项 |
| `src/systems/saveSystem.ts`、`src/ui/` | 存档版本校验、标题续玩、暂停、提示、取证、归档、焦点循环和输入屏蔽 |

### 3.3 数据快照怎么用

已把静态数据导出到 [migration/sub07.reference.json](migration/sub07.reference.json)，版本号为 `schemaVersion = 1`。数据源仍在 `src/` 中。更新 Web 基线时先改源文件，再执行以下命令并检查差异。

```bash
npm run unity:export
npm run unity:check
git diff -- migration/sub07.reference.json
```

| 分组 | 当前数量 | 导入时注意 |
| --- | --- | --- |
| rooms / waypoints / cameras / zones | 10 / 25 / 4 / 4 | 地下为眼位恢复点，扩展房间为边界，航点包含脚位与交互点。原始坐标未转换 |
| documents / tapes / evidence / contradictions | 15 / 3 / 32 / 6 | 证据卡包含录音解码、翻面、UV 细节与两张通话状态卡，不能按文书数相加 |
| dialogues / statements / meiWitnesses | 105 / 13 / 4 | 摘录 ID 等于对白节点 ID。选项 ID 只在所属节点内唯一，姓名条件由本轮听过的节点决定 |
| endings / gallery / timeline / truths | 7 / 7 / 9 / 3 | 结局正文和归档摘要分开。时间轴和核心真相只导出静态文字，开放条件须移植 |
| characters / hints | 6 / 9 | 人物初始名与角色内部标识分开，避免广播身份提前揭晓。每条提示分三级 |

1. 用 Editor 工具从工程外读取 JSON，先校验版本、重复 ID、无效跳转、缺少证物、未知选项字段与房间引用。全部通过后再批量生成资源。相同 ID 重导时就地更新，保留 GUID。
2. 用列表 DTO 接收数据，在内存建索引。保留可选字段的“缺省”语义，例如未设置 `maxChenTrust` 代表不限制上界，不能因为 C# 默认数值为 0 而过滤选项。密码按字符串读，保留前导零。
3. JSON 不包含谓词、动态台词计算、碰撞体、全部场景布局、巡逻路径或存档逻辑。重点逐条实现 `CORE_TRUTHS.openQuestion/isUnlocked`、时间轴 `documentedBy`、信任修正和结局附录。用缺证与齐证两个状态测试每条规则。
4. 导入完成后生成编辑器校验报告，标明快照版本、来源 Git 提交、导入数量和未支持字段。确定 Unity 成为内容主版本后，冻结这份 Web 参考，不要让旧版导入器覆盖编剧的新内容。

### 3.4 坐标、材质和声音

- 推荐制定唯一转换函数 `(x, y, z) → (x, y, -z)`，对应 Unity 的 [Y 向上、Z 向前](https://docs.unity3d.com/cn/6000.0/Manual/QuaternionAndEulerRotationsInUnity.html)。三维边界交换 Z 上下限。先变换前向和上向向量，再用 LookRotation 重建朝向。避免在模型导入和场景脚本里各反转一次。角度检查弧度与度数，镜像几何检查绕序与法线。
- Web 出生眼位 `(0, 1.65, 2.2)` 应变成 `(0, 1.65, -2.2)`，站立根节点在地面。地表巡逻的玩家位置已按脚底保存，不能再扣眼高。北阁与主廊在平面重叠，分区需检查楼层。验证梯脚 Y=0、梯口 Y=5.18、地表 14 级台阶到 Y=1.82。
- [现有贴图](src/assets/textures) 只有混凝土地板、混凝土墙、工业砖、木桌四组，每组各有颜色、法线、粗糙度 JPG。颜色走 sRGB，法线按法线类型导入，检查绿通道方向。粗糙度按线性数据读取，转换 `Smoothness = 1 - Roughness` 后按所选 URP 材质通道打包。上线前登记来源与再分发许可。
- 房间、设备、物证和角色大量使用代码生成。先按锚点复刻灰盒，再选择离线导出静态网格或在 Blender 重建。每个门、开关、抽屉和证物保留独立枢轴及 ID。玻璃倒影中的内容单独验收。
- 声音来自 Web Audio 合成。逐项记录脚步、管道、广播、呼吸、警报、雨声和车灯经过时的声音时机，重建或制作循环素材。验证声音的方位、墙体衰减与字幕同步，静音及无语音合成环境也能完成推理。

## 4. 分阶段交付

M0、M1 见第 2 节。下列每一阶段都在保持上一阶段可运行的前提下推进。完成一行时把状态改为已完成，并填入提交号、测试和包的实际位置。

| 阶段 | 待办与依赖 | 本阶段退出条件 |
| --- | --- | --- |
| M2 井下调查 | 在 M1 上做泵房 PWR-03、宿舍 DOR-04、档案室 ARC-05。补四路供电、两把柜锁、监控、磁带、信任度、卷宗及三层提示 | 能从派工单追到身份疑点，分别经磁带或对话进入停电。错误密码可重试，缺证时不会提前展示答案 |
| M3 停电与潜行 | 加入视锥、遮挡、脚步和灯光感知、搜查状态机、藏点、屏息、受伤和失陷。以测试中脚本化的玩家移动复现 | 断电、恢复、反复巡逻、第一次受伤和第二次失陷均可复测。暂停、读档和不同帧率不改变关键时限 |
| M4 地下抉择 | 加入 ISO-06、DUCT-07、LOFT-08。实现北阁梯、紧迫时间、广播断线、主备手轮、落闸、出口与地下归档 | 三种封闸选择和地下遇害都能从新档到达。生还后在地表接续，不重复结算或清空证物 |
| M5 地表 | 按需加载 SUR-08、GATE-09。实现雨棚会面、司机、藏身与干扰、铁柜、来电、两种报警、网门和 13 段摘录 | 第 7 节地表路线全部通过。中途退出后可继续通话，接警后不能替换摘录。七张卡能跨局集齐 |
| M6 表现与发行候选 | 美术替换灰盒、音效分层、镜头、动效、无障碍、画质档、存档损坏恢复和打包脚本 | 干净机器无编辑器可启动、存读、通关和重开。全路线、帧时间、内存与素材许可清单齐全 |

### 存档设计从 M1 开始

- 文件存入 `Application.persistentDataPath`。设置、单局进度、跨局归档各自版本化。先写临时文件，读回校验后替换，保留上次有效备份。写入失败保留旧进度，未来版本只提示不可读，禁止静默覆盖。
- 单局记录位置和眼高模式、灯与电量、全部证据来源、对话、信任、解谜、受伤、搜查计时、北阁、地表巡逻、已触发事件、选中片段与接警来源。存稳定 ID 与剩余时长，避免序列化场景对象引用。
- Web 的 `GameState.act` 只有 1–4，实际第五幕由 `expansion.act5.active/route` 标识。Unity 可显式设置地表阶段，转换器必须保留原路线、地下结算和出井证据。
- 跨周目只读归档不能解锁本轮证词。旧 Web 存档在原浏览器的 localStorage，Git 只同步工程。首版默认开新档。若后续需要迁档，单列导入功能，先备份再验证 V2 存档、V1 归档。未保存的旧通话无法补出。
- 恢复顺序固定为读取与验证 → 加载房间 → 放置玩家 → 应用机关和巡逻 → 恢复对话与输入模式。恢复期间不触发拾取、重复播放开场或覆盖自动存档。

## 5. 性能验收

**以下是暂定目标，尚无 Unity 实测结果。** 在 M0 记录两台实际测试机或明确只有哪一台可用。旧 [Web 性能报告](PERF_BASELINES.md) 使用 900×600 的 SwiftShader 软件渲染，不能拿来预测目标机 GPU 帧率。

| 目标档 | 测量分辨率 | 建议持续帧率 | 95% 帧耗时上限 |
| --- | --- | --- | --- |
| 集显流畅档 | 1280×720 | 30 FPS | 33.3 ms |
| 独显标准档 | 1920×1080 | 60 FPS | 16.7 ms |

**测法**

1. 以独立 Player 为准。用开发构建配合 Profiler 定位开销，再用发布构建复测。固定存档、路线、分辨率、画质、帧率上限、垂直同步与电源模式，记录是否为硬件渲染。
2. 冷启动三次，分别记录到标题可见、可操作、进入游戏的时间。进入场景后预热 30 秒，每个片段采集 60 秒，至少三轮，记中位数、P95、P99、峰值和超过 100 ms 的帧数。
3. 路线按阶段加入。总控室原地转身与开关手电 → 主廊往返 → 监控与物证切换 → 断电搜查和屏息 → 上下北阁 → 院落灯光扫过与结局。单独记录加载峰值和输入卡住的时间点。
4. 使用 CPU、GPU、Rendering 和内存数据区分脚本、物理、绘制和资源加载。重复打开卷宗、检视和切换房间 20 次，检查相机、监听、纹理、音源和托管内存是否持续增长。截图和性能表标注构建提交号。

**优化顺序**

- 先限制可见房间与实时灯。主廊按门、朝向和遮挡细分，预加载邻室，离开时停用无关渲染器。地点卸载不能改变案件、钥匙或 AI 的逻辑状态。
- 固定环境用烘焙光照，按通电、断电、应急三种状态检查光照残留。实时阴影优先留给手电及附近追逐者。逐项比较阴影距离、分辨率、附加灯和后处理。[URP 官方性能调节说明](https://docs.unity3d.com/6000.0/Documentation/Manual/urp/optimize-for-better-performance.html)
- 监控只更新选中画面，先试 480×360、10–15 Hz。全屏检视冻结被遮挡的场景渲染。测量相机切换、半透明玻璃、雨雾覆盖与材质实例数。
- 视角和输入逐帧响应，感知和寻路按距离降频。任务和 UI 状态由事件更新。地表巡逻用 0.25 秒固定步进并保留余量，低帧时用有界补步，画面插值。卡顿帧纳入统计，与暂停或失焦分开处理。
- 为公用材质、着色器和下一房间设置预热时机。采集开门或转身首帧，避免把开局时间转移成第一场追逐的卡顿。按同一路线一次只改一个变量。

建议新建 `docs/performance/<提交短号>.md`，至少保存以下一行原始结果。

| 构建 / 硬件 / API | 场景 / 画质 / 分辨率 | CPU / GPU ms | P50 / P95 / P99 ms | 超 100 ms 帧数 | 峰值内存 | 结论与下一步 |
| --- | --- | --- | --- | --- | --- | --- |
| 待实测 | M1 主廊 | — | — | — | — | — |

## 6. 每次换机与交接

- **首次建好工程后**，若还未合入 `main`，另一台机先执行 `git fetch origin`，首次检出用 `git switch --track origin/unity/bootstrap`。本地分支已存在时用 `git switch unity/bootstrap`、`git pull --ff-only`。后续阶段换成实际分支名。
- **开始前**，检查分支、最新提交、编辑器版本和包锁。用 Hub 打开工程子目录。若出现升级或重新序列化数千个资源的提示，先核对版本。移动资源连同原 `.meta` 一起处理。
- **收工前**，保存场景，检查 `git status --short`、`git diff --check` 与 `git diff --cached --stat`。将资源、对应元文件、规则测试和进度表一起提交，推到正在使用的分支。确认远端提交号后再切换机器。大体积源模型和录音引入前商定 Git LFS 或独立资产存储。
- **自动化**，现有 [Pages 工作流](.github/workflows/deploy-pages.yml) 对 `main` 执行 Web 测试、构建和网站部署。它不编译 Unity，默认也不构建选段。M0 手工验证独立包，M1 起用 EditMode 跑规则和导入校验，PlayMode 跑角色、碰撞、交互、读档和场景切换。配置有合法授权的构建机后再接入 Unity CI。
- **历史设计**，[STORY_BIBLE_V2.md](STORY_BIBLE_V2.md) 是早期四幕原案，[OPTIMIZATION_TASKS.md](OPTIMIZATION_TASKS.md) 记录 Web 优化。遇到冲突时核对固定提交、当前测试与[五幕调查说明](docs/INVESTIGATION.md)，把有意改变的规则单独记录。

| 接力记录 | 当前值 |
| --- | --- |
| 完成 | Web 基线 `030d0d7`、M0 工程与干净克隆构建 `242930a` |
| 未完成 | M1 初版已打包；完整交互、跨进程续玩和性能验收待完成 |
| 下一项 | 按文首「本次停点」复现取派工单和手电输入两项失败 |
| 后续每次补充 | 当前分支、提交、完成项、复测命令、失败用例、下一项及已知风险 |

**可直接交给新机器上的开发助手**

> 先读根目录 PLAN.md 和 README.md，核对当前分支及 Unity 工程是否存在。目标是桌面 3D 第一人称恐怖调查。保留 Web 基线和现有档案，先完成 M0，再按 M1 做总控室到主廊这一小段。若编辑器已锁定，使用相同版本。不要把 preview 文字选段当主游戏，不要一次性替换全部源码。交付时写明真实运行结果、版本号、操作路径和下一步，未实测项目标为待验证。

## 7. 剧情回归与结局

将现有测试中的“初始状态 → 玩家动作 → 预期变化”改写为 Unity EditMode 测试。比较稳定 ID、计时容差、证据集合和可用选项。再用 PlayMode 走真实位置与输入，最后用独立包从新档走完全程。

### 7.1 不可丢失的条件

| 用例 | 动作与预期 | Web 对照 |
| --- | --- | --- |
| R01 开局 | 新档从 CR-01 开始。只有门缝纸条或周海死亡线索才触发第二幕。翻面前不展示背文，档案不提前揭露身份 | [故事](tests/story_v2.test.ts)、[叙事](tests/narrative_craft.test.ts) |
| R02 电路 | 四路最多两路安全。三路持续满 5 秒触发过载，主廊保持原状，其余断开。提前降回两路清除计时。与第三幕 28 秒停电分别验证 | [恐怖导演](src/systems/horrorDirector.ts) |
| R03 解谜 | 宿舍 1114、档案柜 0419 或钥匙、山口 0919 或铜钥匙。王磊与赵师傅磁带慢速正放，旧值班带原速倒放。错误组合不授予解码证据 | [逆向路径测试](tests/adversarial_playthrough.test.ts) |
| R04 搜查 | 解码王磊或满足身份对质条件进入停电。选熄灯后实体灯和存档都要灭。第二次地下遇袭结束。测四处藏点、喘息、信任和管道引开 | [搜查与信任](tests/stealth_ai_and_trust.test.ts) |
| R05 北阁 | 区分检修拉环永久开锁与巡逻临时梯窗。同一轮巡逻限制重入，倒计时结束退回梯脚时保留物证。拔广播插头后检验铁网处对话 | [北阁](tests/loft_integration.test.ts) |
| R06 证词 | 照片与倒影不能同时当选项。未听过姓名不能用姓名追问。仅有倒影不显示领款结论。核对错误可重试，报警前可撤，接通后锁定 | [记录仪](tests/recorder.test.ts) |
| R07 地表 | 亭外接线再接听，挂断后用值班亭外线。另一局拿手机去松脊。通话中保存并重进。检查司机灯光、沟渠掩护和第二次被抓 | [第五幕](tests/act5_integration.test.ts) |
| R08 结案 | 旧 V2、损坏存档、未来版本、写盘失败、重复点击、跳过演出均不应误删有效进度或重复归档 | [全流程](tests/full_playthrough_contract.test.ts)、[归档](tests/archive_gallery.test.ts)、[交互](tests/ui_qol.test.ts) |

### 7.2 七张结局卡

第四幕正常出井要先落闸、安装主手轮或备轮、给出口供电并摇完手轮。双闸需要两组证据各至少一件。第一组是周海死亡线索或王磊解码录音，第二组是照片倒影或总账。地下两张生还卡是中间归档，继续进入第五幕。

| 结局 ID | 触发与预期 |
| --- | --- |
| `bad_killed_underground` | 地下第二次被抓，归档后终止，不能进入地表 |
| `bad_freed_killer` | SEAL_SHEN 后操作出口，地下终止 |
| `true_dawn_escape` | SEAL_CHEN 生还，带王磊磁带出井，归档后进入雨棚会面 |
| `secret_seal_both` | SEAL_BOTH 生还，独自出井，归档后进入第五幕 |
| `act5_dawn_witness` | 单封北阁、报警、到网门，且没有达到收网条件 |
| `act5_full_reckoning` | 到网门。双闸可等天亮移交。单封北阁需要报警，另需总账加底联，或一段已核对且交给接警员的顾承安关键供述 |
| `act5_hushed_disappearance` | 收钱妥协或地表第二次被抓。已报警的录音仍可留在接警台，未交出去的摘录不能进入警方附录 |

**关键对照局**　不带总账，向沈岚出示照片 → 追问旧夜班、04 号、小梅和寻人启事 → 用照片核对 `ACT5_GU_POSTER` → 报警 → 网门。应出现罗冬梅的姓名。重开后直接给沈岚让路且此前没听过名字，电话里不应出现对应追问。另两条可改变收网判定的录音分别是 `ACT5_GU_WANG_RECORDING` 配 `CLUE-WANG-TAPE`、`ACT5_GU_PA` 配 `DOC-LOFT-LOG`。撤下录音后只报地址，预期回到普通证人路线。

**最终签收**　每条分支从新档至少走一次，分别记录手工路径和自动化用例。两条生还转场、七张归档卡、九段时间轴、十三段摘录、照片线两种问法均通过，再将 Unity 版标记为主版本。
