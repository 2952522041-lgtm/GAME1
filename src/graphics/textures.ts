import * as THREE from 'three';
import { TIFFLoader } from 'three/addons/loaders/TIFFLoader.js';
import type { DocumentSpec, TapeSpec } from '../types';
import concreteWallAlbedo from '../assets/textures/concrete_wall_albedo.jpg';
import concreteWallNormal from '../assets/textures/concrete_wall_normal.jpg';
import concreteWallRough from '../assets/textures/concrete_wall_rough.jpg';
import concreteFloorAlbedo from '../assets/textures/concrete_floor_albedo.jpg';
import concreteFloorNormal from '../assets/textures/concrete_floor_normal.jpg';
import concreteFloorRough from '../assets/textures/concrete_floor_rough.jpg';
import tileAlbedo from '../assets/textures/industrial_tile_albedo.jpg';
import tileNormal from '../assets/textures/industrial_tile_normal.jpg';
import tileRough from '../assets/textures/industrial_tile_rough.jpg';
import woodAlbedo from '../assets/textures/wood_desk_albedo.jpg';
import woodNormal from '../assets/textures/wood_desk_normal.jpg';
import woodRough from '../assets/textures/wood_desk_rough.jpg';

type Ink = CanvasRenderingContext2D;
type Surface = 'concrete' | 'floor' | 'tile' | 'steel' | 'foam' | 'grate' | 'wood' | 'alloy' | 'fiber' | 'glass';
type Random = () => number;
export type EvidencePrintOptions = {
  kind?: DocumentSpec['kind'] | 'badge' | 'metal_plate' | 'strip_chart' | 'blueprint';
  side?: 'front' | 'back';
  id?: string;
  title?: string;
  subtitle?: string;
};
const sans = '"Arial Narrow", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif';
const mono = '"Courier New", "Noto Sans Mono CJK SC", monospace';
const TAU = Math.PI * 2;

