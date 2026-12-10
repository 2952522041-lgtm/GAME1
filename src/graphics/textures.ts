import * as THREE from 'three';
import type { DocumentSpec } from '../types';

type Ink = CanvasRenderingContext2D;
type Surface = 'concrete' | 'floor' | 'tile' | 'steel' | 'foam' | 'grate' | 'wood' | 'alloy' | 'fiber' | 'glass';
type RGB = [number, number, number];
export type EvidencePrintOptions = {
  kind?: DocumentSpec['kind'];
  side?: 'front' | 'back';
  id?: string;
  title?: string;
  subtitle?: string;
};
const sans = '"Arial Narrow", "Noto Sans CJK SC", "Microsoft YaHei", sans-serif';
const mono = '"Courier New", "Noto Sans Mono CJK SC", monospace';
const N = 1024;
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
function cached(key: string, paint: () => Ink, color = true, tiled = false) {
  let master = masters.get(key);
  if (!master) {
    master = texture(paint(), color, tiled);
    masters.set(key, master);
    // Bound printable variants when an embedding app supplies changing text.
    if (masters.size > 96) masters.delete(masters.keys().next().value!);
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

// Periodic value noise. Precomputed coordinates keep the million-texel bake cheap.
function octave(size: number, random: () => number) {
  const grid = Float32Array.from({ length: size * size }, () => random() * 2 - 1);
  const lo = new Uint16Array(N), hi = new Uint16Array(N), frac = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const v = i * size / N;
    lo[i] = Math.floor(v);
    hi[i] = (lo[i] + 1) % size;
    const f = v - lo[i];
    frac[i] = f * f * (3 - 2 * f);
  }
  return (x: number, y: number) => {
    const a = lo[y] * size, b = hi[y] * size;
    const top = grid[a + lo[x]] * (1 - frac[x]) + grid[a + hi[x]] * frac[x];
    const bot = grid[b + lo[x]] * (1 - frac[x]) + grid[b + hi[x]] * frac[x];
    return top + (bot - top) * frac[y];
  };
}

const recipes: Record<Surface, [RGB, number, number]> = {
  concrete: [[126, 125, 112], 194, 20], floor: [[86, 88, 81], 176, 18],
  tile: [[154, 166, 151], 110, 9], steel: [[110, 117, 111], 145, 15],
  foam: [[66, 68, 65], 239, 12], grate: [[116, 121, 114], 130, 13],
  wood: [[125, 92, 62], 149, 12], alloy: [[180, 180, 170], 104, 7],
  fiber: [[222, 217, 195], 212, 4], glass: [[202, 215, 207], 66, 5],
};

function bake(surface: Surface) {
  const random = seededRandom(hash(surface));
  const base = sheet(N), relief = sheet(N);
  const a = base.createImageData(N, N), b = relief.createImageData(N, N);
  const broad = octave(5, random), mottle = octave(22, random), aggregate = octave(90, random);
  const [tone, rough, grain] = recipes[surface];
  const brush = Float32Array.from({ length: N }, () => (random() - 0.5) * 16);
  const brushed = ['steel', 'alloy', 'grate'].includes(surface);
  const masonry = surface === 'floor' || surface === 'concrete' || surface === 'tile';
  for (let y = 0, i = 0; y < N; y++) {
    for (let x = 0; x < N; x++, i += 4) {
      const cloud = broad(x, y), mid = mottle(x, y), grit = aggregate(x, y);
      const speck = random() * 2 - 1;
      let shade = (cloud + mid * 0.48 + grit * 0.3 + speck * 0.68) * grain;
      let height = 128 + grit * 16 + speck * grain, gloss = rough + mid * 17 + speck * 7;
      let oxide = 0;
      if (masonry) {
        const wet = Math.min(1, Math.max(0, (cloud + mid * 0.4 + 0.04) * 1.9));
        shade -= wet * 24;
        gloss -= wet * (surface === 'floor' ? 138 : 83);
        height -= wet * 6;
      } else if (brushed) {
        shade += brush[y] + Math.sin(x / 55 + y * 0.85) * 2.5;
        height += brush[y] * 0.85;
        if (surface === 'steel') {
          oxide = Math.min(1, Math.max(0, (cloud * 0.68 + mid * 0.65 + grit * 0.32 - 0.49) * 4));
          gloss += oxide * 74;
          height += oxide * (grit * 49 + 16);
        }
      } else if (surface === 'wood') {
        const vein = Math.sin(y * 0.24 + cloud * 17 + mid * 2 + Math.sin(x * TAU / N) * 6);
        shade += vein * 8 + brush[y] * 0.8;
        height += vein * 9;
      } else if (surface === 'foam') {
        const u = x % 128 / 128, v = y % 128 / 128;
        const ridge = 1 - Math.max(Math.abs(u * 2 - 1), Math.abs(v * 2 - 1));
        shade += ridge * 17 - 14;
        height = 40 + ridge * 157 + speck * 19;
      }
      a.data[i] = tone[0] + shade + oxide * 2;
      a.data[i + 1] = tone[1] + shade - oxide * 49;
      a.data[i + 2] = tone[2] + shade - oxide * 67;
      a.data[i + 3] = 255;
      // StandardMaterial samples bump in red and perceptual roughness in green.
      b.data[i] = height; b.data[i + 1] = gloss; b.data[i + 2] = 0; b.data[i + 3] = 255;
    }
  }
  base.putImageData(a, 0, 0);
  relief.putImageData(b, 0, 0);
  const pair = (p: number[][], ink: string, data: string, width: number) => {
    stroke(base, p, ink, width); stroke(relief, p, data, width);
  };
  if (masonry) {
    const step = surface === 'tile' ? 128 : 512;
    for (let j = 0; j <= N; j += step) {
      for (const p of [[[0, j], [N, j]], [[j, 0], [j, N]]]) {
        pair(p, 'rgba(40,42,35,.69)', 'rgb(45,206,0)', surface === 'tile' ? 6 : 3);
        pair(p.map(([x,y]) => [x + 3, y + 3]), 'rgba(218,215,183,.40)', 'rgb(164,165,0)', 1.8);
      }
    }
    if (surface === 'concrete') {
      for (const x of [95, 414, 609, 925]) for (const y of [110, 410, 622, 921]) {
        ellipse(base, x, y + 1, 7, 7, '#a19f8c');
        ellipse(base, x, y, 5.7, 5.7, '#52574e');
        ellipse(base, x, y - 1, 3.9, 3.5, '#343a33');
        ellipse(relief, x, y, 6, 6, 'rgb(37,188,0)');
      }
    }
    for (let i = 0; i < (surface === 'tile' ? 5 : 13); i++) {
      let x = random() * N, y = random() * N;
      const p = [[x, y]], dx = random() * 13 - 6.5;
      for (let k = 0; k < 16; k++) {
        x += dx + random() * 13 - 6.5; y += 1 + random() * 8;
        p.push([x, y]);
        if (k === 8) pair([[x,y], [x+9,y+4], [x+19,y+5]], '#56574d77', 'rgb(88,158,0)', 0.9);
      }
      pair(p, 'rgba(37,39,34,.60)', 'rgb(83,174,0)', 1.25);
    }
    if (surface !== 'floor') for (let i = 0; i < 90; i++) {
      const x = random() * N, y = random() * N, w = 1 + random() ** 3 * 23, h = 24 + random() * 250;
      for (const [ctx, ink] of [[base, 'rgba(62,58,39,.16)'], [relief,'rgba(124,45,0,.43)']] as const) {
        const wash = ctx.createLinearGradient(x, y, x, y + h);
        wash.addColorStop(0, ink); wash.addColorStop(1, 'transparent');
        ctx.fillStyle = wash; ctx.fillRect(x,y,w,h);
      }
    }
  }
  if (surface === 'steel') for (const x of [23, N - 23]) for (const y of [24, 514, N - 24]) {
    ellipse(base,x,y+2,6,6,'#48493d'); ellipse(base,x,y,4.8,4.8,'#939382');
    ellipse(relief,x,y,5.5,5.5,'rgb(213,135,0)');
    pair([[x-2,y+1],[x+2,y-1]], '#46453d','rgb(88,150,0)',1.2);
  }
  if (brushed || surface === 'glass' || surface === 'wood') for (let i = 0; i < 260; i++) {
    const x = random() * N, y = random() * N, l = 4 + random() ** 3 * 120;
    pair([[x,y],[x+l,y+(random()-.48)*l*.28]], 'rgba(224,223,201,.22)', 'rgba(75,76,0,.4)', random()+.35);
  }
  if (surface === 'wood') {
    base.strokeStyle = '#50382066'; base.lineWidth = 3.5;
    base.beginPath(); base.ellipse(654, 345, 69, 65, .1, .3, 5.95); base.stroke();
    relief.strokeStyle = 'rgb(134,105,0)'; relief.lineWidth = 3; relief.stroke(new Path2D('M 587 345 A 67 65 0 1 1 690 402'));
  }
  if (surface === 'grate') {
    base.save(); base.globalCompositeOperation = 'destination-out';
    for (let y = -32; y < N; y += 32) for (let x = 0; x < N; x += 64) {
      const dx = (y / 32 % 2) * 16;
      base.beginPath(); base.roundRect(x + 3 + dx, y + 4, 54, 23, 5); base.fill();
      if (x + dx < 0 || x + dx + 57 > N) {
        base.beginPath(); base.roundRect(x + 3 + dx + (dx < 0 ? N : -N), y + 4, 54, 23, 5); base.fill();
      }
      stroke(relief, [[x+4+dx,y+3],[x+55+dx,y+3]], 'rgb(205,78,0)', 2);
    }
    base.restore();
  }
  return [texture(base,true,true), texture(relief,false,true)] as const;
}

const surfaceMaps = new Map<Surface, ReturnType<typeof bake>>();
function stock(surface: Surface, metalness: number, bumpScale: number) {
  let maps = surfaceMaps.get(surface);
  if (!maps) { maps = bake(surface); surfaceMaps.set(surface, maps); }
  const detail = maps[1].clone();
  const m = new THREE.MeshStandardMaterial({
    name: surface, map: maps[0].clone(), bumpMap: detail, roughnessMap: detail,
    roughness: 1, metalness, bumpScale,
  });
  return m;
}
export const createConcretePBR = () => stock('concrete', 0, .025);
export const createConcreteFloorPBR = () => stock('floor', .08, .018);
export const createIndustrialTilePBR = () => stock('tile', .04, .013);
export const createRustedSteelPBR = () => stock('steel', .67, .012);
export const createAcousticFoamPBR = () => stock('foam', 0, .014);
export const createWoodDeskPBR = () => stock('wood', .02, .007);
export const createPaperPBR = () => stock('fiber', 0, .00025);
export function createBrushedMetalPBR(color: THREE.ColorRepresentation = 0xffffff) {
  const m = stock('alloy', .78, .003); m.color.set(color); return m;
}
export function createGratePBR() {
  const m = stock('grate', .73, .009); m.alphaTest = .48; m.side = THREE.DoubleSide; return m;
}
export function createGlassDirtTexture() {
  return cached('glass-film', () => {
    const g = sheet(N), r = seededRandom(853);
    g.fillStyle = '#ced8ce'; g.fillRect(0,0,N,N);
    for (let i = 0; i < 6800; i++) {
      const x = r()*N, y = r()*N, size = .3+r()**4*2.7;
      ellipse(g,x,y,size,size*(1+r()),'rgba(80,91,78,.25)');
      if (i % 43 === 0) stroke(g, [[x,y],[x+r()*3,y+r()*80]], '#f2edce6b', .7+r());
    }
    for (let i=0; i<9; i++) {
      const x=r()*N,y=r()*N;
      for(let j=2;j<23;j++) {
        g.beginPath(); g.ellipse(x,y,j*.9,j*1.35,-.39,.65,4.6);
        g.strokeStyle='#68786c38'; g.lineWidth=.85; g.stroke();
      }
    }
    return g;
  },true);
}
export function createObservationGlassPBR() {
  const detail = stock('glass', .04, .001);
  const m = new THREE.MeshPhysicalMaterial({ map: createGlassDirtTexture(), bumpMap: detail.bumpMap,
    roughnessMap: detail.roughnessMap, roughness: .54, metalness:.12, transparent:true,
    opacity:.12, depthWrite:false, clearcoat:1, clearcoatRoughness:.16, side:THREE.DoubleSide });
  detail.map?.dispose(); detail.dispose(); return m;
}
export function createCondensationAnomalyTexture() {
  return cached('condensation', () => {
    const g=sheet(1024,512), r=seededRandom(902);
    g.save(); g.translate(398,287); g.rotate(-.21);
    for(let i=0;i<2800;i++) {
      const a=r()*TAU, radius=Math.sqrt(r());
      ellipse(g,Math.cos(a)*31*radius,Math.sin(a)*43*radius,1+r()*3,1+r()*3,'rgba(201,219,205,.07)');
    }
    for(const [x,y,angle,len] of [[-33,-6,-.67,44],[-20,-38,-.16,59],[-5,-43,0,68],[10,-40,.13,62],[23,-30,.29,49]]) {
      g.save();g.translate(x,y);g.rotate(angle);
      for(let i=0;i<170;i++) ellipse(g,(r()-.5)*10,-r()*len,1+r()*2,2+r()*5,'rgba(206,224,211,.085)');
      g.restore();
    }
    g.restore(); g.translate(480,282);g.rotate(-.055);
    g.font='italic 32px '+sans;g.fillStyle='#dae4d2a3';g.fillText('42.5 / 不要关掉',0,0);
    for(let i=0;i<95;i++) g.clearRect(r()*270,r()*39-33,r()*3,.7);
    return g;
  });
}

function border(g: Ink, x:number,y:number,w:number,h:number,color:string,width:number) {
  g.strokeStyle=color;g.lineWidth=width;g.strokeRect(x,y,w,h);
}
function print(g:Ink, s:string, x:number,y:number, size:number, color:string, family=sans, weight='500', max?:number) {
  g.fillStyle=color;g.font=weight+' '+size+'px '+family;g.fillText(s,x,y,max);
}
export function createSignageTexture(code:string, zhTitle:string, enTitle:string, accentColor:string) {
  return cached(JSON.stringify(['sign',code,zhTitle,enTitle,accentColor]),()=>{
    const g=sheet(1024,320), r=seededRandom(hash(code));
    g.fillStyle='#c6c4ad';g.fillRect(0,0,1024,320);
    g.fillStyle='#26332f';g.fillRect(8,8,1008,304);
    g.fillStyle=accentColor;g.fillRect(27,30,9,254);
    print(g,code,57,86,58,'#dbd9c4',mono,'bold');
    print(g,zhTitle,55,201,92,'#e5e1cb',sans,'700',906);
    print(g,enTitle.toUpperCase(),59,266,34,'#bec3ad',mono,'bold',905);
    for(let i=0;i<1300;i++) {
      g.fillStyle=i%2?'#171d1619':'#efead71c';g.fillRect(r()*1024,r()*320,r()*3+.4,1);
    }
    for(const x of [18,1006]) for(const y of [18,302]) {
      ellipse(g,x,y,5,5,'#aaa998');stroke(g,[[x-3,y+2],[x+3,y-2]],'#454b40',1.8);
    }
    return g;
  });
}
export function createWhiteboardTexture() {
  return cached('board',()=>{
    const g=sheet(1536,864),r=seededRandom(181);
    g.fillStyle='#c3c9b8';g.fillRect(0,0,1536,864);
    for(let i=0;i<460;i++) ellipse(g,r()*1536,r()*864,10+r()*110,2+r()*9,'rgba(78,91,74,.022)',-.12);
    print(g,'声学干涉实验   /   ECHO-09',65,104,59,'#243c42',sans,'600');
    stroke(g,[[62,127],[790,130],[1003,123]],'#3d5757',4);
    const boxes = [[96,232,325,160,'CR-01'],[454,229,331,161,'ANE-05'],[201,460,260,119,'PWR-03'],[575,460,240,119,'ARC-04']] as const;
    for(const [x,y,w,h,s] of boxes) {
      stroke(g,[[x,y+3],[x+w,y],[x+w-2,y+h],[x+3,y+h+3],[x,y]],'#40575a',4);
      print(g,s,x+26,y+h*.62,42,'#2d4d57',mono);
    }
    stroke(g,[[267,393],[266,423],[706,423],[706,458]],'#476269',4);
    stroke(g,[[627,228],[625,194],[267,192],[267,232]],'#924e3f',4);
    print(g,'OBS.  /  双层观察窗',392,178,28,'#914c39');
    print(g,'反相信号',930,230,47,'#2d5057');
    for(let row=0;row<2;row++) {
      const p=[];for(let x=0;x<=480;x+=3)p.push([925+x,303+95*row+Math.sin(x/29+row*Math.PI)*28]);
      stroke(g,p,row?'#965445':'#3c5963',4);
    }
    print(g,'负载上限  18 kW',920,535,46,'#944832');
    print(g,'超载前切断功放回路',923,587,32,'#4f6056');
    print(g,'A(t) = sin(ωt + φ) + sin(ωt + φ + 180°) = 0',68,730,48,'#2c454c',mono,'bold',1390);
    print(g,'14 NOV 2001   /   夜班交接 · 保留原始记录',74,817,29,'#637269',mono);
    return g;
  });
}

function layout(kind: EvidencePrintOptions['kind']) {
  if(kind==='badge')return [1024,644];
  if(kind==='metal_plate')return [1024,704];
  if(kind==='strip_chart'||kind==='blueprint')return [1280,896];
  return [960,1280];
}
function wrap(g:Ink, lines:string[], width:number) {
  const result:string[]=[];
  for(const line of lines) {
    let row='';
    for(const token of line.match(/[\x21-\x7e]+|\s+|[^\x00-\x7f]/gu)??[]) {
      if(row && g.measureText(row+token).width>width){result.push(row.trimEnd());row='';}
      row+=token;
    }
    result.push(row.trimEnd());
  }
  return result;
}
function prose(g:Ink, lines:string[], x:number,y:number,w:number,h:number,size:number,color:string) {
  let rows:string[]=[];
  while(size>=12) {
    g.font='500 '+size+'px '+sans; rows=wrap(g,lines,w);
    if(rows.length*size*1.52<=h)break;
    size-=1;
  }
  g.fillStyle=color;
  rows.forEach((s,i)=>g.fillText(s,x,y+size+i*size*1.52,w));
}
function chart(g:Ink,w:number,h:number) {
  const x0=103,x1=w-82,y0=195,y1=h*.57;
  for(let j=0;j<=24;j++) {
    const x=x0+(x1-x0)*j/24;
    stroke(g,[[x,y0],[x,y1]],j%2?'#bd897b66':'#ac7a6899',1.4);
    if(j%4===0||j===14) print(g,'23:'+String(10+j/2).padStart(2,'0'),x-23,y1+26,16,'#593b30',mono);
  }
  for(let kw=0;kw<=25;kw+=2.5){
    const y=y1-(y1-y0)*kw/25;stroke(g,[[x0,y],[x1,y]],'#b2857599');
    if(kw%5===0)print(g,String(kw),x0-36,y+4,17,'#6c4939',mono);
  }
  const trace:number[][]=[];
  for(let i=0;i<=720;i++){
    const m=i/60,spike=Math.exp(-((m-7)**2)/.0028);
    const kw=8.1+.24*Math.sin(i*.72)+.15*Math.sin(i*1.17)+14.3*spike;
    trace.push([x0+(x1-x0)*m/12,y1-(y1-y0)*kw/25]);
  }
  stroke(g,trace,'#4d362e',2.7);
  print(g,'22.4 kW',x0+(x1-x0)*7/12+16,y0+27,21,'#8c4032',mono,'bold');
}
function blueprint(g:Ink,w:number,h:number) {
  const cx=w*.35,cy=h*.395, color='#c3d8cb';
  for(let x=58;x<w-58;x+=26)stroke(g,[[x,164],[x,h*.58]],'#a3c9cc30');
  for(let y=164;y<h*.58;y+=26)stroke(g,[[58,y],[w-58,y]],'#a3c9cc30');
  for(const radius of [35,58,92,109]) {
    g.strokeStyle=color;g.lineWidth=2;g.beginPath();g.arc(cx,cy,radius,0,TAU);g.stroke();
  }
  for(let i=0;i<12;i++) {
    const a=i*TAU/12;stroke(g,[[cx+70*Math.cos(a),cy+70*Math.sin(a)],[cx+108*Math.cos(a),cy+108*Math.sin(a)]],color,2);
  }
  stroke(g,[[cx+85,cy-73],[cx+182,cy-125],[cx+375,cy-125]],color,2);
  print(g,'RING ASSEMBLY',cx+183,cy-136,21,color,mono);
  border(g,w*.68,cy-8,w*.17,55,color,2);
  stroke(g,[[w*.7,cy-9],[w*.73,cy-66],[w*.76,cy-66],[w*.79,cy-9]],color,3);
  print(g,'SECTION B—B',w*.68,cy+88,20,color,mono);
}
export function createDocumentTexture(lines:string[], options:EvidencePrintOptions={}) {
  const {kind='paper',side='front',id='SUB-07',title='',subtitle=''}=options;
  return cached(JSON.stringify(['print',lines,options]),()=>{
    const [w,h]=layout(kind),g=sheet(w,h),r=seededRandom(hash(id+side));
    const brass=kind==='metal_plate', blue=kind==='blueprint', badge=kind==='badge';
    const fg=blue?'#e1e6d4':brass?'#352d1a':'#353b32';
    g.fillStyle=brass?'#ba9b61':blue?'#35596a':badge?'#b4c3b1':'#d6cbb0';
    g.fillRect(0,0,w,h);
    for(let i=0;i<13000;i++) {
      g.fillStyle=i%2?'#16191010':'#fff8d71a';
      g.fillRect(r()*w,r()*h,brass?r()*80+1:r()*3+.4,brass?.75:r()*1.8+.4);
    }
    const shade=g.createRadialGradient(w*.48,h*.44,w*.23,w*.5,h*.5,Math.max(w,h)*.72);
    shade.addColorStop(0,'transparent');shade.addColorStop(1,'#56493032');
    g.fillStyle=shade;g.fillRect(0,0,w,h);
    border(g,25,25,w-50,h-50,blue?'#ceded0a6':'#5d5c4566',2);
    print(g,'SUB-07  /  '+id,55,68,24,fg,mono,'bold');
    print(g,side==='back'?'REVERSE  /  背面':'STATION RECORD  /  原件',w*.66,67,18,fg,mono,'500',w*.28);
    print(g,title||id,54,137,brass?53:46,fg,sans,'700',w-108);
    let top=185;
    if(side==='front' && kind==='strip_chart'){chart(g,w,h);top=h*.64;}
    if(side==='front' && blue){blueprint(g,w,h);top=h*.625;}
    if(side==='front' && badge) {
      g.fillStyle='#364c47';g.fillRect(53,169,w-106,53);
      print(g,'PERSONNEL ACCESS     •     七号站 / 人员通行',69,205,24,'#e0ddc6',mono);
      for(let i=0;i<100;i++) {
        g.fillStyle='#36443d';g.fillRect(63+i*3.35,h-112,1+r()*2,44);
      }
      top=244;
    }
    if(subtitle && side==='front') {
      print(g,subtitle,55,top+10,23,fg,mono,'500',w-110);top+=34;
    }
    if(kind==='paper') {
      for(let y=top+48;y<h-98;y+=49)stroke(g,[[54,y],[w-54,y]],'#68655122');
      stroke(g,[[79,top],[79,h-98]],'#ad716742');
    }
    prose(g,lines,kind==='paper'?90:60,top,w-(kind==='paper'?145:120),h-top-(badge?136:95),brass?41:badge?37:34,fg);
    print(g,'07  /  '+(side==='front'?'A':'B')+'     '+id,57,h-46,19,fg,mono);
    if(brass)for(const x of [41,w-41])for(const y of [40,h-40])ellipse(g,x,y,6,6,'#53482d');
    return g;
  });
}
// Black texels emit zero light. Hidden writing is never printed into the albedo.
export function createUvOverlayTexture(uvLines:string[], options:EvidencePrintOptions={}) {
  return cached(JSON.stringify(['uv',uvLines,options.kind]),()=>{
    const [w,h]=layout(options.kind),g=sheet(w,h);
    g.fillStyle='#000';g.fillRect(0,0,w,h);
    if(uvLines.length) {
      g.save();g.translate(w*.11,h*.55);g.rotate(-.045);
      g.shadowBlur=8;g.shadowColor='#8290fc';
      prose(g,uvLines,0,0,w*.77,h*.34,Math.min(64,h*.087),'#92edff');
      g.restore();
    }
    return g;
  });
}

export type CrtMode = 'terminal' | 'oscilloscope' | 'off';
export function drawCrtFrame(g:Ink, mode:CrtMode, statusText:string, phase=60, freq=42.5, ratio=1.5, t=0) {
  const w=g.canvas.width,h=g.canvas.height;
  g.fillStyle='#0a100e';g.fillRect(0,0,w,h);
  if(mode==='off')return;
  const glow=g.createRadialGradient(w*.5,h*.5,0,w*.5,h*.5,w*.65);
  glow.addColorStop(0,'#244638');glow.addColorStop(1,'#0d1915');g.fillStyle=glow;g.fillRect(0,0,w,h);
  g.save();g.scale(w/640,h/384);
  const mint='#a1eab5';
  print(g,mode==='terminal'?'SUB-07   /   ACCESS CONTROL':'SUB-07   /   DUAL TRACE',26,40,24,mint,mono,'bold');
  if(mode==='terminal'){
    ['AUDIT CONSOLE   01','14 NOV 2001','', '> ACCESS_LOG', '> OVERRIDE_MAINT', '', 'TOKEN REQUIRED  _'].forEach((s,i)=>print(g,s,33,88+i*30,23,'#83c998',mono));
  }else{
    for(let x=28;x<=613;x+=39)stroke(g,[[x,65],[x,300]],'#527e615e');
    for(let y=66;y<=300;y+=24)stroke(g,[[27,y],[613,y]],'#527e615e');
    for(let ch=0;ch<2;ch++) {
      const p:number[][]=[];
      for(let x=0;x<=582;x+=2){
        const seconds=x/582*.08+t;
        const a=TAU*42.5*seconds+Math.PI/3, b=TAU*freq*seconds+THREE.MathUtils.degToRad(phase);
        const v=ch?(Math.sin(a)+Math.sin(b)+.23*(Math.sin(TAU*63.75*seconds+Math.PI/3)+Math.sin(TAU*freq*ratio*seconds+THREE.MathUtils.degToRad(phase))))*.51:Math.sin(a);
        p.push([28+x,(ch?247:131)-v*39]);
      }
      const color=ch?'#e6bc70':'#9cf3b3';g.shadowColor=color;g.shadowBlur=3;stroke(g,p,color,2.1);g.shadowBlur=0;
    }
  }
  print(g,statusText,27,355,22,'#b1e4af',mono,'bold',582);
  g.fillStyle='rgba(2,7,4,.18)';for(let y=0;y<384;y+=3)g.fillRect(0,y,640,1);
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
