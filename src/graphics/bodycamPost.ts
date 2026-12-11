import * as THREE from 'three';
import { EXPANSION_ROOM_BOUNDS } from '../data/expansionData';
import type { HorrorState } from '../types';
import { SKIP_AFTER_SECONDS, type EndingFrame } from './endingChoreography';
import type { Act5EndingFrame } from './act5Choreography';
import { seededRandom } from './textures';

type BodycamFrame = EndingFrame | Act5EndingFrame;
type RainField = THREE.LineSegments<THREE.BufferGeometry, THREE.ShaderMaterial>;
type LightWash = 'pulse' | 'bloom' | 'impact';
const sceneByCanvas = new WeakMap<HTMLCanvasElement, THREE.Scene>();
const grainSize = 320;
export const BODYCAM_EXPOSURE = 1.02;

export function configureRealisticRenderer(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
  if (renderer.domElement) sceneByCanvas.set(renderer.domElement, scene);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = BODYCAM_EXPOSURE;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  scene.background = new THREE.Color(0x070a0b);
  scene.fog = new THREE.FogExp2(0x0a0e10, 0.048);
}

// Each mark is the head of a short drainage track. Only the side seals carry
// tracks below the upper 16% of the glass. Leave gaps between clusters.
const rimMarks = [
  [.081,.18,.085], [.26,.057,.061], [.52,.029,.079], [.78,.061,.066],
  [.906,.12,.096], [.957,.29,.14], [.894,.55,.135], [.966,.76,.090],
  [.034,.39,.135], [.104,.60,.095], [.053,.79,.084],
];

function paintBead(g: CanvasRenderingContext2D, x: number, y: number, radius: number, lean: number, trickle: boolean) {
  g.save();
  g.translate(x, y);
  g.scale(radius, radius);
  if (trickle) {
    const trail = g.createLinearGradient(0, -3.1, 0, -.55);
    trail.addColorStop(0, 'rgba(190,210,213,0)');
    trail.addColorStop(.68, 'rgba(164,191,196,.23)');
    trail.addColorStop(1, 'rgba(66,89,96,.36)');
    g.fillStyle = trail;
    g.beginPath();
    g.moveTo(lean, -3.1);
    g.bezierCurveTo(lean-.16, -2.30, .18, -1.50, -.30, -.60);
    g.lineTo(.29, -.60);
    g.bezierCurveTo(.07, -1.52, lean+.14, -2.16, lean, -3.1);
    g.fill();
  }
  g.rotate(lean);
  g.scale(trickle ? .81 : .94 + .14 * Math.sin(lean * 4), 1);
  const lens = g.createRadialGradient(-.16, -.29, .09, 0, .08, 1.08);
  lens.addColorStop(0, 'rgba(169,195,200,.065)');
  lens.addColorStop(.55, 'rgba(149,178,184,.13)');
  lens.addColorStop(.80, 'rgba(17,29,35,.63)');
  lens.addColorStop(.92, 'rgba(18,31,38,.39)');
  lens.addColorStop(1, 'rgba(45,64,71,.08)');
  g.fillStyle = lens;
  g.beginPath();
  g.moveTo(-.09, -1);
  g.bezierCurveTo(.51, -1, .98, -.43, .98, .13);
  g.bezierCurveTo(1, .68, .56, 1.02, 0, 1);
  g.bezierCurveTo(-.61, 1, -1, .58, -.97, .09);
  g.bezierCurveTo(-.95, -.44, -.57, -.96, -.09, -1);
  g.fill();
  g.lineCap = 'round';
  g.beginPath();
  g.ellipse(.01, .02, .85, .89, 0, .27, 1.98);
  g.strokeStyle = 'rgba(13,24,29,.33)';
  g.lineWidth = .19;
  g.stroke();
  g.beginPath();
  g.ellipse(-.04, -.02, .78, .82, 0, 3.48, 4.92);
  g.strokeStyle = 'rgba(229,241,241,.90)';
  g.lineWidth = Math.max(.18, .95/radius);
  g.stroke();
  g.beginPath();
  g.ellipse(.03, .02, .72, .75, 0, .71, 1.68);
  g.strokeStyle = 'rgba(167,198,207,.49)';
  g.lineWidth = .17;
  g.stroke();
  g.beginPath();
  g.ellipse(-.49, -.66, .20, .115, -.44, 0, Math.PI*2);
  g.fillStyle = 'rgba(249,251,239,.92)';
  g.fill();
  g.restore();
}

