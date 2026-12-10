import * as THREE from 'three';
import type { HorrorState } from '../types';
import { SKIP_AFTER_SECONDS, type EndingFrame } from './endingChoreography';
import type { Act5EndingFrame } from './act5Choreography';

type BodycamFrame = EndingFrame | Act5EndingFrame;
export const BODYCAM_EXPOSURE = 1.02;

export function configureRealisticRenderer(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = BODYCAM_EXPOSURE;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  scene.background = new THREE.Color(0x070a0b);
  scene.fog = new THREE.FogExp2(0x0a0e10, 0.048);
}

/**
 * Cinema-grade 2004 low-light bodycam optical & physiological feedback pipeline.
 * Drives zero-GC low-light CMOS chroma grain, natural lens vignette, blackout strobe bleed,
 * adrenaline heartbeat edge pulse, injury hairline lens crack, and 4 tailored ending film treatments.
 */
export class BodycamOverlay {
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly grainTiles: HTMLCanvasElement[] = [];
  private readonly lensMask = document.createElement('canvas');
  private readonly breathMask = document.createElement('canvas');
  private breathFocus = 0;
  private lastFocusTime = 0;
  private readonly crackMask = document.createElement('canvas');
  private readonly defocus = document.createElement('canvas');
  private readonly created: boolean;
  private readonly source?: HTMLCanvasElement;
  private readonly resizeObserver: ResizeObserver;
  private width = 1;
  private height = 1;
  private grainFrame = 0;
  private lastGrainSwitch = 0;
  private crackDrawnFor = '';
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
    let seed = 20041114;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const size = 160;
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

