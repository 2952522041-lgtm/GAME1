import { stationClock } from '../systems/cctv';
import * as THREE from 'three';
import type { ArtifactSide, DocumentSpec, TapeSpec } from '../types';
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
const carbonInk = '#1a1816';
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
function cached(key: string, paint: () => Ink, color = true) {
  let master = masters.get(key);
  if (master) {
    masters.delete(key);
  } else {
    master = texture(paint(), color);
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
  const wide = surface === 'glass' || surface === 'foam';
  const w = wide ? 1024 : surface === 'fiber' ? 256 : 512, h = wide ? 512 : w;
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
  const strength = { concrete: 2.4, floor: 1.9, tile: 2.2, steel: 3.4, foam: 4, wood: 1.8,
    alloy: 0, grate: 0, fiber: 0, glass: 0 }[surface];
  const normal = strength ? normalFromHeight(packed, strength) : null;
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
    if (['steel','foam','concrete','floor','tile','wood'].includes(surface)) {
      material.normalMap = new THREE.DataTexture(new Uint8Array([128,128,255,255]), 1, 1);
      material.normalMap.wrapS = material.normalMap.wrapT = THREE.RepeatWrapping;
      material.normalMap.anisotropy = 8;
      material.normalMap.needsUpdate = true;
      material.normalScale.setScalar(1.2);
      material.map = new THREE.DataTexture(new Uint8Array([170,168,155,255]), 1, 1);
      material.map.colorSpace = THREE.SRGBColorSpace;
      material.roughnessMap = new THREE.DataTexture(new Uint8Array([128,208,0,255]), 1, 1);
      for (const map of [material.map,material.roughnessMap]) {
        map.wrapS = map.wrapT = THREE.RepeatWrapping;
        map.needsUpdate = true;
      }
    }
    return material;
  }
  const [base, packed, relief] = mapsFor(surface), detail = packed.clone();
  const material = new THREE.MeshStandardMaterial({
    name: surface, map: base.clone(), bumpMap: detail, roughnessMap: detail, roughness: 1, bumpScale, metalness,
    normalMap: relief?.clone() ?? null, normalScale: new THREE.Vector2(1.2, 1.2),
    metalnessMap: surface === 'steel' || surface === 'alloy' || surface === 'grate' ? detail : null,
  });
  if (surface === 'concrete') for (const map of [material.map, detail, material.normalMap]) {
    if (map) map.repeat.y = .75;
  }
  return material;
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
        const [base, packed, fallbackNormal] = mapsFor(surface);
        if (channel === 1) {
          map.image = (fallbackNormal ?? packed).image;
        } else {
          map.image = (channel === 0 ? base : packed).image;
        }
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

// The outside of the torus loses paint first. The casting pits, oxide primer,
// exposed iron and grease have registered height, metallic and roughness channels.
const wheelMaps = new Map<boolean, readonly [THREE.DataTexture, THREE.DataTexture]>();
export function createValvePaintPBR(grip: boolean) {
  let maps = wheelMaps.get(grip);
  if (!maps) {
    const w = 384, h = 128, r = seededRandom(grip ? 1927 : 519);
    const worn = noise(w,h,19,7,r), flecks = noise(w,h,97,36,r);
    const color = new Uint8Array(w*h*4), relief = new Uint8Array(w*h*4);
    for (let y=0,i=0; y<h; y++) for (let x=0; x<w; x++,i+=4) {
      const chip = flecks(x,y), broad = worn(x,y), grit = r();
      const wear = broad*.42 + chip*.27 + grit*.10 + (grip ? .38*Math.cos(TAU*y/h-.45) : .05);
      const iron = ramp(.36,.43,wear), primer = ramp(.16,.30,wear);
      const polish = iron * ramp(.23,.64,wear), tone = 12*broad + 7*chip + 7*grit;
      color[i] = mix(mix(84+tone,128+tone,primer),68+polish*83+tone,iron);
      color[i+1] = mix(mix(86+tone,57+tone,primer),68+polish*82+tone,iron);
      color[i+2] = mix(mix(63+tone,41+tone,primer),64+polish*79+tone,iron);
      color[i+3] = relief[i+3] = 255;
      relief[i] = 145 + 22*chip + 20*grit - 48*iron - (grit>.96 ? 24 : 0);
      relief[i+1] = 166 + 20*broad + 22*primer - 97*polish;
      relief[i+2] = 12 + 234*iron;
    }
    maps = [new THREE.DataTexture(color,w,h),new THREE.DataTexture(relief,w,h)];
    maps[0].colorSpace = THREE.SRGBColorSpace;
    for (const map of maps) {
      map.wrapS = map.wrapT = THREE.RepeatWrapping;
      map.magFilter = THREE.LinearFilter; map.minFilter = THREE.LinearMipmapLinearFilter;
      map.anisotropy = 4; map.generateMipmaps = map.needsUpdate = true;
    }
    wheelMaps.set(grip,maps);
  }
  const detail = maps[1].clone();
  return new THREE.MeshPhysicalMaterial({name: 'Oil enamel over cast iron', map:maps[0].clone(),
    roughness:1, roughnessMap:detail, metalness:1, metalnessMap:detail, bumpMap:detail, bumpScale:.00038,
    clearcoat:.32, clearcoatMap:detail, clearcoatRoughness:.85, clearcoatRoughnessMap:detail});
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
    // The pad pushes moisture ahead of its wipe. Broken groups of beads
    // pick out the pressure edge while the wiped channel stays clear.
    g.globalCompositeOperation = 'source-over';
    for (let j=0; j<18; j++) {
      const a = 2.9 + random()*3.9, radius = .32 + random()**2*.83;
      const bx = -1 + Math.cos(a)*(5.4+random()*1.8), by = -length + Math.sin(a)*(8.4+random()*2.8);
      ellipse(g,bx,by,radius,radius*1.18,'rgba(96,125,124,.21)');
      ellipse(g,bx-radius*.23,by-radius*.42,radius*.58,radius*.37,'rgba(221,235,226,.49)');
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
      // At the drying front the continuous film breaks into small islands.
      const fringe=ramp(.025,.17,plume)*(1-ramp(.24,.54,plume))*ramp(.20,.74,dew+mottle*.24);
      const grain=random(), i=(y*w+x)*4;
      a[i]=196+dew*10+fringe*12; a[i+1]=211+dew*9+fringe*12; a[i+2]=207+dew*8+fringe*10;
      a[i+3]=255*(density*(.75+grain*.24+ramp(.40,.81,dew)*.34)+fringe*(.034+grain*grain*.12));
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
    print(g,zhTitle,60,197,86,code==='OBS / 01'?'#f4f1db':'#e5e2cb',sans,'700',903);
    print(g,enTitle.toUpperCase(),65,265,33,'#c9cdb6',mono,'bold',895);
    for (let i=0; i<240; i++) {
      const horizontal=r()>.30, x=horizontal?r()*w:(r()<.5?2:w-2), y=horizontal?(r()<.5?2:h-2):r()*h;
      const len=.8+r()**3*16, height=.5+r()**3*3.5;
      ellipse(g,x,y,horizontal?len:height,horizontal?height:len,'#704e38');
      ellipse(g,x+.3,y-.3,horizontal?len*.72:height*.70,horizontal?height*.6:len*.65,'#9c9780');
    }
    for (const x of [21,w-21]) for (const y of [22,h-22]) {
      const run = 17 + r()*65;
      softSpot(g,x+1,y+8,7,18,'#aa5d2f91');
      for (let k=0; k<6; k++) {
        const offset=(r()-.5)*6, end=y+run*(.3+.7*r());
        stroke(g,[[x+offset,y+2],[x+offset*.8,y+12],[x+offset+1,end]],'#a5613980',.5+r()*1.6);
      }
      for (let k=0; k<24; k++) {
        const a=r()*TAU, rad=5+r()**2*11, px=x+rad*Math.cos(a), py=y+rad*Math.sin(a);
        stroke(g,[[px,py],[px+1.1,py-.6],[px+2+r()*2,py+.7]],k%3?'#939583':'#ac683c',.7+r());
      }
      fastener(g,x,y,4.8,r);
    }
    // Runoff dries against the folded bottom lip. Chalk grains gather at the
    // foot of each damp streak, below the lowest line of lettering.
    for (let i=0; i<9; i++) {
      const cx=48+r()*(w-96), base=h-12-r()*5;
      softSpot(g,cx,base-2,15+r()*18,4,'rgba(22,36,31,.20)');
      for (let j=0; j<6; j++) {
        const x=cx+(r()+r()-1)*26, foot=base+r()*3, rise=4+r()**2*29, lean=(r()-.5)*3;
        stroke(g,[[x+lean,foot-rise],[x-.7,foot-rise*.38],[x,foot]],'#182f2940',1.4+r()*2);
        stroke(g,[[x+lean+1,foot-rise*.86],[x+.6,foot-3],[x+1.7,foot]],'#c0c3a735',.7+r());
        for (let k=0; k<5; k++) {
          const offset=(r()-.5)*7;
          ellipse(g,x+offset,foot-.17*offset*offset+r()*2,.5+r()*1.4,.4+r()*.72,'#d2d0b450');
        }
      }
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
    const firstRow = rows.length;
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
    // Keep a short Chinese ending with its clause. Measure the moved text in
    // the actual print font because CJK punctuation widths differ by platform.
    if (rows.length > firstRow && /^\p{Script=Han}{1,2}[。，！？；”’）]*$/u.test(row.trim())) {
      const previous = rows[rows.length-1];
      const clause = previous.match(/[。，！？；、]([^。，！？；、]+)$/u)?.[1];
      const carry = clause && g.measureText(clause+row).width <= width
        ? clause : previous.match(/\p{Script=Han}{1,3}$/u)?.[0];
      if (carry && carry.length < previous.length && g.measureText(carry+row).width <= width) {
        rows[rows.length-1] = previous.slice(0,-carry.length).trimEnd();
        row = carry + row;
      }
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
  print(s,'内部档案',89,38,27,ink,songFont,'700');
  print(s,'清源托管　·　07',89,58,15,ink,mono,'bold');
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

// Small silver-density portraits for the personnel file and figures in the glass.
// Model the planes of the face in print space, then develop them into the grain.
type Sitter = 'record' | 'guard' | 'subject';
const portraits = new Map<Sitter, HTMLCanvasElement>();
function portrait(sitter: Sitter) {
  const existing = portraits.get(sitter);
  if (existing) return existing;
  const g=sheet(80,104), film=g.createImageData(80,104), r=seededRandom(hash(sitter));
  const turn=sitter==='record'? .06 : sitter==='guard'? -.40 : .31;
  const spot=(a:number,b:number)=>Math.exp(-a*a-b*b);
  function facialPlane(x:number,y:number) {
    const z=Math.sqrt(Math.max(0,1-x*x-y*y)), u=x-turn*z, eye=Math.abs(u)-.34;
    return .68*z+.15*spot(u/.145,(y-.01)/.29)+.16*spot(u/.15,(y-.18)/.09)
      -.092*spot(eye/.22,(y+.105)/.105)+.084*spot(eye/.29,(y+.24)/.09)
      +.082*spot((Math.abs(u)-.49)/.26,(y-.11)/.18)+.067*spot(u/.25,(y-.60)/.16);
  }
  for (let j=0,i=0; j<104; j++) for (let k=0; k<80; k++,i+=4) {
    const y=(j-50)/50, x=(k-40)/(36*(1-.36*Math.max(0,y)));
    const depth=1-x*x-y*y;
    if (depth<=0) continue;
    const z=Math.sqrt(depth), u=x-turn*z, eye=Math.abs(u)-.34;
    const nx=(facialPlane(x-.013,y)-facialPlane(x+.013,y))/.026;
    const ny=(facialPlane(x,y-.013)-facialPlane(x,y+.013))/.026;
    const key=Math.max(0,(-.57*nx-.65*ny+.48)/Math.hypot(nx,ny,1));
    const socket=spot(eye/.25,(y+.11)/.12);
    const mouth=spot(u/.31,(y-.43-.05*u)/.034);
    const hairline=-.54+.68*Math.abs(u+.17)**1.7+.15*Math.sin(u*3.2)-.07*Math.cos(7*u+y);
    const hair=y<hairline || (Math.abs(x)>.79 && y<.17);
    const grain=(r()-.5)*12;
    let value=52+110*key+17*z+grain-24*socket-33*mouth;
    value-=38*spot(eye/.17,(y+.10-.055*u)/.032)+28*spot(eye/.25,(y+.23+.078*Math.abs(u))/.043);
    value-=27*spot((Math.abs(u)-.097)/.05,(y-.205)/.039);
    if (hair) value=22+24*key+grain+7*Math.sin(68*u+21*y+3*Math.sin(4*u-y));
    film.data[i]=value+8; film.data[i+1]=value+4; film.data[i+2]=value-5;
    film.data[i+3]=255*ramp(0,.065,depth);
  }
  g.putImageData(film,0,0); portraits.set(sitter,g.canvas);
  return g.canvas;
}

function badgePhoto(g: Ink, x: number, y: number, w: number, h: number) {
  g.save(); g.translate(x,y); g.scale(w/100,h/125);
  const plaster=g.createLinearGradient(0,0,100,110);
  plaster.addColorStop(0,'#bebbad'); plaster.addColorStop(1,'#76786e');
  g.fillStyle=plaster; g.fillRect(0,0,100,125);
  ellipse(g,50,135,58,48,'#383a37');
  g.fillStyle='#bdb9a8'; g.fill(new Path2D('M34 89 L49 116 L64 88 L58 84 L43 83 Z'));
  g.drawImage(portrait('record'),21,9,58,83);
  printGrain(g,100,125,.85); g.restore();
  border(g,x,y,w,h,'#73786b',1.4);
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
    const ink=blue?'#dfede5':brass?'#3e3927':kind==='paper'?carbonInk:'#373b32', left=brass?70:53;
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
  function collect(value:unknown) {
    // Attachments belong to their render target (CCTV, reflections, PMREM).
    if (value instanceof THREE.Texture && !value.isRenderTargetTexture) textures.add(value);
  }
  root.traverse(obj=>{
    const mesh=obj as THREE.Mesh;
    if(mesh.geometry)geometries.add(mesh.geometry);
    if(mesh.material)for(const m of Array.isArray(mesh.material)?mesh.material:[mesh.material])materials.add(m);
    if(obj instanceof THREE.InstancedMesh)obj.dispose();
  });
  for(const m of materials){
    for(const value of Object.values(m)) collect(value);
    if (m instanceof THREE.ShaderMaterial) for (const uniform of Object.values(m.uniforms)) {
      if (Array.isArray(uniform.value)) uniform.value.forEach(collect);
      else collect(uniform.value);
    }
    m.dispose();
  }
  for(const t of textures)t.dispose();
  for(const geo of geometries)geo.dispose();
}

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
  // Cloth lifts away in threads. The gaps survive into the height and UV plates.
  g.save(); g.globalCompositeOperation='destination-out';
  for (let i=0; i<150; i++) {
    const y=55+r()*840, x=center(y)+(r()-.5)*140, len=5+r()**2*69;
    stroke(g,[[x,y],[x+2,y+len*.4],[x-1,y+len]],'#ffffffa0',.55+r()**2*3);
  }
  g.restore();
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
    const rim=Math.abs(s-density[Math.max(0,i-8)+3]/255);
    const wet=clamp(ramp(-.12,.64,pool+.31*pit)+rim*.9)*(1-ramp(.54,.97,s))*ramp(.06,.34,s);
    const oxide=clamp(.58-.53*s+.27*pool+.19*grain);
    color.data[i]=54+65*oxide-16*wet; color.data[i+1]=15+34*oxide-7*wet;
    color.data[i+2]=17+14*oxide-5*wet; color.data[i+3]=255*s*contact;
    const gloss=mix(.80+.11*grain,.21+.06*grain,wet);
    rough.data[i]=65+s*(48+37*pit)+wet*69;
    rough.data[i+1]=255*mix(1,gloss,ramp(.01,.24,s));
    rough.data[i+3]=255;
    const exposure=trace[i+3]/255, bright=clamp(.35+.48*pool+.29*grain+.22*exposure);
    glow.data[i]=68+67*bright; glow.data[i+1]=124+106*bright; glow.data[i+2]=225+30*bright;
    glow.data[i+3]=255*clamp(exposure**.86*contact*(.63+.63*bright));
  }
  base.putImageData(color,0,0); detail.putImageData(rough,0,0); fluorescence.putImageData(glow,0,0);
  const halo=sheet(w/4,h/4);
  halo.drawImage(fluorescence.canvas,0,0,w/4,h/4);
  halo.globalCompositeOperation='source-in';
  halo.fillStyle='#7263dc'; halo.fillRect(0,0,w/4,h/4);
  fluorescence.save(); fluorescence.globalCompositeOperation='destination-over';
  fluorescence.filter='blur(3px)'; fluorescence.globalAlpha=.33;
  fluorescence.drawImage(halo.canvas,0,0,w,h); fluorescence.restore();
  dragMaps={color:texture(base,true),rough:texture(detail,false),uv:texture(fluorescence,true)};
  return dragMaps;
}

export const createBloodDragTexture = () => bloodMaps().color.clone();
export const createBloodDragRoughnessTexture = () => bloodMaps().rough.clone();
export const createUvBloodLuminolTexture = () => bloodMaps().uv.clone();

export function createBloodDragPBR() {
  const detail=createBloodDragRoughnessTexture();
  return new THREE.MeshStandardMaterial({
    name:'Transferred blood', map:createBloodDragTexture(), roughnessMap:detail, bumpMap:detail, bumpScale:.00063,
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

// The little desk tubes sample their live render targets. This plate supplies only
// the clock, channel lettering and the snow visible before the first field arrives.
export function drawCctvFeedFrame(g: Ink, camCode: string, roomName: string, timeSec: number) {
  const w=g.canvas.width, h=g.canvas.height;
  g.save();
  g.fillStyle='#151b18'; g.fillRect(0,0,w,h);
  g.fillStyle=g.createPattern(cctvNoise(),'repeat')!; g.fillRect(0,0,w,h);
  print(g,camCode+'  '+roomName,12,20,14,'#dcdcd5',mono,'bold');
  print(g,stationClock(timeSec),12,h-8,13,'#dcdcd5',mono,'bold');
  g.restore();
}

export function createCctvFeedTexture(camCode: string, roomName: string) {
  const g=sheet(320,240);
  drawCctvFeedFrame(g,camCode,roomName,0);
  const map=texture(g,true);
  map.generateMipmaps=false; map.minFilter=THREE.LinearFilter;
  return map;
}

function handwriting(g: Ink, lines: string[], x: number, y: number, w: number, h: number,
                     maxSize: number, color: string, r: Random, hurried=false, inkSpread=1) {
  const margin=Math.min(maxSize*.42,h*.12), jitter=hurried?.12:.047;
  const {rows,size,leading}=fitText(g,lines,w-2*margin,h-2*margin,maxSize,scriptFont);
  g.save();
  g.fillStyle=color;
  g.shadowColor=color;
  g.shadowBlur=(hurried ? 1.4 : .85)*inkSpread;
  rows.forEach((row,i)=>{
    // Real handwritten lines never align to an identical pixel left-margin or uniform slope
    let pen=x+margin+(r()-.5)*margin*.65;
    const slope=(r()-.5)*Math.min(hurried?.026:.013,margin/w);
    const lineStart=pen;
    const baseY=y+margin+size+i*leading+(r()-.5)*margin*.32;
    for (const glyph of row) {
      const advance=g.measureText(glyph).width;
      const sx=.92+r()*(hurried?.18:.10), sy=.90+r()*(hurried?.20:.11);
      const skew=hurried ? -.17+(r()-.5)*.09 : -.09+(r()-.5)*.04;
      const gy=baseY+(pen-x-w/2)*slope+(r()-.5)*size*jitter;
      g.save();
      g.translate(pen,gy);
      g.rotate((r()-.5)*(hurried?.20:.065));
      g.transform(sx, (r()-.5)*(hurried?.06:.02), skew, sy, 0, 0);
      const pressure=.72+r()*.26;
      g.globalAlpha=1-(1-pressure)*inkSpread;
      g.fillText(glyph,0,0);
      // Subtle ballpoint/graphite double-pressure overstrike on hurried writing
      if (hurried && r()<.32) {
        g.globalAlpha=.28;
        g.fillText(glyph,.7*inkSpread,-.5*inkSpread);
      }
      g.restore();
      pen+=advance;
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

// Register the oil transfer, tide line and fold valleys on the colour and
// data plates. In the latter, red is stock height and green is roughness.
function handlingMarks(g: Ink, w: number, h: number, spec: DocumentSpec, side: ArtifactSide, detail: boolean) {
  const r=seededRandom(hash(spec.id+'/handling'));
  g.save(); g.scale(w/768,h/1024);
  if (side==='back') { g.translate(768,0); g.scale(-1,1); }
  fingerPad(g,95,744,32,48,-.46,detail?'rgba(136,83,0,.83)':'rgba(103,81,47,.13)',r);
  g.save(); g.translate(624,771); g.rotate(-.19);
  for (let k=0; k<55; k++) {
    const a=k*TAU/55, radius=80+2*Math.sin(5*a), opacity=.2+r()*.5;
    g.beginPath(); g.ellipse(0,0,radius,radius*.87,0,a,a+.13);
    g.lineWidth=1+r()*4.5;
    g.strokeStyle=detail?'rgba(159,121,0,'+opacity+')':'rgba(127,77,36,'+opacity*.32+')'; g.stroke();
  }
  g.restore();
  if (spec.kind==='blood_note' && detail) {
    fingerPad(g,646,758,37,52,-.33,'#9a5500de',r);
    for (const [x,y] of [[379,0],[0,491]]) {
      const dx=x===0 ? 768 : -11, dy=x===0 ? 12 : 1024;
      stroke(g,[[x,y],[x+dx,y+dy]],'#67a900b0',3.5);
      stroke(g,[[x+2,y+2],[x+dx+2,y+dy+2]],'#b0db007a',2);
    }
  }
  g.restore();
}

function cardEnamel(g: Ink,w:number,h:number,back:boolean,detail:boolean) {
  const r=seededRandom(1107);
  g.save();
  if (back) { g.translate(w,0); g.scale(-1,1); }
  const firing=g.createLinearGradient(0,0,w,h);
  firing.addColorStop(0,detail?'#818500':'#c4c4a9'); firing.addColorStop(.47,detail?'#817700':'#dadac3');
  firing.addColorStop(1,detail?'#818b00':'#babda3');
  g.fillStyle=firing; g.fillRect(0,0,w,h);
  for (let i=0; i<390; i++) {
    const horiz=r()>.5, x=horiz?r()*w:(r()<.5?r()*5:w-r()*5), y=horiz?(r()<.5?r()*5:h-r()*5):r()*h;
    const long=1+r()**3*16,short=.7+r()*3.8;
    ellipse(g,x,y,horiz?long:short,horiz?short:long,detail?'#6496af':'#7c6753',r()*.27);
  }
  for (let i=0; i<110; i++) {
    const x=r()*w,y=r()*h;
    stroke(g,[[x,y],[x+5+r()**2*42,y+3+r()*17]],detail?'#72864c80':'#83908065',.8+r());
  }
  g.restore();
}

function paperRecord(g: Ink, spec: DocumentSpec, side: ArtifactSide, r: Random) {
  const {width:w,height:h}=g.canvas, back=side==='back', lines=back?spec.backText:spec.frontText;
  const pump=spec.id==='DOC-PUMP-LOG';
  const order=spec.id==='DOC-ORDER';
  if (pump) cardEnamel(g,w,h,back,false);
  else paperStock(g,w,h,false,back,spec.id);
  handlingMarks(g,w,h,spec,side,false);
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
    handwriting(g,lines,0,0,w-162,bottom-180,46,'#24221d',r,true,.52); g.restore();
  } else if (spec.kind==='diary') {
    ruled(g,39,116,w-77,h-163,40,'#718b8d77');
    stroke(g,[[77,51],[77,h-33]],'#ae645b83',1.6);
    print(g,back?'续页':spec.title,89,86,34,'#424b4d',scriptFont,'500',w-153);
    handwriting(g,lines,96,138,w-155,bottom-145,38,'#2e3e4a',r,false,.60);
    for (let i=0; i<13; i++) softSpot(g,93+r()*29,202+r()*16,4+r()*14,1+r()*2,'#36445831',-.16);
  } else if (spec.kind==='medical') {
    const red='#85433e', edge=54;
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
    handwriting(g,lines,edge+11,367,w-edge*2-20,bottom-368,32,'#2d3c49',r,false,.60);
    fingerPad(g,102,h-112,23,31,-.47,'#973b333e',r);
    seal(g,'职工医务室病案专用章',w-143,h-97,69,r);
  } else {
    if (pump) border(g,28,29,w-56,h-58,'#667761',2);
    else carbonEdge(g,w,h,back,r);
    print(g,order?'七号封存站　机电巡检组':'七号封存站　机电值班组',pump?108:62,82,29,carbonInk,songFont,'600');
    print(g,back?'交接续记':spec.title,60,153,47,carbonInk,songFont,'700',w-113);
    print(g,spec.subtitle,62,202,24,carbonInk,sans,'600',w-118);
    stroke(g,[[60,223],[w-51,223]],'#52594c',2.4);
    print(g,'登记号  '+spec.id+'      '+spec.roomId,62,262,23,carbonInk,mono,'600',w-116);
    ruled(g,60,322,w-115,bottom-311,43,'#83867867');
    if (pump && back) handwriting(g,lines,66,282,w-128,bottom-283,35,'#3b4544',r);
    else prose(g,lines,62,282,w-112,bottom-283,order ? 34 : 31,carbonInk);
    archiveStamp(g,w-251,h-117,r);
    if (!back && order) seal(g,'清源托管',w-130,h*.64,65,r);
  }
  // Micro paper-fiber texture overlaid over ink so typography looks physically absorbed into paper stock
  g.save();
  g.fillStyle='rgba(218,205,176,.22)';
  for (let i=0; i<900; i++) g.fillRect(r()*w,r()*h,.7+r()*1.8,.6+r()*1.3);
  g.restore();
  printGrain(g,w,h,pump ? .56 : .39);
}

export const photoArea = { x:42, y:47, w:684, h:684, width:768, height:936 } as const;
const badgeOnFilm = {x:429,y:212};
export const photoBadgeUv = {
  u:(photoArea.x+(badgeOnFilm.x+23)*photoArea.w/512)/photoArea.width,
  v:1-(photoArea.y+(badgeOnFilm.y+9)*photoArea.h/512)/photoArea.height,
};

// Both exposures pass through this one registration in the 512-square negative.
function reflectionBadge(g: Ink, exposed: boolean, name: string) {
  g.save(); g.translate(badgeOnFilm.x,badgeOnFilm.y); g.rotate(.12);
  if (exposed) {
    g.shadowColor='#9078ff'; g.shadowBlur=2;
    border(g,-1,0,47,19,'#7d80d1',.9);
    g.shadowBlur=.7;
    print(g,name,3,16,19,'#98f5ff',songFont,'700',40);
  } else {
    g.fillStyle='#7c8274'; g.fillRect(0,0,46,19);
    g.fillStyle='#70776d'; g.fillRect(2,3,36,12);
    stroke(g,[[1,1],[42,1]],'#a8a795',1);
    g.fillStyle='#5a625b'; g.fillRect(4,4,7,9);
    stroke(g,[[14,8],[39,8]],'#7d8276',1.2);
  }
  g.restore();
}

// Develop the reflection from a small depth buffer. The flash rakes across
// the folds, and the raised cuff and knuckles cast contact shadows on the shift.
function reflectedWorkers(g: Ink) {
  const left=306, top=106, w=206, h=219;
  const plate=sheet(w,h), film=plate.createImageData(w,h), r=seededRandom(417);
  const relief=new Float32Array(w*h).fill(-1000), dye=new Uint8Array(w*h), weave=new Float32Array(w*h);
  const colors=[[49,57,55],[150,149,132],[136,122,101],[94,96,84],[41,45,43]];
  function volume(cx:number,cy:number,rx:number,ry:number,depth:number,base:number,angle:number,stock:number) {
    const c=Math.cos(angle),s=Math.sin(angle),sx=Math.abs(rx*c)+Math.abs(ry*s),sy=Math.abs(rx*s)+Math.abs(ry*c);
    for (let y=Math.max(0,Math.floor(cy-top-sy));y<Math.min(h,cy-top+sy);y++) {
      for (let x=Math.max(0,Math.floor(cx-left-sx));x<Math.min(w,cx-left+sx);x++) {
        const dx=x+left-cx,dy=y+top-cy,u=(c*dx+s*dy)/rx,v=(-s*dx+c*dy)/ry;
        const body=1-u*u-(stock===2?v*v:v**4);
        if (body<=0) continue;
        const fold=Math.sin(u*5.7+v*8+1.6*Math.sin(4*v))+.55*Math.sin(u*9-v*16);
        const z=base+depth*Math.sqrt(body)+(stock===2?.17:1.21)*fold;
        const i=y*w+x;
        if (z<=relief[i]) continue;
        relief[i]=z; dye[i]=stock; weave[i]=stock===2?0:fold*4+2.5*Math.sin(1.9*dx+.7*dy);
      }
    }
  }
  function limb(x1:number,y1:number,x2:number,y2:number,radius:number,depth:number,base:number,stock:number) {
    volume((x1+x2)/2,(y1+y2)/2,radius,Math.hypot(x2-x1,y2-y1)/2+radius*.48,
      depth,base,Math.atan2(x1-x2,y2-y1),stock);
  }
  volume(454,264,39,71,21,0,-.19,0);                  // Guard's drilled cotton tunic.
  limb(430,183,435,208,10,10,12,2);
  limb(420,200,431,222,6,5,22,0); limb(449,195,435,216,6,4,23,0);
  volume(355,282,27,61,17,2,.32,1);                   // A slumped shoulder in the pale shift.
  limb(359,220,361,244,8.5,8,15,2);
  limb(339,252,323,297,9,9,4,1);
  limb(376,243,392,278,9,9,5,1);
  limb(462,208,459,244,15,12,15,0);
  limb(458,245,390,237,11,10,28,0);
  limb(400,238,383,234,11.5,9,30,3);                 // Worn twill on the turned cuff.
  volume(375,232,11,6,5,35,.30,2);
  for (let k=0;k<4;k++) limb(373-k*.8,228+k*2.3,361+k*.6,224+k*2.7,1.8,2,38+k*.27,2);
  for (let y=0,i=0;y<h;y++) for (let x=0;x<w;x++,i++) {
    const z=relief[i]; if (z<-900) continue;
    const nx=Math.max(-3,Math.min(3,(relief[y*w+Math.max(0,x-1)]-relief[y*w+Math.min(w-1,x+1)])*.5));
    const ny=Math.max(-3,Math.min(3,(relief[Math.max(0,y-1)*w+x]-relief[Math.min(h-1,y+1)*w+x])*.5));
    const lit=Math.max(0,(-.51*nx-.72*ny+.47)/Math.hypot(nx,ny,1));
    const occluder=relief[Math.max(0,y-3)*w+Math.max(0,x-2)]-z;
    const light=.46+.67*lit-.19*ramp(1,8,occluder);
    const grain=weave[i]+(r()-.5)*11, color=colors[dye[i]];
    for (let k=0;k<3;k++) film.data[4*i+k]=color[k]*light+grain;
    film.data[4*i+3]=255;
  }
  plate.putImageData(film,0,0);
  plate.save(); plate.translate(430-left,169-top); plate.rotate(.24);
  plate.drawImage(portrait('guard'),-25,-35,50,70); plate.restore();
  plate.save(); plate.translate(351-left,215-top); plate.rotate(-.54);
  plate.drawImage(portrait('subject'),-17,-25,36,50); plate.restore();
  g.save(); g.globalAlpha=.83; g.drawImage(plate.canvas,left,top); g.restore();
}

function corridorNegative(g: Ink, x: number, y: number, w: number, h: number) {
  const n=512, negative=sheet(n), pixels=negative.createImageData(n,n), r=seededRandom(11142318);
  const aggregate=noise(256,256,39,51,r), damp=noise(256,256,6,11,r);
  // Trace the flash from a chest-height camera. Seams, doors, pipe runs and
  // reflections recede with the same perspective on all five corridor planes.
  const focal=.82, cx=.30, cy=.46, eye=1.44, ceiling=2.58, half=1.52;
  for (let j=0,i=0; j<n; j++) for (let k=0; k<n; k++,i+=4) {
    const dx=(k/n-cx)/focal, dy=(cy-j/n)/focal;
    const side=half/Math.abs(dx), level=dy>0?(ceiling-eye)/dy:-eye/dy;
    const z=Math.min(side,level,19), X=z*dx, Y=eye+z*dy;
    const wall=z===side, floor=z===level && dy<0, roof=z===level && dy>0;
    const u=Math.floor((wall?z:X)*95)&255, v=Math.floor((wall?Y:z)*95)&255;
    const grain=aggregate(u,v), cloud=damp(u,v), grainFlash=r()-.5;
    const tube=1-ramp(.15,2.4,joint(z-1.5,5.2));
    const flash=.86/(1+.067*z*z), light=.17+flash+.24*tube;
    let value=121+grain*19+cloud*16, green=0;
    if (wall) {
      const skirt=ramp(.97,1.01,Y+.015*grain);
      value=73+62*skirt+grain*15+cloud*11; green=13*(1-skirt);
      const tide=.23+.046*cloud+.017*grain;
      value-=18*(1-ramp(tide-.06,tide,Y))+13*(1-ramp(.01,.09,ceiling-Y));
      const jamb=joint(z-.7,3.8);
      if (X<0 && jamb<.54 && Y<2.07) {
        value=jamb>.485 || Y>2.01 ? 39 : 65+6*grain;
        if (jamb<.36 && Y>1.38 && Y<1.77) value=40+9*cloud;
        if (jamb<.20 && Y>.27 && Y<.56) value=51+15*Math.cos(Y*190);
        if (jamb>.33 && jamb<.437 && Math.abs(Y-.88)<.014) value=138;
      }
      if (Y<.10 || Math.abs(Y-.99)<.011) value-=26;
      if (X>0 && z>1.80 && z<6.26 && Y>.86 && Y<2.23) {
        const edge=Math.min(z-1.80,6.26-z,Y-.86,2.23-Y);
        const travel=Math.min(2*half/dx,level-z,19-z), rz=z+travel;
        const ry=Y+travel*dy, rx=half-travel*dx;
        const reflected=47+21*ramp(.96,1.01,ry)+14*Math.cos(1.3*rz)
          +47*(ry>ceiling-.02 && Math.abs(rx+.28)<.08 && joint(rz-1.5,5.2)<.62?1:0);
        value=edge<.045?43:edge<.074?131:reflected+7*cloud; green=6;
      }
      const pipe=Math.min(Math.abs(Y-2.35),Math.abs(Y-2.45));
      if (pipe<.029) value=55+65*(1-pipe/.029)+13*grain+19*(joint(z,1.45)<.033?1:0);
    } else if (roof) {
      value=99+15*grain+10*cloud-17*(joint(z,1.65)<.018?1:0);
      const luminaire=joint(z-1.5,5.2);
      if (Math.abs(X+.28)<.105 && luminaire<.66) value=46;
      if (Math.min(Math.abs(X+.31),Math.abs(X+.25))<.022 && luminaire<.59) value=305;
      const conduit=Math.abs(X-.64-.022*Math.sin(z*2));
      if (conduit<.034) value=57+23*conduit/.034;
    } else if (floor) {
      const seam=Math.min(joint(X,.76),joint(z,.76));
      value=87+16*grain+15*cloud-26*(1-ramp(.001,.011,seam));
      value+=tube*(1-ramp(.05,.52,Math.abs(X+.29)))*(21+18*cloud);
    } else value=48+grain*8+24*(Math.abs(X+.25)<.47 && Y<2.1?1:0);
    const vignette=1-.53*((k/n-.49)**2+(j/n-.49)**2);
    const density=16+value*light*vignette+grainFlash*10;
    pixels.data[i]=density*1.04; pixels.data[i+1]=density+green*light;
    pixels.data[i+2]=density*.86+green*.46; pixels.data[i+3]=255;
  }
  negative.putImageData(pixels,0,0);
  const project=(z:number,Y:number)=>[(cx+focal*half/z)*n,(cy-focal*(Y-eye)/z)*n];
  const glass=[project(1.88,2.15),project(6.18,2.15),project(6.18,.94),project(1.88,.94)];
  const s=negative;
  s.save(); s.beginPath(); glass.forEach(([px,py],i)=>i?s.lineTo(px,py):s.moveTo(px,py)); s.closePath(); s.clip();
  // The flash grazes the observation pane. Only the reflected side contains people.
  reflectedWorkers(s);
  print(s,'04',339,266,11,'#5a6157',mono,'bold');
  stroke(s,[[401,229],[397,247]],'#84847499',1.1);
  ellipse(s,395,235,2.5,1.8,'#b49a65',-.36);
  // Only the thread holes and one loop remain where the second brass button pulled out.
  ellipse(s,385,234,2.6,2.1,'#393f39'); stroke(s,[[383,234],[384,231],[387,235]],'#ada791',.8);
  reflectionBadge(s,false,'');
  softSpot(s,453,170,89,23,'#e7dfbf26',-.45);
  for (let i=0; i<76; i++) {
    const px=270+r()*245, py=105+r()*235;
    stroke(s,[[px,py],[px+1,py+3+r()**2*45]],'#cad0ba24',.4+r()*.8);
  }
  s.restore();
  // The loose cloth shoe and two interrupted heel tracks are closer to the flash.
  softSpot(s,238,378,39,8,'#1e221fd9',-.19);
  stroke(s,[[171,418],[198,397],[226,380]],'#63695b99',3);
  stroke(s,[[176,420],[204,397],[229,384]],'#9e9e842e',2);
  s.save(); s.translate(236,370); s.rotate(-.25);
  const rubber=s.createLinearGradient(0,-12,0,8);
  rubber.addColorStop(0,'#858377'); rubber.addColorStop(.45,'#474c47'); rubber.addColorStop(.84,'#363b37'); rubber.addColorStop(1,'#aba58a');
  s.fillStyle=rubber; s.fill(new Path2D('M-27 1 Q-24 -6 -5 -5 Q4 -7 9 -15 Q20 -18 23 -9 L26 2 Q21 8 -15 7 Q-26 7 -27 1 Z'));
  ellipse(s,13,-10,7.3,2.9,'#2c322d');
  stroke(s,[[-26,3],[-16,4],[5,3],[23,.5]],'#b0a98e',1.3);
  s.setLineDash([1.3,1.5]); stroke(s,[[-18,-4],[-13,.5],[-12,3]],'#a19c89',.8);
  s.setLineDash([]); stroke(s,[[-4,-5],[3,-2],[7,-9],[1,-6],[9,-5]],'#8e9080',1.1);
  s.restore();
  printGrain(s,n,n,.87); g.drawImage(s.canvas,x,y,w,h);
}

function instantPhoto(g: Ink, spec: DocumentSpec, side: ArtifactSide, r: Random) {
  const {x,y,w,h,width,height}=photoArea;
  paperStock(g,width,height,false,side==='back',spec.id);
  if (side==='front') {
    g.fillStyle='#efead799'; g.fillRect(0,0,width,height);
    corridorNegative(g,x,y,w,h);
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
  g.restore();
}

function lunchInscription(g: Ink, w: number, h: number, back: boolean, detail: boolean) {
  g.save(); g.translate(w*(back?.62:.31),h*.59); g.rotate(back?.12:-.075);
  const word=back?'爸':'周海', size=back?112:83;
  print(g,word,2,2,size,detail?'#c4a9d2':'#d3d0ba',scriptFont);
  print(g,word,0,0,size,detail?'#3949ed':'#53564d',scriptFont); g.restore();
}

function remainsPrint(g: Ink,spec:DocumentSpec,side:ArtifactSide,r:Random) {
  const {width:w,height:h}=g.canvas;
  wornMetal(g,w,h,'#373c3b',r,true);
  if (side==='back') {
    wornMetal(g,w,h,'#95968e',r);
    lunchInscription(g,w,h,true,false);
    g.save(); g.translate(76,111); g.rotate(-.08);
    g.fillStyle='#c5b994'; g.fillRect(0,0,420,171);
    ruled(g,22,81,372,64,40,'#8a80645c');
    print(g,'七号站医务室　／　药条',22,50,27,'#655d4c',songFont);
    handwriting(g,['周海　吸入剂','二〇〇一年十一月'],17,57,377,104,26,'#485152',r);
    g.restore(); printGrain(g,w,h,.35);
    return;
  }
  region(g,remainsRegions.lid,(w,h)=>{
    wornMetal(g,w,h,'#a6a69b',r);
    for (const inset of [16,20,41,45]) {
      g.beginPath(); g.roundRect(inset,inset,w-inset*2,h-inset*2,38);
      g.strokeStyle=inset%2?'#d2d0bf':'#6d7068'; g.lineWidth=2; g.stroke();
    }
    lunchInscription(g,w,h,false,false);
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
    g.fillStyle='#ded4bb'; g.fillRect(0,0,w,h); border(g,9,9,w-18,h-18,'#89795c',1);
    print(g,'职工医务室　／　领药联',31,58,40,'#583936',songFont,'700');
    stroke(g,[[32,77],[w-34,77]],'#a47b6c',2);
    handwriting(g,['周海　　 沙丁胺醇气雾剂　壹支'],33,85,w-133,81,49,'#233337',r);
    print(g,'二〇〇一年十一月十四日　／　'+spec.roomId,35,212,33,'#3c3c32',songFont,'600',w-180);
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
  const w=side==='front'?1536:g.canvas.width, h=side==='front'?576:g.canvas.height;
  if (side==='back') {
    fabric(g,w,h,'#514b3d',r);
    for (const y of [12,h-15]) {
      g.setLineDash([6,5]); stroke(g,[[10,y],[w-10,y]],'#9b896a',2); g.setLineDash([]);
    }
    print(g,'宏达机电　劳保领用',26,50,25,'#c1b496',songFont);
    print(g,'领用日期　十月十九日',28,104,24,'#a49a81',scriptFont);
    softSpot(g,w*.54,h*.67,w*.37,41,'#d3cbb227',-.025);
    stroke(g,[[w-178,88],[w-165,67],[w-122,64],[w-105,83],[w-86,87],[w-83,102],[w-184,104],[w-178,88]],'#af957375',3);
    for (const px of [w-158,w-105]) {
      g.beginPath(); g.arc(px,102,8,0,TAU); g.stroke();
    }
    return;
  }
  g.save(); g.scale(g.canvas.width/w,g.canvas.height/h);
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
  g.restore(); printGrain(g,w,h,.39); g.restore();
}

function ledgerPrint(g: Ink,spec:DocumentSpec,side:ArtifactSide,r:Random) {
  const {width:w,height:h}=g.canvas,back=side==='back',journal=spec.id==='DOC-EXP-LOG';
  fabric(g,w,h,'#653330',r);
  boardCorners(g,w,h,back,false);
  const spine=back?w-43:42;
  stroke(g,[[spine,0],[spine+1,h]],'#321c1c',5);
  stroke(g,[[spine+4,0],[spine+4,h]],'#a2785b82',2);
  border(g,65,38,w-114,h-76,'#b397637a',2);
  if (!back) {
    print(g,journal?'九月至十一月':'白纸计划',93,205,journal?62:77,'#c7ad7b',songFont,'700');
    print(g,journal?'续期观察记录':'专项签收总账',95,298,58,'#c8af80',songFont,'700');
    stroke(g,[[98,334],[w-91,334]],'#ac905b',2);
    print(g,journal?'值 班 手 记　／　陈 默':'财 务 科 留 存　／　机 密',98,391,26,'#b69b78',songFont);
    const x=143,y=637,pw=w-232,ph=209;
    g.fillStyle='#c9b992'; g.fillRect(x,y,pw,ph); border(g,x+8,y+8,pw-16,ph-16,'#976f5b',1.5);
    print(g,journal?'续页登记　　值班室':'凭证归档　　专款签收',x+20,y+53,28,'#6f5041',songFont,'700');
    ruled(g,x+19,y+108,pw-38,54,51,'#9c796566');
    handwriting(g,journal?['经手　陈默','二〇〇四年　秋']:['经手　 陈默　 沈岚','复核　 顾承安'],x+23,y+66,pw-49,117,32,'#38464b',r);
    seal(g,journal?'七号站档案室':'财务科签收专用章',x+pw-64,y+ph-55,49,r);
    fingerPad(g,x+pw-143,y+ph-39,19,25,-.32,'#99352e81',r);
    printGrain(g,w,h,.47); return;
  }
  const x=54,y=85,pw=w-x-70,ph=h-160;
  g.fillStyle='#d3c5a2'; g.fillRect(x,y,pw,ph);
  border(g,x+12,y+12,pw-24,ph-24,'#94685b',1.5);
  print(g,journal?spec.title:'经费支领签收页',x+28,y+59,32,'#734941',songFont,'700',pw-55);
  ruled(g,x+22,y+119,pw-44,ph-182,41,'#996e6a73');
  const entriesHeight=ph*(spec.uvBackText?.length ? .42 : .54);
  stroke(g,[[x+pw-87,y+84],[x+pw-87,y+ph-127]],'#9b6e6266',1.5);
  handwriting(g,spec.frontText,x+28,y+81,pw-129,entriesHeight,31,'#38424a',r);
  for (const row of [0,2,5]) fingerPad(g,x+pw-55,y+146+row*64,16,22,r()*.7-.36,'#9d332b88',r);
  handwriting(g,spec.backText,x+29,y+98+entriesHeight,pw-58,ph*.18,25,'#5b5550',r);
  print(g,journal?'留存　 陈默':'经手　 陈默　　 沈岚　　 复核　 顾',x+27,y+ph-46,26,'#464d4a',scriptFont,'500',pw-89);
  seal(g,journal?'七号站档案室':'七号站财务专用章',x+pw-75,y+ph-80,58,r);
  printGrain(g,w,h,.47);
}

function boardCorners(g: Ink,w:number,h:number,back:boolean,detail:boolean) {
  const r=seededRandom(342);
  for (const [x,y,sx,sy] of [[w,h,-1,-1],[w,0,-1,1],[0,h,1,-1]]) {
    g.save(); g.translate(back?w-x:x,y); g.scale(back?-sx:sx,sy);
    g.fillStyle=detail?'#86ea00':'#a58e6b';
    g.beginPath(); g.moveTo(0,0); g.lineTo(33,0); g.lineTo(21,4); g.lineTo(11,13); g.lineTo(4,16);
    g.lineTo(0,30); g.closePath(); g.fill();
    for (let i=0;i<26;i++) {
      const px=r()*18,py=r()*17;
      stroke(g,[[px,py],[px+3+r()*9,py-1-r()*2]],detail?'#8fd600':'#baa386',.7);
    }
    g.restore();
  }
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
    case 'hardhat': return side==='front'?[1024,384]:[768,352];
    case 'polaroid': return [photoArea.width,photoArea.height];
    case 'remains': return [1024,768];
    case 'scratch_plate': return [1024,704];
    default: return [768,1024];
  }
}

/** Linear R/G/B plates for relief height, roughness and exposed metal respectively. */
export function createArtifactReliefTexture(spec: DocumentSpec, side: ArtifactSide) {
  const key=['artifact-relief',spec.kind,spec.id,side,spec.kind==='scratch_plate'?
    [spec.frontText,spec.backText,artifactUvLines(spec,side)]:null];
  return cached(JSON.stringify(key),()=>{
    const [w,h]=artifactSize(spec.kind,side), g=sheet(w/2,h/2), back=side==='back';
    const r=seededRandom(hash(spec.id+side+'/relief'));
    if (spec.kind==='scratch_plate') {
      const plate=createArtifactTexture(spec,side);
      g.drawImage(plate.image,0,0,w/2,h/2); plate.dispose();
      const pixels=g.getImageData(0,0,w/2,h/2), d=pixels.data;
      for (let i=0; i<d.length; i+=4) {
        const cut=ramp(83,163,d[i+1]), rust=ramp(4,37,d[i]-d[i+1]);
        d[i]=147-92*cut+19*rust; d[i+1]=153-82*cut+76*rust; d[i+2]=154+93*cut-123*rust;
      }
      g.putImageData(pixels,0,0); return g;
    }
    g.scale(.5,.5);
    g.fillStyle=g.createPattern(mapsFor('fiber')[1].image,'repeat')!;
    g.fillRect(0,0,w,h);
    if (spec.kind==='polaroid' && !back) {
      const a=photoArea;
      g.save(); g.beginPath(); g.rect(a.x,a.y,a.w,a.h); g.clip();
      g.fillStyle='#802b00'; g.fillRect(a.x,a.y,a.w,a.h);
      for (const [x,y,rx,ry,tilt] of [[116,169,38,56,-.53],[613,559,53,76,.6],[690,593,31,54,.43]]) {
        fingerPad(g,x,y,rx,ry,tilt,'rgba(140,147,0,.64)',r);
      }
      for (let i=0; i<270; i++) {
        const x=r()*w,y=r()*h;
        stroke(g,[[x,y],[x+2+r()**3*50,y+r()*3]],'#6671008c',.5+r()*.7);
      }
      g.restore();
    } else if (spec.kind==='remains') {
      g.fillStyle='#8175cb'; g.fillRect(0,0,w,h);
      if (back) {
        lunchInscription(g,w,h,true,true);
        g.save(); g.translate(76,111); g.rotate(-.08); g.fillStyle='#9ad600'; g.fillRect(0,0,420,171); g.restore();
      } else region(g,remainsRegions.lid,(w,h)=>lunchInscription(g,w,h,false,true));
    } else if (spec.kind==='ledger') {
      fabric(g,w,h,'#7ed500',r);
      boardCorners(g,w,h,back,true);
      const x=back?54:143,y=back?85:637,pw=back?w-x-70:w-232,ph=back?h-160:209;
      g.fillStyle=g.createPattern(mapsFor('fiber')[1].image,'repeat')!; g.fillRect(x,y,pw,ph);
      if (back) for (const row of [0,2,5]) fingerPad(g,x+pw-55,y+146+row*64,16,22,.14,'#9770008f',r);
    } else {
      if (spec.id==='DOC-PUMP-LOG') cardEnamel(g,w,h,back,true);
      handlingMarks(g,w,h,spec,side,true);
    }
    return g;
  },false);
}

export function createArtifactTexture(spec: DocumentSpec, side: ArtifactSide) {
  const key=['artifact',spec.kind,spec.id,side,spec.roomId,spec.title,spec.subtitle,spec.frontText,spec.backText,
    !!artifactUvLines(spec,side).length];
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
      g.save(); g.translate(photoArea.x,photoArea.y); g.scale(photoArea.w/512,photoArea.h/512);
      reflectionBadge(g,true,inscriptions(lines).join(' ')); g.restore();
      return g;
    }
    if (spec.kind==='medical' && side==='back') {
      // A trace below the nurse's entry. Keep its scattered light in the print.
      g.save(); g.translate(w*.76,h*.60); g.scale(-.64,.64);
      g.shadowColor='#698bda'; g.shadowBlur=4; g.globalAlpha=.53;
      palmTransfer(g,0,0,.92,-.21,r); g.restore();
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
    print(g,spec.label,0,0,41,'#343d43',spec.id==='TAPE-WANG'?scriptFont:songFont,'500',740); g.restore();
    softSpot(g,871,145,153,32,'#88694240',-.13);
    for (let i=0; i<145; i++) {
      const x=r()*w,y=r()<.5?r()*5:h-r()*5;
      stroke(g,[[x,y],[x+2+r()*9,y+.3]],'#8e79555e',.7);
    }
    printGrain(g,w,h,.52); return g;
  });
}

export function createTapeSpineTexture(spec: TapeSpec) {
  return cached(JSON.stringify(['cassette-spine',spec.id,spec.label]),()=>{
    const g=sheet(640,70);
    g.fillStyle='#cbbf9f'; g.fillRect(0,0,640,70);
    g.fillStyle=spec.id==='TAPE-WANG'?'#764a39':'#465e57'; g.fillRect(0,0,15,70);
    print(g,spec.id==='TAPE-WANG'?'王磊　10.19': '值班室　01.11.14',28,47,34,'#353d38',
      spec.id==='TAPE-WANG'?scriptFont:songFont,'600',349);
    print(g,spec.id,397,45,26,'#59594a',mono,'bold',225);
    softSpot(g,627,61,83,40,'#855c334f'); printGrain(g,640,70,.55); return g;
  });
}
