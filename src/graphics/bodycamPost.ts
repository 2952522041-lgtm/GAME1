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

const TAU = Math.PI * 2;
const CARRIER_HZ = 42.5;
const GRAIN_TILE = 128;
const ATLAS_SIZE = 4 * GRAIN_TILE;
const smoothstep = THREE.MathUtils.smoothstep;
const primaries = ['#f00', '#0f0', '#00f'] as const;

function surface(width = 1, height = 1): CanvasRenderingContext2D {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d')!;
}

function grainAtlas(): CanvasPattern {
  const atlas = surface(ATLAS_SIZE, ATLAS_SIZE);
  const pixels = atlas.createImageData(ATLAS_SIZE, ATLAS_SIZE);
  const data = pixels.data;
  // Sixteen independent readouts. Chroma is shared by a 2x2 sensor cell,
  // while each photosite has its own roughly triangular luma noise.
  for (let y = 0; y < ATLAS_SIZE; y += 2) {
    for (let x = 0; x < ATLAS_SIZE; x += 2) {
      const chroma = (Math.random() + Math.random() - 1) * 34;
      for (let row = 0; row < 2; row++) {
        let i = ((y + row) * ATLAS_SIZE + x) * 4;
        for (let col = 0; col < 2; col++, i += 4) {
          const luma = Math.random() + Math.random() - 1;
          const value = luma > 0 ? 152 + luma * 40 : 24;
          data[i] = value - 12 - chroma * .4;
          data[i + 1] = value + 10 + chroma * .65;
          data[i + 2] = value + 16 + chroma;
          data[i + 3] = 1 + Math.abs(luma) * (luma > 0 ? 24 : 13);
        }
      }
    }
  }
  atlas.putImageData(pixels, 0, 0);
  return atlas.createPattern(atlas.canvas, 'repeat')!;
}

function scanPattern(): CanvasPattern {
  const field = surface(1, 4);
  field.fillStyle = 'rgba(2,6,7,.85)';
  field.fillRect(0, 0, 1, 1);
  field.fillStyle = 'rgba(148,163,151,.20)';
  field.fillRect(0, 2, 1, 1);
  return field.createPattern(field.canvas, 'repeat')!;
}

// Fixed positions on the cover glass, in fractions of the visible aperture.
const dustSpots = [
  [.035, .094, 1.4], [.082, .046, .8], [.139, .026, 1.05], [.918, .039, 1.1],
  [.966, .12, 1.6], [.978, .184, .75], [.046, .863, 1.25], [.083, .966, 1.7],
  [.179, .977, .85], [.866, .963, .9], [.941, .931, 1.35], [.973, .842, .8],
] as const;

/** Call update after the scene render so signal tears can sample the current exposure. */
export class BodycamOverlay {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly noise = grainAtlas();
  private readonly scans = scanPattern();
  private readonly lens = surface(0, 0).canvas;
  private readonly rim = surface();
  private readonly dust = surface();
  private dustBounds = new Path2D();
  private readonly daylight: CanvasGradient;
  private readonly collapse: CanvasGradient;

  // One bounded copy of the rendered exposure feeds all of the optical passes.
  // Keeping it also lets the tape head hold a real frame when the echo locks.
  private readonly frame = surface();
  private readonly channels = surface();
  private readonly split = surface();
  private readonly tape = surface();
  private readonly created: boolean;
  private readonly source?: HTMLCanvasElement;
  private readonly resizeObserver: ResizeObserver;
  private readonly reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  private lastFrame = -Infinity;
  private lastEnding: EndingType = 'none';
  private endingStart = 0;
  private held = false;
  private meter = 0;
  private iris = 0;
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

