import './styles.css';
import { GameApp } from './game/GameApp';

const root = document.getElementById('app') ?? document.body;

interface BootFailureView {
  reason: string;
  hint: string;
}

/** Probe the WebGL context before touching three.js, so the failure gets a plain-language page. */
function webglFailureReason(): string | null {
  try {
    const probe = document.createElement('canvas');
    // The probe context is disposable: release it so retries never pile up GPU contexts.
    const release = (gl: WebGLRenderingContext | WebGL2RenderingContext) =>
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    // R5a: the renderer requires WebGL 2 — a WebGL 1 fallback must not pass the boot probe.
    const gl2 = probe.getContext('webgl2');
    if (gl2) { release(gl2); return null; }
    const gl1 = probe.getContext('webgl');
    if (gl1) { release(gl1); return '浏览器仅支持 WebGL 1，本游戏需要 WebGL 2 渲染上下文。'; }
    return '浏览器未能创建 WebGL 渲染上下文。';
  } catch (error) {
    return `WebGL 探测抛出异常：${error instanceof Error ? error.message : String(error)}`;
  }
}

function showBootFailure(view: BootFailureView): void {
  // Retrying reloads the page; a repeated failure must never stack a second panel.
  document.querySelector('.boot-error')?.remove();
  const screen = document.createElement('div');
  screen.className = 'boot-error';
  const card = document.createElement('div');
  card.className = 'boot-error-card';
  card.setAttribute('role', 'alert');
  card.setAttribute('aria-live', 'assertive');
  const title = document.createElement('h1');
  title.textContent = '七号封存站 · 无法启动';
  const reason = document.createElement('p');
  reason.className = 'boot-error-reason';
  reason.textContent = view.reason;
  const hint = document.createElement('p');
  hint.className = 'boot-error-hint';
  hint.textContent = view.hint;
  const retry = document.createElement('button');
  retry.className = 'btn btn-primary';
  retry.type = 'button';
  retry.textContent = '重试';
  retry.addEventListener('click', () => window.location.reload());
  card.append(title, reason, hint, retry);
  screen.append(card);
  root.append(screen);
}

const WEBGL_HINT =
  '本游戏需要 WebGL 2。请检查浏览器或系统的图形加速是否被停用：Chrome 可在地址栏打开 chrome://gpu 查看渲染状态，'
  + '在设置里启用「使用硬件加速（如可用）」并重启浏览器，或改用支持 WebGL 2 的浏览器（必要时更新显卡驱动）后，再点「重试」。';
const OTHER_HINT = '以上诊断信息可用于反馈问题。也可以按「重试」重新加载。';

/** Keep the full diagnostic for every failure; graphics failures also get the recovery hint. */
function bootFailure(prefix: string, error: unknown): BootFailureView {
  const detail = error instanceof Error ? (error.stack || error.message) : String(error);
  return { reason: `${prefix}：${detail}`, hint: /webgl/i.test(detail) ? WEBGL_HINT : OTHER_HINT };
}

let app: GameApp | null = null;
const glFailure = webglFailureReason();
if (glFailure) {
  showBootFailure({ reason: glFailure, hint: WEBGL_HINT });
} else {
  try {
    app = new GameApp(root);
    const begin = () => {
      try {
        app!.completeStartup();
      } catch (error) {
        app?.dispose();
        app = null;
        showBootFailure(bootFailure('场景初始化异常', error));
      }
    };
    // Let the browser present the title once before the synchronous underground build.
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const host = window as unknown as Record<string, unknown>;
        const perf = (host.__SUB07_PERF__ ?? {}) as Record<string, unknown>;
        const marks = (perf.marks ?? {}) as Record<string, number>;
        marks.titlePainted = performance.now();
        perf.marks = marks;
        host.__SUB07_PERF__ = perf;
        begin();
      }));
    } else {
      begin();
    }
  } catch (error) {
    app?.dispose();
    app = null;
    showBootFailure(bootFailure('初始化异常', error));
  }
}

window.addEventListener('beforeunload', () => {
  app?.dispose();
});