function bakeRim(w: number, h: number) {
  const random = seededRandom(70914), scale = Math.min(w, h);
  return rimMarks.map(([u, v, run]) => {
    const radius = Math.max(2.5, (.008 + .005*random()) * scale), x = Math.round(u*w), y = Math.round(v*h);
    const mist = document.createElement('canvas');
    mist.width = Math.ceil(scale*.104) + 12;
    mist.height = Math.ceil(scale*.076) + 12;
    const ink = mist.getContext('2d')!;
    const count = 3 + Math.floor(random() * 5);
    for (let i = 0; i < count; i++) {
      const dx = (random() - .5) * scale * .072, dy = (random() - .5) * scale * .060;
      ink.globalAlpha = .65 + .32 * random();
      paintBead(ink, mist.width/2 + dx, mist.height/2 + dy,
        Math.max(1.35, scale * (.0024 + .0045*random())), (random() - .5) * .62, false);
    }
    const drop = document.createElement('canvas');
    drop.width = Math.ceil(radius*2.4)+2;
    drop.height = Math.ceil(radius*4.4)+2;
    const centerY = drop.height - radius - 1;
    paintBead(drop.getContext('2d')!, drop.width/2, centerY, radius, (random() - .5)*.54, true);
    return {
      mist, mistX: x - Math.floor(mist.width/2), mistY: y - Math.floor(mist.height/2),
      drop, x: x - Math.floor(drop.width/2), y: y - Math.round(centerY),
      travel: run*h, drift: (random() - .5)*w*.011, period: 5.4 + random()*5.6, phase: random(),
    };
  });
}

export class BodycamOverlay {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly grainTiles: HTMLCanvasElement[] = [];
  private readonly lensMask = document.createElement('canvas');
  private readonly breathMask = document.createElement('canvas');
  private readonly lightMask = document.createElement('canvas');
  private lightWash?: LightWash;
  private breathFocus = 0;
  private lastUpdateTime?: number;
  private readonly crackMask = document.createElement('canvas');
  private crackFacets?: Path2D;
  private beads: ReturnType<typeof bakeRim> = [];
  private wetness = 0;
  private wetSeconds = 0;
  private playerEye?: THREE.Object3D;
  private readonly eyePosition = new THREE.Vector3();
  private rainField?: RainField;
  private readonly roofs: { bounds: THREE.Box3; spray: number }[] = [];
  private readonly defocus = document.createElement('canvas');
  private readonly created: boolean;
  private readonly source?: HTMLCanvasElement;
  private readonly resizeObserver: ResizeObserver;
  private width = 0;
  private height = 0;
  private lastStaticKey = '';
  private maxBackingWidth = 1280;
  private lowCostMode = false;
  private disposed = false;

