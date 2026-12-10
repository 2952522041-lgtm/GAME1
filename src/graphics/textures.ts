import * as THREE from 'three';
import type { DocumentSpec } from '../types';

type Ink = CanvasRenderingContext2D;
type Surface = 'concrete' | 'floor' | 'tile' | 'steel' | 'foam' | 'grate' | 'wood' | 'alloy' | 'fiber' | 'glass';
type Random = () => number;
export type EvidencePrintOptions = {
  kind?: DocumentSpec['kind'];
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
  return [texture(base,true,surface !== 'glass'),texture(detail,false,surface !== 'glass')] as const;
}

const surfaceMaps = new Map<Surface, ReturnType<typeof bake>>();
function mapsFor(surface: Surface) {
  let maps = surfaceMaps.get(surface);
  if (!maps) { maps = bake(surface); surfaceMaps.set(surface,maps); }
  return maps;
}
function stock(surface: Surface, metalness: number, bumpScale: number) {
  const [base, packed] = mapsFor(surface), detail = packed.clone();
  return new THREE.MeshStandardMaterial({
    name: surface, map: base.clone(), bumpMap: detail, roughnessMap: detail, roughness: 1, bumpScale, metalness,
    metalnessMap: surface === 'steel' || surface === 'alloy' || surface === 'grate' ? detail : null,
  });
}
export const createConcretePBR = () => {
  const m = stock('concrete',0,.018);
  // World walls use a 3 m UV pitch and reach 3.6 m. A 4 m vertical repeat
  // keeps the capillary line at the foot while the shuttering repeats along X.
  m.map!.repeat.y = m.bumpMap!.repeat.y = .75;
  return m;
};
export const createConcreteFloorPBR = () => stock('floor',0,.012);
export const createIndustrialTilePBR = () => stock('tile',0,.009);
export const createRustedSteelPBR = () => stock('steel',.89,.012);
export const createAcousticFoamPBR = () => stock('foam',0,.022);
export const createWoodDeskPBR = () => stock('wood',.02,.007);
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

// Unequal, interrupted needle strokes make negative-space writing in the fog.
function scratchedMessage(g: Ink, random: Random) {
  const cuts: Record<string,string> = {
    '4':'M10 1 L2 12 13 12 M10 6 L9 21', '2':'M1 6 Q4 -1 10 2 Q15 5 7 12 L1 20 13 19',
    '.':'M2 18 l-.7 2', '5':'M13 2 l-9 -.3 -2 8 Q16 5 11 16 Q8 23 1 19', '/':'M12 1 L1 23',
    '不':'M1 3 l18 -1 M12 3 Q9 10 1 15 M10 9 l-.6 12 M13 10 l7 5',
    '要':'M1 2 l18 -.5 M7 2 l-.5 5 M13 2 l-.7 5 M3 6 l15 -.6 -.3 5 -15 .5 z M1 14 l20 -.8 M9 11 l-4 6 13 4 M15 13 Q13 19 2 21',
    '关':'M5 1 l3 4 M15 1 l-3 4 M3 7 l14 -.7 M1 12 l19 -.4 M10 7 Q11 17 1 21 M10 13 l10 8',
    '掉':'M4 1 l-.4 19 -2 -.6 M.6 7 l6 -.6 M.8 14 l6 -3 M12 0 l-.4 6 M12 3 l6 -.3 M8 7 l10 -.3 -.4 7 -10 .4 z M8 10 l9 -.4 M6 17 l15 -.6 M13 14 l-.3 8',
  };
  g.save(); g.translate(464,257); g.rotate(-.061); g.lineCap = g.lineJoin = 'round';
  for (const c of '42.5 / 不要关掉') {
    if (c === ' ') { g.translate(6,0); continue; }
    const path = new Path2D(cuts[c]);
    g.save(); g.translate(0,random()*3); g.rotate((random()-.5)*.11);
    g.globalCompositeOperation = 'source-atop';
    g.translate(.6,.9); g.strokeStyle = 'rgba(230,236,226,.38)'; g.lineWidth = 1.55; g.stroke(path);
    g.translate(-.6,-.9); g.globalCompositeOperation = 'destination-out';
    g.strokeStyle = 'rgba(0,0,0,.79)'; g.lineWidth = 1.28; g.stroke(path);
    g.restore(); g.translate(c === '.' ? 5 : c.charCodeAt(0)>255 ? 23 : 15,0);
  }
  g.restore();
}

export function createCondensationAnomalyTexture() {
  return cached('condensation',() => {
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
    breathPrint(g,random);
    scratchedMessage(g,random);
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
function wrap(g: Ink, lines: string[], width: number) {
  const rows: string[]=[];
  for (const line of lines) for (const paragraph of line.split(/\r?\n/)) {
    let row='';
    for (const token of paragraph.match(/[\x21-\x7e]+|\s+|[^\x00-\x7f]/gu) ?? []) {
      if (row && g.measureText(row+token).width > width) { rows.push(row.trimEnd()); row=''; }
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