    this.daylight = this.ctx.createRadialGradient(.55, .43, .025, .55, .43, .72);
    this.daylight.addColorStop(0, '#fff0ce');
    this.daylight.addColorStop(.38, 'rgba(220,234,233,.78)');
    this.daylight.addColorStop(.76, 'rgba(148,196,224,.39)');
    this.daylight.addColorStop(1, 'rgba(134,181,213,0)');
    this.collapse = this.ctx.createRadialGradient(0, 0, .12, 0, 0, .69);
    this.collapse.addColorStop(0, 'rgba(17,4,4,0)');
    this.collapse.addColorStop(.48, 'rgba(18,5,5,.16)');
    this.collapse.addColorStop(.82, 'rgba(10,3,4,.63)');
    this.collapse.addColorStop(1, 'rgba(6,2,3,.86)');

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
    g.setTransform(w, 0, 0, h, 0, 0);
    const vignette = g.createRadialGradient(.5, .485, .20, .5, .485, .72);
    vignette.addColorStop(0, 'rgba(5,9,10,0)');
    vignette.addColorStop(.50, 'rgba(5,9,10,.025)');
    vignette.addColorStop(.80, 'rgba(4,8,9,.135)');
    vignette.addColorStop(1, 'rgba(3,6,7,.33)');
    g.fillStyle = vignette;
    g.fillRect(0, 0, 1, 1);
    g.resetTransform();

