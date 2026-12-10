# 七号封存站：夜班清场 / SUB-07: NIGHT CLEARANCE

一款运行在浏览器中的 3D 第一人称心理与刑侦生存恐怖游戏，基于 Three.js PBR 渲染与程序化 3D 空间音频打造，无需额外素材或后端服务。

## 在线试玩

👉 **[点击直接开始游玩（GitHub Pages）](https://2952522041-lgtm.github.io/GAME1/)**

> 建议使用桌面端 Chrome / Edge / Firefox 浏览器并佩戴耳机体验。

## 基础操作

| 按键 | 功能 |
| :--- | :--- |
| `W` `A` `S` `D` / 方向键 | 移动 |
| `Shift` | 疾跑 |
| `C` / `Ctrl` | 静音蹲伏 |
| 鼠标移动 / 左键拖拽 | 转动视角（支持指针锁定与拖拽） |
| `E` | 交互、检视实物、操作设备与对讲机 |
| `F` | 开关白光手电 |
| `U` | 开关 365nm 紫外检漏灯 |
| `Tab` | 打开 / 关闭现场卷宗与嫌疑档案 |
| `1` ~ `3` | 对讲机对话分支选择 |
| `Esc` | 暂停菜单 / 手动存档 |

## 本地运行与构建

需要安装 **Node.js 20.19+ 或 22+**。

```bash
git clone https://github.com/2952522041-lgtm/GAME1.git
cd GAME1
npm install
npm run dev
```

打开终端提示的本地地址（默认 `http://localhost:5173`）即可游玩。

### 其他常用命令

```bash
npm run build         # 类型检查并构建生产版到 dist/
npm run build:single  # 打包为单文件离线 HTML 到 dist-single/index.html
npm test              # 运行核心逻辑单元测试
```
