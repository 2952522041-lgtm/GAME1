/// <reference types="vite/client" />
import './styles.css';
import { GameApp } from './game/GameApp';

const root = document.getElementById('app')!;
const loading = document.createElement('div');
loading.className = 'boot-screen';
loading.setAttribute('role', 'status');
loading.textContent = 'CAM-04　/　正在接入七号站监控线路';
root.append(loading);

let app: GameApp | undefined;
// Let the recorder's power-on message paint before baking the procedural surfaces.
const bootFrame = requestAnimationFrame(() => {
  bootTimer = window.setTimeout(() => {
    try {
      app = new GameApp(root);
      loading.remove();
    } catch (error) {
      loading.textContent = '记录仪无法接入三维视野。请启用浏览器的 WebGL 2 硬件加速后重新载入。';
      console.error(error);
    }
  }, 0);
});
let bootTimer = 0;
function onPageHide(event: PageTransitionEvent) {
  if (!event.persisted) cleanup();
}
function cleanup() {
  window.removeEventListener('pagehide', onPageHide);
  cancelAnimationFrame(bootFrame); clearTimeout(bootTimer); app?.dispose(); app = undefined; loading.remove();
}
window.addEventListener('pagehide', onPageHide);
if (import.meta.hot) import.meta.hot.dispose(cleanup);