    // These masks only need the resolution of the sampled optical image.
    const sampleScale = Math.min(1, 512 / Math.max(w, h));
    const sw = Math.max(1, Math.round(w * sampleScale));
    const sh = Math.max(1, Math.round(h * sampleScale));
    this.rim.canvas.width = this.dust.canvas.width = sw;
    this.rim.canvas.height = this.dust.canvas.height = sh;
    const rim = this.rim;
    rim.setTransform(sw, 0, 0, sh, 0, 0);
    for (let axis = 0; axis < 2; axis++) {
      const edge = rim.createLinearGradient(0, 0, 1 - axis, axis);
      edge.addColorStop(0, '#86b2ae');
      edge.addColorStop(.045, 'rgba(134,178,174,.35)');
      edge.addColorStop(.10, 'rgba(143,182,166,0)');
      edge.addColorStop(.90, 'rgba(143,182,166,0)');
      edge.addColorStop(.955, 'rgba(171,139,115,.35)');
      edge.addColorStop(1, '#ab8b73');
      rim.fillStyle = edge;
      rim.fillRect(0, 0, 1, 1);
    }
    this.dust.setTransform(sw / w, 0, 0, sh / h, 0, 0);
    this.dustBounds = new Path2D();
    for (const [u, v, size] of dustSpots) {
      const x = u * w, y = v * h, r = size * Math.max(.65, Math.min(w, h) / 440);
      // A dust shadow gains contrast against a bright doorway. The displaced
      // catchlight is dodged against the local scene exposure in drawFringe.
      g.fillStyle = 'rgba(26,22,17,.10)';
      g.beginPath();
      g.ellipse(x, y, r * .78, r * .50, -.4, 0, TAU);
      g.fill();
      const glint = this.dust.createRadialGradient(x - r * .3, y - r * .4, 0, x, y, r * 1.65);
      glint.addColorStop(0, 'rgba(244,230,194,.74)');
      glint.addColorStop(.38, 'rgba(224,217,184,.37)');
      glint.addColorStop(1, 'rgba(200,201,178,0)');
      this.dust.fillStyle = glint;
      this.dust.fillRect(x - 2 * r, y - 2 * r, 4 * r, 4 * r);
      this.dustBounds.rect((x - 2 * r) / w, (y - 2 * r) / h, 4 * r / w, 4 * r / h);
    }
  }

  private capture(source: HTMLCanvasElement, hold: boolean): void {
    const w = this.rim.canvas.width, h = this.rim.canvas.height;
    const f = this.frame, p = this.channels;
    if (p.canvas.width !== w || p.canvas.height !== h * 3) {
      f.canvas.width = this.split.canvas.width = p.canvas.width = w;
      f.canvas.height = this.split.canvas.height = h;
      p.canvas.height = h * 3;
    }
    f.globalCompositeOperation = 'copy';
    f.drawImage(source, 0, 0, w, h);
    if (hold) {
      const tape = this.tape;
      tape.canvas.width = w;
      tape.canvas.height = h;
      tape.drawImage(f.canvas, 0, 0);
      tape.globalCompositeOperation = 'saturation';
      tape.globalAlpha = .66;
      tape.fillStyle = '#888';
      tape.fillRect(0, 0, w, h);
      tape.globalCompositeOperation = 'source-atop';
      tape.globalAlpha = .065;
      tape.fillStyle = '#b6a584';
      tape.fillRect(0, 0, w, h);
      tape.globalAlpha = 1;
      tape.globalCompositeOperation = 'destination-in';
      tape.drawImage(f.canvas, 0, 0);
    }
    // Keep the three colour planes in one strip. Registration and tearing can
    // then use different offsets without any pixel reads or CSS filter changes.
    p.globalCompositeOperation = 'source-over';
    p.fillStyle = '#000';
    p.fillRect(0, 0, w, 3 * h);
    for (let channel = 0; channel < 3; channel++) {
      p.globalCompositeOperation = 'source-over';
      p.drawImage(f.canvas, 0, channel * h);
      p.globalCompositeOperation = 'multiply';
      p.fillStyle = primaries[channel];
      p.fillRect(0, channel * h, w, h);
    }
    this.held = hold;
  }

  private splitChannels(y: number, rows: number, radialScale: number, shear: number): void {
    const g = this.split, w = g.canvas.width, h = g.canvas.height;
    g.clearRect(0, y, w, rows);
    g.globalCompositeOperation = 'lighter';
    for (let channel = 0; channel < 3; channel++) {
      const scale = (2 - channel) * radialScale;
      const x = (1 - channel) * shear - w * scale / 2;
      g.drawImage(this.channels.canvas, 0, channel * h + y, w, rows,
        x, y - rows * scale / 2, w * (1 + scale), rows * (1 + scale));
    }
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(this.frame.canvas, 0, y, w, rows, 0, y, w, rows);
  }

  private drawFringe(w: number, h: number, incident: number, opacity: number): void {
    const g = this.split, sw = g.canvas.width, sh = g.canvas.height;
    this.splitChannels(0, sh, .0025, 0);
    g.save();
    g.setTransform(sw, 0, 0, sh, 0, 0);
    g.clip(this.dustBounds);
    g.globalCompositeOperation = 'color-dodge';
    g.globalAlpha = .48 + .45 * incident;
    g.drawImage(this.dust.canvas, 0, 0, 1, 1);
    g.restore();
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(this.rim.canvas, 0, 0, sw, sh);
    this.ctx.globalAlpha = .46 * opacity;
    this.ctx.drawImage(g.canvas, 0, 0, w, h);
  }

  private drawInterference(time: number, gain: number, hasFrame: boolean): void {
    const g = this.ctx, w = this.canvas.width, h = this.canvas.height;
    const src = this.frame.canvas;
    const travel = time * .23;
    const pulse = .5 + .5 * Math.sin(time * 3.7);
    for (let i = 0; i < 2; i++) {
      const band = Math.max(1, Math.round(h * (.004 + (.009 + i * .004) * gain)));
      const y = Math.floor(THREE.MathUtils.euclideanModulo(travel + i * .47, 1) * (h - band));
      const shift = Math.sin(time * 11 + i * 2.2) * Math.min(2.8, w * .003) * gain;
      g.globalAlpha = .52 * gain;
      if (hasFrame) {
        g.drawImage(src, 0, y * src.height / h, src.width, band * src.height / h, shift, y, w, band);
      } else {
        g.setTransform(1, 0, 0, 1, shift, 0);
        g.fillStyle = this.noise;
        g.fillRect(-shift, y, w, band);
        g.resetTransform();
      }
      g.globalAlpha = gain * (.032 + .029 * pulse);
      g.fillStyle = '#99b4a9';
      g.fillRect(0, y, w, band);
    }

    // A short field slip exposes alternate lines of the misregistered colour.
    const burst = gain * smoothstep(Math.sin(time * 8.1 + .8 * Math.sin(time * 2)), .82 - .18 * gain, 1);
    if (burst > 0) {
      const fieldHeight = hasFrame ? src.height : h;
      const band = Math.max(1, Math.round(fieldHeight * (.006 + .012 * gain)));
      const y = Math.floor((.50 + .43 * Math.sin(time * 2.4)) * (fieldHeight - band));
      const screenY = Math.floor(y * h / fieldHeight);
      const rows = Math.max(2, Math.round(band * h / fieldHeight));
      if (hasFrame) {
        this.splitChannels(y, band, 0, Math.min(2.4, src.width * .004) * gain);
        g.globalAlpha = burst * .70;
        g.drawImage(this.split.canvas, 0, y, src.width, band, 0, screenY, w, rows);
      } else {
        g.globalAlpha = .10 * burst;
        g.fillStyle = '#ac6767';
        g.fillRect(w * .07, screenY, w * .81, 1);
        g.fillStyle = '#73a5ac';
        g.fillRect(w * .09, screenY + 1, w * .81, 1);
      }
      g.globalAlpha = .24 * burst;
      g.fillStyle = this.scans;
      g.fillRect(0, screenY, w, rows);
    }
    g.globalAlpha = gain * (.012 + .036 * pulse);
    g.drawImage(this.rim.canvas, 0, 0, w, h);
  }

  private drawEcho(age: number, echo: number, archive: number, hasFrame: boolean): void {
    const g = this.ctx, w = this.canvas.width, h = this.canvas.height, src = this.frame.canvas;
    if (archive > 0) {
      if (hasFrame) {
        g.globalAlpha = archive;
        g.drawImage(this.tape.canvas, 0, 0, w, h);
      } else {
        g.globalAlpha = .065 * archive;
        g.fillStyle = '#b6a584';
        g.fillRect(0, 0, w, h);
      }
    }
    const wave = echo * (1 - archive);
    if (wave > 0) {
      // Rolling readout samples a different carrier phase on each row. Only
      // horizontal position oscillates at 42.5 Hz, with the station's 3:2 partial.
      const phase = TAU * CARRIER_HZ * age;
      const step = Math.max(1, Math.ceil(h / 32));
      g.globalAlpha = (hasFrame ? .57 : .33) * wave;
      g.fillStyle = this.noise;
      for (let y = 0; y < h; y += step) {
        const rows = Math.min(step, h - y);
        const p = phase + TAU * 2 * (y + rows * .5) / h;
        const shift = (Math.sin(p + Math.PI / 3) + .30 * Math.sin(1.5 * p + Math.PI / 3))
          * Math.min(2.2, w * .0028) * wave;
        if (hasFrame) {
          g.drawImage(src, 0, y * src.height / h, src.width, rows * src.height / h, shift, y, w, rows);
        } else {
          g.setTransform(1, 0, 0, 1, shift, 0);
          g.fillRect(-shift, y, w, rows);
        }
      }
      g.resetTransform();
    }
    if (archive > 0) {
      g.globalAlpha = .19 * archive;
      g.fillStyle = this.scans;
      g.fillRect(0, 0, w, h);
      g.globalAlpha = .13 * archive;
      const tracking = Math.floor(h * (.944 + .008 * Math.sin(TAU * age / 1.2)));
      g.fillRect(0, tracking, w, Math.max(2, h * .012));
    }
  }

  private drawContainment(progress: number, time: number): void {
    const g = this.ctx, w = this.canvas.width, h = this.canvas.height;
    g.globalAlpha = .27 * progress;
    g.fillStyle = '#410b09';
    g.fillRect(0, 0, w, h);
    g.globalAlpha = .48 * progress;
    g.fillStyle = this.scans;
    g.fillRect(0, 0, w, h);
    const lossY = THREE.MathUtils.euclideanModulo(time * .26, 1) * h;
    g.fillRect(0, lossY, w, Math.max(2, h * .055));
    const aperture = 1 - .83 * progress;
    g.setTransform(w, 0, 0, h * aperture, w * .5, h * .5);
    g.globalAlpha = .9 * progress;
    g.fillStyle = this.collapse;
    g.fillRect(-.5, -.5 / aperture, 1, 1 / aperture);
    g.resetTransform();
  }

  update(threat: Pick<ThreatState, 'cmosGlitch'>, ending: EndingType = 'none', timeSec = performance.now() / 1000): void {
    if (this.disposed) return;
    const restart = timeSec < this.lastFrame || !Number.isFinite(this.lastFrame);
    const dt = restart ? 0 : Math.min(timeSec - this.lastFrame, 1);
    if (restart || ending !== this.lastEnding) {
      this.endingStart = timeSec;
      this.held = false;
    }
    if (restart) this.meter = this.iris = 0;
    this.lastFrame = timeSec;
    this.lastEnding = ending;

    const age = timeSec - this.endingStart;
    const stress = THREE.MathUtils.clamp(threat.cmosGlitch, 0, 1);
    const daylight = ending === 'true_zero_phase' ? smoothstep(age, 0, 3.2) : 0;
    const containment = ending === 'bad_protocol_zero' ? smoothstep(age, 0, 2.8) : 0;
    const echo = ending === 'secret_echo_10' ? smoothstep(age, 0, .80) : 0;
    const archive = ending === 'secret_echo_10' ? smoothstep(age, 1.45, 2.48) : 0;
    const clear = ending === 'true_zero_phase' ? smoothstep(age, 0, 1.45) : 0;
    const gain = (1 - clear) * (1 - archive) * Math.max(smoothstep(stress, .15, 1), .76 * containment, .30 * echo);

    // The electronic meter catches a surge before the mechanical iris settles.
    const incident = stress * (1 - clear) + daylight - .60 * containment + .25 * echo;
    this.meter += (incident - this.meter) * (1 - Math.exp(-dt * 8));
    this.iris += (this.meter - this.iris) * (1 - Math.exp(-dt * (this.meter > this.iris ? 2.4 : 1.15)));
    const breath = this.meter - this.iris;
    const g = this.ctx, w = this.canvas.width, h = this.canvas.height;
    const source = this.source;
    const live = source && source !== this.canvas && source.width > 0 && source.height > 0;
    if (!this.held && live) this.capture(source, archive > 0);
    const hasFrame = this.held || !!live;
    const motion = this.reducedMotion?.matches ? .25 : 1;

    g.clearRect(0, 0, w, h);
    if (echo > 0) this.drawEcho(age, echo * motion, archive, hasFrame);
    if (hasFrame && archive < 1) this.drawFringe(w, h, THREE.MathUtils.clamp(this.meter, 0, 1), 1 - archive);
    if (gain > 0) this.drawInterference(timeSec, gain * motion, hasFrame);
    g.globalAlpha = 1 - daylight * .34;
    g.drawImage(this.lens, 0, 0);
    if (!hasFrame) {
      g.globalAlpha = .043;
      g.drawImage(this.rim.canvas, 0, 0, w, h);
      g.globalAlpha = .09 + .31 * Math.max(daylight, gain);
      g.drawImage(this.dust.canvas, 0, 0, w, h);
    }

    // The low four bits select a tile in the 4x4 atlas. Each tour starts at
    // a different photosite until the tape locks to a repeating pair of fields.
    const field = archive === 1 ? 37 + (Math.floor(age * 5) & 1) : Math.floor(timeSec * 60);
    const dx = ((field & 3) * GRAIN_TILE + (field >>> 4) * 17) & (ATLAS_SIZE - 1);
    const dy = (((field >>> 2) & 3) * GRAIN_TILE + (field >>> 4) * 31) & (ATLAS_SIZE - 1);
    g.setTransform(1, 0, 0, 1, -dx, -dy);
    g.globalAlpha = .52 + .34 * gain + .13 * archive - .30 * daylight;
    g.fillStyle = this.noise;
    g.fillRect(dx, dy, w, h);
    g.resetTransform();
    if (Math.abs(breath) > .001) {
      g.globalAlpha = Math.min(.032, Math.abs(breath) * .046);
      g.fillStyle = breath > 0 ? '#c6cec2' : '#091114';
      g.fillRect(0, 0, w, h);
    }
    if (daylight > 0) {
      g.globalAlpha = daylight * (.23 - .095 * daylight);
      g.setTransform(w, 0, 0, h, 0, 0);
      g.fillStyle = this.daylight;
      g.fillRect(0, 0, 1, 1);
      g.resetTransform();
    }
    if (containment > 0) this.drawContainment(containment, age);
    g.globalAlpha = 1;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.resizeObserver.disconnect();
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    for (const cache of [
      this.lens, this.rim.canvas, this.dust.canvas, this.frame.canvas,
      this.channels.canvas, this.split.canvas, this.tape.canvas,
    ]) {
      cache.width = 0;
      cache.height = 0;
    }
    if (this.created) this.canvas.remove();
  }
}
