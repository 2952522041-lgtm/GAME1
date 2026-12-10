import { CCTV_CHANNELS, CCTV_HEIGHT as H, CCTV_WIDTH as W, stationClock, type CctvClip, type CctvIndex } from '../systems/cctv';
import type { GameState } from '../types';

export type CctvSource =
  | { mode: 'live'; channel: CctvIndex; pan: number }
  | { mode: 'archive'; clip: CctvClip; playhead: number };
export type MonitorState = Pick<GameState, 'elapsedSec' | 'horror' | 'bulkheadChoice'>;

const osdFont = 'bold 14px "Courier New", "Noto Sans Mono CJK SC", "Microsoft YaHei", monospace';

function osdText(g: CanvasRenderingContext2D, text: string, x: number, y: number): void {
  g.strokeText(text, x, y);
  g.fillText(text, x, y);
}

// Input is a linear RGBA8 render target. The gain curve lifts the unlit side rooms.
const phosphor = Uint8Array.from({ length: 256 }, (_, i) => 10 + 230 * (i / 255) ** .43);
export function writeCctvPhosphor(rgba: Uint8Array, out: Uint8ClampedArray, width: number, height: number): void {
  for (let y = 0, dst = 0; y < height; y++) {
    let src = (height - 1 - y) * width * 4;
    for (let x = 0; x < width; x++, src += 4, dst += 4) {
      const light = phosphor[(54 * rgba[src] + 183 * rgba[src + 1] + 19 * rgba[src + 2]) >> 8];
      out[dst] = light * .76;
      out[dst + 1] = light;
      out[dst + 2] = light * .82;
      out[dst + 3] = 255;
    }
  }
}

export class CctvScreen {
  readonly canvas = document.createElement('canvas');
  private readonly g: CanvasRenderingContext2D;
  private readonly field: CanvasRenderingContext2D;
  private readonly pixels: ImageData;
  private readonly snow: CanvasPattern;
  private readonly scanlines = document.createElement('canvas');
  private readonly vignette: CanvasGradient;

  constructor() {
    this.canvas.width = W; this.canvas.height = H;
    this.g = this.canvas.getContext('2d', { alpha: false })!;
    const frame = document.createElement('canvas');
    frame.width = W; frame.height = H;
    this.field = frame.getContext('2d', { alpha: false })!;
    this.pixels = this.field.createImageData(W, H);
    const tile = document.createElement('canvas');
    tile.width = 128; tile.height = 96;
    const ink = tile.getContext('2d')!;
    const grain = ink.createImageData(tile.width, tile.height);
    for (let i = 0; i < grain.data.length; i += 4) {
      const v = Math.random() * 255;
      grain.data[i] = v * .86; grain.data[i + 1] = v;
      grain.data[i + 2] = v * .90; grain.data[i + 3] = 255;
    }
    ink.putImageData(grain, 0, 0);
    this.snow = this.g.createPattern(tile, 'repeat')!;
    this.scanlines.width = W; this.scanlines.height = H;
    const stripe = this.scanlines.getContext('2d')!;
    stripe.strokeStyle = 'rgba(5,15,11,.24)';
    stripe.beginPath();
    for (let y = -3; y < H + 4; y += 3) {
      stripe.moveTo(0, y);
      stripe.quadraticCurveTo(W / 2, y + (y / H - .5) * 8, W, y);
    }
    stripe.stroke();
    this.vignette = this.g.createRadialGradient(W / 2, H / 2, H * .23, W / 2, H / 2, W * .63);
    this.vignette.addColorStop(0, 'transparent');
    this.vignette.addColorStop(.76, 'rgba(3,12,8,.15)');
    this.vignette.addColorStop(1, 'rgba(1,6,4,.83)');
  }

  private noise(opacity: number): void {
    const dx = Math.floor(Math.random() * 128), dy = Math.floor(Math.random() * 96);
    this.g.save();
    this.g.translate(-dx, -dy);
    this.g.globalAlpha = opacity;
    this.g.fillStyle = this.snow;
    this.g.fillRect(dx, dy, W, H);
    this.g.restore();
  }

  draw(rgba: Uint8Array | null, source: CctvSource, state: MonitorState): void {
    const g = this.g;
    const archive = source.mode === 'archive';
    const channel = CCTV_CHANNELS[archive ? source.clip.channel : source.channel];
    const time = archive ? source.playhead : state.elapsedSec;
    const glitch = Math.min(1, state.horror.cmosGlitch + (archive ? .16 : 0));
    g.fillStyle = '#101914'; g.fillRect(0, 0, W, H);
    if (rgba) {
      writeCctvPhosphor(rgba, this.pixels.data, W, H);
      this.field.putImageData(this.pixels, 0, 0);
      const dx = archive ? Math.round(Math.sin(time * 31) * 1.3) : 0;
      g.drawImage(this.field.canvas, dx, 0);
      if (glitch > .08) {
        const y = Math.floor((time * 117) % (H - 16));
        const slip = Math.ceil(glitch * 10);
        g.drawImage(this.field.canvas, 0, y, W, slip, dx + Math.sin(time * 41) * slip, y, W, slip);
      }
    }
    this.noise(rgba ? .024 + .065 * glitch : .81);
    g.fillStyle = 'rgba(213,232,218,.065)';
    g.fillRect(0, (time * 67) % (H + 8) - 8, W, rgba ? 3 : 8);
    g.drawImage(this.scanlines, 0, 0);
    g.fillStyle = this.vignette; g.fillRect(0, 0, W, H);
    g.save();
    g.font = osdFont;
    g.textBaseline = 'top'; g.shadowColor = '#0c1611'; g.shadowBlur = 3;
    g.strokeStyle = '#15231b'; g.lineWidth = 2; g.lineJoin = 'round';
    g.fillStyle = '#c2d4c5';
    osdText(g, channel.code + ' · ' + channel.title + (archive ? ' // ARCHIVE' : ' // LIVE'), 18, 15);
    g.textAlign = 'right';
    osdText(g, archive ? '回放 ▸' : Math.floor(time * 2) % 2 ? 'REC  ' : 'REC ●', W - 18, 15);
    if (!archive && state.bulkheadChoice !== 'SEAL_CHEN' && state.bulkheadChoice !== 'SEAL_BOTH')
      osdText(g, '北阁联机监看', W - 18, H - 30);
    g.textAlign = 'left';
    if (archive) {
      g.font = '14px "SimSun", "Noto Serif CJK SC", "Microsoft YaHei", serif';
      const lines = [''];
      for (const glyph of source.clip.caption) {
        const row = lines.length - 1;
        if (g.measureText(lines[row] + glyph).width > W - 46) lines.push(glyph);
        else lines[row] += glyph;
      }
      const top = H - 43 - lines.length * 18;
      g.fillStyle = 'rgba(9,18,12,.77)'; g.fillRect(12, top - 4, W - 24, lines.length * 18 + 7);
      g.fillStyle = '#d1dcce';
      lines.forEach((line, i) => g.fillText(line, 19, top + i * 18));
      g.font = osdFont;
    }
    const stamp = archive ? source.clip.stamp.slice(0, -2)
      + String(Number(source.clip.stamp.slice(-2)) + Math.floor(time)).padStart(2, '0') : stationClock(time);
    osdText(g, stamp, 18, H - 30);
    g.restore();
  }
}