  resize(): void {
    if (this.disposed) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(1, Math.floor((this.canvas.clientWidth || window.innerWidth) * dpr));
    const h = Math.max(1, Math.floor((this.canvas.clientHeight || window.innerHeight) * dpr));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.canvas.width = w;
    this.canvas.height = h;
    this.defocus.width = Math.max(1,Math.round(w/9));
    this.defocus.height = Math.max(1,Math.round(h/9));
    this.bakeLensMask(w, h);
    this.crackDrawnFor = '';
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
    const vig = g.createRadialGradient(cx, cy, Math.min(w, h) * 0.28, cx, cy, outerR);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(0.62, 'rgba(3,5,6,0.16)');
    vig.addColorStop(0.86, 'rgba(2,4,5,0.52)');
    vig.addColorStop(1, 'rgba(1,2,3,0.82)');
    g.fillStyle = vig;
    g.fillRect(0, 0, w, h);

    // Subtle scanline micro-grid (2004 bodycam CMOS readout)
    g.fillStyle = 'rgba(0, 0, 0, 0.09)';
    for (let y = 0; y < h; y += 3) {
      g.fillRect(0, y, w, 1);
    }

    // Subtle edge chromatic dark fringe
    g.strokeStyle = 'rgba(72, 118, 128, 0.08)';
    g.lineWidth = Math.max(2, w * 0.006);
    g.strokeRect(0, 0, w, h);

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

  private bakeCrackMask(w: number, h: number): void {
    const key = `${w}x${h}`;
    if (this.crackDrawnFor === key) return;
    this.crackDrawnFor = key;
    this.crackMask.width = w;
    this.crackMask.height = h;
    const g = this.crackMask.getContext('2d')!;
    g.clearRect(0, 0, w, h);

    // Hairline shattered glass impact on upper-right bodycam lens when injured by stalker
    const ox = w * 0.87;
    const oy = h * 0.16;
    const rays = [
      [-0.22, 0.14],
      [-0.14, 0.28],
      [-0.31, 0.02],
      [-0.08, 0.36],
      [0.11, 0.19],
      [-0.18, -0.11],
      [-0.04, -0.16],
    ];
    g.save();
    g.lineCap = 'round';
    for (const [dx, dy] of rays) {
      const mx = ox + dx * w * 0.48 + dy * w * 0.05;
      const my = oy + dy * h * 0.52 - dx * h * 0.04;
      const ex = ox + dx * w;
      const ey = oy + dy * h;
      g.strokeStyle = 'rgba(10, 4, 4, 0.65)';
      g.lineWidth = 2.4;
      g.beginPath();
      g.moveTo(ox, oy);
      g.lineTo(mx, my);
      g.lineTo(ex, ey);
      g.stroke();

      g.strokeStyle = 'rgba(235, 224, 215, 0.42)';
      g.lineWidth = 0.9;
      g.beginPath();
      g.moveTo(ox + 1, oy + 1);
      g.lineTo(mx + 1, my + 0.6);
      g.lineTo(ex + 0.8, ey + 0.8);
      g.stroke();
    }
    // Subtle dried blood smear near impact edge
    const bleed = g.createRadialGradient(ox, oy, 2, ox, oy, Math.min(w, h) * 0.26);
    bleed.addColorStop(0, 'rgba(116, 16, 14, 0.52)');
    bleed.addColorStop(0.5, 'rgba(92, 12, 10, 0.18)');
    bleed.addColorStop(1, 'rgba(92, 12, 10, 0)');
    g.fillStyle = bleed;
    g.fillRect(0, 0, w, h);
    g.restore();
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
    g.clearRect(0, 0, w, h);

    // 1. Base optical vignette + subtle CMOS scanlines
    g.drawImage(this.lensMask, 0, 0);
    if (frame) this.breathFocus = 0;
    else this.breathFocus = THREE.MathUtils.damp(this.breathFocus, holdingBreath ? 1 : 0, 7,
      Math.min(0.1, Math.max(0, nowSec - this.lastFocusTime)));
    this.lastFocusTime = nowSec;
    if (this.breathFocus > 0.01) {
      g.globalAlpha = this.breathFocus;
      g.drawImage(this.breathMask, 0, 0);
      g.globalAlpha = 1;
    }

    // 2. Low-light sensor grain (refreshes at ~24fps film cadence for authentic bodycam feel)
    if (nowSec - this.lastGrainSwitch > 0.042) {
      this.lastGrainSwitch = nowSec;
      this.grainFrame = (this.grainFrame + 1) % this.grainTiles.length;
    }
    const tile = this.grainTiles[this.grainFrame];
    if (tile) {
      const grainAlpha = Math.min(0.45, 0.11 + horror.dread * 0.0018 + horror.cmosGlitch * 0.22 + (horror.blackoutActive ? 0.08 : 0));
      g.save();
      g.globalAlpha = grainAlpha;
      const ox = -Math.floor(((nowSec * 37) % 1) * tile.width);
      const oy = -Math.floor(((nowSec * 29) % 1) * tile.height);
      for (let y = oy; y < h; y += tile.height) {
        for (let x = ox; x < w; x += tile.width) {
          g.drawImage(tile, x, y);
        }
      }
      g.restore();
    }

    // 3. Adrenaline heartbeat & dread periphery darkening
    const beat = Math.max(0, horror.heartbeatIntensity) * (1 - 0.48 * this.breathFocus);
    if (!frame && (beat > 0.08 || horror.injuries > 0)) {
      const pulse = Math.pow(Math.max(0, Math.sin(nowSec * (4.4 + beat * 4.2))), 4);
      const redAlpha = Math.min(0.55, beat * 0.22 * (0.4 + 0.6 * pulse) + (horror.injuries > 0 ? 0.16 + 0.1 * pulse : 0));
      const edge = g.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.3, w * 0.5, h * 0.5, Math.hypot(w, h) * 0.54);
      edge.addColorStop(0, 'rgba(0,0,0,0)');
      edge.addColorStop(0.68, `rgba(92, 12, 10, ${(redAlpha * 0.35).toFixed(3)})`);
      edge.addColorStop(1, `rgba(128, 16, 14, ${redAlpha.toFixed(3)})`);
      g.fillStyle = edge;
      g.fillRect(0, 0, w, h);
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
    const dropped=frame?.ending==='bad_killed_underground';
    if (horror.injuries > 0 || dropped) {
      this.bakeCrackMask(w, h);
      g.save();
      g.globalAlpha = dropped && frame.seconds<.70 ? .56 : horror.injuries >= 2 || dropped ? 1.0 : 0.85;
      g.drawImage(this.crackMask, 0, 0);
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
      const impact=frame.ending==='bad_killed_underground';
      const bloom=g.createRadialGradient(w*(impact?.86:.52),h*(impact?.16:.39),0,w*.5,h*.48,w*.73);
      bloom.addColorStop(0,'#e0e9e9');bloom.addColorStop(.54,'#cbd7d8');bloom.addColorStop(1,'#aebdbf');
      g.globalAlpha=frame.bloom;g.fillStyle=bloom;g.fillRect(0,0,w,h);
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
    this.disposed = true;
    this.resizeObserver.disconnect();
    if (this.created) this.canvas.remove();
  }
}
