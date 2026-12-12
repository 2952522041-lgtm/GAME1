# 《七号封存站：夜班清场》Unity 迁移与换机开发计划

**开发交接　2026-12-12　｜　`unity/m1-handoff`　｜　Windows x64 候选版 `854c01f`**

### 本次停点

- **从新档可通关五幕。** 10 个第一人称空间、32 项证据、13 段可核对摘录、7 张结局卡和 9 段时间轴已接入桌面版。开场、四路监控、供电、井下潜行、北阁、手轮、两种报警和跨周目归档都可在独立程序中操作。
- **先试玩。** 本机可双击 `Unity/StationSub07/Builds/Windows/StationSub07.exe`。游戏包是 `Unity/StationSub07/Builds/StationSub07-M6-854c01f-win64.zip`。完整解压到新目录，双击 `StationSub07.exe`。参见[不剧透的操作说明](docs/windows/README.txt)。第一人称有声片段在 `Unity/StationSub07/Recordings/StationSub07-M6-854c01f.mp4`。另有同名加 `-blackout` 和 `-rain` 的后续演示，含剧透。游戏 ZIP、换机工具包、逐帧测量包、录像和测试存档留在本机，Git 保存可重建的工程和复测记录。
- **继续开发。** 按第 1 节检出交接分支，用团结引擎 1.11.3 打开 `Unity/StationSub07`。[本机测量记录](docs/performance/854c01f.md)附构建指纹、测试结果和复测命令。[手动复走表](docs/windows/ROUTES.md)含剧透。
- **待签收。** 本次在同一台 Windows 电脑上测试两块显卡。另一台没有编辑器的电脑仍需验包、实玩及检查显示器上的输入手感。保留[原 Web 五幕参照](https://github.com/2952522041-lgtm/GAME1/tree/030d0d7bf25438e2adc95b8f7c1b07dcf1c9fcac)。第二台机器签收前，`main` 和 Pages 继续沿用原版。

**先读第 1、6 节。** [迁移地图](#3-代码与内容迁移) · [里程碑](#4-分阶段交付) · [性能验收](#5-性能验收) · [换机续接](#6-每次换机与交接) · [剧情验收（含剧透）](#7-剧情回归与结局)

## 1. 新机器起步

### 1.1 拉取并核对仓库

安装 Git。要运行 Web 参照版、执行测试或重新导出数据，再安装 Node.js 22.12+ 的 22.x 或 24.x。以下命令适用于 PowerShell 和 Bash，逐行执行。

```bash
git clone --single-branch --branch unity/m1-handoff https://github.com/2952522041-lgtm/GAME1.git
cd GAME1
git branch --show-current
git log -2 --oneline
git status --short
```

确认当前在 `unity/m1-handoff`，并能找到 `Unity/StationSub07/ProjectSettings/ProjectVersion.txt` 和 `migration/sub07.reference.json`。已有工作副本时先检查 `git status` 并保留本地工作，再执行 `git fetch origin`、`git switch unity/m1-handoff`、`git pull --ff-only`。分支若已分叉，先比较两端提交。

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

工程使用团结引擎 **1.11.3（2022.3.62t20 / cb1d03ff0a43）**、URP **14.2.0-t1**、Input System **1.14.4-t1**、Windows x64、Mono 和 D3D11。核对[编辑器版本](Unity/StationSub07/ProjectSettings/ProjectVersion.txt)和[包锁](Unity/StationSub07/Packages/packages-lock.json)。构建机安装相同版本编辑器和 Windows 构建模块，完成本机授权。玩家仅需解压独立包，保留整个目录，系统需有中文字体。离线语音调用 Windows 中文语音包，缺少时可读字幕继续。

### 1.3 打开、测试与打包

在团结 Cowork 选择「打开本地项目」，目录指向 `Unity/StationSub07`。从 `Assets/Sub07/Scenes/Boot.scene` 运行。菜单 **Sub07 → Verify station content** 检查快照、网格、材质、着色器和锚点。**Sub07 → Build Windows x64** 生成独立程序。运行批处理前关闭正在占用该工程的编辑器。

在仓库根目录执行下面的 PowerShell 命令。若安装位置不同，修改 `$editor`。脚本默认用 UTC 时间戳生成新标签，也可以传入没有使用过的 `-Label`。

```powershell
$editor = 'D:/Tuanjie/Editors/1.11.3/Editor/Tuanjie.exe'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/build-unity.ps1 -Editor $editor -Step Verify -CheckPackage
$exe = (Resolve-Path 'Unity/StationSub07/Builds/Windows/StationSub07.exe').Path
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/test-unity-player.ps1 -Player $exe -RequireVoice
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/test-unity-campaign.ps1 -Player $exe -Stills -Watch -Timeout 360
```

- `Verify` 串行执行 EditMode、PlayMode、Windows 发布构建、压缩与 SHA-256 计算。`-CheckPackage` 另解压到同名新目录，核对每个文件。只跑某一步可指定 `EditMode`、`PlayMode`、`Build`、`Development` 或 `Zip`。没有中文语音包时去掉 `-RequireVoice`，把语音听感留作待验。
- `Builds/Windows`、`Builds/Development`、压缩包与校验文件在工程下。测试 XML、构建日志和独立程序路线记录在 `Logs`。完整套件走 15 局，包含 4 次中途重启。游戏存档和测试存档彼此隔离。
- 静态表、场景及镜头已入库，构建独立程序无需 Node。保留原资源和对应 `.meta`、`Packages`、`ProjectSettings`。请勿提交本地授权、账号令牌、个人存档或无再分发权的素材。

## 2. 第一份可玩版本

**验收路线**　从许明的眼睛看见值班桌 → 走近派工单 → 按 E 拿起、旋转、看背面 → 听广播并回应 → 按 Tab 核对第一段摘录 → 开白光穿过总控室进入主廊 → 发现门缝纸条 → 回到桌边 → 存档、退出进程、重新启动后续玩。用三种回应各跑一次，检查人物信任和记录仪没有串档。

| 工作项 | 实现要点 | 通过条件 |
| --- | --- | --- |
| M0 工程基线 | 按 1.3 打开工程，分离编辑器脚本和运行时代码 | 另一份干净克隆可以直接导入、打开、打包。无缺失脚本或粉色材质 |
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

**基线记录。** M0 `242930a` 完成空工程导入和首个独立包。M1 `eabcd60` 修复向下交互射线误中玩家胶囊的问题，保留墙体遮挡。`c47bbb8` 完成 EditMode 9/9、PlayMode 19/19、三种广播回应各三次独立启动和[三档硬件测量](docs/performance/c47bbb8.md)，128,328 帧中没有超过 100 ms 的帧。旧包 `Builds/StationSub07-M1-c47bbb8-win64.zip` 和开场录屏 `Recordings/M1-render.mp4` 仅用于历史对照。

## 3. 代码与内容迁移

### 3.1 工程边界

运行时由两个场景引导。标题和调查复用同一套地下场景资源，进入地表时按需切换。十个调查空间的稳定 ID 与脚底位置共同决定所在房间。

```text
Unity/StationSub07/
  Assets/
    Plugins/x86_64/    本地 Windows 语音桥，源文件在 native/opening-voice/
    Sub07/
      Domain/          无引擎引用的状态、剧情、证据、巡逻和归档
      Content/         URP 配置、材质、着色器及 Resources/Station 资源
      Runtime/         角色、输入、物证、界面、监视台、音画、存档和演出
      Scenes/          Boot.scene、CR-01.scene
      Editor/          .sub07world 导入、StationReport 校验、Windows 构建
      Verification/    独立程序的输入回放、录像、统计与存档核对
      Tests/           EditMode、PlayMode
  Packages/
  ProjectSettings/
```

- `OpeningState` 表示本轮，`CaseArchive` 保存跨局结案记录。名称中的 Opening 沿用 M1，当前已覆盖五幕。规则集中在 `OpeningStory` 的各个分部文件。修改规则先测状态和边界，再测场景输入。
- `BootMenu` 负责标题、开始和续玩。`OpeningGame` 持有本轮状态，切换探索、卷宗、检视、通话、监控、梯子、暂停和结案等模式。通话与菜单可切断持续输入，避免松开手轮或取消屏息后仍在推进。
- `StationWorld` 从资源中实例化地下或地表区域，保留交互和机关的独立锚点。坐标转换集中在导出器，存档使用 Unity 坐标。地表与地下通话共享已听记录，各自检查可用条件。
- `StationWrites` 给后台写入队列提交独立快照，手动存档、归档和离开场景前等待已有写入。当前进度、历史案卷和设置分别保留最近一次有效备份。

### 3.2 参照代码查找表

| Web 文件或目录 | Windows 对应实现（相对 `Assets/Sub07`） |
| --- | --- |
| `src/main.ts`、`src/game/GameApp.ts`、`src/types.ts` | `Runtime/BootMenu.cs`、`OpeningGame.cs`、`Domain/OpeningState.cs`。进入游戏、更新时钟、暂停、焦点和输入模式 |
| `src/player/`、`src/graphics/flashlightViewmodel.ts` | `FirstPersonPlayer.cs`、`StationGrip.cs`、`InvestigationTarget.cs`。胶囊、手部、白光、紫外灯和遮挡 |
| `src/graphics/*WorldBuilder.ts`、`worldBuilder.ts` | `Editor/StationWorldImporter.cs`、`StationSector.cs`、`StationWorld.cs`、`StationLighting.cs`。地下与地表几何、碰撞、机关及灯光 |
| `src/data/` | `Domain/OpeningContent.Generated.cs`。保留原 ID，区分缺省选项与有效数值 0，保留有前导零的柜锁密码 |
| `storyEngine.ts`、`conversation.ts`、`trustEffects.ts` | `OpeningStory.cs`、`Investigation.cs`。供电、幕次、对话条件、信任及北阁动态选项 |
| `caseFile.ts`、`recorder.ts`、`dossierArchive.ts` | `Recorder.cs`、`CaseArchive.cs`、`StationDossier.cs`。互证、待查问题、电话移交和归档 |
| `horrorDirector.ts`、`loftEngine.ts`、`act5Engine.ts` | `NightWatch.cs`、`StationExit.cs`、`Surface.cs`。地下搜查、北阁时限、两路报警。规则按固定步长沿站内路径推进 |
| `cctv.ts`、`cctvScreen.ts`、`inspectViewer.ts` | `StationMonitor.cs`、`StationDisplays.cs`、`PaperInspection.cs`、`StationExhibit.cs`。实时与录像分开，UV 只对当前面生效 |
| `src/audio/`、`bodycamPost.ts`、两个 `*Choreography.ts` | `StationAudio.cs`、`OpeningVoice.cs`、`StationMotion.cs`、`StationStage.cs`、`StationEnding.cs`。环境音、对白、梯子及结局镜头 |
| `saveSystem.ts`、`src/ui/` | `Validation.cs`、`VerifiedFile.cs`、`OpeningSaveStore.cs`、`StationCanvas.cs`、`StationMenus.cs`。格式检查、续玩、设置和界面焦点 |

### 3.3 数据快照怎么用

已把静态数据导出到 [migration/sub07.reference.json](migration/sub07.reference.json)，版本号为 `schemaVersion = 1`。数据源仍在 `src/` 中。更新 Web 基线时先改源文件，再执行以下命令并检查差异。

```bash
npm run unity:export
npm run unity:check
git diff -- migration/sub07.reference.json Unity/StationSub07/Assets/Sub07/Domain/OpeningContent.Generated.cs
```

| 分组 | 当前数量 | 核对要点 |
| --- | --- | --- |
| rooms / waypoints / cameras / zones | 10 / 25 / 4 / 4 | 地下为眼位恢复点，扩展房间为边界，航点包含脚位与交互点。原始坐标未转换 |
| documents / tapes / evidence / contradictions | 15 / 3 / 32 / 6 | 证据卡包含录音解码、翻面、UV 细节与两张通话状态卡，不能按文书数相加 |
| dialogues / statements / meiWitnesses | 105 / 13 / 4 | 摘录 ID 等于对白节点 ID。选项 ID 只在所属节点内唯一，姓名条件由本轮听过的节点决定 |
| endings / gallery / timeline / truths | 7 / 7 / 9 / 3 | 结局正文和归档摘要分开。时间轴和核心真相只导出静态文字，开放条件在 C# 规则中实现 |
| characters / hints | 6 / 9 | 人物初始名与角色内部标识分开，避免广播身份提前揭晓。每条提示分三级 |

1. `npm run unity:export` 从 TypeScript 源码更新快照、C# 表和镜头轨道。导出器按 ID、跳转、选项字段和依赖做校验。`npm run unity:check` 在内存重建并比较。编剧改台词时保留原来的稳定 ID。
2. 供电、搜查、信任、证词前置条件、三条核心真相和时间轴的解锁由规则测试覆盖。对白图测试遍历 105 个节点、279 个静态回应及两处动态北阁追问，且每次选择后都校验可存档性。
3. 若修改场景、人物模型或物证，再执行 `npm run unity:world` 和 `npm run unity:world -- --check`。生成器固定随机种子，按相同输入复建五份二进制资源。资源路径与 `.meta` 保持配对。导出包含 Canvas 绘制的字样，换平台或字体后如有差异，先检查渲染结果。
4. 编辑器命令 `Sub07 → Verify station content` 将版本、快照哈希、数量和分组网格信息写入 `Logs/station-content.txt`。打包时把这些信息和构建 GUID 写入 `BUILD.txt`。Git 短号标明源码版本，GUID 标明相同代码的某一次具体构建。

### 3.4 坐标、材质和声音

- 导出器将 `(x, y, z)` 映射为 `(x, y, -z)`，同时处理三角形绕序、法线和运动朝向。Web 出生眼位 `(0, 1.65, 2.2)` 对应 Unity 眼位 `(0, 1.65, -2.2)`，角色根节点在地面。北阁梯脚 Y=0、梯口 Y=5.18，地表 14 级台阶到 Y=1.82。上楼和下楼分别验收。
- 地下 `Bunker`、院落 `Yard`、录像 `Reel`、物证 `Exhibits` 和手套 `Grip` 使用原项目生成的几何。桌面版另生成混凝土、地砖和木桌表面，未将 Web 的 12 张 JPG 装入 Windows 包。[素材记录](docs/windows/ASSETS.md)列出来源、使用范围和发行前尚需复核的部分。
- `StationAudio` 在后台合成波形，运行中分层播放环境、脚步、搜查、装置、雨声与演出事件。Windows 中文朗读由本地插件提供，开关与字幕独立。运动轨道包含 7 段结局和上下梯子，按时间插值。减晃设置和跳过演出均保留结案结果。

## 4. 分阶段交付

M0、M1 见第 2 节。M2–M5 共用 `69e77fd` 的规则和 `c49875b` 的场景与演出。后续回归和优化一直累计到 `854c01f`。以下均指同一份 Windows 候选包，路线名可传给[独立程序测试脚本](scripts/test-unity-campaign.ps1)的 `-Route`。

| 阶段 | 当前实现 | 验收路径 |
| --- | --- | --- |
| M2 井下调查 · 本机通过 | 泵房、宿舍、档案室、四路供电、两把柜锁、实时监视和四段录像、三盒带、三层提示、卷宗、人物档案与备忘 | `poster` 通过磁带进入停电，`underground` 用身份对质进入。检查错误密码、未解码磁带、照片与倒影、受损录像和中文备忘重读 |
| M3 停电与潜行 · 本机通过 | 视线、遮挡、声音、灯光、四处藏身、屏息与喘息、搜查、受伤、失陷及恢复 | `patrol`、`underground`、`betrayal`，另以规则测试比较帧步长、暂停与恢复。地下模拟每 0.05 秒一步 |
| M4 地下抉择 · 本机通过 | 隔离室、检修道、北阁、临时梯窗与永久放梯、断广播、暗格、主备轮和三种落闸方案 | `poster`、`patrol`、`betrayal`、`both`。检查双闸门槛、超时退回、两种生还转场、手轮和地下两种终止 |
| M5 地表 · 本机通过 | 雨棚、司机、掩体与干扰、三号柜、来电、座机和手机报警、网门。司机每 0.25 秒更新，画面插值 | `poster`、`witness`、`withdrawn`、`money`、`wang`、`pa`、`ridge`、`key`、`driver`、`late`。核对通话续玩、接警锁定、关键身份和时间轴 |
| M6 表现与候选包 · 本机候选通过，异机待验 | 地下与雨夜院落、监视录像、手部、物证镜头、结局调度、声音分层、大字幕、减晃、手电阴影、故障恢复和打包 | `low` 检查设置、三级提示、生还卡重启、结算和跨局浏览。全套在新档执行跳过与完整演出两种模式。另见[数据表](docs/performance/854c01f.md)和[素材清单](docs/windows/ASSETS.md) |

### 存档与恢复

- 文件存入 `Application.persistentDataPath`。设置、单局进度、跨局归档各自版本化。先写临时文件，读回校验后替换，保留上次有效备份。写入失败保留旧进度，未来版本只提示不可读，禁止静默覆盖。
- 单局记录位置和眼高模式、灯与电量、全部证据来源、对话、信任、解谜、受伤、搜查计时、北阁、地表巡逻、已触发事件、选中片段与接警来源。存稳定 ID 与剩余时长，避免序列化场景对象引用。
- 桌面单局文件 `opening-v1.json` 的文件名沿用 M1，内部为版本 2，可升级 M1 的版本 1。`archive.json` 和 `settings.json` 独立使用版本 1。Web 的 `GameState.act` 只有 1–4，实际第五幕由 `expansion.act5.active/route` 标识。桌面状态显式使用 `act = 5`，保留原路线、地下结算和出井证据。
- 跨周目只读归档不能解锁本轮证词。旧 Web 存档在原浏览器的 localStorage，Git 只同步工程。首版默认开新档。若后续需要迁档，单列导入功能，先备份再验证 V2 存档、V1 归档。未保存的旧通话无法补出。
- 恢复顺序固定为读取与验证 → 加载房间 → 放置玩家 → 应用机关和巡逻 → 恢复对话与输入模式。恢复期间不触发拾取、重复播放开场或覆盖自动存档。

## 5. 性能验收

本阶段报告使用[桌面候选版实测](docs/performance/854c01f.md)。[M1 的旧数据](docs/performance/c47bbb8.md)只覆盖总控室和主廊。[Web 报告](PERF_BASELINES.md)使用 900×600 软件渲染，仅作浏览器内部对照。独立版本按下面的预算验收。

| 目标档 | 测量分辨率 | 建议持续帧率 | 95% 帧耗时上限 |
| --- | --- | --- | --- |
| 集显流畅档 | 1280×720 | 30 FPS | 33.3 ms |
| 独显标准档 | 1920×1080 | 60 FPS | 16.7 ms |

**测法**

1. 以独立 Player 为准。用开发构建配合 Profiler 定位开销，再用发布构建复测。固定存档、路线、分辨率、画质、帧率上限、垂直同步与电源模式，记录是否为硬件渲染。
2. 冷启动三次，分别记录到标题可见、可操作、进入游戏的时间。进入场景后预热 30 秒，每个片段采集 60 秒，至少三轮，记中位数、P95、P99、峰值和超过 100 ms 的帧数。
3. 路线按阶段加入。总控室原地转身与开关手电 → 主廊往返 → 监控与物证切换 → 断电搜查和屏息 → 上下北阁 → 院落灯光扫过与结局。单独记录加载峰值和输入卡住的时间点。
4. 使用 CPU、GPU、Rendering 和内存数据区分脚本、物理、绘制和资源加载。重复打开卷宗、检视和切换房间 20 次，检查相机、监听、纹理、音源和托管内存是否持续增长。截图和性能表标注构建提交号。

**本轮优化与复测**

- 实时监控仅更新当前选中的 480×360 画面，最大 12 Hz。检视台在姿态或紫外状态变化时重绘。相机按图层排除手部、检视实物和屏幕 UI。
- 先加载地下，分时预取检视、录像和地表资源。手电阴影随画质切换。声音波形与镜头轨道解码提前在后台准备。自动保存统一排队，仍执行落盘、重读和备份校验。
- 开发构建可用 `-Route ridge -Trace` 捕获可用的 ProfilerRecorder 标记。发布构建关闭截图与录屏，另看 `actions.csv` 的跨场景和交互峰值。每个动作的最大帧间隔包含游戏加载、脚本和渲染开销，不能作为物理鼠标到屏幕的端到端延迟。
- 正式测量时关闭竞争负载，按[报告中的命令](docs/performance/854c01f.md)记录显卡、驱动、电源模式与工作集。检查独立程序实际选择的适配器。使用 `node scripts/check-unity-profiles.mjs --full` 从逐帧 CSV 复核统计量。缺失的指标保持空白。

**`854c01f` 正式结果。** 同一台 Windows 11 电脑，两块显卡，D3D11 离屏渲染，120 FPS 上限。每档三轮，每轮六段。下列时间单位为毫秒，各分位列分别取该档 18 个窗口中的最差值，帧数与超时次数累计。

| 硬件与画质 | 帧数 | 最低轮均 FPS | P50 | P95 | P99 | 峰值 | 超 100 ms | 3D 占用 | 进程工作集峰值 MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Intel UHD · 720p 关阴影 | 109,104 | 75.1 | 13.469 | 16.087 | 27.799 | 158.211 | 1 | 96.1% | 748.0 |
| RTX 5070 Laptop · 720p 关阴影 | 127,634 | 114.7 | 8.394 | 9.317 | 20.506 | 45.007 | 0 | 8.4% | 348.3 |
| RTX 5070 Laptop · 1080p 关阴影 | 127,655 | 115.0 | 8.405 | 9.360 | 20.147 | 60.756 | 0 | 11.3% | 350.5 |
| RTX 5070 Laptop · 1080p 开阴影 | 127,635 | 114.9 | 8.420 | 9.343 | 20.042 | 54.278 | 0 | 10.7% | 345.7 |

四档均通过预算。72 段共 492,028 帧。集显院落第一轮在第 56.219 秒出现一次 158.211 ms 的长帧，后两轮未复现。打开卷宗等动作另测 70,821 个帧间隔，其中 22 个超过 100 ms，18 个发生在开档或读档。图形接口未给出有效的 GPU 帧耗时，另列进程 3D 占用。详见[逐段表](docs/performance/854c01f/summary.csv)、[动作峰值](docs/performance/854c01f/transitions.csv)和[复算步骤](docs/performance/854c01f.md)。本机逐帧和计数器原始表保存在 `Unity/StationSub07/Builds/StationSub07-M6-854c01f-measurements.zip`。

## 6. 每次换机与交接

- **首次建好工程后**，若还未合入 `main`，另一台机先执行 `git fetch origin`，首次检出用 `git switch --track origin/unity/m1-handoff`。本地分支已存在时用 `git switch unity/m1-handoff`、`git pull --ff-only`。后续阶段换成实际分支名。
- **开始前**，检查分支、最新提交、编辑器版本和包锁。用团结 Cowork 打开工程子目录。若出现升级或重新序列化数千个资源的提示，先核对版本。移动资源连同原 `.meta` 一起处理。
- **收工前**，保存场景，检查 `git status --short`、`git diff --check` 与 `git diff --cached --stat`。将资源、对应元文件、规则测试和进度表一起提交，推到正在使用的分支。确认远端提交号后再切换机器。大体积源模型和录音引入前商定 Git LFS 或独立资产存储。
- **自动化**，现有 [Pages 工作流](.github/workflows/deploy-pages.yml) 对 `main` 执行 Web 测试、构建和网站部署。它不编译 Unity，默认也不构建选段。M0 手工验证独立包，M1 起用 EditMode 跑规则和导入校验，PlayMode 跑角色、碰撞、交互、读档和场景切换。配置有合法授权的构建机后再接入 Unity CI。
- **历史设计**，[STORY_BIBLE_V2.md](STORY_BIBLE_V2.md) 是早期四幕原案，[OPTIMIZATION_TASKS.md](OPTIMIZATION_TASKS.md) 记录 Web 优化。遇到冲突时核对固定提交、当前测试与[五幕调查说明](docs/INVESTIGATION.md)，把有意改变的规则单独记录。

| 接力记录 | 当前值 |
| --- | --- |
| 工程 | `unity/m1-handoff`，候选版代码 `854c01f`，完整提交号、构建 GUID、包名与 SHA-256 见[候选版报告](docs/performance/854c01f.md)。补录脚本与交接文档提交在构建之后，游戏及验收工具仍以 `854c01f` 为准 |
| 已验证 | 干净克隆 EditMode 42/42、PlayMode 40/40、164 个包内文件比对、3 次启动、9 次开场进程与 20 轮物证循环。两套各 15 局、19 个进程、3,191 步，全部 7 卡、9 段时间轴、13 段录音和 32 项证据。Web 941/941、类型、导出和三种构建通过。见[验收回执](docs/performance/854c01f/receipt.txt)与[对照表](docs/performance/854c01f/routes.csv) |
| 复测入口 | 第 1.3 节、[15 条手动与脚本路径](docs/windows/ROUTES.md)、[性能复测步骤](docs/performance/854c01f.md) |
| 关键修复 | 向下射线忽略自身、独立程序读档与面板恢复、限时与锁定、素材导出可重复、拾取瞬间计时舍入、纸页长文排版、失焦暂停和标题重复提交。自动存档错误会单独使回归失败 |
| 下一项 | 用另一台 Windows x64 电脑完成以下实测并追加报告。保留 Web 基线，等待目标机签收 |

**给下一位开发者**

> 先读根目录 PLAN.md、README.md 和本版性能报告，确认分支、提交、编辑器版本及包锁。保留 Web 五幕参照、项目内素材和已有案卷。下一项是第二台 Windows 电脑的复测与人工签收。若发现阻塞，先记下构建 GUID、存档阶段、具体动作和期望分支，再加失败用例、修复并复跑。按本节补充实测结果、尚未核验的项目和下一步。

**第二台电脑的交接步骤**

本机已备好 `Unity/StationSub07/Builds/Transfer-854c01f/`。整份复制即可，内有游戏包、复测包、两个校验文件、换机说明及[空白验收记录](docs/windows/SIGNOFF.txt)。如从别处重建，请按下面的步骤准备对应构建。

1. 复制完整的 ZIP 和同名 `.sha256`。在本分支仓库的 PowerShell 执行 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/verify-unity-package.ps1 -Archive <压缩包路径>`，将占位符替换成带引号的真实路径。也可用 `Get-FileHash -Algorithm SHA256` 与报告核对后解压。无需在该电脑安装游戏引擎。
2. 如需在无 Git、Node 或编辑器的电脑复测，可以只复制游戏 ZIP 和同版 `StationSub07-M6-854c01f-checks.zip`。按[工具包说明](docs/windows/CHECKS.txt)解压后运行 `Run.ps1`。它核对游戏 ZIP 的 SHA-256，在新的 `Review-时间戳` 目录解压，检查启动、广播和续玩并输出 `receipt.txt`。默认检查照片线。`-All -Watch -Stills` 另覆盖 15 条完整路线。工具包由 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/export-unity-checks.ps1 -Archive <游戏包路径>` 在与游戏构建对应的检出版本生成。
3. 双击解压目录里的程序。检查中文字体、当地的系统语音包、扬声器和耳机、真实窗口焦点、拖动翻面、转身、暂停和再次锁定鼠标。手工走第 2 节开局并关掉进程再续玩。按[路线表](docs/windows/ROUTES.md)核对各分支、两段生还转场、通话中途续玩及七张结局卡。
4. 记录 Windows 版本、屏幕刷新率、缩放、显卡、驱动、供电模式和复现动作。按第 5 节的相同设置复跑独立包，记录从输入到屏幕响应的实际手感。若有掉帧，附构建 GUID、路线、步骤、对应逐帧表和不含个人资料的截图。先保留该电脑已有的个人进度。
5. 仅在完成人工复走和异机签收后再决定主版本。公开发行前按[素材清单](docs/windows/ASSETS.md)核对发行权限和第三方声明。

## 7. 剧情回归与结局

用 EditMode 比较稳定 ID、计时容差、证据集合和可用选项。再用 PlayMode 检查实际位置与输入，最后在独立包从新档走完全程。操作路径和对应自动化分支见[Windows 回归表](docs/windows/ROUTES.md)。

### 7.1 不可丢失的条件

| 用例 | 动作与预期 | Web 对照 |
| --- | --- | --- |
| R01 开局 | 新档从 CR-01 开始。门缝纸条或周海死亡线索触发第二幕。翻面前不展示背文，档案不提前揭露身份 | [故事](tests/story_v2.test.ts)、[叙事](tests/narrative_craft.test.ts) |
| R02 电路 | 四路最多两路安全。三路持续满 5 秒触发过载，主廊保持原状，其余断开。提前降回两路清除计时。与第三幕 28 秒停电分别验证 | [恐怖导演](src/systems/horrorDirector.ts) |
| R03 解谜 | 宿舍 1114、档案柜 0419 或钥匙、山口 0919 或铜钥匙。王磊与赵师傅磁带慢速正放，旧值班带原速倒放。错误组合不授予解码证据 | [逆向路径测试](tests/adversarial_playthrough.test.ts) |
| R04 搜查 | 解码王磊或满足身份对质条件进入停电。选熄灯后实体灯和存档都要灭。第二次地下遇袭结束。测四处藏点、喘息、信任和管道引开 | [搜查与信任](tests/stealth_ai_and_trust.test.ts) |
| R05 北阁 | 区分检修拉环永久开锁与巡逻临时梯窗。同一轮巡逻限制重入，倒计时结束退回梯脚时保留物证。拔广播插头后检验铁网处对话 | [北阁](tests/loft_integration.test.ts) |
| R06 证词 | 照片与倒影不能同时当选项。未听过姓名不能用姓名追问。仅有倒影不显示领款结论。核对错误可重试，报警前可撤，接通后锁定 | [记录仪](tests/recorder.test.ts) |
| R07 地表 | 亭外接线再接听，挂断后用值班亭外线。另一局拿手机去松脊。通话中保存并重进。检查司机灯光、沟渠掩护和第二次被抓 | [第五幕](tests/act5_integration.test.ts) |
| R08 结案 | M1 旧格式升级、桌面 V2、损坏存档、未来版本、写盘失败、重复点击、跳过演出均不应误删有效进度或重复归档 | [全流程](tests/full_playthrough_contract.test.ts)、[归档](tests/archive_gallery.test.ts)、[交互](tests/ui_qol.test.ts) |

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
