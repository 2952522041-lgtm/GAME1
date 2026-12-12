# M1 灰盒独立包实测

2026-12-12，分支 `unity/m1-handoff`，开场修复 `eabcd60`，构建 `c47bbb8`。本页只反映最初两个房间的发布包。扩展版使用单独的测量表。

- 团结 1.11.3（2022.3.62t20）、URP 14.2.0-t1、Windows x64、D3D11、Windows 11 26300。i7-14650HX、内存 15,986 MB、RTX 5070 Laptop、驱动 32.0.15.9597。电源高性能，Ultra，垂直同步关，帧率上限 120。
- 构建 GUID `5861bb1d82824e2298f2ab78faf0ec2b`。本机 `Unity/StationSub07/Builds/StationSub07-M1-c47bbb8-win64.zip` 共 38,072,065 字节，SHA-256 为 `E9027C17D89E9CCB3CD461B07CC2BCBA2AD2ACDCB374E1C9C237006860307EB5`。解压后逐项比对了 160 个文件。
- 使用解压目录 `Builds/M1-c47bbb8` 中的独立程序。隐藏窗口下系统未提供可用的交换链画面，测量模式明确把同一台游戏相机渲染至对应尺寸的 RenderTexture。每帧检查实际 URP 绘制。分别完成 46,330、46,298、46,378 次相机绘制，含预热。未测显示器呈现与输入到屏幕的延迟。CPU 帧时间包括限帧等待。FrameTimingManager 未返回有效 GPU 计时，表中用空值保留这一事实。
- 每档预热 30 秒，原地转身切换手电、沿主廊往返分别 3 × 60 秒。各轮主廊完成 4 个来回。下表每列取同档六轮中最大的统计量，超时帧数按档累加。[逐轮结果](c47bbb8/summary.csv)与[三次独立启动](c47bbb8/startup.csv)均可核对。

| 分辨率 / 手电阴影 | 采样帧 | CPU P50 ms | GPU ms | P50 / P95 / P99 ms | 最大 ms | >100 ms | 工作集峰值 MiB |
| --- | ---: | ---: | ---: | --- | ---: | ---: | ---: |
| 1280×720 关 | 42,784 | 8.338 | — | 8.374 / 9.076 / 10.299 | 18.739 | 0 | 223.6 |
| 1920×1080 关 | 42,735 | 8.339 | — | 8.386 / 9.159 / 10.310 | 17.714 | 0 | 227.2 |
| 1920×1080 开 | 42,809 | 8.337 | — | 8.369 / 9.060 / 10.113 | 21.383 | 0 | 232.8 |

进程内 Mono 的工作集读数恒为零，故在 Windows 进程外读取 PeakWorkingSet64。1080p 两档为原测量进程，720p 为同包附加跑一轮完整路线取得，只用来补内存列。工作集含系统库，不能直接推算显存。

三次启动的中位时间分别是可见标题 3.703 秒、可交互 3.752 秒、进房间 3.935 秒。每次均关闭旧进程，操作系统的文件缓存可能仍然热。首包 P95 在这台独显机器上符合计划中的 16.7 ms 目标，尚缺第二台机器与集显测量。

## 交互与存读

- 交接时的向下射线在距相机约 7 厘米处命中了玩家胶囊。将玩家置于 Ignore Raycast 层后，墙和门仍然碰撞。开场 9 项 EditMode 和 19 项 PlayMode 均通过。
- 配合、质问、沉默分别启动三次。第一进程拿派工单、翻面、选摘录，第二进程从未答复的广播恢复，播放本机合成话音并选对应分支，走入主廊拿纸条并走回桌边。第三进程核对第二幕、位置、背面、信任度 +5 / −8 / 0 与原摘录。9 次均正常退出。三组广播音频都有非零样本。
- 连开关卷宗、检视与暂停 20 次。相机 1、监听器 1、音源 0、纹理 71。托管内存起点 2,015,232 字节，第 5、10、20 次均为 2,076,672 字节，第 15 次为 2,080,768 字节。
- 录屏 `Unity/StationSub07/Recordings/M1-render.mp4`，1280×720、30 FPS、655 帧、无音轨。由独立包实际相机走自动路线，展示原地转向、开关灯和走廊往返。语音另由跨进程测试检查。

## 在仓库根目录复测

```powershell
$game = 'Unity/StationSub07/Builds/M1-c47bbb8/StationSub07.exe'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/test-unity-player.ps1 -Player $game -RequireVoice
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/test-unity-player.ps1 -Player $game -Mode Startup
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/test-unity-player.ps1 -Player $game -Mode Profile
```

原始记录在 `Unity/StationSub07/Logs` 下的 `player-Smoke-20261212-094214-370`、`player-Startup-20261212-094253-134` 与 `player-Profile-20261212-094305-967`。构建、原始日志和录屏不随 Git 分发。