  constructor(host: HTMLElement = document.body, source?: HTMLCanvasElement) {
    this.created = !(host instanceof HTMLCanvasElement);
    this.canvas = host instanceof HTMLCanvasElement ? host : document.createElement('canvas');
    this.source = source;
    if (this.created) host.appendChild(this.canvas);
    this.canvas.classList.add('bodycam-overlay');
    Object.assign(this.canvas.style, {
      position: 'fixed',
      inset: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
      zIndex: '2',
    });
    this.canvas.setAttribute('aria-hidden', 'true');
    this.ctx = this.canvas.getContext('2d')!;

    this.buildGrainAtlas();
    this.resize();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.created ? host : this.canvas);
  }

  private buildGrainAtlas(): void {
    // 4 pre-baked tileable low-light CMOS noise tiles (blue-green shadow chroma speckle, zero per-frame allocation)
    const rand = seededRandom(20041114);
    const size = grainSize;
    for (let t = 0; t < 4; t++) {
      const tile = document.createElement('canvas');
      tile.width = size;
      tile.height = size;
      const g = tile.getContext('2d')!;
      const img = g.createImageData(size, size);
      const d = img.data;
      for (let i = 0; i < d.length; i += 4) {
        const luma = (rand() + rand() - 1) * 44;
        const chroma = (rand() - 0.5) * 20;
        d[i] = Math.max(0, Math.min(255, 118 + luma - chroma * 0.45));
        d[i + 1] = Math.max(0, Math.min(255, 124 + luma + chroma * 0.35));
        d[i + 2] = Math.max(0, Math.min(255, 128 + luma + chroma * 0.6));
        d[i + 3] = Math.floor(24 + Math.abs(luma) * 0.9);
      }
      g.putImageData(img, 0, 0);
      this.grainTiles.push(tile);
    }
  }

  setPerformanceMode(lowCost: boolean): void {
    if (this.lowCostMode === lowCost) return;
    this.lowCostMode = lowCost;
    this.maxBackingWidth = lowCost ? 854 : 1280;
    this.lastStaticKey = '';
    this.resize();
  }

  resize(): void {
    if (this.disposed) return;
    const cw = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const ch = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    const scale = Math.min(1, this.maxBackingWidth / cw);
    const w = Math.max(1, Math.floor(cw * scale));
    const h = Math.max(1, Math.floor(ch * scale));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.defocus.width = Math.max(1,Math.round(w/9));
    this.defocus.height = Math.max(1,Math.round(h/9));
    this.bakeLensMask(w, h);
    this.beads = bakeRim(w, h);
    this.crackFacets = undefined;
    this.lightWash = undefined;
    this.lastStaticKey = '';
  }

  private bakeLensMask(w: number, h: number): void {
    this.lensMask.width = w;
    this.lensMask.height = h;
    const g = this.lensMask.getContext('2d')!;
    g.clearRect(0, 0, w, h);

    // Natural bodycam optical corner vignetting
    const cx = w * 0.5;
    const cy = h * 0.5;
    const outerR = Math.hypot(cx, cy) * 1.04;
    g.save();
    g.translate(cx, cy);
    g.scale(cx, cy);
    const vig = g.createRadialGradient(0, -.025, .46, 0, 0, Math.SQRT2);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(.52, 'rgba(5,8,9,.09)');
    vig.addColorStop(.81, 'rgba(4,8,10,.29)');
    vig.addColorStop(1, 'rgba(2,5,7,.61)');
    g.fillStyle = vig;
    g.fillRect(-1, -1, 2, 2);
    g.restore();

    // Fixed sensor rows, faintest across the well-exposed centre of the lens.
    const rows = g.createLinearGradient(0, 0, w, 0);
    rows.addColorStop(0, 'rgba(4,10,12,.075)');
    rows.addColorStop(.5, 'rgba(4,10,12,.025)');
    rows.addColorStop(1, 'rgba(4,10,12,.069)');
    g.fillStyle = rows;
    const pitch = Math.max(2, Math.round(h / 300));
    for (let y = 0; y < h; y += pitch) g.fillRect(0, y, w, 1);

    this.breathMask.width = w;
    this.breathMask.height = h;
    const cold = this.breathMask.getContext('2d')!;
    const focus = cold.createRadialGradient(cx, cy, Math.min(w, h) * 0.22, cx, cy, outerR);
    focus.addColorStop(0, 'rgba(12,27,34,0)');
    focus.addColorStop(0.57, 'rgba(12,27,34,0.13)');
    focus.addColorStop(1, 'rgba(7,19,27,0.67)');
    cold.fillStyle = focus;
    cold.fillRect(0, 0, w, h);
  }

  // Pulse and exposure bloom vary in strength only. They never overlap, so
  // one bitmap can carry either wash without shading every pixel each frame.
  private getLightMask(wash: LightWash): HTMLCanvasElement {
    if (this.lightWash === wash) return this.lightMask;
    const w = this.width, h = this.height, mask = this.lightMask;
    mask.width = w; mask.height = h;
    const g = mask.getContext('2d')!;
    let gradient: CanvasGradient;
    if (wash === 'pulse') {
      gradient = g.createRadialGradient(w*.5,h*.5,Math.min(w,h)*.3,w*.5,h*.5,Math.hypot(w,h)*.54);
      gradient.addColorStop(0,'rgba(0,0,0,0)');
      gradient.addColorStop(.68,'rgba(92,12,10,.35)');
      gradient.addColorStop(1,'#80100e');
    } else {
      const impact = wash === 'impact';
      gradient = g.createRadialGradient(w*(impact ? .86 : .52),h*(impact ? .16 : .39),0,w*.5,h*.48,w*.73);
      gradient.addColorStop(0,'#e0e9e9'); gradient.addColorStop(.54,'#cbd7d8'); gradient.addColorStop(1,'#aebdbf');
    }
    g.fillStyle = gradient;
    g.fillRect(0,0,w,h);
    this.lightWash = wash;
    return mask;
  }

  private bakeCrackMask(w: number, h: number): void {
    if (this.crackFacets) return;
    const facets = new Path2D();
    this.crackFacets = facets;
    const left = Math.floor(w * .55);
    this.crackMask.width = w - left;
    this.crackMask.height = Math.ceil(h * .54);
    const g = this.crackMask.getContext('2d')!;
    g.translate(-left, 0);

    // Hairline shattered glass impact on upper-right bodycam lens when injured by stalker
    const ox = w * 0.87;
    const oy = h * 0.16;
    const fractures = [
      [[0,0],[-.034,.022],[-.089,.036],[-.136,.083],[-.213,.14]],
      [[-.089,.036],[-.119,.049],[-.153,.048]],
      [[0,0],[-.018,.062],[-.061,.147],[-.077,.216],[-.129,.28]],
      [[-.061,.147],[-.047,.192],[-.054,.231]],
      [[0,0],[-.072,-.009],[-.119,.006],[-.206,-.003],[-.308,.021]],
      [[0,0],[.023,.032],[.036,.072],[.108,.183]],
      [[0,0],[.006,-.041],[-.032,-.092],[-.049,-.16]],
      [[0,0],[-.047,-.031],[-.084,-.037],[-.16,-.105]],
    ];
    g.save();
    g.lineCap = g.lineJoin = 'round';
    const hairline = Math.min(w, h) / 760;
    for (const points of fractures) {
      const edge = new Path2D();
      const [startX,startY] = points[0], [tipX,tipY] = points[points.length-1];
      edge.moveTo(ox + startX*w, oy + startY*h);
      facets.moveTo(ox + startX*w, oy + startY*h);
      for (let i=1; i<points.length; i++) {
        const [dx,dy] = points[i];
        edge.lineTo(ox + dx*w, oy + dy*h);
        facets.lineTo(ox + dx*w, oy + dy*h);
      }
      // The bevel opens along the broken edge and closes again at the tip.
      for (let i=points.length-2; i>0; i--) {
        const lip = hairline * Math.sin(Math.PI*i/(points.length-1));
        facets.lineTo(ox + points[i][0]*w + 2*lip, oy + points[i][1]*h + 3*lip);
      }
      facets.closePath();
      g.strokeStyle = 'rgba(13, 17, 18, .48)';
      g.lineWidth = 1.55 * hairline;
      g.stroke(edge);
      const glint = g.createLinearGradient(ox + startX*w, oy + startY*h, ox + tipX*w, oy + tipY*h);
      glint.addColorStop(0, 'rgba(211,226,225,.44)');
      glint.addColorStop(.38, 'rgba(196,216,218,.12)');
      glint.addColorStop(.58, 'rgba(211,226,225,.33)');
      glint.addColorStop(1, 'rgba(211,226,225,0)');
      g.save();
      g.translate(.8 * hairline, .7 * hairline);
      g.strokeStyle = glint;
      g.lineWidth = .8 * hairline;
      g.stroke(edge);
      g.restore();
    }
    // Subtle dried blood smear near impact edge
    const bleed = g.createRadialGradient(ox, oy, 0, ox, oy, Math.min(w, h) * .21);
    bleed.addColorStop(0, 'rgba(99, 30, 20, .41)');
    bleed.addColorStop(0.5, 'rgba(85, 24, 18, .14)');
    bleed.addColorStop(1, 'rgba(92, 12, 10, 0)');
    g.fillStyle = bleed;
    g.fillRect(0, 0, w, h);
    g.restore();
  }

  private courtyardRain(): number {
    const scene = this.source && sceneByCanvas.get(this.source);
    if (!scene) return 0;
    // Free play supplies no ending frame. Read the walking camera even when a
    // security camera has just rendered another view of the same scene.
    this.playerEye ??= scene.getObjectByName('Player walking surface')
      ?.getObjectByProperty('isPerspectiveCamera', true);
    if (!this.playerEye) return 0;
    const { x, y, z } = this.playerEye.getWorldPosition(this.eyePosition);
    const yard = EXPANSION_ROOM_BOUNDS['SUR-08'];
    if (x < yard.minX || x >= yard.maxX || z < yard.minZ || z >= yard.maxZ || y < yard.minY || y >= yard.maxY) return 0;
    if (!this.rainField) {
      const field = scene.getObjectByName('Wind-driven courtyard rain') as RainField | undefined;
      if (!field?.parent) return 0;
      this.rainField = field;
      // These fixed roofs also shelter the player's camera on the yard side of
      // the gatehouse threshold. Measure them once in world coordinates.
      field.parent.traverse(object => {
        const awning = object.name === 'Dripping corrugated canopy';
        if (awning || object.name === 'Fuel shed roof' || object.name === 'Pitched corrugated roof' || object.name === 'Concrete adit lintel') {
          this.roofs.push({ bounds: new THREE.Box3().setFromObject(object), spray: awning ? .32 : 0 });
        }
      });
    }
    if (!this.rainField.visible || !this.rainField.parent?.visible) return 0;
    let exposure = 1;
    for (const { bounds, spray } of this.roofs) {
      if (y >= bounds.max.y) continue;
      const edge = Math.max(bounds.min.x-x, x-bounds.max.x, bounds.min.z-z, z-bounds.max.z);
      exposure = Math.min(exposure, THREE.MathUtils.lerp(spray, 1, THREE.MathUtils.smoothstep(edge, 0, .40)));
    }
    return exposure * this.rainField.material.uniforms.amount.value;
  }

  private drawRain(rain: number, dt: number): void {
    const target = Number.isFinite(rain) ? THREE.MathUtils.clamp(rain, 0, 1) : 0;
    if (target === 0 && this.wetness === 0) return;
    this.wetness = THREE.MathUtils.damp(this.wetness, target, target > this.wetness ? 7.2 : 3.4, dt);
    if (target === 0 && this.wetness < 1 / 255) {
      this.wetness = this.wetSeconds = 0;
      return;
    }
    this.wetSeconds += dt * target;
    const g = this.ctx;
    for (const bead of this.beads) {
      g.globalAlpha = this.wetness;
      g.drawImage(bead.mist, bead.mistX, bead.mistY);
      const phase = (this.wetSeconds / bead.period + bead.phase) % 1;
      const slide = THREE.MathUtils.smootherstep(phase, .20, .94);
      g.globalAlpha = this.wetness * Math.min(1, phase*11, (1-phase)*13);
      g.drawImage(bead.drop, bead.x + Math.round(slide*bead.drift), bead.y + Math.round(slide*bead.travel));
    }
    g.globalAlpha = 1;
  }

  update(
    horror: Pick<
      HorrorState,
      'cmosGlitch' | 'dread' | 'heartbeatIntensity' | 'blackoutActive' | 'injuries' | 'escapeAlarmActive' | 'pumpBlackoutSec'
    >,
    frame: BodycamFrame | null,
    nowSec: number,
    holdingBreath = false,
  ): void {
    if (this.disposed) return;
    const g = this.ctx;
    const w = this.width;
    const h = this.height;
    const elapsed = this.lastUpdateTime === undefined ? 1 / 60 : nowSec - this.lastUpdateTime;
    if (elapsed < 0 || frame?.ending === 'none') this.wetness = this.wetSeconds = 0;
    this.lastUpdateTime = nowSec;
    const dt = Math.max(0, elapsed);
    const dropped = frame?.ending === 'bad_killed_underground';
    const cracked = horror.injuries >= 1 || dropped;
    const rainTarget = frame ? frame.rain : this.courtyardRain();
    const field = Math.floor(Math.max(0, nowSec) * (this.lowCostMode ? 8 : 24));
    const grainAlpha = Math.min(0.45, 0.11 + horror.dread * 0.0018 + horror.cmosGlitch * 0.22 + (horror.blackoutActive ? 0.08 : 0));
    const beat = Math.max(0, horror.heartbeatIntensity) * (1 - 0.48 * this.breathFocus);
    const isCalmStatic =
      !frame &&
      !cracked &&
      rainTarget === 0 &&
      this.wetness === 0 &&
      !holdingBreath &&
      this.breathFocus <= 0.01 &&
      beat <= 0.08 &&
      !horror.blackoutActive &&
      !horror.escapeAlarmActive &&
      horror.cmosGlitch <= 0.01 &&
      (horror.pumpBlackoutSec ?? 0) <= 0;
    if (isCalmStatic) {
      const key = `${w}x${h}:${field}:${Math.round(grainAlpha * 255)}`;
      if (key === this.lastStaticKey) return;
      this.lastStaticKey = key;
    } else {
      this.lastStaticKey = '';
    }
    g.clearRect(0, 0, w, h);

    if (cracked) {
      this.bakeCrackMask(w, h);
      const source = this.source;
      if (source && source !== this.canvas && source.width > 0 && source.height > 0) {
        // Only the narrow fracture facets sample displaced scene pixels.
        const sw = source.width, sh = source.height, crop = this.crackMask;
        const x = w - crop.width;
        g.save();
        g.clip(this.crackFacets!);
        g.globalAlpha = .72;
        g.drawImage(source, sw * (x/w - .002), sh * .002, sw * crop.width/w, sh * crop.height/h,
          x, 0, crop.width, crop.height);
        g.restore();
      }
    }
    // 1. Base optical vignette + subtle CMOS scanlines
    g.drawImage(this.lensMask, 0, 0);
    this.drawRain(rainTarget, dt);
    if (frame) this.breathFocus = 0;
    else this.breathFocus = THREE.MathUtils.damp(this.breathFocus, holdingBreath ? 1 : 0, 7,
      Math.min(.1, dt));
    if (this.breathFocus > 0.01) {
      g.globalAlpha = this.breathFocus;
      g.drawImage(this.breathMask, 0, 0);
      g.globalAlpha = 1;
    }

    // 2. Hold one sensor field across display frames. Integer-aligned bitmap
    // copies also stay inexpensive when Canvas2D uses its software rasterizer.
    const tile = this.grainTiles[field % this.grainTiles.length];
    if (tile) {
      g.save();
      g.globalAlpha = grainAlpha;
      const ox = (field * 37) % grainSize, oy = (field * 29) % grainSize;
      for (let y = -oy; y < h; y += grainSize) {
        for (let x = -ox; x < w; x += grainSize) g.drawImage(tile, x, y);
      }
      g.restore();
    }

    // 3. Adrenaline heartbeat & dread periphery darkening
    if (!frame && (beat > 0.08 || horror.injuries > 0)) {
      const pulse = Math.pow(Math.max(0, Math.sin(nowSec * (4.4 + beat * 4.2))), 4);
      const redAlpha = Math.min(0.55, beat * 0.22 * (0.4 + 0.6 * pulse) + (horror.injuries > 0 ? 0.16 + 0.1 * pulse : 0));
      g.globalAlpha = redAlpha;
      g.drawImage(this.getLightMask('pulse'), 0, 0);
      g.globalAlpha = 1;
    }

    // 4. Blackout & Escape Alarm emergency strobe perimeter tint
    if (!frame && (horror.blackoutActive || horror.escapeAlarmActive)) {
      const freq = horror.escapeAlarmActive ? 5.2 : 3.1;
      const strobe = Math.pow(Math.max(0, Math.sin(nowSec * freq)), horror.escapeAlarmActive ? 3 : 6);
      if (strobe > 0.04) {
        const alpha = horror.escapeAlarmActive ? strobe * 0.24 : strobe * 0.13;
        g.fillStyle = `rgba(176, 20, 16, ${alpha.toFixed(3)})`;
        g.fillRect(0, 0, w, h);
      }
    }

    // 4b. Pump room bulb-pop blackout pitch-dark flash
    if (!frame && (horror.pumpBlackoutSec ?? 0) > 0) {
      const rem = horror.pumpBlackoutSec ?? 0;
      const popFlash = rem > 2.45 ? 0.55 : 0;
      if (popFlash > 0) {
        g.fillStyle = `rgba(220, 232, 240, ${popFlash.toFixed(3)})`;
        g.fillRect(0, 0, w, h);
      } else {
        g.fillStyle = `rgba(2, 4, 5, ${(Math.min(0.76, rem * 0.35)).toFixed(3)})`;
        g.fillRect(0, 0, w, h);
      }
    }

    // 5. Hairline cracked bodycam glass when injured
    if (cracked) {
      g.save();
      g.globalAlpha = dropped && frame.seconds<.70 ? .56 : horror.injuries >= 2 || dropped ? 1.0 : 0.85;
      g.drawImage(this.crackMask, w - this.crackMask.width, 0);
      g.restore();
    }

    // 6. Subtle CMOS interference bands when cmosGlitch > 0.14
    const glitch = Math.min(1, Math.max(0, frame ? frame.tear : horror.cmosGlitch));
    if (glitch > 0.14) {
      const bands = Math.ceil(glitch * 5);
      for (let i = 0; i < bands; i++) {
        const phase = Math.sin(nowSec * (13 + i * 7.3) + i * 4.1);
        if (Math.abs(phase) < 0.62) continue;
        const y = Math.floor(((phase * 0.5 + 0.5) * h) % h);
        const bh = Math.max(2, Math.floor((3 + glitch * 16) * (0.4 + 0.6 * Math.abs(Math.cos(nowSec * 19 + i)))));
        const shift = Math.floor(Math.sin(nowSec * 41 + i * 2.7) * (8 + glitch * 26));
        if (this.source && this.source.width > 0 && this.source.height > 0) {
          g.save();
          g.globalAlpha = Math.min(0.65, 0.22 + glitch * 0.45);
          g.drawImage(this.source, 0, (y / h) * this.source.height, this.source.width, Math.max(1, (bh / h) * this.source.height), shift, y, w, bh);
          g.restore();
        }
        g.fillStyle = i % 2 === 0 ? `rgba(130, 220, 190, ${(glitch * 0.14).toFixed(3)})` : `rgba(210, 74, 58, ${(glitch * 0.16).toFixed(3)})`;
        g.fillRect(0, y, w, Math.max(1, Math.floor(bh * 0.35)));
      }
    }

    if (frame) this.drawEnding(frame);
  }

  private drawEnding(frame:BodycamFrame): void {
    const g=this.ctx,w=this.width,h=this.height,t=frame.seconds;
    const blurAmount = 'blur' in frame ? frame.blur : frame.hypoxia;
    g.save();
    if(blurAmount>0) {
      const blur=this.defocus,small=blur.getContext('2d')!;
      if(this.source) {
        small.drawImage(this.source,0,0,blur.width,blur.height);
        g.globalAlpha=.83*blurAmount;g.drawImage(blur,-3,-3,w+6,h+6);
        g.globalAlpha=1;
      }
    }
    if ('hypoxia' in frame && frame.hypoxia>0) {
      const tunnel=g.createRadialGradient(w*.50,h*.54,h*.045,w*.50,h*.54,Math.hypot(w,h)*.52);
      tunnel.addColorStop(0,'rgba(137,147,146,0)');
      tunnel.addColorStop(.35,'rgba(106,121,118,.19)');tunnel.addColorStop(1,'rgba(35,43,43,.92)');
      g.globalAlpha=frame.hypoxia;g.fillStyle=tunnel;g.fillRect(0,0,w,h);
    }
    if(frame.bloom>0) {
      g.globalAlpha=frame.bloom;
      g.drawImage(this.getLightMask(frame.ending === 'bad_killed_underground' ? 'impact' : 'bloom'), 0, 0);
    }
    g.globalAlpha=1;
    const rec=frame.powerDown<.89 && (frame.powerDown===0 || Math.sin(t*46)+Math.sin(t*73)>.08);
    const em=Math.max(12,Math.round(h*.020));
    g.font='500 '+em+'px monospace';g.textBaseline='top';
    if(rec && frame.cut===0) {
      g.fillStyle='#ad3f37';g.fillRect(w*.034,h*.047,em*.52,em*.52);
      g.fillStyle='rgba(217,224,217,.79)';g.fillText('REC   CAM-04',w*.034+em,h*.044);
    }
    if(frame.powerDown>0) {
      const shut=THREE.MathUtils.smoothstep(frame.powerDown,.87,1);
      const aperture=h*(1-shut)**2,edge=(h-aperture)/2;
      g.fillStyle='#07090a';g.fillRect(0,0,w,edge);g.fillRect(0,h-edge,w,edge);
      if(shut>0 && shut<1) {
        g.globalAlpha=Math.sin(shut*Math.PI)*.83;
        g.fillStyle='#c7d5d1';g.fillRect(w*.07*shut,h/2-1,w*(1-.14*shut),2);
      }
    }
    if(frame.cut>0) {
      g.globalAlpha=frame.cut;g.fillStyle='#030505';g.fillRect(0,0,w,h);
    }
    if(t>=SKIP_AFTER_SECONDS && frame.powerDown<.78 && frame.cut===0 && frame.bloom<.74) {
      g.globalAlpha=.64;g.font=em*.80+'px sans-serif';g.textAlign='right';
      g.fillStyle='#d2dad6';g.fillText('空格 / 点击跳过',w*.965,h*.935);
    }
    g.restore();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.resizeObserver.disconnect();
    this.ctx.clearRect(0, 0, this.width, this.height);
    this.grainTiles.length = 0;
    this.beads.length = 0;
    this.crackFacets = undefined;
    this.rainField = undefined;
    this.playerEye = undefined;
    this.roofs.length = 0;
    for (const mask of [this.lensMask, this.breathMask, this.lightMask, this.crackMask, this.defocus]) mask.width = mask.height = 1;
    if (this.created) this.canvas.remove();
  }
}
