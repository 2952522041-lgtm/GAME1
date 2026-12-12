# 七号封存站 · Windows 候选包素材记录

本清单按随包的 `BUILD.txt` 识别构建。开发者可从同一提交找到下列源文件。此清单记录实际取材、转换方式和需复核的范围。

| 项目 | 来源及进入 Windows 包的方式 | 使用范围与核查 |
| --- | --- | --- |
| 五幕剧本、证词、档案与规则 | 本仓库 `src/data/`、`src/systems/`，对照基线 `030d0d7`。经 `migration/sub07.reference.json` 生成 C# 静态表 | 延续原项目内容和稳定 ID。未新增外部剧本或演员录音 |
| 地下、地表、人物、监视画面、手套与物证 | `src/graphics/` 的本项目场景生成代码，`scripts/export-unity-world.mjs` 导出 Bunker、Yard、Reel、Grip、Exhibits。桌面代码补充门框、关节、灯光、玻璃、雨雾与着色 | 资源以项目内网格、骨骼枢轴、碰撞及纹理随构建使用。无额外下载的人物或模型包 |
| 墙地、桌面、票据和标签 | `src/graphics/textures.ts` 的程序绘制与项目文案。四组公共表面通过同一绘制函数离线生成 | 原 Web 项目中的 12 张外部 JPG 缺少完整的再分发凭据。本候选包使用生成的表面。Web 根目录贴图需另行核对后才能用于其他分发 |
| 字体 | 菜单、对白、卷宗经 `StationCanvas` 调用玩家系统字体。标牌和票据为导出机本地字体栅格化后的画面 | 不附带 Windows 字体文件。导出机缺字或字体版本不同可能影响标牌像素。更换出包机器时需检查中文与资源指纹 |
| 结局与梯子演出 | 本项目镜头轨道经 `scripts/export-unity-motion.mjs` 转为 `Motion.bytes`。运行时按人物枢轴、镜头和音效事件演出 | 7 个结局、2 个方向的梯子。没有嵌入外部视频 |
| 环境声、脚步、机器与音效 | `StationAudio.cs` 本地合成波形，分配环境、近场、脚步与空间音源 | 不依赖外部采样库。游戏中不使用麦克风 |
| 中文对白 | `native/opening-voice/OpeningVoice.cpp` 构建 `Sub07OpeningVoice.dll`，调用本机 Windows SpeechSynthesizer | 语音包与声音模型由玩家系统提供。游戏不附带系统语音包。演示视频另含本机合成语音，公开传播前还要核对所用声音的条款 |
| 引擎与运行库 | 团结引擎 1.11.3 Windows x64 Player、Mono、URP 14.2.0-t1、Input System 1.14.4-t1、UGUI 及依赖。具体版本见 `Packages/packages-lock.json` | 保留编辑器导出的运行库。构建脚本把本机锁定包带有的许可文本及第三方通知汇入 `NOTICES.txt`，其中也有开发依赖。引擎与 SDK 仍按各自条款使用 |
| 构建工具 | Vite、Three.js、@napi-rs/canvas、Node.js 参与内容导出。FFmpeg 用于开发机录制演示 | 这些构建工具的可执行程序和 npm 包未放入玩家压缩包中 |

项目仓库没有为全部原内容提供统一的对外许可文件。本次交接供项目内开发与验收。公开上架或允许第三方单独提取、改发资源前，项目方需按实际发行渠道复核原作权属、引擎及运行库、字体输出和合成语音使用范围。