export function seededRandom(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let n = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    n ^= n + Math.imul(n ^ (n >>> 7), 61 | n);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(s: string) {
  let h = 2166136261;
  for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

function sheet(w: number, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c.getContext('2d')!;
}

function texture(g: Ink, color: boolean, tiled = false) {
  const t = new THREE.CanvasTexture(g.canvas);
  t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = 4;
  if (tiled) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// Each consumer owns its texture handles. Clones share the immutable Three Source
// and GPU storage, so disposing an inspection scene cannot evict an active world map.
const masters = new Map<string, THREE.CanvasTexture>();
let cachedPixels = 0;
function cached(key: string, paint: () => Ink) {
  let master = masters.get(key);
  if (master) {
    masters.delete(key);
  } else {
    master = texture(paint(), true);
    cachedPixels += master.image.width * master.image.height;
  }
  masters.set(key, master);
  // A pixel budget accounts for the difference between narrow signs and full sheets.
  while (cachedPixels > 24 * 1024 * 1024 || masters.size > 64) {
    const [oldKey, old] = masters.entries().next().value!;
    cachedPixels -= old.image.width * old.image.height;
    masters.delete(oldKey);
    old.dispose();
  }
  return master.clone();
}

function stroke(g: Ink, points: number[][], style: string, width = 1) {
  g.strokeStyle = style;
  g.lineWidth = width;
  g.beginPath();
  for (let i = 0; i < points.length; i++) {
    if (i) g.lineTo(points[i][0], points[i][1]);
    else g.moveTo(points[i][0], points[i][1]);
  }
  g.stroke();
}

function ellipse(g: Ink, x: number, y: number, rx: number, ry: number, color: string, rot = 0) {
  g.fillStyle = color;
  g.beginPath();
  g.ellipse(x, y, rx, ry, rot, 0, TAU);
  g.fill();
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
function ramp(a: number, b: number, x: number) {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

// Periodic noise, with independent pitches along and across the material grain.
function noise(w: number, h: number, nx: number, ny: number, random: Random) {
  const grid = Float32Array.from({ length: nx * ny }, () => random() * 2 - 1);
  function axis(length: number, cells: number, stride: number) {
    const lo = new Int32Array(length), hi = new Int32Array(length), f = new Float32Array(length);
    for (let i = 0; i < length; i++) {
      const t = i * cells / length, k = Math.floor(t), s = t - k;
      lo[i] = k * stride;
      hi[i] = ((k + 1) % cells) * stride;
      f[i] = s * s * (3 - 2 * s);
    }
    return { lo, hi, f };
  }
  const u = axis(w, nx, 1), v = axis(h, ny, nx);
  return (x: number, y: number) => {
    const a = v.lo[y], b = v.hi[y], l = u.lo[x], r = u.hi[x];
    return mix(mix(grid[a+l], grid[a+r], u.f[x]), mix(grid[b+l], grid[b+r], u.f[x]), v.f[y]);
  };
}

type Texel = { r: number; g: number; b: number; height: number; rough: number; metal: number; alpha: number };
type Sampler = (x: number, y: number, p: Texel) => void;

// A one-channel coverage mask retains antialiased sub-texel fissures. Wrap the
// vector paths before rasterizing so a fracture continues across adjacent bays.
function lineMask(n: number, random: Random, fracture: boolean) {
  const g = sheet(n);
  g.lineJoin = g.lineCap = 'round';
  function mark(points: number[][], width: number, opacity: number) {
    const path = new Path2D();
    points.forEach(([x, y], i) => i ? path.lineTo(x, y) : path.moveTo(x, y));
    g.lineWidth = width;
    g.strokeStyle = 'rgba(255,255,255,' + opacity + ')';
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    const left = Math.floor((Math.min(...xs) - width) / n), right = Math.floor((Math.max(...xs) + width) / n);
    const top = Math.floor((Math.min(...ys) - width) / n), bottom = Math.floor((Math.max(...ys) + width) / n);
    for (let j = top; j <= bottom; j++) for (let i = left; i <= right; i++) {
      g.setTransform(1, 0, 0, 1, -i*n, -j*n);
      g.stroke(path);
    }
  }
  function fissure(x: number, y: number, angle: number, steps: number, width: number, branch: boolean) {
    let heading = angle;
    const points = [[x, y]];
    for (let i = 1; i <= steps; i++) {
      heading = mix(heading, angle, .23) + (random() - .5) * 1.17;
      const step = 2 + random() * 7;
      x += Math.cos(heading) * step;
      y += Math.sin(heading) * step;
      points.push([x, y]);
      if (branch && (i === Math.floor(steps * .39) || i === Math.floor(steps * .74))) {
        fissure(x, y, heading + (random() < .5 ? -.8 : .9), Math.ceil(steps * .32), width * .64, false);
      }
    }
    const split = Math.floor(steps * .64);
    mark(points.slice(0, split + 1), width, 1);
    mark(points.slice(split), width * .59, .83);
  }
  if (fracture) {
    for (let i = 0; i < 9; i++) fissure(random()*n, random()*n, random()*TAU, 20 + Math.floor(random()*41), 1 + random()*.95, true);
  } else {
    for (let i = 0; i < 530; i++) {
      const x = random()*n, y = random()*n, length = 3 + random()**3 * 100;
      const drift = (random() - .5) * length * (i % 13 === 0 ? .92 : .043);
      mark([[x,y], [x+length*.45,y+drift*.41+.2], [x+length,y+drift]], .3 + random()*.78, .2 + random()*.7);
    }
  }
  return g.getImageData(0, 0, n, n).data;
}

function joint(t: number, pitch: number) {
  return Math.abs(t - Math.round(t / pitch) * pitch);
}

function concreteSampler(n: number, random: Random, wall: boolean): Sampler {
  const cloud = noise(n,n,5,5,random), sand = noise(n,n,26,30,random), stone = noise(n,n,144,153,random);
  const boards = noise(n,n,7,196,random), drainage = noise(n,n,43,6,random), cracks = lineMask(n,random,true);
  const ties = Array.from({ length: 12 }, () => ({
    x: (.38 + random()*.24)*n/3, y: (.22 + random()*.11)*n/4, radius: 4 + random()*2.3,
    length: 40 + random()*104, stain: .31 + random()*.65, drift: (random()-.5)*10,
  }));
  return (x, y, p) => {
    const mid = sand(x,y), runoff = drainage(x,y);
    const broad = cloud((x+n+Math.round(mid*19))%n,(y+n+Math.round(runoff*21))%n);
    const rock = stone((x+n+Math.round(mid*4))%n,y), fleck = random()*2-1;
    const grit = ramp(.30,.77,rock + .24*fleck), quartz = ramp(.42,.82,-rock + .17*fleck);
    const pinhole = ramp(.78,.97,fleck) * (.30 + .70 * grit);
    const crack = cracks[(y*n+x)*4+3] / 255;
    const form = boards(x,y), row = Math.floor(y/(n/4));
    const horizontal = joint(y + mid*.95, wall ? n/4 : n/2);
    const vertical = joint(x + (wall ? (row%2)*n/4 : 0) + mid*.7, wall ? n/2 : n);
    const seamDistance = Math.min(horizontal, vertical);
    const seam = 1 - ramp(.55, wall ? 2.45 : 3.1, seamDistance);
    const lip = (1-ramp(.7,2.4,Math.abs(seamDistance-3.1))) * (.65+rock*.35);
    // The wall's datum is v=0 at floor level. A narrow return at the casting
    // joint keeps the colour continuous where metric UVs wrap.
    const tide = .85 + .054*broad + .035*mid + .035*runoff;
    const baseDamp = wall ? Math.max(ramp(tide-.055,tide+.038,y/n), 1-ramp(0,.035,y/n)) : 0;
    const salt = wall ? (1-ramp(.005,.031,Math.abs(y/n-tide))) * (.6+.4*rock) : 0;
    const water = wall ? baseDamp*.94 + broad*.30 + mid*.14 + Math.max(0,runoff)*.43 : broad + mid*.39 + rock*.045;
    const wet = ramp(wall ? .55 : .27, wall ? .93 : .54, water);
    const absorbed = ramp(wall ? .17 : -.02,wall ? .82 : .67,water);
    const boardEdge = wall ? (1-ramp(.4,1.6,joint(y+form*.8,n/16)))*(.6+mid*.4) : 0;
    const dark = 24*grit + 28*pinhole + 65*crack + 36*seam + boardEdge*9;
    const grain = broad*12 + mid*11 + rock*4 + fleck*6 + quartz*15 + lip*11 - dark;
    const value = (wall ? 140 + form*8 : 113) + grain + salt*12 - baseDamp*12;
    p.r = mix(value+4, value*.73-2, absorbed);
    p.g = mix(value+2, value*.75+1, absorbed);
    p.b = mix(value-7, value*.73+1, absorbed);
    const dryHeight = 153 + rock*16 + fleck*10 + quartz*12 - grit*45 - pinhole*46
      - crack*117 - seam*75 + lip*21 + (wall ? form*8-boardEdge*10 : 0);
    // Water fills the pits and flattens the relief as well as changing its gloss.
    p.height = mix(dryHeight,144+broad*1.5,wet);
    p.rough = mix(.88 + mid*.026 + fleck*.012,.12,wet);
    if (!wall) return;

    const column = Math.floor(x/(n/3)), tie = ties[row*3+column];
    const dx = x-column*n/3-tie.x, dy = y-row*n/4-tie.y;
    if (Math.abs(dx) > 22 || dy < -10 || dy > tie.length) return;
    const fall = clamp(dy/tie.length);
    const center = tie.drift*fall + mid*(1+fall*3);
    const width = (1-fall)*(3.2 + tie.radius*.8) + .55;
    const bleed = (1-ramp(.06,1.3,Math.abs(dx-center)/width)) * (1-fall)
      * ramp(-2,4,dy) * tie.stain * (.83+rock*.17);
    p.r = mix(p.r,100+rock*13,bleed);
    p.g = mix(p.g,65+rock*11,bleed);
    p.b = mix(p.b,40+rock*7,bleed);
    p.rough = mix(p.rough,.43,bleed);
    const d = Math.sqrt(dx*dx+dy*dy)/tie.radius;
    const socket = 1-ramp(.60,1.02,d), rim = 1-ramp(.02,.29,Math.abs(d-1.08));
    const cone = socket*(.83+.17*clamp(-dy/tie.radius));
    p.r = mix(p.r,53+rock*12,cone) + rim*9;
    p.g = mix(p.g,49+rock*10,cone) + rim*8;
    p.b = mix(p.b,39+rock*6,cone) + rim*5;
    p.height = mix(p.height,21+18*d,socket) + rim*14;
  };
}

function tileSampler(n: number, random: Random): Sampler {
  const count = 12, pitch = n/count;
  const kiln = noise(n,n,21,23,random), mould = noise(n,n,87,83,random), trails = noise(n,n,115,6,random);
  const tiles = Array.from({ length: count*count }, () => ({
    ivory: random() < .17 ? .58+random()*.35 : random()*.22, tone: random()*15-7,
    glaze: .23 + random()*.13, corner: random() < .15 ? Math.floor(random()*4) : -1,
    size: 3+random()*4,
  }));
  return (x,y,p) => {
    const ix = Math.floor(x*count/n), iy = Math.floor(y*count/n), tile = tiles[iy*count+ix];
    const u = x-ix*pitch, v = y-iy*pitch, clay = kiln(x,y), spot = mould(x,y), dust = random()-.5;
    const edge = Math.min(u,pitch-u,v,pitch-v) + spot*.38;
    const grout = 1-ramp(.52,1.52,edge), bevel = ramp(.60,3.25,edge);
    const fungus = ramp(-.12,.67,spot+.49*clay) * (1-ramp(.7,3.05,edge));
    const trail = trails(x,y), stream = ramp(.35,.72,trail+clay*.19);
    const scale = (1-ramp(.05,.20,Math.abs(trail-.48))) * ramp(-.25,.6,clay);
    const grain = tile.tone + clay*4 + dust*3 + bevel*4 - stream*6 + scale*8;
    const mortar = 84 + spot*15 + dust*12 - fungus*33;
    p.r = mix(157+tile.ivory*42+grain,mortar,grout) - fungus*12;
    p.g = mix(170+tile.ivory*24+grain,mortar+4,grout) - fungus*10;
    p.b = mix(151+tile.ivory*31+grain,mortar-8,grout) - fungus*14;
    p.height = mix(67+spot*15+dust*15,160+clay*4+scale*3,bevel);
    p.rough = mix(tile.glaze+clay*.025-stream*.10+scale*.13,.91,grout);
    if (tile.corner < 0) return;
    const a = tile.corner%2 ? pitch-u : u, b = tile.corner >= 2 ? pitch-v : v;
    const chip = (1-ramp(-.4,.65,a*.82+b-tile.size-spot*1.2)) * (1-grout);
    const craze = (1-ramp(.13,.69,Math.abs(b-a*.55-1.6-clay*1.3))) * (1-ramp(tile.size,tile.size*2.8,a)) * bevel;
    p.r = mix(p.r,139+spot*12,chip) - craze*36;
    p.g = mix(p.g,119+spot*13,chip) - craze*39;
    p.b = mix(p.b,91+spot*10,chip) - craze*38;
    p.height -= chip*49 + craze*32;
    p.rough = mix(p.rough,.84,chip);
  };
}

function metalSampler(n: number, random: Random, surface: 'steel' | 'alloy' | 'grate'): Sampler {
  const stain = noise(n,n,7,8,random), scale = noise(n,n,43,46,random), tooth = noise(n,n,157,143,random);
  const brush = noise(n,n,9,251,random), scores = lineMask(n,random,false);
  const rolled = Float32Array.from({length:n}, () => random()*2-1);
  const pitch = surface === 'steel' ? n/2 : n;
  return (x,y,p) => {
    const cloud = stain(x,y), flakes = scale(x,y), grit = tooth(x,y), grain = random()*2-1;
    const abrasion = scores[(y*n+x)*4+3]/255, striation = brush(x,y)*5 + rolled[y]*(2+cloud);
    let bevel = 0, recess = 0, head = 0, collar = 0, bloom = 0, facing = 0, weld = 0, returnFace = 0;
    if (surface === 'grate') {
      // Signed distance to the punched opening. Bearing flats stand proud of
      // the cross-ties. Three also uses the alpha cut when rendering shadows.
      const cx = n/12, cy = n/32, radius = 1.6;
      const ax = joint(x,cx), offsetY = y-Math.round(y/cy)*cy, ay = Math.abs(offsetY);
      const qx = 1.65+radius-ax, qy = 2.15+radius-ay;
      const d = Math.hypot(Math.max(0,qx),Math.max(0,qy)) + Math.min(Math.max(qx,qy),0) - radius;
      returnFace = ramp(.65,2.1,offsetY)*(1-ramp(2.85,3.75,offsetY));
      p.alpha = Math.max(ramp(-.55,.55,d),returnFace);
      bevel = 1-ramp(.18,1.65,Math.abs(d-.52));
      recess = 1-ramp(.1,1.65,d);
      head = (1-ramp(1.1,2.25,ay))*.49;
      weld = (1-ramp(1,3.5,ax)) * (1-ramp(.9,3.3,ay));
      facing = Math.sin(y*TAU/cy)*bevel*15;
      bloom = .28*recess + weld*.72 + returnFace*.32;
    } else {
      const sx = joint(x,pitch), sy = joint(y,n);
      const d = Math.min(sx,sy);
      recess = 1-ramp(.45,2.6,d);
      bevel = (1-ramp(.38,2.4,Math.abs(d-3.55))) * (.84+.16*grit);
      // Adjacent panels have their own fasteners on both sides of the joint.
      const dx = sx-13, dy = ((y+n/4-27) % (n/2))-n/4;
      const dist = Math.sqrt(dx*dx+dy*dy);
      head = 1-ramp(.7,4.35,dist);
      collar = 1-ramp(.35,1.8,Math.abs(dist-4.5));
      facing = head*(2-dx*.9-dy*1.5);
      const run = (1-ramp(0,45,dy)) * ramp(0,5,dy) * (1-ramp(1,6,Math.abs(dx-cloud*3)));
      bloom = .76*(1-ramp(1,23+cloud*10,d)) + .78*(1-ramp(4,16,dist)) + run*.53;
    }
    const exposure = surface === 'alloy' ? -.46 : surface === 'grate' ? -.05 : .09;
    const attack = bloom + exposure + cloud*.50 + flakes*.39 + grit*.17;
    const abrasionMask = (1-.85*bevel) * (1-.79*head);
    const oxide = ramp(.43,.71,attack) * abrasionMask;
    const undercoat = ramp(.18,.49,attack)*abrasionMask*(surface==='alloy'?.48:.92);
    const crust = ramp(.70,1.12,attack);
    const raw = (surface === 'alloy' ? 179 : 126) + striation + cloud*8 + flakes*5 + grit*2 + grain*3;
    const polished = bevel*24 + abrasion*19 + head*14 + facing - recess*37 - collar*32;
    // A dark oxide underlayer breaks through the thinner ochre bloom. The
    // blue channel removes metallic response where the iron has oxidised.
    const ochre = 143 + flakes*23 + grit*23 + grain*9 - crust*52;
    const blackScale = 70+flakes*13+grit*12;
    p.r = mix(mix(raw-6+polished,blackScale+9,undercoat),ochre,oxide)-returnFace*35;
    p.g = mix(mix(raw+1+polished,blackScale+3,undercoat),ochre*.51+4,oxide)-returnFace*35;
    p.b = mix(mix(raw+4+polished,blackScale,undercoat),ochre*.29+4,oxide)-returnFace*32;
    p.height = 132 + striation*1.2 + grit*4 - abrasion*29 - recess*65 + bevel*22
      + head*92 - collar*24 + weld*22 - returnFace*33 + oxide*(15+flakes*22+grit*25+grain*7);
    const bareRough = mix(.44+cloud*.059+striation*.003,.32,clamp(bevel+head+abrasion));
    p.rough = mix(mix(bareRough,.64,undercoat),.90+grit*.025,oxide);
    p.metal = mix(mix(.98,.65,undercoat),.055,oxide);
  };
}

function foamSampler(w: number, h: number, random: Random): Sampler {
  const nx = 256, ny = 112;
  const cells = Float32Array.from({length:nx*ny*2}, () => .08+random()*.84);
  const density = noise(w,h,58,34,random), block = noise(w,h,9,6,random);
  const facets = [2,-5,1,5];
  return (x,y,p) => {
    const u = (x+.5)*nx/w, v = (y+.5)*ny/h, ix = Math.floor(u), iy = Math.floor(v);
    let first = 5, second = 5;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const k = (((iy+j+ny)%ny)*nx+(ix+i+nx)%nx)*2;
      const dx = ix+i+cells[k]-u, dy = iy+j+cells[k+1]-v;
      const d = dx*dx+dy*dy;
      if (d < first) { second = first; first = d; }
      else if (d < second) second = d;
    }
    const mottling = density(x,y), grain = random()*2-1;
    const web = 1-ramp(.025,.32,second-first);
    // ConeGeometry unwraps each real wedge into four triangular faces. Their
    // shared tip is at v=1, their valleys at v=0.
    const face = x*4/w, lateral = 1-Math.abs((face%1)*2-1);
    const slope = Math.min(1-y/h,lateral), valley = 1-ramp(0,.14,slope);
    const charcoal = 46 + facets[Math.floor(face)] + slope*13 - valley*15
      + block(x,y)*4 + mottling*4 + grain*3 + web*(11+mottling*3);
    p.r = charcoal*.96;
    p.g = charcoal;
    p.b = charcoal*1.015;
    p.height = 35 + slope*154 + web*(31+mottling*8) + mottling*8 + grain*4;
    p.rough = .95 + mottling*.012 + grain*.005;
  };
}

function organicSampler(n: number, random: Random, wood: boolean): Sampler {
  const cloud = noise(n,n,5,6,random), strands = noise(n,n,13,163,random), flecks = noise(n,n,97,93,random);
  return (x,y,p) => {
    const a = cloud(x,y), b = strands(x,y), f = flecks(x,y), grain = random()-.5;
    if (wood) {
      const wave = Math.sin(y*TAU*23/n+a*10+b*.8);
      const pores = ramp(.55,.93,b+f*.22);
      const dx = (x/n-.66)/.091, dy = (y/n-.36)/.095;
      const ring = (1-ramp(.018,.068,Math.abs(Math.sqrt(dx*dx+dy*dy)-1))) * ramp(-.6,.4,a+b*.4);
      const tone = a*13 + b*6 + wave*8 + f*3 + grain*7 - pores*18 - ring*24;
      p.r = 122+tone; p.g = 91+tone; p.b = 62+tone;
      p.height = 136+b*13+wave*9-pores*22;
      p.rough = .57+a*.08+pores*.11-ring*.09;
    } else {
      const lint = b*3+f*3+grain*7;
      p.r = 218+a*5+lint; p.g = 211+a*5+lint; p.b = 187+a*6+lint;
      p.height = 137+b*16+f*12+grain*18;
      p.rough = .86+f*.027;
    }
  };
}

function glassSampler(w: number, h: number, random: Random): Sampler {
  const haze = noise(w,h,12,8,random), residue = noise(w,h,99,66,random), drag = noise(w,h,163,9,random);
  return (x,y,p) => {
    const broad = haze(x,y), grit = residue(x,y), grain = random(), u = x/w, v = y/h;
    const edge = Math.min(x,w-1-x,y*.75,(h-1-y)*.75);
    const seal = 1-ramp(3+grit,13+broad*4,edge);
    const sill = ramp(.78,.992,v+broad*.026);
    // Fan-shaped swaths left by a rag pivoting below the sill.
    const radius = Math.hypot((u-.34)*1.85,(v-1.52)*.77);
    const sweep = ramp(.45,.61,radius)*(1-ramp(.94,1.03,radius))*ramp(-.2,.25,u+broad*.18);
    const lint = Math.sin(radius*972 + broad*1.4)*.5+.5;
    const chalk = ramp(.45,.83,drag(x,y)+grit*.16)*(.5+.5*broad);
    const film = clamp(.18+broad*.09+grit*.075-sweep*.14+sweep*lint*.08+seal*.71+sill*.35+chalk*.29);
    const dust = ramp(.954,.999,grain) * (.24 + sill*.74 + seal*.31);
    p.r = 209-film*34-dust*54; p.g = 222-film*40-dust*53; p.b = 216-film*46-dust*58;
    p.alpha = clamp(.48+film*.45+dust*.20);
    p.height = 112 + seal*(28+grit*13) + chalk*8 + dust*31 + lint*sweep*3;
    p.rough = .07 + film*.57 + dust*.20;
  };
}

// Canvas rows run downwards, while +V on the uploaded texture points up.
// Wrap both differences so that the normals agree across a repeated edge.
function normalFromHeight(height: ImageData, strength: number) {
  const {width, height: rows, data} = height;
  const canvas = sheet(width, rows), normals = canvas.createImageData(width, rows);
  const slope = strength / (2 * 255);
  for (let y = 0; y < rows; y++) {
    const row = y * width, above = ((y + rows - 1) % rows) * width, below = ((y + 1) % rows) * width;
    for (let x = 0; x < width; x++) {
      const nx = (data[4 * (row + (x + width - 1) % width)] - data[4 * (row + (x + 1) % width)]) * slope;
      const ny = (data[4 * (below + x)] - data[4 * (above + x)]) * slope;
      const scale = 127.5 / Math.hypot(nx, ny, 1), i = 4 * (row + x);
      normals.data[i] = 127.5 + nx * scale;
      normals.data[i + 1] = 127.5 + ny * scale;
      normals.data[i + 2] = 127.5 + scale;
      normals.data[i + 3] = 255;
    }
  }
  canvas.putImageData(normals, 0, 0);
  const map = texture(canvas, false, true);
  map.anisotropy = 8;
  return map;
}

function bake(surface: Surface) {
  const wide = surface === 'concrete' || surface === 'floor' || surface === 'glass' || surface === 'foam';
  const w = wide ? 1024 : 512, h = surface === 'glass' || surface === 'foam' ? 512 : w;
  const random = seededRandom(hash(surface));
  let sample: Sampler;
  switch (surface) {
    case 'concrete': case 'floor': sample = concreteSampler(w,random,surface === 'concrete'); break;
    case 'tile': sample = tileSampler(w,random); break;
    case 'alloy': case 'steel': case 'grate': sample = metalSampler(w,random,surface); break;
    case 'foam': sample = foamSampler(w,h,random); break;
    case 'glass': sample = glassSampler(w,h,random); break;
    case 'wood': case 'fiber': sample = organicSampler(w,random,surface === 'wood'); break;
  }
  const base = sheet(w,h), detail = sheet(w,h);
  const color = base.createImageData(w,h), packed = detail.createImageData(w,h);
  const a = color.data, b = packed.data;
  const p: Texel = { r:0, g:0, b:0, height:0, rough:1, metal:0, alpha:1 };
  for (let y=0, i=0; y<h; y++) for (let x=0; x<w; x++, i+=4) {
    sample(x,y,p);
    a[i] = p.r; a[i+1] = p.g; a[i+2] = p.b; a[i+3] = p.alpha*255;
    // MeshStandardMaterial reads height from R, roughness from G and metalness from B.
    b[i] = p.height; b[i+1] = p.rough*255; b[i+2] = p.metal*255; b[i+3] = 255;
  }
  base.putImageData(color,0,0);
  detail.putImageData(packed,0,0);
  const normal = surface === 'steel' || surface === 'foam' ? normalFromHeight(packed, surface === 'steel' ? 3.4 : 4) : null;
  return [texture(base,true,surface !== 'glass'),texture(detail,false,surface !== 'glass'),normal] as const;
}

const surfaceMaps = new Map<Surface, ReturnType<typeof bake>>();
function mapsFor(surface: Surface) {
  let maps = surfaceMaps.get(surface);
  if (!maps) { maps = bake(surface); surfaceMaps.set(surface,maps); }
  return maps;
}
function stock(surface: Surface, metalness: number, bumpScale: number) {
  if (typeof document === 'undefined' || typeof CanvasRenderingContext2D === 'undefined') {
    const material = new THREE.MeshStandardMaterial({name:surface, metalness, roughness:.82, bumpScale});
    if (surface === 'steel' || surface === 'foam') {
      material.normalMap = new THREE.DataTexture(new Uint8Array([128,128,255,255]), 1, 1);
      material.normalMap.wrapS = material.normalMap.wrapT = THREE.RepeatWrapping;
      material.normalMap.anisotropy = 8;
      material.normalMap.needsUpdate = true;
      material.normalScale.setScalar(1.2);
    }
    return material;
  }
  const [base, packed, relief] = mapsFor(surface), detail = packed.clone();
  return new THREE.MeshStandardMaterial({
    name: surface, map: base.clone(), bumpMap: detail, roughnessMap: detail, roughness: 1, bumpScale, metalness,
    normalMap: relief?.clone() ?? null, normalScale: new THREE.Vector2(1.2, 1.2),
    metalnessMap: surface === 'steel' || surface === 'alloy' || surface === 'grate' ? detail : null,
  });
}

const photographs = {
  concrete: [concreteWallAlbedo, concreteWallNormal, concreteWallRough],
  floor: [concreteFloorAlbedo, concreteFloorNormal, concreteFloorRough],
  tile: [tileAlbedo, tileNormal, tileRough],
  wood: [woodAlbedo, woodNormal, woodRough],
} as const;
const photoLoader = new THREE.TextureLoader();
function photographic(surface: keyof typeof photographs, relief: number, tint: [number, number, number]) {
  const canLoad = typeof Image !== 'undefined' && typeof document !== 'undefined' &&
    typeof CanvasRenderingContext2D !== 'undefined';
  const maps = photographs[surface].map((url, channel) => {
    let map: THREE.Texture;
    if (canLoad) {
      map = photoLoader.load(url, undefined, undefined, () => {
        const [base, packed] = mapsFor(surface);
        if (channel === 1) {
          const g = packed.image.getContext('2d')!;
          const fallback = normalFromHeight(g.getImageData(0, 0, g.canvas.width, g.canvas.height), 2.8);
          map.image = fallback.image;
          fallback.dispose();
        } else map.image = (channel === 0 ? base : packed).image;
        map.needsUpdate = true;
      });
    } else {
      const rgb = channel === 0 ? tint : channel === 1 ? [128,128,255] : [190,190,190];
      map = new THREE.DataTexture(new Uint8Array([...rgb,255]), 1, 1);
      map.needsUpdate = true;
    }
    map.name = surface + [' albedo', ' tangent normal', ' roughness'][channel];
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = 8;
    map.colorSpace = channel === 0 ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    if (surface === 'concrete') map.repeat.y = .75;
    return map;
  });
  return new THREE.MeshStandardMaterial({name:surface, map:maps[0], normalMap:maps[1], roughnessMap:maps[2],
    normalScale:new THREE.Vector2(relief,relief), roughness:1, metalness:surface === 'wood' ? .02 : 0});
}
export const createConcretePBR = () => photographic('concrete', 1.25, [131,133,124]);
export const createConcreteFloorPBR = () => photographic('floor', 1.16, [99,101,95]);
export const createIndustrialTilePBR = () => photographic('tile', 1.32, [148,160,146]);
export const createRustedSteelPBR = () => stock('steel',.89,.012);
export const createAcousticFoamPBR = () => stock('foam',0,.022);
export const createWoodDeskPBR = () => photographic('wood', 1.12, [116,89,60]);
export const createPaperPBR = () => stock('fiber',0,.00025);
export function createBrushedMetalPBR(color: THREE.ColorRepresentation = 0xffffff) {
  const m = stock('alloy',.83,.003);
  m.color.set(color);
  return m;
}
export function createGratePBR() {
  const m = stock('grate',.88,.011);
  m.alphaTest = .48;
  m.side = THREE.DoubleSide;
  return m;
}
export function createGlassDirtTexture() {
  return mapsFor('glass')[0].clone();
}
export function createObservationGlassPBR() {
  const [base, packed] = mapsFor('glass'), detail = packed.clone();
  return new THREE.MeshPhysicalMaterial({
    name:'Observation glass', map:base.clone(), bumpMap:detail, bumpScale:.0011, roughnessMap:detail,
    roughness:1, metalness:0, ior:1.52, clearcoat:.36, clearcoatRoughness:.74, clearcoatRoughnessMap:detail,
    transparent:true, opacity:.20, depthWrite:false, side:THREE.DoubleSide,
  });
}

function softSpot(g: Ink, x: number, y: number, rx: number, ry: number, color: string, angle = 0) {
  g.save(); g.translate(x,y); g.rotate(angle); g.scale(rx,ry);
  const wash = g.createRadialGradient(0,0,.06,0,0,1);
  wash.addColorStop(0,color); wash.addColorStop(1,'transparent');
  g.fillStyle = wash; g.fillRect(-1,-1,2,2);
  g.restore();
}

function breathPrint(g: Ink, random: Random) {
  g.save(); g.translate(414,293); g.rotate(-.17);
  g.globalCompositeOperation = 'destination-out';
  // The heel and thenar pad make contact while the cupped centre holds its mist.
  softSpot(g,-13,4,16,30,'rgba(0,0,0,.85)',-.51);
  softSpot(g,13,15,20,17,'rgba(0,0,0,.80)',-.3);
  softSpot(g,3,-13,24,10,'rgba(0,0,0,.68)',.16);
  const fingers = [[-30,-11,-.80,35],[-18,-30,-.20,44],[-4,-34,-.04,53],[10,-32,.12,46],[23,-24,.27,35]];
  for (const [x,y,angle,length] of fingers) {
    g.save(); g.translate(x,y); g.rotate(angle);
    softSpot(g,0,-length*.46,4.8,length*.44,'rgba(0,0,0,.65)');
    softSpot(g,-1,-length,6.4,9.6,'rgba(0,0,0,.96)',-.13);
    for (let j=0; j<7; j++) {
      g.beginPath(); g.ellipse(-1,-length+2,1.6+j*.79,3+j*.98,-.13,3.55,6.35+random()*.67);
      g.strokeStyle = 'rgba(0,0,0,.4)'; g.lineWidth = .63; g.stroke();
    }
    for (let j=0; j<5; j++) {
      const dx = (random()-.5)*8.6;
      stroke(g,[[dx,-length+2],[dx+1,-length*.48],[dx+4,4+random()*11]],'rgba(0,0,0,.25)',.6);
    }
    g.restore();
  }
  g.globalCompositeOperation = 'source-atop';
  for (let j=0; j<17; j++) {
    g.beginPath(); g.ellipse(-11,5,9+j*.85,14+j*.94,-.57,.6,1.66+random()*.64);
    g.strokeStyle = 'rgba(231,236,221,.10)'; g.lineWidth = .65; g.stroke();
  }
  g.restore();
}

export function createGlassCondensationHandprintTexture() {
  return cached('observation-glass-handprint',() => {
    const w=1024, h=512, g=sheet(w,h), random=seededRandom(902);
    const vapor=noise(w,h,12,9,random), bloom=noise(w,h,43,29,random), beads=noise(w,h,179,95,random);
    const film=g.createImageData(w,h), a=film.data;
    for (let y=84; y<419; y++) for (let x=195; x<806; x++) {
      const eddy=vapor(x,y), mottle=bloom(x,y), dew=beads(x,y);
      const dx=(x-490+eddy*19)/270, dy=(y-254+mottle*8+eddy*17)/134;
      const plume=clamp(1-dx*dx-dy*dy);
      const density=plume*plume*(.62+eddy*.26+mottle*.13);
      const grain=random(), i=(y*w+x)*4;
      a[i]=196+dew*10; a[i+1]=211+dew*9; a[i+2]=207+dew*8;
      a[i+3]=255*density*(.75+grain*.24+ramp(.40,.81,dew)*.34);
    }
    g.putImageData(film,0,0);
    g.save();
    g.translate(525,292); g.scale(1.68,1.68); g.translate(-414,-293);
    breathPrint(g,random);
    g.restore();
    // Condensate collects below the wrist. Narrow clear runnels end in a convex bead.
    for (let i=0; i<21; i++) {
      const x=476+random()*82, y=291+random()*29, length=12+random()**2*77;
      const drift=random()*5-2, width=.6+random()*1.8;
      g.save(); g.globalCompositeOperation='destination-out';
      stroke(g,[[x,y],[x+drift,y+length*.46],[x+drift-.7,y+length]],'#0009',width);
      g.restore();
      ellipse(g,x+drift-.7,y+length,width*1.04,width*1.48,'#60797773');
      ellipse(g,x+drift-1,y+length-.6,width*.49,width*.65,'#e3e9dfa8');
    }
    g.save(); g.globalCompositeOperation='source-atop';
    for (let i=0; i<260; i++) {
      const x=280+random()*410, y=140+random()*222, radius=.45+random()**3*2;
      ellipse(g,x,y,radius,radius*1.16,'rgba(90,119,114,.21)');
      ellipse(g,x-.27*radius,y-.40*radius,.56*radius,.37*radius,'rgba(234,242,230,.61)');
    }
    g.restore();
    return g;
  });
}

export const createCondensationAnomalyTexture = createGlassCondensationHandprintTexture;

function border(g: Ink, x:number,y:number,w:number,h:number,color:string,width:number) {
  g.strokeStyle=color;g.lineWidth=width;g.strokeRect(x,y,w,h);
}
function print(g:Ink, s:string, x:number,y:number, size:number, color:string, family=sans, weight='500', max?:number) {
  g.fillStyle=color;g.font=weight+' '+size+'px '+family;g.fillText(s,x,y,max);
}
let grainTile: HTMLCanvasElement | undefined;
function printGrain(g: Ink, w: number, h: number, strength = 1) {
  if (!grainTile) {
    const n=256, s=sheet(n), data=s.createImageData(n,n), r=seededRandom(351);
    for (let i=0; i<data.data.length; i+=4) {
      const bright=r()>.48 ? 246 : 24;
      data.data[i]=bright; data.data[i+1]=bright; data.data[i+2]=bright;
      data.data[i+3]=6+r()**2*31;
    }
    s.putImageData(data,0,0); grainTile=s.canvas;
  }
  g.save(); g.globalAlpha=strength; g.fillStyle=g.createPattern(grainTile,'repeat')!;
  g.fillRect(0,0,w,h); g.restore();
}

function fastener(g: Ink, x: number, y: number, radius: number, random: Random) {
  softSpot(g,x+1,y+2,radius*2.7,radius*3,'#573b2392');
  ellipse(g,x,y+.8,radius*1.15,radius*1.15,'#373a32');
  const bevel=g.createLinearGradient(x-radius,y-radius,x+radius,y+radius);
  bevel.addColorStop(0,'#c2be9e'); bevel.addColorStop(.45,'#8d8f78'); bevel.addColorStop(1,'#575c4f');
  g.beginPath(); g.arc(x,y,radius,0,TAU); g.fillStyle=bevel; g.fill();
  g.save(); g.translate(x,y); g.rotate((random()-.5)*2);
  stroke(g,[[-radius*.63,.7],[radius*.63,.7]],'#c1bba0',1.2);
  stroke(g,[[-radius*.66,-.5],[radius*.66,-.5]],'#434237',1.4); g.restore();
}

export function createSignageTexture(code:string, zhTitle:string, enTitle:string, accentColor:string) {
  return cached(JSON.stringify(['sign',code,zhTitle,enTitle,accentColor]),() => {
    const w=1024, h=320, g=sheet(w,h), r=seededRandom(hash(code));
    g.fillStyle='#656c61'; g.fillRect(0,0,w,h);
    const enamel=g.createLinearGradient(0,0,70,h);
    enamel.addColorStop(0,'#364944'); enamel.addColorStop(.40,'#2d403c'); enamel.addColorStop(1,'#273934');
    g.fillStyle=enamel; g.fillRect(3,3,w-6,h-6);
    border(g,11,11,w-22,h-22,'#bdc2aa',2.4);
    g.fillStyle=accentColor; g.fillRect(33,38,8,242);
    print(g,code,63,85,46,'#d6d6b9',mono,'bold',880);
    print(g,zhTitle,60,197,86,'#e5e2cb',sans,'700',903);
    print(g,enTitle.toUpperCase(),65,265,33,'#c9cdb6',mono,'bold',895);
    for (let i=0; i<240; i++) {
      const horizontal=r()>.30, x=horizontal?r()*w:(r()<.5?2:w-2), y=horizontal?(r()<.5?2:h-2):r()*h;
      const len=.8+r()**3*16, height=.5+r()**3*3.5;
      ellipse(g,x,y,horizontal?len:height,horizontal?height:len,'#704e38');
      ellipse(g,x+.3,y-.3,horizontal?len*.72:height*.70,horizontal?height*.6:len*.65,'#9c9780');
    }
    for (const x of [21,w-21]) for (const y of [22,h-22]) {
      softSpot(g,x,y+7,4,14,'#82543670');
      fastener(g,x,y,4.8,r);
    }
    printGrain(g,w,h,.58);
    return g;
  });
}

export function createWhiteboardTexture() {
  return cached('board',() => {
    const g=sheet(1024,576), r=seededRandom(181);
    // Draft in the board's original coordinates, including the inspection overlay.
    g.scale(2/3,2/3);
    const glaze=g.createLinearGradient(0,0,280,864);
    glaze.addColorStop(0,'#b9c4b7'); glaze.addColorStop(.33,'#d6d9cb'); glaze.addColorStop(.88,'#c7cebf'); glaze.addColorStop(1,'#a7b0a0');
    g.fillStyle=glaze; g.fillRect(0,0,1536,864);
    for (let i=0; i<110; i++) {
      const x=r()*1536, y=r()*864;
      g.beginPath(); g.moveTo(x,y); g.bezierCurveTo(x+39,y+11,x+86,y+14,x+143+r()*110,y-9);
      g.lineWidth=1+r()**2*15; g.strokeStyle=i%4?'#50676308':'#8b685a0a'; g.stroke();
    }
    print(g,'联调记录　 A / B',426,539,48,'#576e610d');
    print(g,'声学干涉实验   /   ECHO-09',65,104,59,'#243c42',sans,'600');
    stroke(g,[[62,127],[790,130],[1003,123]],'#3d5757',4);
    const boxes = [[96,232,325,160,'CR-01'],[454,229,331,161,'ANE-05'],[201,460,260,119,'PWR-03'],[575,460,240,119,'ARC-04']] as const;
    for (const [x,y,w,h,s] of boxes) {
      stroke(g,[[x,y+3],[x+w,y],[x+w-2,y+h],[x+3,y+h+3],[x,y]],'#40575a',4);
      print(g,s,x+26,y+h*.62,42,'#2d4d57',mono);
    }
    stroke(g,[[267,393],[266,423],[706,423],[706,458]],'#476269',4);
    stroke(g,[[627,228],[625,194],[267,192],[267,232]],'#924e3f',4);
    print(g,'OBS.  /  双层观察窗',392,178,28,'#914c39');
    print(g,'反相信号',930,230,47,'#2d5057');
    for (let row=0; row<2; row++) {
      const p=[]; for (let x=0; x<=480; x+=3) p.push([925+x,303+95*row+Math.sin(x/29+row*Math.PI)*28]);
      stroke(g,p,row?'#965445':'#3c5963',4);
    }
    print(g,'负载上限  18 kW',920,535,46,'#944832');
    print(g,'超载前切断功放回路',923,587,32,'#4f6056');
    print(g,'A(t) = sin(ωt + φ) + sin(ωt + φ + 180°) = 0',68,730,48,'#2c454c',mono,'bold',1390);
    print(g,'14 NOV 2001   /   夜班交接 · 保留原始记录',74,817,29,'#637269',mono);
    g.resetTransform(); printGrain(g,1024,576,.32);
    return g;
  });
}

function layout(kind: EvidencePrintOptions['kind']) {
  if (kind==='badge') return [1024,644];
  if (kind==='metal_plate') return [1024,704];
  if (kind==='strip_chart'||kind==='blueprint') return [1024,716];
  return [768,1024];
}
const NO_LINE_START = /^[。，！？；：、”’）】》]/u;
function wrap(g: Ink, lines: string[], width: number) {
  const rows: string[]=[];
  for (const line of lines) for (const paragraph of line.split(/\r?\n/)) {
    let row='';
    for (const token of paragraph.match(/[\x21-\x7e]+|\s+|[^\x00-\x7f]/gu) ?? []) {
      if (row && g.measureText(row+token).width > width) {
        if (NO_LINE_START.test(token) && row.length > 1) {
          const carry = row.slice(-1);
          rows.push(row.slice(0, -1).trimEnd());
          row = carry + token;
          continue;
        }
        rows.push(row.trimEnd()); row='';
      }
      if (!row && !token.trim()) continue;
      if (token.length>1 && g.measureText(token).width>width) {
        for (const glyph of token) {
          if (row && g.measureText(row+glyph).width>width) { rows.push(row); row=''; }
          row+=glyph;
        }
      } else row+=token;
    }
    rows.push(row.trimEnd());
  }
  return rows;
}

function fitText(g: Ink, lines: string[], width: number, height: number, maxSize: number, family: string) {
  let size=Math.floor(maxSize);
  let rows: string[];
  for (;;) {
    g.font='500 '+size+'px '+family;
    rows=wrap(g,lines,width);
    if (rows.length*size*1.5<=height || size<=10) break;
    const estimate=size*Math.sqrt(height/(rows.length*size*1.5));
    size=Math.max(10,Math.min(size-1,Math.ceil(estimate)));
  }
  return {rows,size,leading:Math.min(size*1.5,(height-size)/Math.max(1,rows.length-1))};
}

function prose(g: Ink, lines: string[], x: number, y: number, w: number, h: number, maxSize: number, color: string) {
  const {rows,size,leading}=fitText(g,lines,w,h,maxSize,sans);
  g.fillStyle=color;
  rows.forEach((row,i)=>g.fillText(row,x,y+size+i*leading,w));
}

function paperStock(g: Ink, w: number, h: number, blue: boolean, back: boolean, id: string) {
  const r=seededRandom(hash(id+'/stock'));
  g.save();
  if (back) { g.translate(w,0); g.scale(-1,1); }
  const dye=g.createLinearGradient(0,0,w,h);
  dye.addColorStop(0,blue?'#28526a':'#c8ba9b');
  dye.addColorStop(.24,blue?'#32667b':'#ded4b9');
  dye.addColorStop(.76,blue?'#305f75':'#e0d6bd');
  dye.addColorStop(1,blue?'#214c60':'#cabda0');
  g.fillStyle=dye; g.fillRect(0,0,w,h);
  for (let pass=0; pass<2; pass++) {
    g.beginPath();
    for (let i=0; i<1950; i++) {
      const x=r()*w, y=r()*h, length=1+r()**2*6;
      g.moveTo(x,y); g.quadraticCurveTo(x+length*.4,y-.65,x+length,y+(r()-.5)*3);
    }
    g.strokeStyle=pass?'#fff8d82d':'#443f301b'; g.lineWidth=.55; g.stroke();
  }
  for (let i=0; i<18; i++) softSpot(g,r()*w,r()*h,24+r()*111,16+r()*63,blue?'#93b9b215':'#92733813');
  // The two sides carry the same fold, staple punctures and soaked-in ring.
  const foldY=blue?.51:.49+r()*.13;
  g.save(); g.translate(w*.5,h*foldY); g.rotate((r()-.5)*.019);
  const fold=g.createLinearGradient(0,-9,0,8);
  fold.addColorStop(0,'transparent'); fold.addColorStop(.42,'#5c51321a');
  fold.addColorStop(.55,blue?'#b7d4c447':'#fff3cd80'); fold.addColorStop(.65,'#776e5718'); fold.addColorStop(1,'transparent');
  g.fillStyle=fold; g.fillRect(-w,-9,2*w,17);
  stroke(g,[[-w/2,.3],[-w*.18,-.3],[w*.11,.65],[w*.31,.13],[w/2,.6]],blue?'#b6cdc64f':'#fff7db66',.8);
  g.restore();
  if (blue) {
    const hinge=g.createLinearGradient(w*.5-5,0,w*.5+9,0);
    hinge.addColorStop(0,'transparent'); hinge.addColorStop(.31,'#b2d9cf4d');
    hinge.addColorStop(.43,'#16394e45'); hinge.addColorStop(1,'transparent');
    g.fillStyle=hinge; g.fillRect(w*.5-5,0,14,h);
  }
  if (!blue) {
    g.save(); g.translate(w*(.75+.19*r()),h*(.68+.17*r())); g.rotate(r()*.5);
    const radius=w*(.116+.033*r()), phase=r()*TAU;
    for (let i=0; i<192; i++) {
      const angle=TAU*i/192, drift=Math.sin(angle*3+phase)*.8+Math.sin(angle*8)*.48;
      const stain=clamp(.51+Math.cos(angle-phase)*.43+Math.sin(angle*5)*.12);
      g.beginPath(); g.ellipse(0,0,radius+drift,radius*.92+drift,0,angle,angle+.039);
      g.lineWidth=1.2+stain*3+r()*1.5; g.strokeStyle='rgba(112,72,32,'+stain*(back?.095:.19)+')'; g.stroke();
    }
    g.restore();
  }
  const sx=39+r()*13, sy=22+r()*6;
  for (const dx of [0,17]) {
    softSpot(g,sx+dx,sy+2,6,4,'#92512676',-.15);
    ellipse(g,sx+dx,sy,2.2,1.05,'#554b38',-.3);
    stroke(g,[[sx+dx-1,sy+1.6],[sx+dx+1.5,sy+.9]],'#f4e4bb91',.85);
  }
  // Damp underground bunker aging along all four paper borders (eliminates flat digital rectangle edges)
  if (!blue) {
    const edgeVig=g.createRadialGradient(w*.5,h*.48,Math.min(w,h)*.32,w*.5,h*.5,Math.hypot(w,h)*.58);
    edgeVig.addColorStop(0,'rgba(82,63,36,0)');
    edgeVig.addColorStop(.72,'rgba(78,59,34,.08)');
    edgeVig.addColorStop(1,'rgba(56,41,24,.30)');
    g.fillStyle=edgeVig; g.fillRect(0,0,w,h);
    for (let i=0; i<14; i++) {
      const horiz=r()>.5, px=horiz?r()*w:(r()>.5?r()*36:w-r()*36), py=horiz?(r()>.5?r()*36:h-r()*36):r()*h;
      softSpot(g,px,py,22+r()*58,14+r()*36,'rgba(76,56,32,.14)');
    }
  }
  g.restore();
}

function archiveStamp(g: Ink, x: number, y: number, r: Random) {
  const s=sheet(179,74), ink='#8c3129';
  border(s,4,4,171,65,ink,3); border(s,8,8,163,57,ink,1);
  s.textAlign='center';
  print(s,'机密',89,39,31,ink,sans,'700');
  print(s,'SUB-07 档案',89,58,15,ink,mono,'bold');
  s.globalCompositeOperation='destination-out';
  for (let i=0; i<1150; i++) s.fillRect(r()*179,r()*74,.45+r()*1.8,.45+r());
  g.save(); g.translate(x,y); g.rotate(-.074-r()*.055); g.globalAlpha=.75;
  g.drawImage(s.canvas,0,0); g.restore();
}

function chart(g: Ink, w: number, h: number) {
  const x0=85, x1=w-65, y0=171, y1=h*.508, clockY=y1+22;
  const dye='#8e675c', red='#8b302c';
  // Two minutes at 2 mm/s. Each small square represents one millimetre of paper.
  const mm=(x1-x0)/240, rows=Math.floor((y1-y0)/mm);
  for (let i=0; i<=240; i++) {
    const x=x0+i*mm;
    stroke(g,[[x,y0],[x,clockY+2]],i%5? '#b873631f' : '#b3675a65',i%5?.65:1);
  }
  for (let i=0; i<=rows; i++) {
    const y=y1-i*mm;
    stroke(g,[[x0,y],[x1,y]],i%5?'#b8736329':'#b3675a68',i%5?.65:1);
  }
  for (let kw=0; kw<=25; kw+=5) {
    const y=mix(y1,y0,kw/25);
    stroke(g,[[x0-5,y],[x0,y]],dye,1.3); print(g,String(kw),x0-29,y+4,15,dye,mono);
  }
  print(g,'kW',x0-31,y0-12,14,dye,mono);
  const trace:number[][]=[], ticks:number[][]=[];
  for (let i=0; i<=960; i++) {
    const seconds=i/8, time=seconds-60, x=mix(x0,x1,seconds/120);
    const pulse=Math.exp(-(time*time)/.042);
    const baseline=7.5+.055*Math.sin(i*.83)+.047*Math.sin(i*.29);
    const kw=mix(baseline,22.4,pulse);
    trace.push([x,mix(y1,y0,kw/25)]);
    const mark=i%8===0 ? (i%480===0?14:5) : 0;
    ticks.push([x,clockY-mark]);
  }
  stroke(g,trace,'#9d433c44',3.2); stroke(g,trace,red,1.65);
  stroke(g,ticks,'#5e5347',1);
  const peak=(x0+x1)/2, peakY=mix(y1,y0,22.4/25);
  stroke(g,[[peak+3,peakY-2],[peak+17,peakY-17],[peak+135,peakY-17]],'#873a30',1);
  print(g,'22.4 kW / 23:17',peak+20,peakY-21,16,red,mono,'bold');
  for (const [x,label] of [[x0,'23:16'],[peak,'23:17'],[x1,'23:18']] as const)
    print(g,label,x-22,clockY+21,15,'#554a3e',mono);
  for (const x of [32,w-34]) for (let y=y0+4; y<clockY+3; y+=29) {
    ellipse(g,x,y,3.9,4.3,'#8c816b'); ellipse(g,x+.7,y+1,2.7,3,'#afa38b');
  }
  border(g,x0,y0,x1-x0,clockY-y0+2,'#af585233',1);
}

function blueprint(g: Ink, w: number, h: number) {
  const left=51, right=w-50, top=150, bottom=h*.57, ink='#c4e5df', cyan='#94d5d7';
  for (let x=left,i=0; x<=right; x+=10,i++) stroke(g,[[x,top],[x,bottom]],i%5?'#91d1d734':'#a8dbd95e',i%5?.65:1);
  for (let y=top,i=0; y<=bottom; y+=10,i++) stroke(g,[[left,y],[right,y]],i%5?'#91d1d734':'#a8dbd95e',i%5?.65:1);
  const cx=w*.282, cy=(top+bottom)/2, radius=88;
  for (const r of [55,62,77,83,radius]) {
    g.beginPath(); g.arc(cx,cy,r,0,TAU); g.strokeStyle=ink; g.lineWidth=r===radius?2.2:1.2; g.stroke();
  }
  for (let i=0; i<16; i++) {
    g.save(); g.translate(cx,cy); g.rotate(i*TAU/16);
    border(g,-4,-87,8,20,ink,1.3); g.restore();
  }
  g.save(); g.setLineDash([11,3,2,3]);
  stroke(g,[[cx-110,cy],[cx+110,cy]],cyan); stroke(g,[[cx,cy-101],[cx,cy+100]],cyan);
  g.restore();
  print(g,'B',cx-113,cy-6,15,ink,mono,'bold'); print(g,'B',cx+102,cy-6,15,ink,mono,'bold');
  stroke(g,[[cx+69,cy-57],[cx+113,cy-90],[cx+215,cy-90]],ink,1.3);
  print(g,'FB / A',cx+119,cy-96,15,ink,mono);
  print(g,'Ø 2940',cx-34,bottom-4,17,ink,mono);
  // Section through the iron yoke, winding and pole of the resonator shoe.
  const sx=w*.68, sy=cy+5;
  g.save(); g.translate(sx,sy);
  const yoke=new Path2D('M-116 -39 h26 v62 h180 v-62 h26 v86 h-232 Z');
  g.save(); g.clip(yoke);
  for (let x=-210; x<180; x+=6) stroke(g,[[x,52],[x+98,-47]],cyan,1.05);
  g.restore();
  g.strokeStyle=ink; g.lineWidth=2.1; g.stroke(yoke);
  border(g,-23,-43,46,65,ink,1.9);
  for (const x of [-72,32]) {
    border(g,x,-30,40,50,ink,1.6);
    for (let y=-26; y<=16; y+=6) stroke(g,[[x+2,y],[x+38,y]],cyan,1.6);
  }
  stroke(g,[[-90,-40],[-75,-51],[76,-51],[90,-40]],ink,2.1);
  stroke(g,[[52,-31],[86,-65],[155,-65]],ink,1.2);
  print(g,'C-05',102,-71,15,ink,mono);
  stroke(g,[[-137,47],[136,47]],cyan,1);
  print(g,'B—B   /   换能器剖面',-104,77,17,ink,mono);
  g.restore();
}

function brassStock(g: Ink, w: number, h: number, r: Random) {
  const s=sheet(256,176), pixels=s.createImageData(256,176);
  const tarnish=noise(256,176,8,7,r), freckles=noise(256,176,41,35,r);
  for (let y=0,i=0; y<176; y++) for (let x=0; x<256; x++,i+=4) {
    const cloud=tarnish(x,y), fine=freckles(x,y), edge=Math.min(x,255-x,y,175-y);
    const rim=1-ramp(0,21,edge);
    const brown=ramp(-.21,.88,cloud*.46+fine*.19+rim*.44);
    const verdigris=ramp(.48,1.07,cloud*.42+fine*.28+rim*.71)*.79;
    const tone=cloud*8+fine*5+8*Math.sin((x+y*.4)/256*TAU);
    pixels.data[i]=mix(191+tone-brown*36,89+fine*15,verdigris);
    pixels.data[i+1]=mix(158+tone-brown*33,99+fine*14,verdigris);
    pixels.data[i+2]=mix(94+tone-brown*19,75+fine*10,verdigris);
    pixels.data[i+3]=255;
  }
  s.putImageData(pixels,0,0); g.drawImage(s.canvas,0,0,w,h);
  for (let i=0; i<930; i++) {
    const x=r()*w, y=r()*h, length=2+r()**3*116, slope=(r()-.5)*(i%17===0?.74:.055);
    stroke(g,[[x,y],[x+length,y+length*slope]],i%3?'#f0d69828':'#433c292e',.45+r()*.5);
  }
  border(g,6,6,w-12,h-12,'#4b503c',4); border(g,9,10,w-18,h-19,'#e6cd8a',2);
  for (const x of [w*.04,w*.96]) for (const y of [h*.06,h*.94]) {
    softSpot(g,x,y+2,15,18,'#405747a1');
    ellipse(g,x,y,6.4,6.4,'#655e43'); ellipse(g,x,y-1,4.4,4.4,'#968052');
  }
}

// A fictional 1998 personnel photograph. Two silver densities per byte keep the
// synchronous canvas factory self-contained and avoid an image-decode race.
// Built-in ImageGen prompt
// A 1998 Chinese institute personnel file photograph, head and shoulders of a
// fictional middle-aged Chinese male acoustics researcher. Centered frontal pose
// against plain gray plaster, dark work jacket with a light collared shirt, neutral
// expression, ordinary side-parted hair. Black-and-white silver-gelatin passport
// print with soft flash from the upper left and a full range of grays. Vertical
// 4:5 crop, hair and shoulders in frame. Photograph only, no writing, card,
// border or watermark.
const idPhoto =
  '/+7u3t3czLu7vLu7q6uqqqqamZqZmpqamZqampqamZmZmZmZmZmZmZmZmZmZmZqZ//7u/u3dzMvLy8vLurq6qqqqqaqpqqmqqaqqqqmqqampqamp' +
  'mZmZqamZmamZqamp/+7u7u3NzLu8u7u7q6urqqqqmpqqmpqaqpqqqqqampqamZmZmZmZmZmZmZmZmZqZ//7u/u3czMzMy8u7u7q6uqqqqqqqqqqq' +
  'qqqqqqqqqampmamZqamZmZmZmampqamp/+7u7t3dzMy8u7u7u6uqqqqqqqqaqpqaqqqqqqqamqqZmZmZmZmZmZmZmZmZmZmZ//7u7u3d3MzLy8vL' +
  'u7u6uqqqqqqqqqqpmJiYmaqqqaqpqampqamZmZmZqampqamp///u7t3Nzcy8u7y7u7urqqqqqqqZdUMiEjRGVniaqpqampqampqZmZmZmZmZmZqa' +
  '///+7u3d3NzMy8u7y7u7urq6qqdSEBAREREjRFZ3mampqaqqqqmpmampqampqamp///u3u3dzMzMzLy7u7u7q6qqmWIBEREREQEBEiNFaJqamZqa' +
  'mpqZmZmamZqampqa///+7u3t3NzM3MvLu7u7u7qnZ2IQEBAQEBEQESEiRXmpqaqqqqqpqampqaqpqamq///+7t7dzczMzMy7vLu7u7yVIQABERER' +
  'ERABEyIRARWKqpqaqpqamZmZmpqamZqa////7u3t3NzMzMzLy8vLy7h0IREhEREiMjMyIjIhEAFImqqqqqmpqamZqqmqqqqp////7t3dzMzMzMy8' +
  'u7y8uEMiIREBEQEBARIjIhERAAAWeZmqmpqZmpmZmZqZmpqa/////u3d3NzMzMzLy8vMtkIhEBARERARESIiIiEhEBATiJmqqqqpqampqaqqqqmq' +
  '7+/v7t7dzczMzMy8vLy8gxEBAQERAQESIyMiEhERAQABR5qZmqqqmZmZmpqqmpqq7v7+/u3t3dzMzMzMy7mZYiERESEREBERIjIzMiERERAQElia' +
  'qaqqqampqqqqqqqq7u7u7t3dzMzMzLzMzZl4MiIRERERAQEBARESMyIREQEAAANpqqqampmamqqqqpqa7u7u7u3t3MzMzMzL78ZUMiEREBERERAQ' +
  'ABEQEAAQEBAQEBA1irqpqamqqaqqqqqq7t7u3t3dzczMvMy8+WMiIREBAQABAQAAAREBAAEBEhEAAAETWKqqmpqampqqqqqa7u3t7d3c3MzMy8zO' +
  '1DIyISERERAQEBAQIiEiMzIzM0IQABERNIqqqqmpqqqqqqqq3t3d3d3NzMzMvMzfdUMiEhERAQEAAQACNVZ4mYd3d1MQAAEREkiqqpmamqqqqqqq' +
  '7e3d3d3c3MzMzMz9l2MhIREREREREBAkeKq7zMu7upUgEBEhETSaqqmqqqqqqqqq3d3dzc3MzLy8vL/+pSIREQEBEREBARJHm7zMzd3MzLhCAQES' +
  'ERJampqaqpqqmqqq3d3c3N3czMvLy9/8YiERERERERARESV5vNzc3e3czMpyERESMhI3qaqqqqqqqqqqzd3MzMzMvLu7vLvZMhEREQEBABEREkeK' +
  'vM3Mzt3MzMuDERERIxIjmpqamqqampqq3NzczNzMy8vLzIv3IREREREQERERNXmrzN3d7v3czNykEBIiIkFCeqmqqaqqqqqqzczMzMy8vLu8u3lz' +
  'ERERAREBAQETWJqrzM3d3/7MzcynIAEjMiIkOZqaqpqqmqqq3MzMzMzMy8vLy2dyIREREREQERE2maq8zN3d7v7bzdzJQRASMxE0R6qqqqqqqqqq' +
  'zMzMzLy8u7u7ykcxEREBEREAARNZmqu8vMzN3u7tzcy6UgABEyATR6qampqqmqqqzMzMzMvLy7u7yEMhERERIREhM1eZqrvMzMzd3e3t3dzLcxAR' +
  'ICESR6mqqqqqqqqqzLy8vMy7u7u7uCEREREREiM0Vniaq7zMzM3Nzd3NzdzLhBEAEQIBOJqampqqmqqqzMvMzMzLu7vLyDIREREiM1Vmd4mqu8zc' +
  'y8zd3d3d3dzMlCIQEQEROKqqqqqqqqqqvLy8vLy7u7u7uTESERETRVVniJqrvM3cu83Mzd3dzMzMpSIhAQARSZqampqqmpqqy8vLy8vLu7u7yTEi' +
  'ERE0ZlZnmaq7y83czMzM7u3cuczMxyExABARaamqqqqqqqqqu7u8u7y7u7u7uSIQAQJFVlVFZ3iKq7zLvLu7qYiJmZq8uSERAAACipqaqpqqmpqa' +
  'u7vLy7u7u7q7ykIRERNVZTNEQzI0Z5q6u6mFM0NHmpebukAREBAEqaqpqqqqqqqqu7u7u6u7q6urujEBABRFVDQ0MiMiNWiqqodlVmVWiqqKq1AB' +
  'AAAHqZmamqqampqau7u7u7u7u7u7ykERECRVZFVWd3ZVVWeZqoeImKqqqruqu3ABEBA5qamqqaqpqqmqu6u7u7u7q6u7vFEBABRWVVVnmpqYZmeJ' +
  'qpmJmqu93Kqqq4EBAAFampqampqamqqau7u7u7u6u7q7vIERECVmZWZ3mrvLp3aKu7mZiavN3Mq7uqIAEROqqqqqqqqqqqqpq7u7q6urqquqq5IR' +
  'ACVWZlZWeHiaqWeLzcl3VVaby7uru7MAAQWqqpqamqqampqquru7u7q6urq6u7owEDZ2ZmVDIRIlqXaL7tl1QiAiWLu7y8UAEliqqqmqqqqpqqqq' +
  'q6u7q6uqq6qrq8kxADZnZlQSQhF0W3Z77tuGRyEoRGm8zMgBBIqqmqqaqpqqmqqqqru7urq6urq6u6hzEUZ3dUM0Zka4aYaL7tuHd3ary6m93Mkx' +
  'NDe6qqqqqqqqqqqpqqurq6qrqqqqq5l2ITd3dlVGeIh5mVWLzct3Z4q9y7zN3coyaUeqqpqamqqaqpqZqru6urq7urq6u6iIQUZ3dmVmiZiHl2ab' +
  'zdy3ZWisy8zd7cszvIeqqqqqqqqqqqmpqqurq6urq6qqqph4QUeId2Znd3eJh2eLzszLd3iKvd3d3ctEzZmqmqqaqpqqmpqaqrq6urq6urq6qqh4' +
  'QVq5iIeImZmZl3eK3t3euImrze7+7ctDzbqqqqqqqqqqqaqpqquqq6qqqqqqqqh4Qly6iZmJiZmZh2Z73s3d3Kmbve/+3bs0rbqaqpqampqampma' +
  'urq6urq6uqqquriGVpy5iamqqqqphnab7t3d7dzLzO/+7LpUnMqqqqqqqqqqqqmpqqqqqqqqqqqqqqmGW8yYeJqqqqqpZ2ec3t3d3d3MvN7dzKqW' +
  'jbmampqaqqqqmpqZuqq6urq6urqqqrqWWtuXeJqquqqodmir3e3c3d3t3dzd27mnnbmqqamqqqqqqampqqqqqqqqqqqqqqqISNuHaImbqqqYZmis' +
  'z/3MrN3e3d3My6mYzKqampqampqaqpmaurqqqqq6qqqqqqqXiNuGd4mruqqnZ4iszd3tyc3t7e3cy7mszKqpqqmqqqqqqqmpqqqqqqqqqqqqmqqX' +
  'qct2Z3maqpqGeHZ6u7qc2ozd3t3Mu6nNzJqampqaqpqqmpqZqrqqqqqqqqqqqqq5msuGdniZqql2dRFHiXAXzJrN7d3cu6rc6qmqqqmqqqqqqqmp' +
  'qqqqqqqqqqqqqqqquayGZ3iJmphmVCI0R5mIvrm93d3MvKrNupqZmpqampqampmZqqqqqqqqqqqqqqqqyryWd3eZqZd2ZWZmec7b3uu83NzM26rt' +
  'uaqpqqmqqaqqqqmpqqqqqqqaqqqqmqqqqquWd3iJmod3ZmZ7urzN3d2szMzMy6vdqpqampqaqpqampqZqqqqqqqqqqqqqqqqp5uWd3eImZeHdneb' +
  'ubvMzd3LzMzMy7rLqqmqqaqqqqmpqampqqqampqampqaqpqaqquGZ2d4iYh3Zmebuby7vM3Mu7zMu6mKmpqampqampmZmZqZqqqqqqqqqqqqqqmq' +
  'qrqGZnZ3h4d2Znisuc3bu7zMy8zMy7mqqqqpqqmqqampqampqqqqmpqamqqqqqqaqqqGZmZnZ2dmV3iLu6rNuqu7zLzMu6maqpqampqampqampqa' +
  'qqqqqaqqqqqqqqqqqqqWZmZmdmZlZVRVeHZ4qqmrzMzMy6qqqqmqqaqpqqmqqampqqqqqpqqmqqaqpqaqqqWZlZWZlUzMhIzNEVENEaKvMzMy5qq' +
  'mpqampqampqZmZmaqqqqqqqqqqqqqqqqqqqnZmVmdWQiIjRniKuph3V6zMzcyqqqqqmpqqmpqqqpqamqqpqqmqqqmpqqmqqqqqqoVlVWdlVFREV5' +
  'mryqq7mKvLzMupqaqpqampqampqampqaqqqqqqqqqqqqqqqqqrq5ZmVVdmZlVVV3iZq7u8uqu8vLuqqqqqqpqqqqqqqqqaqpmpqqqpqqmpqaqpqq' +
  'qquqZVZVVmZmVUVERVeJq7uqq7u6maqqmpqampqampqampmaqqqqqqqqqqqqqqqqqrq7dWZlZWZlZlVmZWeZu7qqqru5mqqqqqqpqqmqqqqpqamq' +
  'qpqampqaqpqqmqqaqqqrlVZWVlZWVmd4iImrqquqqqqYmqqampqZmpqampqamZqaqqqqqqqqqqqqqqqqqqq7xkVlZnZmZ3iau7u7u7u7urmIqqqp' +
  'qqmpqampqqqpqamqmpqampqampqaqpqqqqqrqERFVmdmeIiaq7y7zLy7qpeIepqamZqZmpmZmpqamZmZqqqpqamqqaqqqqqqqqq5WVREVWZ3eJiZ' +
  'mbzMzMzLqHinWqmpqampqampqaqpqampqpqampqampqamqqaqqq1KVVDNEVnd4iJmIq8vLupdnmmKKqampqZmZqZmpqampqZqqqqqampqamqqaqq' +
  'qqqiamVUQ0RWdmZ3mImqu7qGaKq5NaqpqampqampqampqampmpqamZmZmZqamZqqmquBq1VURDM0VlVVZ2d5mYZXeau8NIqamZmZmZqZmZmZmpmZ' +
  'qampqampqaqpqamqqqqBumVlREMzREREVVVmdUV4mrvNQ1mpmamZqampqampqampmpmamZqZmpqampqaqqlhqlZVRDMzIyIiIiIzM0Zom7vtIyeZ' +
  'mZmZmZqZmZmamZmZqampqamZqqmqqqqqqqdhi2ZlZERDMzIiIiIjRGaJu8z6MyOZqampqamZqZmpqampmZmZmZmZmZmampqaqoVSPVZmVUVFRDMj' +
  'IiM1Z4mbvM73IyJamZmZmpmZmZmampqZqampqampmampqqqqunRTG6RmZWVlZlRDQ1V4qqq7zM/kMiI0eKqpqqmpqampqampmpmampqZmpqamqqq' +
  'mFQ0BMZGZlZmZmZWZ4mrq7u8yv+jMiIiJFiamZqamZmZmZqZqqmpqampqamqqqqWVkQzIZxUdmZmZneImaq7u8vMnf9TMjIiIjNXmqmpqZmpqamp' +
  'mZqZmZmamZmaqoU0RUMSITukR2ZWVmiZmquru7vJz/sjIiISESIjRoqqmZmZmZmZmaqpqZmpqamplkMyNEIhIhbLRHZlZmeZqrq6urub//UyIiIi' +
  'ICIiI0WKqampqampmZqamZqZmpqHVCISNCIhEhKMtTZWVlZ5q6qqq7i//6IyIiISEBISIiM1eZqZmZqZqZmpqampqpdkMiASIyIhISE63GNlZmVn' +
  'mZmry3r//1IyIiIiIREhIRIiNHipmampmZqZmpmZhlZDIgAiEyMRERIUrdglZmVVZ5q8tp//9yMiIhIiEREREgESIiRYmZmZmZmpqamGRWMRIQFB' +
  'EjERIBEhW96jZ3Zmeau7eP//kjIhISEiIRERIRARISIzaKmpmZmamYYzNjEBEQIxAxABAAESFs39Vnd4iauon//7IiISERIiEREREhABERIiI1ia' +
  'qampl1IiZBARIBMxASEREBARIo3v+GeImap5///0IiIhIiIiISEhESERERIiIiNWmqmHZSIkUgECIAMhASIREQABEjre/8doiIemXv9xIhIREhIi' +
  'EREREREBERIiEhIjqZd1UyFFQRESICMxACEQEBAQESS97/+omI3kNvsiIiEhIiIiESEhISEQESIiIiEih2ZUMgJEIQESESMRABEBAAEAARJKzvus' +
  'ds90R8QSIhESIiIiERESEREAARISEiIiZVRDIRNTMRESISIhEBEREBAQEBI0nMSbuvyFeGEiIhEiIiIxESEhISEQEREiIiIiRDMiERQzIRECERIR' +
  'EAERAQAAAREiKWOJje6VdRIiERIiIiIhEREREhIRARESEiIiQzIhITRDIRERISIhEBEhEBAQEBEiJFSHnv6UUiIiISIiIiIhESEhISIhEBEhIjIi' +
  'RDIRETQzEREBERIREQAREQEBAQESIzNFn+pUEiISEiIiIiIREhISEhIRAQESEiMiQzEhEkNCIRERISEhERAREhERERERIhEinslUASIiIiIiIiIh' +
  'ISEhIiIhEBEiIiIyMxEREzQyEREBEREREQABEQERAQERIQAQbKZBABIiEiISIhIRERIREhESAAESEiIiMiEhNEMxISEREREhERABIREREBEhIAAR' +
  'MiEQAAEyIiIiIiIhISEhIiEhEBEhIiIiIhESNDMREREBEREREREAERIRARESAAEBIQAAAAAiIiIiEiIRERIREiISEAESEiIiISEiQzIhIRERERER' +
  'IREQEREREREhAAARIQAAAAASIiIiIiIRISEhESIhEBEiISIiERETRDIREREBAREREREAAQEREREAAAABIRAAAAABIiIiIhERERIRERIREAESERIi' +
  'ISEjQyEhESEREREREREQABEREREQAAARISAAAAAAIiIiIiERISEhESIhEBEiIREiEhEjIhEREREBAREREREAABEREREAAAEBEREAAAAAAiIiIiER' +
  'EhERARIREQESERIiISEzIRERERERERERIREQABERERAQEAEQISIQAAAAACIiIiERIiEhESIhEAEiIREiEhIhEREREREBAREREREBAAEBAQAAAAEQ' +
  'AiEBAAAAAAIiIhEREhERARIREQESERESISMhEREhEREREREhESEREAAREAAQEAEREREREAAAAAASMhERESEhESEhEREiIREiIiIREQERERERAQER' +
  'ERERAAABAAABAAEREREREQAAAAABEQEREhERARIREQESERESIiEhEREREREREBEREREREAAQEAAREBEhIRERERAQAAARERERESEhESEhIREiIREh' +
  'EREREREREREBAQERERERAAABAAABAAEREREREREBAAABERERERERARERERESERESISERERERESEREBEhEREREBAREBAAEBEhEREREREQABARIRER' +
  'ESEREREhERERIREREhERERERERERAAERERERAQEBAQABAAEREREREREBAQERERERERERARESERESEQERISEREREREREREBERERERERERERAQEBER' +
  'IREhESERERERERERISEREBEhIREhIREREREBAQEREREBAQEREREBEQERAAAAAAEREREREREREQERERERERERARERERESEQERISEREBEhEREREBER' +
  'EREREREREBAAEBEhIRERISERERERERERESEREREREREhIRAREhERARERERERAAEBERERERERAQAAAAEREREREREREQESEREBEhERARERERESEgAB' +
  'IRERERERIREREBERISERESERERAAEBERIREhESERIREiESERISEhERERIREiIRAR';

function badgePhoto(g: Ink, x: number, y: number, w: number, h: number) {
  const s=sheet(96,120), pixels=s.createImageData(96,120), bytes=atob(idPhoto);
  for (let i=0; i<96*120; i++) {
    const pair=bytes.charCodeAt(i>>1), gray=30+(i%2 ? pair&15 : pair>>4)*13.6, k=i*4;
    pixels.data[k]=gray+5; pixels.data[k+1]=gray+4; pixels.data[k+2]=gray-3; pixels.data[k+3]=255;
  }
  s.putImageData(pixels,0,0);
  g.fillStyle='#e8e3cc'; g.fillRect(x-4,y-4,w+8,h+8);
  g.drawImage(s.canvas,x,y,w,h); border(g,x,y,w,h,'#73786b',1.4);
  stroke(g,[[x+1,y+h-37],[x+18,y+h-21],[x+48,y+h-1]],'#efeed3aa',2);
  softSpot(g,x+17,y+h-47,26,12,'#50787b5e',-.48);
}

function badgeBarcode(g: Ink, x: number, y: number, serial: string) {
  // Each digit pair supplies the bars and gaps of an Interleaved 2 of 5 symbol.
  const patterns=['11331','31113','13113','33111','11313','31311','13311','11133','31131','13131'];
  let digits=serial.replace(/\D/g,'') || '07';
  if (digits.length%2) digits='0'+digits;
  const runs=[1,1,1,1];
  for (let i=0; i<digits.length; i+=2) for (let j=0; j<5; j++) {
    runs.push(+patterns[+digits[i]][j],+patterns[+digits[i+1]][j]);
  }
  runs.push(3,1,1);
  const unit=226/runs.reduce((sum,n)=>sum+n,0);
  g.fillStyle='#34413c';
  runs.forEach((run,i)=>{ if (i%2===0) g.fillRect(x,y,run*unit,37); x+=run*unit; });
}

function badge(g: Ink, lines: string[], back: boolean, id: string, title: string, subtitle: string, r: Random) {
  const w=g.canvas.width, h=g.canvas.height, ink='#2b413c';
  const serial=id==='ITEM-BADGE'?'01-114':id;
  g.fillStyle='#cbd0bb'; g.fillRect(0,0,w,h);
  for (let i=0; i<39; i++) {
    const p:number[][]=[];
    for (let x=0; x<=w; x+=6) p.push([x,155+i*11+4*Math.sin(x*.019+i*.29)+3*Math.sin(x*.011-i*.35)]);
    stroke(g,p,'#6c8c7b36',.8);
  }
  g.fillStyle='#3f5c53'; g.fillRect(0,0,w,86);
  print(g,'七号地下监测站',45,58,41,'#ece8cf',sans,'700');
  print(g,'SUB-07   /   PERSONNEL',w*.61,54,23,'#dce0c9',mono,'bold');
  // Register the stressed PVC lip to the moulded slot on the inspection mesh.
  g.beginPath(); g.roundRect(w*.5-80,23,160,36,15);
  g.strokeStyle='#d1d3bb'; g.lineWidth=3; g.stroke(); g.fillStyle='#555c51'; g.fill();
  if (back) {
    const bandTop=Math.round(h*.80), bandHeight=Math.round(h*.101);
    const stripe=g.createLinearGradient(0,bandTop,0,bandTop+bandHeight);
    stripe.addColorStop(0,'#342f29'); stripe.addColorStop(.38,'#51453b'); stripe.addColorStop(1,'#38342e');
    g.fillStyle=stripe; g.fillRect(0,bandTop,w,bandHeight);
    for (let i=0; i<45; i++) {
      const x=r()*w, y=bandTop+2+r()*(bandHeight-4);
      stroke(g,[[x,y],[x+12+r()*161,y+r()]],'#a59a8138',.8);
    }
    print(g,title||id,46,191,38,ink,sans,'700',w-100);
    prose(g,lines,48,219,w-100,172,32,ink);
  } else {
    badgePhoto(g,51,153,227,284);
    print(g,'人员通行证  /  ACCESS',315,141,24,'#50695e',mono,'bold');
    print(g,title||id,313,199,39,ink,sans,'700',w-365);
    if (subtitle) print(g,subtitle,315,238,20,ink,sans,'500',w-366);
    stroke(g,[[315,254],[w-47,254]],'#819589',1.4);
    prose(g,lines,315,268,w-367,219,29,ink);
    print(g,id==='ITEM-BADGE'?'林致远　 LIN-01':id,50,479,24,ink,mono,'bold',236);
  }
  const barcodeY=back?h*.66:h-102;
  badgeBarcode(g,52,barcodeY,serial);
  print(g,serial,52,barcodeY+61,18,ink,mono);
  print(g,back?'背面   /   RETURN TO DUTY OFFICE':'正面   /   设备科制证室',w*.51,h-36,22,ink,mono,'bold',w*.44);
  // Thin PVC delamination, a transferred grate edge and short abrasion on top.
  border(g,9,9,w-18,h-18,'#faf7da77',3); border(g,13,13,w-26,h-26,'#58675766',1.4);
  softSpot(g,w-13,h*.54,24,h*.32,'#85593486',.05);
  const sheen=g.createLinearGradient(w*.06,0,w*.87,h);
  sheen.addColorStop(0,'#fffbea05'); sheen.addColorStop(.37,'#fffbea00'); sheen.addColorStop(.42,'#fffce91e');
  sheen.addColorStop(.48,'#fffbea03'); sheen.addColorStop(1,'#fffbea00');
  g.fillStyle=sheen; g.fillRect(0,0,w,h);
  for (let i=0; i<190; i++) {
    const x=r()*w, y=r()*h, edge=Math.min(x,w-x,y,h-y), length=2+r()**3*(edge<28?76:29);
    stroke(g,[[x,y],[x+length,y-length*(.24+r()*.4)]],edge<28?'#fff5d991':'#ececdb4a',.4+r()*.8);
  }
}

export function createDocumentTexture(lines:string[], options:EvidencePrintOptions={}) {
  const {kind='paper',side='front',id='SUB-07',title='',subtitle=''}=options;
  return cached(JSON.stringify(['print',kind,side,id,title,subtitle,lines]),() => {
    const [w,h]=layout(kind), g=sheet(w,h), r=seededRandom(hash(id+side));
    const back=side==='back', brass=kind==='metal_plate', blue=kind==='blueprint';
    if (kind==='badge') {
      badge(g,lines,back,id,title,subtitle,r); printGrain(g,w,h,.46); return g;
    }
    if (brass) brassStock(g,w,h,r);
    else paperStock(g,w,h,blue,back,id);
    const ink=blue?'#dfede5':brass?'#3e3927':'#373b32', left=brass?70:53;
    border(g,24,24,w-48,h-48,blue?'#b4dee1ad':brass?'#665a3c':'#78755c80',1.7);
    if (brass) { g.shadowOffsetY=1.5; g.shadowColor='#ecd59b'; }
    print(g,'SUB-07  /  '+id,left,65,21,ink,mono,'bold',w*.53);
    print(g,back?'REVERSE  /  背面':brass?'INSTRUMENT SHOP  /  仪表室':'STATION RECORD  /  原件',w*.61,64,17,ink,mono,'500',w*.305);
    print(g,title||id,left,122,brass?49:42,ink,sans,'700',w-left*2);
    let top=150;
    if (!back && kind==='strip_chart') { chart(g,w,h); top=h*.60; }
    if (!back && blue) { blueprint(g,w,h); top=h*.60; }
    if (!back && subtitle) {
      print(g,subtitle,left,top+17,20,ink,sans,'500',w-left*2);
      top+=33;
    }
    if (kind==='paper') {
      for (let y=top+43; y<h-124; y+=41) stroke(g,[[left,y],[w-left,y]],'#70786839');
      stroke(g,[[left+13,top+5],[left+13,h-123]],'#aa6b5a53');
    }
    const inset=kind==='paper'?left+24:left+2, bottom=kind==='paper'?h-137:h-74;
    prose(g,lines,inset,top+5,w-inset-left,bottom-top-5,brass?37:kind==='paper'?29:25,ink);
    if (kind==='paper') archiveStamp(g,w-249,h-109,r);
    print(g,'07  /  '+(back?'B':'A')+'     '+id,left,h-45,17,ink,mono,'500',w*.55);
    if (blue) print(g,'S07-H/5   /   1998 · REV 2001',w*.60,h-44,16,ink,mono,'500',w*.32);
    g.shadowOffsetY=0; g.shadowColor='transparent';
    printGrain(g,w,h,brass?.55:.77);
    return g;
  });
}

// The viewer modulates this black-backed emission independently on each face.
export function createUvOverlayTexture(uvLines:string[], options:EvidencePrintOptions={}) {
  const {kind='paper',side='front',id='SUB-07'}=options;
  return cached(JSON.stringify(['uv',kind,side,id,uvLines]),() => {
    const [w,h]=layout(kind), g=sheet(w,h), r=seededRandom(hash(id+'/uv/'+side));
    g.fillStyle='#000'; g.fillRect(0,0,w,h);
    if (!uvLines.length) return g;
    const metal=kind==='metal_plate', s=sheet(Math.ceil(w*.80),Math.ceil(h*.35));
    const handwriting='"KaiTi", "STKaiti", "AR PL UKai CN", "Noto Serif CJK SC", serif';
    const {rows,size,leading}=fitText(s,uvLines,s.canvas.width-13,s.canvas.height-10,Math.min(50,h*.076),handwriting);
    s.fillStyle=metal?'#c4a8ff':'#ceb8ff';
    rows.forEach((row,i)=>{
      let x=3;
      for (const glyph of row) {
        const advance=s.measureText(glyph).width;
        s.save(); s.translate(x,size+i*leading+(r()-.5)*1.8); s.rotate((r()-.5)*.037);
        s.globalAlpha=.72+r()*.28; s.fillText(glyph,0,0); s.restore();
        x+=advance;
      }
    });
    // Ink wicks into the stock. Scribe marks in lacquer retain directional skips.
    s.globalCompositeOperation='destination-out';
    for (let i=0; i<2300; i++) {
      s.fillStyle=i%4?'#0005':'#000a';
      s.fillRect(r()*s.canvas.width,r()*s.canvas.height,metal?2+r()*6:.45+r()*1.3,.4+r()*.9);
    }
    g.save(); g.translate(w*.10,h*(kind==='badge'&&side==='back'?.16:.52)); g.rotate(metal?-.026:-.043);
    g.shadowColor='#8851ed'; g.shadowBlur=metal?2.6:4.5; g.globalAlpha=.78;
    g.drawImage(s.canvas,0,0); g.shadowBlur=0;
    g.globalAlpha=.21; g.drawImage(s.canvas,metal?1.4:-1,1.2); g.globalAlpha=.90; g.drawImage(s.canvas,0,0);
    g.restore();
    return g;
  });
}

export type CrtMode = 'terminal' | 'oscilloscope' | 'off';
const crtPlates = new Map<CrtMode,HTMLCanvasElement>();
let faceplate: HTMLCanvasElement | undefined;

function crtPlate(mode: CrtMode) {
  const existing=crtPlates.get(mode);
  if (existing) return existing;
  const g=sheet(640,384), off=mode==='off';
  const glass=g.createRadialGradient(301,170,16,316,192,359);
  glass.addColorStop(0,off?'#151c19':'#284536'); glass.addColorStop(.73,off?'#0d1513':'#172e25');
  glass.addColorStop(1,off?'#090f0e':'#0c1815');
  g.fillStyle=glass; g.fillRect(0,0,640,384);
  softSpot(g,178,43,181,15,off?'#77938a12':'#92b79e0d',-.11);
  if (!off) {
    print(g,mode==='terminal'?'SUB-07   /   ACCESS CONTROL':'SUB-07   /   DUAL TRACE',26,40,24,'#ace4b1',mono,'bold');
    if (mode==='terminal') {
      g.shadowColor='#64bb80'; g.shadowBlur=2.6;
      ['AUDIT CONSOLE   01','14 NOV 2001','','> ACCESS_LOG','> OVERRIDE_MAINT','','TOKEN REQUIRED  _']
        .forEach((s,i)=>print(g,s,33,88+i*30,23,'#93d69e',mono));
      g.shadowBlur=0;
    } else {
      for (let x=28; x<=613; x+=39) stroke(g,[[x,65],[x,300]],'#749c793f');
      for (let y=66; y<=300; y+=24) stroke(g,[[27,y],[613,y]],'#749c793f');
      for (let x=28; x<=613; x+=7.8) stroke(g,[[x,181],[x,186]],'#87aa835f');
      for (let y=66; y<=300; y+=4.8) stroke(g,[[318,y],[323,y]],'#87aa835f');
    }
  }
  printGrain(g,640,384,off?.15:.22);
  crtPlates.set(mode,g.canvas);
  return g.canvas;
}

function crtRaster() {
  if (faceplate) return faceplate;
  const g=sheet(640,384), r=seededRandom(414);
  g.fillStyle='#02100832';
  for (let y=0; y<384; y+=3) g.fillRect(0,y,640,1);
  for (let i=0; i<350; i++) {
    const x=r()*640, y=r()*384;
    g.fillStyle=i%3?'#08140d38':'#b3c2ab2e'; g.fillRect(x,y,.6+r(),.7);
  }
  faceplate=g.canvas; return faceplate;
}

export function drawCrtFrame(g:Ink, mode:CrtMode, statusText:string, phase=60, freq=42.5, ratio=1.5, t=0) {
  g.save(); g.scale(g.canvas.width/640,g.canvas.height/384);
  g.drawImage(crtPlate(mode),0,0);
  if (mode==='oscilloscope') {
    const angle=THREE.MathUtils.degToRad(phase);
    for (let ch=0; ch<2; ch++) {
      g.beginPath();
      for (let x=0; x<=582; x+=2) {
        const seconds=x/582*.08+t;
        const a=TAU*42.5*seconds+Math.PI/3, b=TAU*freq*seconds+angle;
        const v=ch ? (Math.sin(a)+Math.sin(b)+.23*(Math.sin(TAU*63.75*seconds+Math.PI/3)+Math.sin(TAU*freq*ratio*seconds+angle)))*.51 : Math.sin(a);
        const y=(ch?247:131)-v*39;
        if (x) g.lineTo(28+x,y); else g.moveTo(28+x,y);
      }
      g.lineJoin='round';
      g.strokeStyle=ch?'#d6a25149':'#62d87e4a'; g.lineWidth=5.4; g.stroke();
      g.strokeStyle=ch?'#edc780':'#aff5bb'; g.lineWidth=1.65; g.stroke();
    }
  }
  if (mode!=='off') {
    print(g,statusText,27,355,22,'#b2e5af',mono,'bold',582);
    g.drawImage(crtRaster(),0,0);
  }
  g.restore();
}
// A private canvas per instrument allows independent live trace updates.
export function createCrtScreenTexture(mode:CrtMode,statusText:string) {
  const g=sheet(640,384);drawCrtFrame(g,mode,statusText);
  const t=texture(g,true);t.generateMipmaps=false;t.minFilter=THREE.LinearFilter;return t;
}

export function disposeMeshResources(root:THREE.Object3D) {
  const geometries=new Set<THREE.BufferGeometry>(), materials=new Set<THREE.Material>(), textures=new Set<THREE.Texture>();
  root.traverse(obj=>{
    const mesh=obj as THREE.Mesh;
    if(mesh.geometry)geometries.add(mesh.geometry);
    if(mesh.material)for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material])materials.add(m);
    if(obj instanceof THREE.InstancedMesh)obj.dispose();
  });
  for(const m of materials){
    for(const v of Object.values(m))if(v instanceof THREE.Texture)textures.add(v);
    m.dispose();
  }
  for(const t of textures)t.dispose();
  for(const geo of geometries)geo.dispose();
}

type ArtifactSide = 'front' | 'back';
const scriptFont = '"STXingkai", "FZShuti", "Kaiti SC", "KaiTi", "STKaiti", "AR PL UKai CN", "Noto Serif CJK SC", serif';
const songFont = '"SimSun", "Songti SC", "Noto Serif CJK SC", serif';

// Partial friction ridges register where a finger pad carried pressure. The gaps and
// displaced double impression survive both the blood transfer and the UV exposure.
function fingerPad(g: Ink, x: number, y: number, rx: number, ry: number, angle: number, dye: string, r: Random) {
  g.save();
  g.translate(x,y); g.rotate(angle); g.scale(rx,ry);
  g.beginPath(); g.ellipse(0,0,1,1,0,0,TAU); g.clip();
  softSpot(g,-.08,.12,1.35,1.2,dye);
  g.strokeStyle=dye;
  for (let i=1; i<23; i++) {
    const radius=i*.067;
    g.beginPath();
    g.ellipse(-.12+radius*.12,.14,radius*.91,radius,.17,r()*.64,TAU-.12-r()*.38);
    g.lineWidth=.019+r()*.015; g.stroke();
  }
  g.restore();
}

function palmTransfer(g: Ink, x: number, y: number, scale: number, angle: number, r: Random) {
  g.save(); g.translate(x,y); g.rotate(angle); g.scale(scale,scale);
  const dye='rgba(255,255,255,.78)';
  fingerPad(g,-13,5,14,29,-.55,dye,r);
  fingerPad(g,12,17,15,17,.26,dye,r);
  fingerPad(g,1,-14,23,10,.05,dye,r);
  for (const [fx,fy,tilt,len] of [[-29,-9,-.83,34],[-18,-24,-.29,43],[-5,-29,-.08,49],[9,-27,.12,44],[21,-20,.28,34]]) {
    g.save(); g.translate(fx,fy); g.rotate(tilt);
    fingerPad(g,0,-len,4.8,8.1,-.06,dye,r);
    fingerPad(g,.7,-len*.62,4.1,6.7,0,'#ffffff8f',r);
    softSpot(g,0,-len*.25,4.1,8.8,'#ffffff94');
    g.restore();
  }
  g.restore();
}

function heelTransfer(g: Ink, x: number, y: number, angle: number, r: Random) {
  g.save(); g.translate(x,y); g.rotate(angle); g.scale(1.22,1.18);
  for (let i=0; i<52; i++) {
    const px=(r()+r()-1)*26, py=20+r()*9;
    stroke(g,[[px,py],[px-2,py+7],[px-4,py+9+r()**2*27]],'#ffffff44',.7+r()*2.4);
  }
  const heel=new Path2D('M-25 -16 Q0 -23 25 -15 L23 12 Q20 32 0 34 Q-23 31 -25 12 Z');
  g.clip(heel);
  softSpot(g,-9,15,47,38,'#ffffffc4',.25);
  for (let row=-3; row<5; row++) {
    for (const sign of [-1,1]) {
      const h=row*10+r()*1.4;
      stroke(g,[[sign*3,h+4],[sign*13,h],[sign*27,h-7]],'#ffffffd4',3.5+r()*2);
    }
  }
  for (let i=0; i<66; i++) {
    const px=r()*56-28, py=r()*56-22;
    stroke(g,[[px,py],[px-2,py+7+r()*17]],'#ffffff42',.5+r()*1.7);
  }
  g.restore();
}

function bloodDeposits() {
  const g=sheet(512,1024), r=seededRandom(71114);
  const center=(y:number)=>219+35*Math.sin(y/153)+y*.047;
  // High pressure at the shoulder and hip leaves lobed deposits on one side of
  // the path. The trailing cloth only catches the high points in the floor.
  for (const [offset,cy,rx,ry,angle] of [[-36,132,48,92,-.17],[18,199,32,68,.12],[-39,414,35,75,.2],
    [31,574,49,103,-.20],[-70,737,19,57,.31],[14,852,24,67,.16]]) {
    g.save(); g.translate(center(cy)+offset,cy); g.rotate(angle);
    for (let pass=0; pass<6; pass++) {
      const points=new Path2D(), scale=1-pass*.085;
      for (let j=0; j<=100; j++) {
        const a=j/100*TAU, contour=scale*(.93+.13*Math.sin(3*a+.54)+.07*Math.sin(7*a+cy)+.04*r());
        const x=rx*contour*Math.cos(a), y=ry*contour*Math.sin(a);
        if (j) points.lineTo(x,y); else points.moveTo(x,y);
      }
      g.fillStyle='#ffffff40'; g.fill(points);
    }
    g.restore();
  }
  const tracks=[[-35,30],[34,22],[-74,7]];
  for (const [offset,width] of tracks) for (let i=0; i<145; i++) {
    const start=24+r()**1.35*676, len=32+r()**1.2*(975-start);
    const spread=(r()+r()-1)*width*2, phase=r()*TAU, points=[];
    for (let j=0; j<=22; j++) {
      const t=j/22, y=start+t*len;
      points.push([center(y)+offset+spread+10*Math.sin(y/110+phase)+4*Math.sin(t*8+phase),y]);
    }
    g.lineCap='round';
    stroke(g,points,'rgba(255,255,255,'+(.08+r()*.32)+')',.7+r()**2*9);
  }
  for (let i=0; i<120; i++) {
    const y=56+r()**1.25*889, x=center(y)+(r()+r()-1)*161;
    const radius=.6+r()**3*4;
    ellipse(g,x,y,radius,radius*(1+r()*2),'#ffffffa2',r()*.74-.37);
  }
  heelTransfer(g,126,196,-.32,r); heelTransfer(g,336,386,.20,r);
  heelTransfer(g,139,626,-.21,r); heelTransfer(g,348,830,.34,r);
  return g;
}

let dragMaps: { color: THREE.CanvasTexture; rough: THREE.CanvasTexture; uv: THREE.CanvasTexture } | undefined;
function bloodMaps() {
  if (dragMaps) return dragMaps;
  const deposits=bloodDeposits(), {width:w,height:h}=deposits.canvas;
  const r=seededRandom(47613), pooling=noise(w,h,31,74,r), tooth=noise(w,h,191,317,r);
  const base=sheet(w,h), detail=sheet(w,h), fluorescence=sheet(w,h);
  const density=deposits.getImageData(0,0,w,h).data;
  palmTransfer(deposits,395,293,.94,.24,r);
  palmTransfer(deposits,98,799,1.15,-.38,r);
  const trace=deposits.getImageData(0,0,w,h).data;
  const color=base.createImageData(w,h), rough=detail.createImageData(w,h), glow=fluorescence.createImageData(w,h);
  for (let y=0,i=0; y<h; y++) for (let x=0; x<w; x++,i+=4) {
    const s=density[i+3]/255, grain=r(), pit=tooth(x,y), pool=pooling(x,y);
    const contact=clamp(.72+.49*pit+.34*pool+.34*(grain-.5))*mix(.36,1,ramp(-.83,-.12,pit+.48*pool));
    const wet=ramp(-.12,.64,pool+.31*pit)*(1-ramp(.52,.97,s))*ramp(.06,.34,s);
    const oxide=clamp(.58-.53*s+.27*pool+.19*grain);
    color.data[i]=54+65*oxide-16*wet; color.data[i+1]=15+34*oxide-7*wet;
    color.data[i+2]=17+14*oxide-5*wet; color.data[i+3]=255*s*contact;
    const gloss=mix(.80+.11*grain,.21+.06*grain,wet);
    rough.data[i]=rough.data[i+1]=rough.data[i+2]=255*mix(1,gloss,ramp(.01,.24,s));
    rough.data[i+3]=255;
    const exposure=trace[i+3]/255, bright=clamp(.35+.48*pool+.29*grain+.22*exposure);
    glow.data[i]=36+93*bright; glow.data[i+1]=136+108*bright; glow.data[i+2]=218+37*bright;
    glow.data[i+3]=255*clamp(exposure**.86*contact*(.63+.63*bright));
  }
  base.putImageData(color,0,0); detail.putImageData(rough,0,0); fluorescence.putImageData(glow,0,0);
  dragMaps={color:texture(base,true),rough:texture(detail,false),uv:texture(fluorescence,true)};
  return dragMaps;
}

export const createBloodDragTexture = () => bloodMaps().color.clone();
export const createBloodDragRoughnessTexture = () => bloodMaps().rough.clone();
export const createUvBloodLuminolTexture = () => bloodMaps().uv.clone();

export function createBloodDragPBR() {
  return new THREE.MeshStandardMaterial({
    name:'Transferred blood', map:createBloodDragTexture(), roughnessMap:createBloodDragRoughnessTexture(),
    roughness:1, transparent:true, depthWrite:false, polygonOffset:true, polygonOffsetFactor:-2,
  });
}

// Drive opacity with the UV beam's local exposure (0 in white light, 1 under 365 nm).
export function createUvBloodLuminolMaterial(underUv = false) {
  return new THREE.MeshBasicMaterial({
    name:'365 nm blood trace', map:createUvBloodLuminolTexture(), transparent:true, opacity:underUv?1:0,
    blending:THREE.AdditiveBlending, depthWrite:false, toneMapped:false, polygonOffset:true, polygonOffsetFactor:-3,
  });
}

export function createFingernailScratchTexture() {
  return cached('doorframe-gouges',()=>{
    const g=sheet(384,768), r=seededRandom(6061);
    for (const [cx,cy,reach,tilt] of [[135,48,352,.13],[227,260,389,-.16],[75,508,202,.17]]) {
      g.save(); g.translate(cx,cy); g.rotate(tilt);
      for (let nail=0; nail<4; nail++) {
        const x=(nail-1.5)*16+r()*4, y=r()*32, length=reach*(.62+.27*Math.sin((nail+1)*.82)+r()*.16);
        const slip=.54+r()*.16, split=6+r()*8;
        const points:number[][]=[];
        for (let j=0; j<=30; j++) {
          const t=j/30;
          points.push([x+Math.sin(t*3.7)*12+(nail-1.5)*t*t*11+ramp(slip,slip+.05,t)*split+r()*2.0,y+t*length]);
        }
        for (let j=1; j<points.length; j++) {
          const [px,py]=points[j], from=points[j-1], t=j/30;
          const width=.4+3.5*Math.sin(t**.7*Math.PI);
          stroke(g,[from,[px,py]],'#241f1bbd',width*2.5);
          stroke(g,[[from[0]+1,from[1]],[px+1,py]],'#b5b4a5',width);
          stroke(g,[[from[0]-.57,from[1]],[px-.57,py]],'#505351',width*.43);
          if (r()>.63) stroke(g,[from,[px+.6,py]],'#e8e4ce',.7);
          if (r()<.36) {
            const size=.65+r()**2*2.8;
            ellipse(g,px-1,py,size*1.25,size*2.6,'#643021',.13);
            ellipse(g,px+r()*9-5,py+3,.7+r(),.7+r(),'#50221c');
            if (t>.61) stroke(g,[[px-2,py],[px-4,py+4],[px-5,py+9+r()*8]],'#6e382867',size);
          }
        }
      }
      g.restore();
    }
    return g;
  });
}

export function createCalendarTexture() {
  return cached('dorm-calendar-20011114',()=>{
    const w=640,h=860,g=sheet(w,h),r=seededRandom(20011114);
    paperStock(g,w,h,false,false,'DOR-04');
    g.fillStyle='#6e332d'; g.fillRect(0,0,w,117);
    border(g,17,15,w-34,84,'#c6ae84',2);
    g.textAlign='center';
    print(g,'七号站职工日历',320,73,42,'#e5d4ae',songFont,'700');
    for (const x of [39,601]) fastener(g,x,44,6,r);
    print(g,'公元二〇〇一年　辛巳年',320,179,30,'#554b3b',songFont);
    print(g,'十一月',320,281,70,'#44392c',songFont,'700');
    print(g,'14',316,610,325,'#332f28','Georgia, "Times New Roman", serif','bold',480);
    print(g,'星期三',320,728,54,'#4a4031',songFont,'600');
    stroke(g,[[54,761],[586,761]],'#916752',1.5);
    print(g,'七号站职工服务社　　日历第 318 页',320,814,22,'#735948',songFont);
    g.setLineDash([4,5]); stroke(g,[[8,122],[632,122]],'#71634f79'); g.setLineDash([]);
    for (let i=0; i<3; i++) stroke(g,[[2,850+i*3],[315,853+i*2],[637,849+i*3]],'#96866c92',1);
    g.save(); g.translate(315,454); g.rotate(-.095);
    for (let pass=0; pass<4; pass++) {
      const points=[];
      for (let i=0; i<=78; i++) {
        const a=-2.18+pass*.16+i/78*(TAU+(pass===2?.73:.14)), wobble=6*Math.sin(3*a+pass*.39)+r()*2.7;
        points.push([Math.cos(a)*(236+pass*2.5+wobble)+6*Math.sin(2*a)+pass*1.9,Math.sin(a)*(248+pass*1.7+wobble)-pass*2]);
      }
      stroke(g,points,pass%3?'#963324a6':'#75271ed9',3+r()*4.2);
    }
    stroke(g,[[-157,-208],[-117,-231],[-79,-245],[-29,-251],[28,-247],[73,-232]],'#8b3025b5',6.2);
    g.restore(); printGrain(g,w,h,.58);
    return g;
  });
}

// Four period photographs share one JPEG-compressed TIFF. Synchronous decoding keeps
// the snapshot, its reflection and the first monitor frame available on the first draw.
let negatives: HTMLCanvasElement | undefined;
function drawNegative(g: Ink, index: number, x: number, y: number, w: number, h: number, cropLeft=0) {
  if (!negatives) {
    const bytes=Uint8Array.from(atob(contactSheet),c=>c.charCodeAt(0));
    const {width,height,data}=new TIFFLoader().parse(bytes.buffer);
    if (!data || !width || !height) throw new Error('Invalid SUB-07 photographic plate');
    const s=sheet(width,height), pixels=s.createImageData(width,height);
    pixels.data.set(data); s.putImageData(pixels,0,0); negatives=s.canvas;
  }
  const sw=negatives.width/2, sh=negatives.height/2;
  g.drawImage(negatives,(index%2+cropLeft)*sw,Math.floor(index/2)*sh,sw*(1-cropLeft),sh,x,y,w,h);
}

function feedPlate(camCode: string, roomName: string) {
  const room=roomName+' '+camCode;
  if (/宿舍|医务|DOR[M-]/i.test(room)) return 2;
  if (/隔离|感官|ISO/i.test(room)) return 3;
  if (/走廊|主廊|COR/i.test(room)) return 1;
  return /0?2$/.test(camCode)?2:/0?3$/.test(camCode)?3:1;
}

function monitorFigure(g: Ink, x: number, foot: number, height: number, strength: number) {
  g.save(); g.translate(x,foot); g.scale(height/100,height/100); g.globalAlpha=strength;
  softSpot(g,2,-1,19,3.2,'#151515a8',.08);
  softSpot(g,5,3,19,7,'#15151570',.34);
  g.filter='blur(.85px)';
  const coat=g.createLinearGradient(-15,0,14,0);
  coat.addColorStop(0,'#424242'); coat.addColorStop(.30,'#333'); coat.addColorStop(.82,'#202020'); coat.addColorStop(1,'#323232');
  g.fillStyle='#303030';
  g.fill(new Path2D('M-10 -46 L10 -48 8 -26 11 -3 15 -1 14 1 5 1 1 -23 -2 -35 -4 -20 -4 -2 -6 0 -16 0 -15 -3 -10 -5 -11 -23 Z'));
  g.fillStyle=coat;
  g.fill(new Path2D('M-6 -83 Q-14 -82 -15 -73 L-18 -53 -16 -45 -13 -45 -10 -61 -10 -41 Q0 -38 11 -43 L10 -64 14 -49 18 -50 14 -71 Q13 -78 6 -81 L4 -85 Z'));
  ellipse(g,-1,-89,6.8,9.3,'#333',-.14);
  softSpot(g,-4,-89,4.8,6.3,'#7575758a',.17);
  stroke(g,[[-9,-75],[-11,-64],[-12,-56]],'#84848448',1);
  g.restore();
}

let monitorNoise: HTMLCanvasElement | undefined;
function cctvNoise() {
  if (monitorNoise) return monitorNoise;
  const g=sheet(192,96), p=g.createImageData(192,96), r=seededRandom(2004);
  for (let y=0,i=0; y<96; y++) for (let x=0; x<192; x++,i+=4) {
    const value=r()>.56?232:15;
    p.data[i]=p.data[i+1]=p.data[i+2]=value;
    p.data[i+3]=y%3===0?27+r()*24:r()*26;
  }
  g.putImageData(p,0,0); return monitorNoise=g.canvas;
}

export function drawCctvFeedFrame(g: Ink, camCode: string, roomName: string, hasFigure: boolean,
                                 glitch: number | boolean, timeSec: number) {
  const w=640,h=480,plate=feedPlate(camCode,roomName);
  const t=Number.isFinite(timeSec)?Math.max(0,timeSec):0, field=Math.floor(t*12.5);
  const interference=clamp(Number(glitch)), r=seededRandom(field+plate*191);
  g.save(); g.setTransform(g.canvas.width/w,0,0,g.canvas.height/h,0,0);
  drawNegative(g,plate,0,0,w,h);
  if (hasFigure) {
    const [x,y,size]=plate===1?[352,144,67]:plate===2?[369,268,115]:[286,248,126];
    const phase=t%5.6;
    if (phase<2.45) monitorFigure(g,x,y,size,.84*(1-ramp(1.75,2.45,phase)));
  }
  const dy=Math.floor(r()*92), dx=Math.floor(r()*185);
  g.save(); g.translate(-dx,-dy);
  g.fillStyle=g.createPattern(cctvNoise(),'repeat')!; g.fillRect(dx,dy,w,h); g.restore();
  const flyback=(t*76)%551-35;
  const band=g.createLinearGradient(0,flyback,0,flyback+35);
  band.addColorStop(0,'#eeeeee00'); band.addColorStop(.86,'#eeeeee0a'); band.addColorStop(1,'#1111110d');
  g.fillStyle=band; g.fillRect(0,flyback,w,35);
  if (interference>.01) for (let i=0; i<1+interference*8; i++) {
    const y=Math.floor(r()*h), height=1+Math.floor(r()*interference*12);
    g.save(); g.beginPath(); g.rect(0,y,w,height); g.clip();
    drawNegative(g,plate,(r()-.50)*(8+58*interference),0,w,h);
    g.fillStyle=r()<.5?'#f4f4f459':'#14141466'; g.fillRect(0,y,w,1); g.restore();
  }
  const stamp=new Date(Date.UTC(2004,10,14,23)+Math.floor(t)*1000).toISOString();
  g.shadowColor='#171717'; g.shadowOffsetX=1.4; g.shadowOffsetY=1.5;
  print(g,camCode+'   '+roomName,22,37,22,'#dcdcd5',mono,'bold',477);
  print(g,'录像',565,37,18,'#dcdcd5',sans,'600');
  print(g,stamp.slice(0,10).replaceAll('-','.')+'  '+stamp.slice(11,19),22,457,23,'#dcdcd5',mono,'bold');
  g.restore();
}

export function createCctvFeedTexture(camCode: string, roomName: string, hasFigure: boolean, timeSec: number) {
  const g=sheet(640,480);
  drawCctvFeedFrame(g,camCode,roomName,hasFigure,0,timeSec);
  const map=texture(g,true);
  map.generateMipmaps=false; map.minFilter=THREE.LinearFilter;
  return map;
}

function handwriting(g: Ink, lines: string[], x: number, y: number, w: number, h: number,
                     maxSize: number, color: string, r: Random, hurried=false) {
  const {rows,size,leading}=fitText(g,lines,w-14,h,maxSize,scriptFont);
  g.save();
  g.fillStyle=color;
  g.shadowColor=color;
  g.shadowBlur=hurried ? 1.4 : .85;
  rows.forEach((row,i)=>{
    // Real handwritten lines never align to an identical pixel left-margin or uniform slope
    let pen=x+2+(r()-.35)*(hurried ? 26 : 11);
    const slope=(r()-.5)*(hurried?.058:.016);
    const lineStart=pen;
    const baseY=y+size+i*leading+(r()-.5)*(hurried?8:3);
    for (const glyph of row) {
      const advance=g.measureText(glyph).width;
      const sx=.92+r()*(hurried?.18:.10), sy=.90+r()*(hurried?.20:.11);
      const skew=hurried ? -.17+(r()-.5)*.09 : -.09+(r()-.5)*.04;
      const gy=baseY+(pen-x-w/2)*slope+(r()-.5)*size*(hurried?.15:.05);
      g.save();
      g.translate(pen,gy);
      g.rotate((r()-.5)*(hurried?.20:.065));
      g.transform(sx, (r()-.5)*(hurried?.06:.02), skew, sy, 0, 0);
      g.globalAlpha=.72+r()*.26;
      g.fillText(glyph,0,0);
      // Subtle ballpoint/graphite double-pressure overstrike on hurried writing
      if (hurried && r()<.32) {
        g.globalAlpha=.28;
        g.fillText(glyph,.7,-.5);
      }
      g.restore();
      pen+=advance*(sx*(hurried?.94+r()*.11:.97+r()*.05));
    }
    // Frantic hand-scratched underline on key warnings in hurried notes
    if (hurried && (i===0 || i===rows.length-1) && pen-lineStart>size*2) {
      const uy=baseY+size*.22+(pen-x-w/2)*slope*.5;
      const segs: [number, number][]=[];
      for (let t=0; t<=8; t++) {
        const u=t/8;
        segs.push([lineStart+u*(pen-lineStart), uy+Math.sin(u*5+i)*2.4+(r()-.5)*2.6]);
      }
      stroke(g,segs,color,.9+r()*1.1);
    }
  });
  g.restore();
}

// The case reader also contains the observer's description. On inscribed objects,
// transfer the quoted writing itself when the record preserves a transcription.
function inscriptions(lines: readonly string[]) {
  const quoted=lines.flatMap(line=>Array.from(line.matchAll(/“([^”]+)”/gu),m=>m[1]));
  return quoted.length?quoted:[...lines];
}

function seal(g: Ink, name: string, x: number, y: number, radius: number, r: Random) {
  const stamp=sheet(152), red='#923d34';
  stamp.strokeStyle=red;
  for (const radius of [67,62]) {
    stamp.beginPath(); stamp.arc(76,76,radius,0,TAU); stamp.lineWidth=radius===67?3.4:1; stamp.stroke();
  }
  stamp.textAlign='center';
  [...name].forEach((c,i)=>{
    const a=-1.26+2.52*i/Math.max(1,name.length-1);
    stamp.save(); stamp.translate(76,76); stamp.rotate(a); print(stamp,c,0,-40,16,red,songFont,'700'); stamp.restore();
  });
  const star=new Path2D();
  for (let k=0; k<10; k++) {
    const a=k*Math.PI/5-Math.PI/2, rad=k%2?7:18;
    if (k) star.lineTo(76+rad*Math.cos(a),73+rad*Math.sin(a));
    else star.moveTo(76,55);
  }
  star.closePath(); stamp.fillStyle=red; stamp.fill(star);
  print(stamp,'七号站',76,114,16,red,songFont,'700');
  stamp.globalCompositeOperation='destination-out';
  for (let i=0; i<1250; i++) stamp.fillRect(r()*152,r()*152,.5+r()*2,.6+r());
  g.save(); g.translate(x,y); g.rotate(-.14); g.globalAlpha=.76;
  g.drawImage(stamp.canvas,-radius,-radius,2*radius,2*radius); g.restore();
}

function ruled(g: Ink, x: number, y: number, w: number, h: number, pitch: number, color: string) {
  g.strokeStyle=color; g.lineWidth=1; g.beginPath();
  for (let py=y; py<=y+h; py+=pitch) { g.moveTo(x,py); g.lineTo(x+w,py); }
  g.stroke();
}

function carbonEdge(g: Ink, w: number, h: number, back: boolean, r: Random) {
  g.save(); if (back) { g.translate(w,0); g.scale(-1,1); }
  g.setLineDash([5,4]); stroke(g,[[28,3],[28,h-3]],'#685e4d99',1.3); g.setLineDash([]);
  for (let y=30; y<h; y+=39) {
    ellipse(g,13,y,4.5,4.6,'#665f53');
    stroke(g,[[.5,y+2],[5,y-1],[10,y+.3]],'#a89a83',1.7);
    stroke(g,[[.5,y+4],[7,y+1]],'#f4e9ca',1.2);
  }
  for (let i=0; i<100; i++) {
    const py=r()*h; stroke(g,[[22+r()*6,py],[32+r()*8,py+r()*3]],'#5b61733b',.7);
  }
  g.restore();
}

function paperRecord(g: Ink, spec: DocumentSpec, side: ArtifactSide, r: Random) {
  const {width:w,height:h}=g.canvas, back=side==='back', lines=back?spec.backText:spec.frontText;
  paperStock(g,w,h,false,back,spec.id);
  const hasUv=!!(back?spec.uvBackText:spec.uvFrontText)?.length;
  const bottom=hasUv?h*.61:h*.89;
  if (spec.kind==='blood_note') {
    // Raw 2001 hospital kraft medicine-bag inner lining tint
    const kraft=g.createLinearGradient(0,0,w,h);
    kraft.addColorStop(0,'rgba(148,116,74,.30)');
    kraft.addColorStop(.5,'rgba(162,130,86,.18)');
    kraft.addColorStop(1,'rgba(116,87,52,.34)');
    g.fillStyle=kraft; g.fillRect(0,0,w,h);
    // Faint reversed pharmacy bag print bleeding through from the outer side of the paper
    g.save();
    g.translate(w,0); g.scale(-1,1); g.globalAlpha=.11;
    border(g,56,64,w-112,h-128,'#4f3622',2.5);
    g.textAlign='center';
    print(g,'七号站职工医务室 · 处方发药袋',w*.5,132,30,'#4c301c',songFont,'700');
    stroke(g,[[86,158],[w-86,158]],'#533622',1.6);
    print(g,'药名：__________________    规格：________',w*.5,230,22,'#553925',songFont);
    print(g,'用法：每日 ____ 次    每次 ____ 片 / 支',w*.5,296,22,'#553925',songFont);
    print(g,'遵医嘱服用 · 切勿交与他人',w*.5,h-104,22,'#533622',songFont);
    g.restore();

    softSpot(g,96,200,239,202,'#6e502c48',.51);
    softSpot(g,w*.81,h*.75,130,98,'#60412257',-.32);
    // Realistic 4-fold cross creases ("折了四折") with shadow valley + lit ridge
    const vFold=g.createLinearGradient(w*.49-12,0,w*.49+12,0);
    vFold.addColorStop(0,'transparent'); vFold.addColorStop(.44,'rgba(44,31,18,.26)');
    vFold.addColorStop(.55,'rgba(245,230,196,.34)'); vFold.addColorStop(1,'transparent');
    g.fillStyle=vFold; g.fillRect(w*.49-12,0,24,h);
    const hFold=g.createLinearGradient(0,h*.48-12,0,h*.48+12);
    hFold.addColorStop(0,'transparent'); hFold.addColorStop(.45,'rgba(44,31,18,.28)');
    hFold.addColorStop(.56,'rgba(245,230,196,.32)'); hFold.addColorStop(1,'transparent');
    g.fillStyle=hFold; g.fillRect(0,h*.48-12,w,24);
    for (const [x,y,ang,len] of [[72,248,-.57,630],[192,820,-1.03,620],[55,647,-.25,470],[421,313,.78,511]]) {
      g.save(); g.translate(x,y); g.rotate(ang);
      stroke(g,[[0,0],[len*.41,-3],[len,0]],'#5e4b303a',4.2);
      stroke(g,[[0,2],[len*.41,-1],[len,2]],'#f7e6bf68',1.6); g.restore();
    }
    // Oxidized dried blood thumbprint & fiber-soaked stain (dark rust-maroon, never bright pink)
    const bx=back?122:w-122,by=h*.74;
    g.save(); g.translate(bx,by); g.rotate(-.40);
    softSpot(g,2,8,64,82,'rgba(82,25,18,.34)',.12);
    for (let i=0; i<66; i++) {
      const x=(r()+r()-1)*42, y=r()*58;
      stroke(g,[[x,y],[x-4,y+22],[x-12,y+31+r()*64]],'rgba(72,24,18,.26)',.8+r()*1.9);
    }
    fingerPad(g,0,0,36,52,.07,'#471611d4',r); g.restore();
    g.save(); g.translate(78,back?148:118); g.rotate(back?.028:-.038);
    handwriting(g,lines,0,0,w-162,bottom-180,46,'#24231e',r,true); g.restore();
  } else if (spec.kind==='diary') {
    ruled(g,39,116,w-77,h-163,40,'#718b8d77');
    stroke(g,[[77,51],[77,h-33]],'#ae645b83',1.6);
    print(g,back?'续页':spec.title,89,86,34,'#4d5557',scriptFont,'500',w-153);
    handwriting(g,lines,96,138,w-155,bottom-145,37,'#384854',r);
    for (let i=0; i<13; i++) softSpot(g,93+r()*29,202+r()*16,4+r()*14,1+r()*2,'#36445831',-.16);
  } else if (spec.kind==='medical') {
    const red='#924c46', edge=54;
    print(g,'七号站职工医务室',edge,91,39,red,songFont,'700');
    print(g,back?'病历续页':spec.title,edge,154,back?39:46,red,songFont,'700',w-edge*2);
    print(g,'病案室留存联     '+spec.roomId,edge,195,23,red,songFont);
    border(g,edge,227,w-edge*2,124,red,2);
    stroke(g,[[edge,279],[w-edge,279]],red); stroke(g,[[360,228],[360,278]],red);
    print(g,'类别　职工复查',edge+15,262,23,red,songFont);
    print(g,'科别　内科',381,262,23,red,songFont);
    for (const [i,word] of ['问诊','体检','留观'].entries()) {
      const x=edge+24+i*202; border(g,x,305,21,21,red,1.5); print(g,word,x+32,325,23,red,songFont);
      if (i<2) stroke(g,[[x-2,313],[x+7,321],[x+24,299]],'#3a4753',2.8);
    }
    ruled(g,edge,390,w-edge*2,bottom-382,43,'#b2756d8c');
    handwriting(g,lines,edge+11,367,w-edge*2-20,bottom-368,30,'#364554',r);
    seal(g,'职工医务室病案专用章',w-143,h-97,69,r);
  } else {
    carbonEdge(g,w,h,back,r);
    print(g,'七号封存站　机电值班组',62,82,28,'#656655',songFont);
    print(g,back?'交接续记':spec.title,60,153,47,'#34392f',songFont,'700',w-113);
    print(g,spec.subtitle,62,202,23,'#5d5f51',sans,'500',w-118);
    stroke(g,[[60,223],[w-51,223]],'#52594c',2.4);
    print(g,'登记号  '+spec.id+'      '+spec.roomId,62,262,21,'#5b6470',mono,'500',w-116);
    ruled(g,60,322,w-115,bottom-311,43,'#83867867');
    prose(g,lines,66,282,w-128,bottom-283,31,'#353c3a');
    archiveStamp(g,w-251,h-117,r);
  }
  // Micro paper-fiber texture overlaid over ink so typography looks physically absorbed into paper stock
  g.save();
  g.fillStyle='rgba(218,205,176,.22)';
  for (let i=0; i<900; i++) g.fillRect(r()*w,r()*h,.7+r()*1.8,.6+r()*1.3);
  g.restore();
  printGrain(g,w,h,.56);
}

export const photoArea = { x:42, y:47, w:684, h:684, width:768, height:936 } as const;

function instantPhoto(g: Ink, spec: DocumentSpec, side: ArtifactSide, r: Random) {
  const {x,y,w,h,width,height}=photoArea;
  paperStock(g,width,height,false,side==='back',spec.id);
  if (side==='front') {
    g.fillStyle='#efead799'; g.fillRect(0,0,width,height);
    drawNegative(g,0,x,y,w,h,.16);
    border(g,x-.5,y-.5,w+1,h+1,'#594e42b5',1.6);
    g.save(); g.textAlign='right'; g.shadowColor='#43291b'; g.shadowBlur=1.8; g.shadowOffsetY=1.1;
    g.font='bold 32px '+mono; g.lineWidth=1.9; g.strokeStyle='#764b32';
    g.strokeText('2001.11.14 23:18',x+w-15,y+h-19);
    print(g,'2001.11.14 23:18',x+w-15,y+h-19,32,'#f2af73',mono,'bold');
    g.restore();
    handwriting(g,['夜班　隔离室外'],48,745,width*.67,57,38,'#50534d',r);
    print(g,spec.roomId+'   /   014',51,881,19,'#79796d',mono);
    g.save(); g.translate(697,804); g.rotate(.17);
    fingerPad(g,0,0,23,31,-.32,'#53504768',r); g.restore();
  } else {
    g.fillStyle='#363b3b'; g.fillRect(39,38,width-78,312);
    for (let i=0; i<145; i++) {
      const px=40+r()*(width-82), py=43+r()*303;
      stroke(g,[[px,py],[px+4+r()*24,py+1]],'#a1a19021',.8);
    }
    print(g,'即时成像胶片　／　证物留底',47,417,31,'#666656',songFont);
    handwriting(g,inscriptions(spec.backText),51,447,width-102,spec.uvBackText?.length?147:360,41,'#414644',r);
    print(g,'片号   01 1114  07',49,900,19,'#767465',mono);
  }
  printGrain(g,width,height,.32);
}

type Region = readonly [number, number, number, number];
export const remainsRegions = {
  lid:[8,8,674,407], watch:[702,12,310,310], inhaler:[710,339,294,120], tag:[24,492,976,252],
} as const;
function region(g: Ink, rect: Region, paint:(w:number,h:number)=>void) {
  const [x,y,w,h]=rect; g.save(); g.translate(x,y);
  g.beginPath(); g.rect(0,0,w,h); g.clip(); paint(w,h); g.restore();
}

function wornMetal(g: Ink, w: number, h: number, paint: string, r: Random, dark=false) {
  g.fillStyle=paint; g.fillRect(0,0,w,h);
  for (let i=0; i<1700; i++) {
    const x=r()*w, y=r()*h, len=.6+r()**3*w*.14;
    stroke(g,[[x,y],[x+len,y+len*(r()-.5)*.11]],i%3?(dark?'#c5c9ba20':'#e0d8c032'):'#342c252e',.45+r()*.8);
  }
  for (let i=0; i<175; i++) {
    const x=r()*w, py=r()*h, y=i%2?py:Math.min(py,h-py)*.13+(i%4?h*.91:0);
    const rad=.7+r()**3*8;
    softSpot(g,x,y,rad*2,rad*1.5,dark?'#9d664673':'#89513591',r());
    ellipse(g,x,y,rad*.55,rad*.42,'#664b3a92',r());
  }
}

// Coordinates in the dial's 310-unit print space, measured from the centre.
export const watchCrystalCracks = [
  [[72,-134],[55,-102],[62,-73],[38,-41],[43,-16],[14,15]],
  [[62,-73],[86,-64],[95,-43],[122,-38]], [[38,-41],[17,-56],[-10,-53],[-28,-63]],
  [[14,15],[6,52],[-19,70],[-32,101],[-58,135]],
];

function watchDial(g: Ink,w:number,h:number) {
  g.save(); g.translate(w/2,h/2); g.scale(w/310,h/310);
  const patina=g.createRadialGradient(-28,-20,12,0,0,154);
  patina.addColorStop(0,'#d2c9a6'); patina.addColorStop(.78,'#bbaf8a'); patina.addColorStop(1,'#776c50');
  g.fillStyle=patina; g.fillRect(-155,-155,310,310);
  for (let i=0; i<60; i++) {
    g.save(); g.rotate(i*TAU/60); g.fillStyle=i%5?'#59584b':'#383a32';
    g.fillRect(i%5?-1.1:-2.4,-141,i%5?2.2:4.8,i%5?6:12); g.restore();
  }
  g.textAlign='center';
  for (let i=1; i<=12; i++) {
    const a=i*TAU/12; print(g,String(i),112*Math.sin(a),-112*Math.cos(a)+10,24,'#363b32','Georgia, serif','bold');
  }
  print(g,'上 海',0,-46,15,'#626251',songFont); print(g,'防 震',0,59,12,'#6b6652',songFont);
  for (const [angle,length,width] of [[11.2*TAU/12,77,5.3],[12*TAU/60,108,3.5]]) {
    g.save(); g.rotate(angle); const hand=new Path2D();
    hand.moveTo(-width,10); hand.lineTo(-width,-length*.58); hand.lineTo(0,-length);
    hand.lineTo(width,-length*.61); hand.lineTo(width,10); hand.closePath(); g.fillStyle='#34362f'; g.fill(hand); g.restore();
  }
  ellipse(g,0,0,6.2,6.2,'#716347');
  for (const path of watchCrystalCracks) {
    stroke(g,path,'#504c43a3',2.3); stroke(g,path.map(([x,y])=>[x+1.4,y+.9]),'#fff8d3be',1.1);
  }
  g.restore();
}

function remainsPrint(g: Ink,spec:DocumentSpec,side:ArtifactSide,r:Random) {
  const {width:w,height:h}=g.canvas;
  wornMetal(g,w,h,'#373c3b',r,true);
  if (side==='back') {
    g.fillStyle='#cfc3a3'; g.fillRect(133,138,w-266,h-274);
    print(g,'泵房　／　个人物品封存记录',169,210,37,'#404239',songFont);
    ruled(g,169,260,w-338,294,47,'#7e806955');
    handwriting(g,spec.backText,173,238,w-346,spec.uvBackText?.length?154:315,32,'#3f4446',r);
    return;
  }
  region(g,remainsRegions.lid,(w,h)=>{
    wornMetal(g,w,h,'#a6a69b',r);
    for (const inset of [16,20,41,45]) {
      g.beginPath(); g.roundRect(inset,inset,w-inset*2,h-inset*2,38);
      g.strokeStyle=inset%2?'#d2d0bf':'#6d7068'; g.lineWidth=2; g.stroke();
    }
    g.save(); g.translate(w*.31,h*.59); g.rotate(-.075);
    print(g,'周海',2,2,83,'#e7e3ca',scriptFont); print(g,'周海',0,0,83,'#51564d',scriptFont);
    g.restore();
    softSpot(g,w*.80,h*.25,49,23,'#625c4b3d',-.64);
  });
  region(g,remainsRegions.watch,(w,h)=>watchDial(g,w,h));
  region(g,remainsRegions.inhaler,(w,h)=>{
    g.fillStyle='#697f8d'; g.fillRect(0,0,w,h);
    border(g,8,8,w-16,h-16,'#aab6b6',2);
    print(g,'沙丁胺醇气雾剂',18,58,31,'#f2edd9',songFont,'700',w-36);
    print(g,'吸入用　　批号 0107',19,96,19,'#e1dfcb',songFont);
  });
  region(g,remainsRegions.tag,(w,h)=>{
    g.fillStyle='#d5c9a9'; g.fillRect(0,0,w,h); border(g,9,9,w-18,h-18,'#89795c',1);
    print(g,'职工医务室　／　领药联',31,58,39,'#79504a',songFont,'700');
    stroke(g,[[32,77],[w-34,77]],'#a47b6c',2);
    handwriting(g,['周海　　 沙丁胺醇气雾剂　壹支'],33,88,w-133,65,44,'#414b4b',r);
    print(g,'二〇〇一年十一月十四日',35,211,30,'#635e50',songFont);
    seal(g,'七号站职工医务室',w-95,166,58,r);
  });
  printGrain(g,w,h,.39);
}

function fabric(g: Ink,w:number,h:number,color:string,r:Random) {
  g.fillStyle=color; g.fillRect(0,0,w,h);
  const tile=sheet(48);
  for (let i=0; i<48; i+=3) {
    stroke(tile,[[i,0],[i,48]],'#edd7b52e',.8+r()*.5);
    stroke(tile,[[0,i],[48,i]],'#0c0b0c63',1.2);
    for (let j=i%2; j<48; j+=6) tile.fillRect(i,j,1.4,1.3);
  }
  g.fillStyle=g.createPattern(tile.canvas,'repeat')!; g.fillRect(0,0,w,h);
  for (let i=0; i<28; i++) softSpot(g,r()*w,r()*h,14+r()*67,11+r()*39,'#aa876521',r());
}

function hatPrint(g: Ink,spec:DocumentSpec,side:ArtifactSide,r:Random) {
  const {width:w,height:h}=g.canvas;
  if (side==='back') {
    fabric(g,w,h,'#514b3d',r);
    for (const y of [12,h-15]) {
      g.setLineDash([6,5]); stroke(g,[[10,y],[w-10,y]],'#9b896a',2); g.setLineDash([]);
    }
    print(g,'宏达机电　劳保领用',26,50,25,'#c1b496',songFont);
    print(g,'领用日期　十月十九日',28,104,24,'#a49a81',scriptFont);
    softSpot(g,w*.54,h*.67,w*.37,41,'#d3cbb227',-.025);
    return;
  }
  g.fillStyle='#d4a13a'; g.fillRect(0,0,w,h);
  for (let i=0; i<1920; i++) {
    const x=r()*w,y=r()*h,len=1+r()**4*53;
    stroke(g,[[x,y],[x+len,y+len*(r()-.5)*1.4]],i%3?'#f1d28650':'#685d4447',.5+r()*1.4);
  }
  for (let i=0; i<33; i++) softSpot(g,r()*w,r()*h,11+r()*68,12+r()*66,'#836d4724',r());
  const dx=w*.5-205,dy=h*.62;
  g.fillStyle='#d7ccab'; g.beginPath(); g.roundRect(dx,dy,410,106,7); g.fill();
  border(g,dx+6,dy+7,398,90,'#746f57',2);
  g.textAlign='center';
  print(g,'宏达机电外包',w*.5,dy+39,28,'#4c4d3e',songFont,'700',371);
  print(g,'王磊 · 0419',w*.5,dy+87,47,'#343b32',songFont,'700',374);
  g.textAlign='left';
  print(g,'劳保用品　／　入站检验',w*.11,h*.75,20,'#635d41',songFont);
  print(g,spec.roomId+'   2004.10.19',w*.11,h*.81,18,'#6b6044',mono);
  g.save(); g.translate(w*.65,h*.43); g.rotate(.36);
  softSpot(g,-6,2,58,30,'#5e251dc4',-.28);
  for (let i=0; i<135; i++) {
    const x=(r()+r()-1)*62,y=(r()+r()-1)*34,len=7+r()**1.7*102;
    stroke(g,[[x,y],[x-2,y+len*.39],[x-9,y+len]],i%4?'#61291d77':'#4c2020c4',.7+r()**2*5.5);
  }
  for (let i=0; i<65; i++) ellipse(g,(r()-.5)*155,(r()-.5)*97,.8+r()*2,1+r()*3,'#60281e95',r());
  g.restore(); printGrain(g,w,h,.39);
}

function ledgerPrint(g: Ink,spec:DocumentSpec,side:ArtifactSide,r:Random) {
  const {width:w,height:h}=g.canvas,back=side==='back',journal=spec.id==='DOC-EXP-LOG';
  fabric(g,w,h,'#653330',r);
  const spine=back?w-43:42;
  stroke(g,[[spine,0],[spine+1,h]],'#321c1c',5);
  stroke(g,[[spine+4,0],[spine+4,h]],'#a2785b82',2);
  border(g,65,38,w-114,h-76,'#b397637a',2);
  if (!back) {
    print(g,journal?'九月至十月':'白纸计划',93,205,journal?69:77,'#c7ad7b',songFont,'700');
    print(g,journal?'续期观察记录':'专项签收总账',95,298,58,'#c8af80',songFont,'700');
    stroke(g,[[98,334],[w-91,334]],'#ac905b',2);
    print(g,journal?'值 班 手 记　／　陈 默':'财 务 科 留 存　／　机 密',98,391,26,'#b69b78',songFont);
    const x=143,y=637,pw=w-232,ph=209;
    g.fillStyle='#c9b992'; g.fillRect(x,y,pw,ph); border(g,x+8,y+8,pw-16,ph-16,'#976f5b',1.5);
    print(g,journal?'续页登记　　值班室':'凭证归档　　专款签收',x+20,y+53,28,'#6f5041',songFont,'700');
    ruled(g,x+19,y+108,pw-38,54,51,'#9c796566');
    handwriting(g,journal?['经手　陈默','二〇〇四年　秋']:['经手　 陈默　 沈岚','复核　 顾承安'],x+23,y+66,pw-49,117,32,'#38464b',r);
    seal(g,journal?'七号站档案室':'财务科签收专用章',x+pw-64,y+ph-55,49,r);
    printGrain(g,w,h,.47); return;
  }
  const x=54,y=85,pw=w-x-70,ph=h-160;
  g.fillStyle='#d3c5a2'; g.fillRect(x,y,pw,ph);
  border(g,x+12,y+12,pw-24,ph-24,'#94685b',1.5);
  print(g,journal?spec.title:'经费支领签收页',x+28,y+59,32,'#734941',songFont,'700',pw-55);
  ruled(g,x+22,y+119,pw-44,ph-182,41,'#996e6a73');
  const entriesHeight=ph*(spec.uvBackText?.length ? .42 : .54);
  handwriting(g,spec.frontText,x+28,y+81,pw-56,entriesHeight,31,'#38424a',r);
  handwriting(g,spec.backText,x+29,y+98+entriesHeight,pw-58,ph*.18,25,'#5b5550',r);
  print(g,journal?'留存　 陈默':'经手　 陈默　　 沈岚　　 复核　 顾',x+27,y+ph-46,26,'#464d4a',scriptFont,'500',pw-89);
  seal(g,journal?'七号站档案室':'七号站财务专用章',x+pw-75,y+ph-80,58,r);
  printGrain(g,w,h,.47);
}

function scratchPlatePrint(g: Ink,spec:DocumentSpec,side:ArtifactSide,r:Random) {
  const {width:w,height:h}=g.canvas;
  wornMetal(g,w,h,'#414644',r,true);
  for (let i=0; i<180; i++) {
    const x=r()*w,y=r()*h,len=2+r()**3*92;
    stroke(g,[[x,y],[x+len,y-len*(r()*.8)]],i%4?'#93958963':'#242b2a',.8+r()*.8);
  }
  const layer=sheet(w,h);
  handwriting(layer,inscriptions(side==='front'?spec.frontText:spec.backText),72,116,w-147,
    (side==='front'?spec.uvFrontText:spec.uvBackText)?.length?h*.39:h*.59,48,'#c0c3b8',r,true);
  layer.globalCompositeOperation='destination-out';
  for (let i=0; i<6000; i++) layer.fillRect(r()*w,r()*h,1+r()*4,1.2);
  g.shadowOffsetX=-1.5; g.shadowOffsetY=-2; g.shadowColor='#242928'; g.drawImage(layer.canvas,0,0);
  g.shadowColor='transparent'; g.shadowOffsetX=g.shadowOffsetY=0;
  printGrain(g,w,h,.43);
}

function artifactSize(kind: DocumentSpec['kind'], side: ArtifactSide): [number,number] {
  switch (kind) {
    case 'hardhat': return side==='front'?[1536,576]:[768,352];
    case 'polaroid': return [photoArea.width,photoArea.height];
    case 'remains': return [1024,768];
    case 'scratch_plate': return [1024,704];
    default: return [768,1024];
  }
}

export function createArtifactTexture(spec: DocumentSpec, side: ArtifactSide) {
  const lines=side==='front'?spec.frontText:spec.backText;
  const key=['artifact',spec.kind,spec.id,side,spec.roomId,spec.title,spec.subtitle,lines,!!artifactUvLines(spec,side).length];
  return cached(JSON.stringify(key),()=>{
    const g=sheet(...artifactSize(spec.kind,side)), r=seededRandom(hash(spec.id+side));
    switch (spec.kind) {
      case 'paper': case 'blood_note': case 'diary': case 'medical': paperRecord(g,spec,side,r); break;
      case 'polaroid': instantPhoto(g,spec,side,r); break;
      case 'remains': remainsPrint(g,spec,side,r); break;
      case 'hardhat': hatPrint(g,spec,side,r); break;
      case 'scratch_plate': scratchPlatePrint(g,spec,side,r); break;
      case 'ledger': ledgerPrint(g,spec,side,r); break;
    }
    return g;
  });
}

export function artifactUvLines(spec: DocumentSpec, side: ArtifactSide): readonly string[] {
  if (side==='front') return spec.uvFrontText??[];
  return spec.uvBackText??(spec.kind==='hardhat'?['十月十九日　夜班','王磊　0419']:[]);
}

// Black is zero emission. These maps are never composited into the white-light print.
export function createArtifactUvTexture(spec: DocumentSpec, side: ArtifactSide) {
  const lines=artifactUvLines(spec,side);
  return cached(JSON.stringify(['artifact-uv',spec.kind,spec.id,side,lines]),()=>{
    const g=sheet(...artifactSize(spec.kind,side)), {width:w,height:h}=g.canvas;
    const r=seededRandom(hash(spec.id+side+'/365'));
    g.fillStyle='#000'; g.fillRect(0,0,w,h);
    if (!lines.length) return g;
    let area:Region=[w*.12,h*.65,w*.74,h*.20];
    if (spec.kind==='hardhat') area=side==='back'?[35,166,w-70,h-191]:[w*.39,h*.36,w*.23,h*.23];
    if (spec.kind==='remains') area=side==='front'?[50,636,910,89]:[177,415,672,146];
    if (spec.kind==='polaroid' && side==='front') {
      const s=sheet(w,h), a=photoArea;
      drawNegative(s,0,a.x,a.y,a.w,a.h,.16);
      s.globalCompositeOperation='destination-in';
      const spot=s.createRadialGradient(603,366,12,604,365,126);
      spot.addColorStop(0,'#ffffffcb'); spot.addColorStop(.55,'#ffffff94'); spot.addColorStop(1,'transparent');
      s.fillStyle=spot; s.fillRect(0,0,w,h); g.drawImage(s.canvas,0,0);
      area=[w*.09,h*.81,w*.82,h*.16];
    }
    const layer=sheet(Math.ceil(area[2]),Math.ceil(area[3]));
    handwriting(layer,inscriptions(lines),5,3,layer.canvas.width-10,layer.canvas.height-9,
      spec.kind==='hardhat'?43:39,'#a8eee5',r,true);
    layer.globalCompositeOperation='destination-out';
    for (let i=0; i<1800; i++) layer.fillRect(r()*area[2],r()*area[3],.6+r()*2.3,.7+r());
    g.save(); g.translate(area[0],area[1]); g.rotate(-.023);
    g.shadowColor='#6c9de5'; g.shadowBlur=2.7; g.drawImage(layer.canvas,0,0); g.restore();
    return g;
  });
}

export function createTapeLabelTexture(spec: TapeSpec, side: ArtifactSide = 'front') {
  return cached(JSON.stringify(['tape-stock',spec.id,spec.label,side]),()=>{
    const w=896,h=160,g=sheet(w,h),r=seededRandom(hash(spec.id));
    const dye=spec.id==='TAPE-WANG'?'#794b3a':'#49605c';
    g.fillStyle='#d3c9ac'; g.fillRect(0,0,w,h);
    g.fillStyle=dye; g.fillRect(14,14,84,111); g.fillRect(0,137,w,7);
    print(g,side==='front'?'A':'B',28,104,81,'#e6dfc9',mono,'bold');
    print(g,'七号站　／　录音留存     '+spec.id,119,53,29,'#4a4b3f',mono,'bold',745);
    stroke(g,[[119,63],[869,63]],'#938b70',1.5);
    g.save(); g.translate(119,114); g.rotate(-.011);
    print(g,spec.label,0,0,41,'#343d43',scriptFont,'500',740); g.restore();
    softSpot(g,871,145,153,32,'#88694240',-.13);
    for (let i=0; i<145; i++) {
      const x=r()*w,y=r()<.5?r()*5:h-r()*5;
      stroke(g,[[x,y],[x+2+r()*9,y+.3]],'#8e79555e',.7);
    }
    printGrain(g,w,h,.52); return g;
  });
}

// Built-in ImageGen photographic source. Regeneration brief for the four quadrants:
// A borderless 2 by 2 contact sheet in 4:3, in a low-ceiling Chinese underground
// facility circa 2001–2004. Top left is an eye-level, muted colour instant flash photo
// down a scuffed, half-green corridor. In the upper-right observation glass alone,
// a short-haired female guard in dark uniform hauls a stumbling adult in a pale shift
// by the upper arm. The corridor initially reads as empty. Top right is a high
// monochrome camera looking down the central passage. Bottom left shows the dorm's
// iron bunks, cotton bedding and enamel bowls. Bottom right shows an isolation chair,
// worn padding and observation glass. Use soft low-light gain grain, period fixtures,
// and plain documentary lighting. Leave the dates, lettering and video raster to canvas.
const contactSheet =
  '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';
