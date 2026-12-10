import * as THREE from 'three';
import type { EndingType, ThreatState } from '../types';

export function configureRealisticRenderer(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  scene.background = new THREE.Color(0x101719);
  scene.fog = new THREE.FogExp2(0x151d1f, .034);
}

/** Call update after the scene render so signal tears can sample the current exposure. */
export class BodycamOverlay {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly noise: CanvasPattern;
  private readonly lens = document.createElement('canvas');
  private readonly created: boolean;
  private readonly source?: HTMLCanvasElement;
  private readonly resizeObserver: ResizeObserver;
  private lastFrame = -Infinity;
  private lastEnding: EndingType = 'none';
  private endingStart = 0;
  private disposed = false;

  constructor(host: HTMLElement = document.body, source?: HTMLCanvasElement) {
    this.created = !(host instanceof HTMLCanvasElement);
    this.canvas = host instanceof HTMLCanvasElement ? host : document.createElement('canvas');
    this.source = source ?? Array.from((this.created ? host : host.parentElement)?.querySelectorAll('canvas') ?? [])
      .find(c => c !== this.canvas);
    if (this.created) host.appendChild(this.canvas);
    this.canvas.classList.add('bodycam-overlay');
    Object.assign(this.canvas.style, {
      position: 'fixed', inset: '0', width: '100%', height: '100%', pointerEvents: 'none',
    });
    this.canvas.setAttribute('aria-hidden', 'true');
    this.ctx = this.canvas.getContext('2d')!;

    // Upload grain once. Panning the tile avoids allocating or reading a full
    // frame of pixels on the GPU each time the sensor noise changes.
    const grain = document.createElement('canvas');
    grain.width = 173;
    grain.height = 157;
    const g = grain.getContext('2d')!;
    const image = g.createImageData(grain.width, grain.height);
    for (let i = 0; i < image.data.length; i += 4) {
      const value = Math.random() < .50 ? 12 : 230;
      image.data[i] = image.data[i + 1] = image.data[i + 2] = value;
      image.data[i + 3] = Math.round(2 + Math.random() * 13);
    }
    g.putImageData(image, 0, 0);
    this.noise = this.ctx.createPattern(grain, 'repeat')!;
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.canvas);
    this.resize();
  }

  resize(): void {
    if (this.disposed) return;
    const cssWidth = this.canvas.clientWidth || window.innerWidth;
    const cssHeight = this.canvas.clientHeight || window.innerHeight;
    const scale = Math.min(1, 1050 / Math.max(cssWidth, cssHeight, 1));
    const w = Math.max(1, Math.round(cssWidth * scale));
    const h = Math.max(1, Math.round(cssHeight * scale));
    if (w === this.lens.width && h === this.lens.height && this.canvas.width === w && this.canvas.height === h) return;
    this.canvas.width = this.lens.width = w;
    this.canvas.height = this.lens.height = h;
    const g = this.lens.getContext('2d')!;
    // Paint in lens coordinates so corners fall off equally on a wide viewport.
    g.setTransform(w, 0, 0, h, 0, 0);
    const vignette = g.createRadialGradient(.50, .48, .18, .50, .48, .72);
    vignette.addColorStop(0, 'rgba(5,9,10,0)');
    vignette.addColorStop(.53, 'rgba(5,9,10,.035)');
    vignette.addColorStop(.82, 'rgba(5,9,10,.17)');
    vignette.addColorStop(1, 'rgba(3,6,7,.37)');
    g.fillStyle = vignette;
    g.fillRect(0, 0, 1, 1);
    const fringe = g.createLinearGradient(0, 0, 1, .025);
    fringe.addColorStop(0, 'rgba(88,154,179,.13)');
    fringe.addColorStop(.055, 'rgba(88,154,179,.022)');
    fringe.addColorStop(.16, 'transparent');
    fringe.addColorStop(.84, 'transparent');
    fringe.addColorStop(.945, 'rgba(145,70,57,.025)');
    fringe.addColorStop(1, 'rgba(145,70,57,.12)');
    g.fillStyle = fringe;
    g.fillRect(0, 0, 1, 1);
    this.lastFrame = -Infinity;
  }

  update(threat: Pick<ThreatState, 'cmosGlitch'>, ending: EndingType = 'none', timeSec = performance.now() / 1000): void {
    if (this.disposed) return;
    const changed = ending !== this.lastEnding;
    if (!changed && timeSec >= this.lastFrame && timeSec - this.lastFrame < 1 / 24) return;
    if (changed || timeSec < this.lastFrame) this.endingStart = timeSec;
    this.lastEnding = ending;
    this.lastFrame = timeSec;
    const age = Math.max(0, timeSec - this.endingStart);
    const stress = THREE.MathUtils.clamp(threat.cmosGlitch, 0, 1);
    let gain = stress;
    if (ending === 'true_zero_phase') gain = stress * Math.exp(-age * 1.6);
    if (ending === 'bad_protocol_zero') gain = Math.max(stress, .50 + .45 * (1 - Math.exp(-age)));
    if (ending === 'secret_echo_10') gain = Math.max(stress, .56 + .32 * Math.sin(age * 2.3) ** 2);
    const g = this.ctx, w = this.canvas.width, h = this.canvas.height;
    g.clearRect(0, 0, w, h);
    g.drawImage(this.lens, 0, 0);
    const dx = Math.floor(Math.random() * 173), dy = Math.floor(Math.random() * 157);
    g.save();
    g.globalAlpha = .52 + .38 * gain;
    g.translate(-dx, -dy);
    g.fillStyle = this.noise;
    g.fillRect(dx, dy, w, h);
    g.restore();

    if (gain < .012) return;
    const scanY = (timeSec * (.17 + gain * .21) % 1) * h;
    g.fillStyle = 'rgba(145,168,158,' + (.065 * gain) + ')';
    for (let i = 0; i < 8; i++) g.fillRect(0, (scanY + i * 2) % h, w, 1);
    if (Math.random() < gain * .68) {
      const count = 1 + Math.floor(Math.random() * 4 * gain);
      for (let i = 0; i < count; i++) {
        const band = Math.max(1, Math.round(h * (.002 + Math.random() * .022 * gain)));
        const y = Math.floor(Math.random() * (h - band));
        const shift = (.5 - Math.random()) * w * .048 * gain;
        const src = this.source;
        if (src && src.width && src.height) {
          g.globalAlpha = .34 + .46 * gain;
          g.drawImage(src, 0, y * src.height / h, src.width, band * src.height / h, shift, y, w, band);
          g.globalAlpha = 1;
        }
        g.fillStyle = 'rgba(47,71,66,' + (.12 + .19 * gain) + ')';
        g.fillRect(shift, y, w, band);
        g.fillStyle = 'rgba(146,183,184,' + (.14 * gain) + ')';
        g.fillRect(0, y + band, w, 1);
      }
    }
    if (ending === 'bad_protocol_zero') {
      g.fillStyle = 'rgba(3,5,5,' + (.26 * (1 - Math.exp(-age * .65))) + ')';
      g.fillRect(0, 0, w, h);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.resizeObserver.disconnect();
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    if (this.created) this.canvas.remove();
  }
}
