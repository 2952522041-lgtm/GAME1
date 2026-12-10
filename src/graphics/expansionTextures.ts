import * as THREE from 'three';
import { seededRandom } from './textures';

export type FeaturePhoneMode = 'no_service' | 'incoming_gu' | 'dialing_110' | 'off';
export type ExpansionDocId = 'DOC-ZHAO-NOTES' | 'DOC-GU-DISPATCH' | 'DOC-LOFT-LOG' | 'DOC-GU-STUB';
export type ExpansionDocSide = 'front' | 'back' | 'uvFront' | 'uvBack';
type Ink = CanvasRenderingContext2D;
type Random = () => number;
const tau = 2 * Math.PI;
const song = '"SimSun","Songti SC","Noto Serif CJK SC",serif';
const pen = '"KaiTi","Kaiti SC","STKaiti","AR PL UKai CN",cursive';
const sans = '"Arial Narrow","Microsoft YaHei","Noto Sans CJK SC",sans-serif';
const mono = '"Courier New",monospace';

function seed(key: string) {
  let h = 2166136261;
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return h >>> 0;
}

// Cache immutable sources. A world instance and an inspection each own their sampler
// and can change its atlas window or release it independently. A new DOM gets fresh ink.
const headless = new Map<string, THREE.Texture>();
const painted = new WeakMap<Document, Map<string, THREE.Texture>>();
function canvas(w: number, h: number) {
  const sheet = document.createElement('canvas');
  sheet.width = w;
  sheet.height = h;
  return sheet.getContext('2d');
}

function print(key: string, w: number, h: number, base: number, draw: (g: Ink, r: Random) => void) {
  let cache = headless;
  if (typeof document !== 'undefined') {
    cache = painted.get(document) ?? new Map<string, THREE.Texture>();
    painted.set(document, cache);
  }
  let master = cache.get(key);
  if (!master) {
    const g = typeof document !== 'undefined' ? canvas(w, h) : null;
    if (g) {
      draw(g, seededRandom(seed(key)));
      master = new THREE.CanvasTexture(g.canvas);
    } else {
      master = new THREE.DataTexture(new Uint8Array([base >> 16, (base >> 8) & 255, base & 255, 255]), 1, 1);
    }
    master.name = key;
    master.colorSpace = THREE.SRGBColorSpace;
    master.anisotropy = 4;
    master.needsUpdate = true;
    cache.set(key, master);
  }
  return master.clone();
}

function line(g: Ink, pts: number[][], color: string, width = 1) {
  g.beginPath();
  pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
  g.strokeStyle = color;
  g.lineWidth = width;
  g.stroke();
}

function words(g: Ink, s: string, x: number, y: number, size: number, color: string, font = song) {
  g.font = `${size}px ${font}`;
  g.fillStyle = color;
  g.fillText(s, x, y);
}

function handwriting(g: Ink, s: string, x: number, y: number, size: number, angle = -.035, color = '#353739') {
  g.save();
  g.translate(x, y);
  g.rotate(angle);
  g.transform(1, 0, -.14, 1, 0, 0);
  words(g, s, 0, 0, size, color, pen);
  g.restore();
}

function rectangle(g: Ink, x: number, y: number, w: number, h: number, color: string) {
  g.fillStyle = color;
  g.fillRect(x, y, w, h);
}

function field(g: Ink, color: string) {
  rectangle(g, 0, 0, g.canvas.width, g.canvas.height, color);
}

function speckle(g: Ink, r: Random, n: number, dark: string, light: string) {
  for (let i = 0; i < n; i++) {
    rectangle(g, r() * g.canvas.width, r() * g.canvas.height, .5 + 2.7 * r(), .5 + 1.7 * r(), i % 3 ? dark : light);
  }
}

function ellipse(g: Ink, x: number, y: number, rx: number, ry: number, fill: string, angle = 0) {
  g.beginPath();
  g.ellipse(x, y, rx, ry, angle, 0, tau);
  g.fillStyle = fill;
  g.fill();
}

// A stamp or a cup rim transfers unevenly as the pressure changes around its edge.
function ring(g: Ink, r: Random, x: number, y: number, rx: number, ry: number, color: string, weight: number) {
  for (let i = 0; i < 74; i++) {
    const a = i * tau / 74, wobble = r() * .8;
    g.beginPath();
    g.ellipse(x, y, rx + wobble, ry + wobble, -.13, a, a + .045 + r() * .073);
    g.lineWidth = weight * (.4 + r());
    g.strokeStyle = color;
    g.stroke();
  }
}

function fingerprint(g: Ink, r: Random, x: number, y: number) {
  g.save();
  g.translate(x, y);
  g.rotate(-.48);
  ellipse(g, 0, 0, 34, 49, 'rgba(66,53,33,.09)');
  for (let i = 2; i < 18; i++) {
    g.beginPath();
    g.ellipse(1.7 * Math.sin(i / 4), 0, i * 1.83, i * 2.7, .025 * Math.sin(i), .3 + r(), 5.1 + r());
    g.strokeStyle = 'rgba(53,49,37,.19)';
    g.lineWidth = .8 + r();
    g.stroke();
  }
  g.restore();
}

function paper(g: Ink, r: Random, base: string) {
  const { width: w, height: h } = g.canvas;
  field(g, base);
  const tide = g.createRadialGradient(w * .48, h * .41, h * .23, w * .49, h * .38, w * .69);
  tide.addColorStop(0, 'rgba(109,80,36,0)');
  tide.addColorStop(.78, 'rgba(109,80,36,.07)');
  tide.addColorStop(.97, 'rgba(102,76,45,.23)');
  tide.addColorStop(1, 'rgba(83,73,45,.3)');
  g.fillStyle = tide;
  g.fillRect(0, 0, w, h);
  speckle(g, r, w * h / 88, 'rgba(58,53,39,.12)', 'rgba(255,250,213,.36)');
  for (let i = 0; i < 270; i++) {
    const x = r() * w, y = r() * h;
    line(g, [[x, y], [x + 2 + r() * 9, y - r() * 2]], 'rgba(84,78,57,.09)', .8);
  }
}

function fold(g: Ink, x: number, slant: number) {
  const h = g.canvas.height;
  for (const [dx, width, color] of [[1, 8, 'rgba(78,68,49,.09)'], [0, 2, 'rgba(94,79,51,.29)'],
    [-2, 2, 'rgba(255,251,224,.50)']] as const) {
    line(g, [[x + dx, 0], [x + dx + slant * .6, h * .53], [x + dx + slant, h]], color, width);
  }
}

function grid(g: Ink, x: number, y: number, w: number, rows: number, step: number, columns: number[], color: string) {
  for (let i = 0; i <= rows; i++) line(g, [[x, y + i * step], [x + w, y + i * step]], color, i === 0 || i === rows ? 2 : 1);
  for (const dx of [0, ...columns, w]) line(g, [[x + dx, y], [x + dx, y + rows * step]], color);
}

function stamp(g: Ink, r: Random, x: number, y: number) {
  g.save();
  g.translate(x, y);
  g.rotate(-.12);
  ring(g, r, 0, 0, 76, 38, 'rgba(155,53,39,.73)', 4);
  ring(g, r, 0, 0, 69, 32, 'rgba(164,54,40,.57)', 1.2);
  words(g, '清源托管', -44, -1, 22, '#974b40');
  words(g, '业务专用章', -37, 18, 15, '#a5574a');
  g.restore();
}

const lcdDigits: Record<string, string> = {
  '0': '111101101101111', '1': '010110010010111', '2': '111001111100111',
  '4': '101101111001001', ':': '000010000010000',
};

/** 96 × 54 addressable liquid-crystal cells, each with a visible electrode gap. */
export function createFeaturePhoneLcdTexture(mode: FeaturePhoneMode = 'no_service') {
  const texture = print('GSM LCD / ' + mode, 384, 216, mode === 'off' ? 0x68715d : 0xadb880, (g) => {
    const active = mode !== 'off';
    const mask = canvas(96, 54)!;
    if (active) {
      mask.fillStyle = '#000';
      // Battery well, terminal and the antenna mast remain visible with no carrier.
      mask.strokeStyle = '#000';
      mask.lineWidth = 1;
      mask.strokeRect(80.5, 3.5, 11, 5);
      mask.fillRect(92, 5, 2, 2);
      for (let i = 0; i < 3; i++) mask.fillRect(82 + i * 3, 5, 2, 2);
      line(mask, [[3, 3], [6, 6], [9, 3], [6, 6], [6, 10]], '#000');
      for (let i = 0; i < (mode === 'no_service' ? 0 : 2); i++) mask.fillRect(10 + i * 3, 8 - i * 2, 2, 2 + i * 2);
      for (const [i, c] of Array.from('04:12').entries()) {
        Array.from(lcdDigits[c]).forEach((pixel, j) => {
          if (pixel === '1') mask.fillRect(35 + i * 5 + j % 3, 4 + Math.floor(j / 3), 1, 1);
        });
      }
      const message = { no_service: '无服务', incoming_gu: '来电: 顾先生', dialing_110: '呼叫 110...', off: '' }[mode];
      mask.textAlign = 'center';
      words(mask, message, 48, 34, 13, '#000', sans);
      mask.fillRect(3, 39, 90, 1);
      words(mask, mode === 'no_service' ? '菜单' : '微弱信号', 48, 51, 10, '#000', sans);
    }
    const pixels = mask.getImageData(0, 0, 96, 54).data;
    field(g, active ? '#b4bd8b' : '#626b59');
    for (let y = 0; y < 54; y++) for (let x = 0; x < 96; x++) {
      const lit = active && pixels[(y * 96 + x) * 4 + 3] > 63;
      rectangle(g, x * 4, y * 4, 3.45, 3.4, lit ? '#303d29' : active ? '#a6b382' : '#65705d');
    }
  });
  texture.magFilter = THREE.NearestFilter;
  return texture;
}

function freight(g: Ink, r: Random, back: boolean) {
  paper(g, r, back ? '#c2c8b9' : '#b4c9c8');
  const blue = '#415c67';
  if (back) {
    words(g, '承运人留底　　驾驶员交接记事', 42, 64, 24, blue);
    for (let i = 0; i < 7; i++) line(g, [[44, 118 + i * 48], [717, 118 + i * 48]], '#8a9b96');
    handwriting(g, '到了井口别开门。', 81, 178, 37);
    handwriting(g, '先听喇叭。', 112, 275, 34);
    for (const x of [301, 337, 373, 421]) line(g, [[x, 321], [x + (x === 421 ? 83 : 18), 319]], '#51585a', 4);
  } else {
    words(g, '宏远货运', 46, 82, 51, blue);
    words(g, '提  货  回  单', 357, 77, 36, blue);
    words(g, 'NO. 000911', 553, 118, 23, '#884e43', mono);
    grid(g, 42, 136, 680, 4, 61, [142, 396], blue);
    for (const [i, row] of ['提货日期|09 / 11|夜班车', '驾驶员|赵建国|井口接货',
      '货物名称|封存器材|一件', '交接地点|山下便道|等车信号'].entries()) {
      const [a, b, c] = row.split('|'), y = 175 + i * 61;
      words(g, a, 58, y, 23, blue); handwriting(g, b, 207, y, 30); handwriting(g, c, 457, y, 27, -.015);
    }
    handwriting(g, '三短一长', 309, 449, 43, -.055, '#334c5b');
    words(g, '第二联　随车', 43, 473, 18, blue);
  }
  fingerprint(g, r, back ? 202 : 665, back ? 382 : 350);
  fold(g, 374, 12);
  line(g, [[0, 251], [359, 258], [768, 249]], 'rgba(64,72,58,.24)', 2);
}

function dispatch(g: Ink, r: Random, back: boolean) {
  paper(g, r, '#d3c394');
  if (back) {
    words(g, '存查附件　／　押牌拓记', 45, 75, 29, '#535843');
    g.save();
    g.translate(332, 246); g.rotate(-.09);
    rectangle(g, -118, -52, 236, 104, '#938352');
    g.strokeStyle = '#685e3f'; g.strokeRect(-112, -46, 224, 92);
    ellipse(g, -91, 0, 8, 8, '#504b38');
    words(g, '三号柜', -51, 14, 36, '#58523c');
    for (const x of [-128, 70]) {
      rectangle(g, x, -67, 52, 137, 'rgba(218,194,143,.73)');
      for (let i = 0; i < 15; i++) line(g, [[x + i * 3, -67], [x + i * 3 + 1, 68]], 'rgba(122,106,69,.12)');
    }
    g.restore();
    handwriting(g, '铜牌随单封存。', 373, 405, 31);
  } else {
    words(g, '清源托管', 44, 78, 46, '#575238');
    words(g, '夜 间 派 工 单', 372, 77, 36, '#575238');
    grid(g, 43, 132, 677, 4, 65, [152], '#787452');
    for (const [i, a] of ['接班地点', '承包事项', '移交物品', '领回手续'].entries()) {
      words(g, a, 65, 174 + 65 * i, 24, '#58563f');
      handwriting(g, ['山口值班亭', '封站清场　天亮交班', '手机一部　铜牌一枚', '凭蓝票至三号柜领取'][i], 222, 174 + 65 * i, 29);
    }
    stamp(g, r, 612, 422);
    words(g, '值班亭留存　2004 年 11 月', 46, 456, 19, '#737051');
  }
  fold(g, 521, -8);
}

function notebook(g: Ink, r: Random, back: boolean) {
  paper(g, r, back ? '#bfc1b1' : '#ccc9ae');
  for (let y = 101; y < 748; y += 38) line(g, [[21, y], [557, y]], '#9fae9f');
  line(g, [[66, 19], [66, 747]], '#ba9182');
  words(g, back ? '北阁　／　交班附记' : '北阁　／　夜间监看簿', 82, 78, 31, '#424c47');
  const entries = back ? ['04:12　车灯到了。', '门是从里头合的。', '收音走第二路。', '铁柜钥匙　随蓝票。'] :
    ['09/11　赵　先按喇叭。', '　　　　　三短，一长。', '10/19　王　回了两次头。', '　　　　　耳朵贴着门。', '11/14　许（灰夹克）', '　　　　　进门交了手机。'];
  entries.forEach((entry, i) => handwriting(g, entry, 78 + r() * 13, 157 + i * 67, 26 + r() * 2, (r() - .5) * .036));
  ring(g, r, 459, 604, 78, 69, 'rgba(109,74,39,.36)', 5);
  ring(g, r, 465, 602, 81, 71, 'rgba(111,80,46,.23)', 2);
  for (let i = 0; i < 72; i++) ellipse(g, 368 + r() * 136, 610 + r() * 78, .5 + r() * 2.2, 1 + r() * 2, 'rgba(65,60,49,.37)');
  handwriting(g, back ? '别往正面写。' : '三个人。只留第三联。', 85, 688, 25, -.02);
}

function stub(g: Ink, r: Random, back: boolean) {
  paper(g, r, back ? '#cec3a2' : '#dcd3be');
  const carbon = '#61556b';
  words(g, '清源托管', 52, 79, 47, '#454e49');
  words(g, back ? '承 包 人 花 名 册' : '物 品 代 管 存 根', 380, 74, 31, '#454e49');
  words(g, '04 – 1114', 530, 118, 24, '#94554c', mono);
  grid(g, 51, 141, 665, 4, 58, [107, 292, 447], '#7b8071');
  const rows = back ? [['序号', '承包人', '值班日期', '备注'], ['01', '赵建国', '09/11', '接运'], ['02', '王磊', '10/19', '泵房'], ['03', '许明', '11/14', '灰夹克']] :
    [['联次', '缴存人', '暂存物', '存放地点'], ['壹', '赵建国', '随身物件', '一号柜'], ['贰', '王磊', '随身物件', '二号柜'], ['叁', '许明', '手机', '三号柜']];
  rows.forEach((row, i) => row.forEach((s, j) => {
    const x = [65, 186, 366, 516][j], y = 178 + i * 58;
    if (i) handwriting(g, s, x, y, 26, -.023, carbon);
    else words(g, s, x, y, 22, '#545c54');
  }));
  for (let i = 0; i < 172; i++) {
    const x = 59 + r() ** 2 * 151, y = 433 + (r() - .5) * 49;
    line(g, [[x, y], [x + 5 + r() * 18, y - r() * 4]], 'rgba(76,46,99,.12)', 1 + r() * 2);
  }
  words(g, '经手人', 294, 439, 22, '#606459');
  handwriting(g, '顾承安', 393, 453, 46, -.09, '#484052');
  stamp(g, r, 637, 416);
  words(g, '第一联／白　　第二联／红　　第三联／存根', 52, 489, 16, '#75786d');
}

function uv(g: Ink, id: ExpansionDocId, back: boolean) {
  field(g, '#000');
  const ink = '#91c5a4';
  if (id === 'DOC-LOFT-LOG' && back) {
    handwriting(g, '山口值班亭 · 三号铁柜', 56, 476, 35, -.045, ink);
    for (const path of [[[72, 292], [201, 203], [339, 262], [370, 281], [229, 236], [82, 307]],
      [[92, 296], [95, 396], [319, 385], [321, 267]], [[131, 380], [135, 311], [192, 305], [191, 380]],
      [[220, 292], [281, 292], [281, 368], [220, 369], [220, 292]], [[222, 318], [280, 316]], [[222, 345], [279, 341]],
      [[416, 371], [340, 368], [268, 357]], [[281, 351], [267, 357], [279, 365]]]) line(g, path, ink, 3);
    return;
  }
  const clues: Record<ExpansionDocId, readonly [string, string]> = {
    'DOC-ZHAO-NOTES': ['井口等车', '三短一长'], 'DOC-GU-DISPATCH': ['山口值班亭　叁', '0919'],
    'DOC-LOFT-LOG': ['赵　王　许', ''], 'DOC-GU-STUB': ['留存第三联', '顾承安　／　三号柜'],
  };
  handwriting(g, clues[id][back ? 1 : 0], g.canvas.width * .18, g.canvas.height * .60, id === 'DOC-GU-DISPATCH' && back ? 81 : 43, -.075, ink);
}

export function createExpansionDocTexture(docId: ExpansionDocId, side: ExpansionDocSide) {
  const log = docId === 'DOC-LOFT-LOG', mask = side === 'uvFront' || side === 'uvBack';
  const draws = { 'DOC-ZHAO-NOTES': freight, 'DOC-GU-DISPATCH': dispatch, 'DOC-LOFT-LOG': notebook, 'DOC-GU-STUB': stub };
  return print(docId + '/' + side, log ? 576 : 768, log ? 768 : 512, mask ? 0 : 0xc4beaa, (g, r) => {
    if (mask) uv(g, docId, side === 'uvBack');
    else draws[docId](g, r, side === 'back');
  });
}

function enamelWear(g: Ink, r: Random, y: number, h: number) {
  const w = g.canvas.width;
  for (let i = 0; i < w * .45; i++) {
    const x = r() * w, edge = r() < .5 ? y : y + h, dy = edge === y ? 1 : -1;
    const depth = 1 + r() ** 4 * 10;
    ellipse(g, x, edge + dy * depth * .56, 1 + r() * 5, depth * .52, i % 3 ? '#756048' : '#494839');
  }
  for (const x of [19, w - 19]) for (const cy of [y + 17, y + h - 18]) {
    ellipse(g, x, cy, 8, 8, '#756048');
    ellipse(g, x - 1, cy - 1, 4.5, 4, '#59574d');
    line(g, [[x - 3, cy], [x + 2, cy - 2]], '#242a27', 1.5);
    line(g, [[x + 1, cy + 6], [x - 1, Math.min(y + h - 2, cy + 26)]], 'rgba(121,78,42,.50)', 2);
  }
}

/** Enamel atlas, three equal horizontal rows ordered gate / forestry / breaker from the top. */
export function createGateSignageTexture() {
  return print('GATE-09/enamel', 768, 480, 0x434e42, (g, r) => {
    const plates = [['山口值班亭', 'GATE-09', '#334a46'], ['清源林场管理处', '（闲人免进）', '#465246'],
      ['高压配电箱 · 防雨', '配电值班　09', '#644f3d']];
    plates.forEach(([title, sub, base], i) => {
      const y = i * 160;
      rectangle(g, 0, y, 768, 160, base);
      g.strokeStyle = '#b4b5a0'; g.lineWidth = 2; g.strokeRect(10, y + 10, 748, 140);
      words(g, title, 48, y + 88, 56, '#d6d5bd');
      words(g, sub, 51, y + 133, 28, '#c1c1a9', i === 0 ? mono : song);
      enamelWear(g, r, y, 160);
    });
    speckle(g, r, 7200, 'rgba(31,39,34,.30)', 'rgba(219,208,176,.26)');
  });
}

export function createLicensePlateTexture() {
  return print('SUR-08/registration', 660, 210, 0x344d68, (g, r) => {
    field(g, '#304d70');
    g.strokeStyle = '#98a5a3'; g.lineWidth = 4; g.strokeRect(13, 13, 634, 183);
    g.textAlign = 'center';
    words(g, '青C·40917', 332, 151, 116, '#24384e', sans);
    words(g, '青C·40917', 329, 147, 116, '#bfc6ba', sans);
    enamelWear(g, r, 0, 210);
    for (let i = 0; i < 500; i++) {
      const x = r() * 660, y = 204 - r() ** 2 * (30 + 90 * (x / 660) ** 4);
      ellipse(g, x, y, 1 + r() ** 3 * 9, 1 + r() ** 3 * 6, 'rgba(88,73,52,.57)');
    }
    speckle(g, r, 2700, 'rgba(38,40,32,.26)', 'rgba(203,197,166,.16)');
  });
}

export function createBlueTicketTexture() {
  return print('ITEM-BLUE-TICKET/claim', 512, 256, 0x98b5bc, (g, r) => {
    paper(g, r, '#94b2bd');
    g.strokeStyle = '#496872'; g.lineWidth = 2; g.strokeRect(33, 20, 451, 214);
    line(g, [[45, 104], [475, 104]], '#58717a', 2);
    words(g, '存根联', 61, 81, 43, '#365764');
    words(g, '04-1114', 272, 75, 39, '#734c53', mono);
    words(g, '凭票领机', 96, 174, 54, '#3b5962');
    words(g, '清源托管　山口值班亭', 142, 214, 20, '#4b6771');
    for (let y = 0; y < 256; y += 12) rectangle(g, 24, y, 2, 6, '#65818b');
    fold(g, 316, -7);
  });
}

/** Small prints shared by the standalone models. The keypad uses a 3-column, 5-row atlas. */
export type ExpansionDetail = 'keypad' | 'battery' | 'cloth-tape' | 'key-bow' | 'binder' | 'locker'
  | 'amplifier' | 'crt-shaft' | 'crt-road' | 'crt-booth' | 'hood-face' | 'pine-needles';

function keypad(g: Ink, r: Random) {
  field(g, '#4b5050');
  g.textAlign = 'center';
  const digits = '123456789*0#', letters = ['', 'ABC', 'DEF', 'GHI', 'JKL', 'MNO', 'PQRS', 'TUV', 'WXYZ', '', '+', ''];
  for (let i = 0; i < 12; i++) {
    const x = i % 3 * 160 + 80, y = (1 + Math.floor(i / 3)) * 80;
    words(g, digits[i], x - (letters[i] ? 18 : 0), y + 58, 57, '#d7d9ca', sans);
    words(g, letters[i], x + 37, y + 50, 21, '#c1c6bc', sans);
  }
  for (const [x, color, angle] of [[80, '#a3bc91', -.29], [400, '#c28a7d', .18]] as const) {
    g.save(); g.translate(x, 42); g.rotate(angle);
    g.beginPath(); g.moveTo(-39, 0); g.bezierCurveTo(-24, -20, 25, -20, 39, 0);
    g.lineTo(31, 13); g.lineTo(15, 7); g.lineTo(15, -1); g.lineTo(-15, -1);
    g.lineTo(-15, 7); g.lineTo(-31, 13); g.closePath(); g.fillStyle = color; g.fill(); g.restore();
  }
  for (const dy of [-1, 1]) line(g, [[224, 41 + dy * 4], [240, 41 + dy * 14], [256, 41 + dy * 4]], '#c5c9bd', 5);
  speckle(g, r, 3100, 'rgba(33,36,35,.22)', 'rgba(199,203,180,.12)');
}

function cctv(g: Ink, r: Random, id: ExpansionDetail) {
  const { width: w, height: h } = g.canvas;
  field(g, '#52615a');
  function silhouette(points: number[][], color: string) {
    g.fillStyle = color; g.beginPath();
    points.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
    g.closePath(); g.fill();
  }
  const shaft = id === 'crt-shaft', road = id === 'crt-road';
  if (shaft) {
    silhouette([[0, 0], [120, 56], [124, 170], [0, 244]], '#323e38');
    silhouette([[320, 0], [213, 68], [209, 168], [320, 240]], '#434e46');
    rectangle(g, 146, 77, 48, 87, '#29372f');
    for (let i = 0; i < 9; i++) line(g, [[72 - i * 9, 173 + i * 9], [238 + i * 14, 169 + i * 9]], '#788077', 3);
    line(g, [[4, 152], [124, 103], [143, 102]], '#899287', 4);
  } else {
    const trees = [[0, 135]];
    for (let x = 0; x < w + 12; x += 8) trees.push([x, 70 + Math.sin(x * .023) * 18 + r() * 25]);
    silhouette([...trees, [w, 155], [0, 155]], '#333f39');
    silhouette([[road ? 152 : 50, 139], [195, 143], [300, 240], [0, 240]], '#72776a');
    if (!road) {
      rectangle(g, 129, 95, 106, 66, '#7f8272');
      silhouette([[116, 97], [163, 61], [229, 73], [246, 98]], '#39433e');
      rectangle(g, 143, 113, 35, 27, '#394039'); rectangle(g, 191, 108, 25, 53, '#454a40');
    } else {
      for (let i = 0; i < 6; i++) line(g, [[48 + i * 18, 215 - i * 13], [51 + i * 18, 174 - i * 8]], '#3c4640', 3);
    }
    for (let i = 0; i < 180; i++) {
      const x = r() * w, y = r() * h;
      line(g, [[x, y], [x - 2, y + 6]], 'rgba(201,211,190,.11)');
    }
  }
  words(g, shaft ? '01  SHAFT' : road ? '02  SUR-08' : '03  GATE', 14, 27, 17, '#c7cdbc', mono);
  words(g, '04:12:07', 214, 223, 17, '#c7cdbc', mono);
  speckle(g, r, 5200, 'rgba(17,30,22,.26)', 'rgba(213,218,190,.24)');
  for (let y = 0; y < h; y += 3) rectangle(g, 0, y, w, 1, 'rgba(8,17,12,.28)');
}

// Frontal colour under the storm hood. The broad socket and cheek shadows
// register with the sculpted surface. Only the thin wet lid catches the light.
function facePrint(g: Ink, r: Random) {
  field(g, '#857467');
  function wash(x: number, y: number, rx: number, ry: number, rgb: string, opacity: number) {
    g.save(); g.translate(x,y); g.transform(rx,0,0,ry,0,0);
    const stain=g.createRadialGradient(0,0,0,0,0,1);
    stain.addColorStop(0,`rgba(${rgb},${opacity})`); stain.addColorStop(1,`rgba(${rgb},0)`);
    g.fillStyle=stain; g.fillRect(-1,-1,2,2); g.restore();
  }
  for (const s of [-1,1]) {
    const x=128+s*48, y=129+s*1.1;
    wash(128+s*96,143,51,150,'39,38,33',.70);
    wash(x,y+3,39,24,'34,34,30',.80);
    wash(x-s*2,y+38,43,28,'165,131,111',.57);
    const lid=[[x-22,y+2],[x-12,y-1],[x+2,y-2],[x+15,y],[x+21,y+2]];
    line(g,lid,'#403b34',2.8);
    line(g,[[x-17,y+3],[x-3,y+5],[x+9,y+4],[x+16,y+2]],'#9c8f7d',1);
    ellipse(g,x-s*2,y+.5,4.4,2.8,'#3c3930');
    for(let i=0;i<58;i++){
      const u=r(), bx=x+(u-.5)*49, by=y-11-5*Math.sin(u*Math.PI)+r()*5;
      line(g,[[bx,by],[bx+2.7*s,by-2-r()*3]],'rgba(57,48,39,.48)',.9+r()*.7);
    }
    wash(128+s*17,180,14,33,'60,49,40',.51);
    ellipse(g,128+s*12,193,5,2.6,'#5e5045',s*.13);
    line(g,[[128+s*21,195],[128+s*28,205],[128+s*32,215]],'rgba(75,59,47,.28)',1.5);
  }
  wash(128,165,12,37,'176,151,128',.52);
  wash(125,243,34,11,'59,53,44',.32);
  line(g,[[99,226],[115,225],[125,227],[136,226],[147,225],[155,226]],'#645348',2.5);
  line(g,[[110,230],[125,232],[140,230]],'#a38777',1.3);
  for(let i=0;i<1600;i++) {
    const x=32+r()*190,y=202+r()*81;
    if(Math.abs(x-128)>69-((y-245)/43)**2*26 || (Math.abs(x-128)<38 && y<239)) continue;
    line(g,[[x,y],[x+.25,y+1+r()]],'rgba(57,54,45,.28)',.85);
  }
  speckle(g,r,5200,'rgba(64,51,41,.11)','rgba(194,175,151,.12)');
  wash(123,30,149,116,'37,37,30',.69);
}

// Alpha coverage of one flattened spray. Pairs spring from the twig at acute
// angles and taper to a single live bud. The black margins stay transparent.
function needlePrint(g: Ink, r: Random) {
  field(g,'#000');
  const center=(u:number)=>64-7*Math.sin(u*Math.PI*1.4);
  for(let i=0;i<67;i++) {
    const u=i/67, x=5+u*293, y=center(u);
    for(const s of [-1,1]) {
      const length=(.26+.74*Math.sin((.12+u*.88)*Math.PI))*(.64+.36*r());
      const tipX=x+15+29*length, tipY=y+s*length*(37+22*r());
      const gray=Math.round(175+r()*80);
      line(g,[[x,y],[x+9+length*9,y+(tipY-y)*.54],[tipX,tipY]],`rgb(${gray},${gray},${gray})`,1.1+r()*1.9);
    }
  }
  line(g,Array.from({length:17},(_,i)=>[5+i*19.3,center(i/16)]),'#c8c8c8',2.3);
}

const detailSizes: Record<ExpansionDetail, [number, number, number]> = {
  keypad: [480, 400, 0x505655], battery: [384, 128, 0xb7b299], 'cloth-tape': [512, 96, 0xc8bfaa],
  'key-bow': [160, 64, 0x8c7956], binder: [384, 128, 0xb5b6a5], locker: [384, 128, 0xbebca1],
  amplifier: [512, 128, 0x585c53], 'crt-shaft': [320, 240, 0x46514b], 'crt-road': [320, 240, 0x586159],
  'crt-booth': [320, 240, 0x49594e],
  'hood-face': [256, 320, 0x77685a], 'pine-needles': [320, 128, 0xffffff],
};

export function createExpansionDetailTexture(id: ExpansionDetail) {
  const [w, h, base] = detailSizes[id];
  const texture = print('workshop/' + id, w, h, base, (g, r) => {
    switch (id) {
      case 'keypad': keypad(g, r); break;
      case 'crt-shaft': case 'crt-road': case 'crt-booth': cctv(g, r, id); break;
      case 'hood-face': facePrint(g,r); break;
      case 'pine-needles': needlePrint(g,r); break;
      case 'battery': case 'cloth-tape':
        paper(g, r, id === 'battery' ? '#c8c4a7' : '#cfc7b4');
        if (id === 'cloth-tape') {
          for (let x = 0; x < w; x += 4) line(g, [[x, 0], [x + 2, h]], 'rgba(124,112,85,.32)');
          for (let y = 0; y < h; y += 4) line(g, [[0, y], [w, y + 1]], 'rgba(255,247,214,.37)');
          handwriting(g, '09.11　赵', 88, 72, 66, -.035);
        } else {
          handwriting(g, '许明 / 灰夹克', 37, 86, 52, -.035);
          fold(g, 75, -8);
        }
        break;
      case 'key-bow':
        field(g, '#9b8960'); words(g, '三号柜', 14, 47, 43, '#59503b');
        speckle(g, r, 520, 'rgba(81,67,45,.29)', 'rgba(220,201,154,.36)'); break;
      case 'binder':
        paper(g, r, '#c1bca8'); words(g, '北阁监看　交接簿', 22, 59, 40, '#424b4a');
        handwriting(g, '陈默　　十一月', 79, 109, 30); break;
      case 'locker':
        field(g, '#b6b59d');
        for (let i = 0; i < 3; i++) words(g, String(i + 1), i * 128 + 36, 102, 99, '#3b4238', mono);
        speckle(g, r, 1500, 'rgba(82,74,50,.24)', 'rgba(234,232,204,.27)'); break;
      case 'amplifier':
        field(g, '#494f49'); words(g, '扩音机　K-81', 17, 46, 30, '#d0cbaf');
        words(g, '话筒　　　音量　　监听　　　线路', 19, 109, 21, '#aaa993');
        for (let i = 0; i < 25; i++) rectangle(g, 317 + i * 6, 23, 3, 14, i < 18 ? '#949f83' : '#aa8470');
        speckle(g, r, 1900, 'rgba(26,30,25,.23)', 'rgba(196,191,159,.18)'); break;
    }
  });
  if (id === 'pine-needles') texture.colorSpace = THREE.NoColorSpace;
  return texture;
}

type Stock = 'paint' | 'alloy' | 'rubber' | 'vinyl' | 'cloth' | 'paper' | 'bark';
const finishes: Record<Stock, readonly [roughness: number, metal: number, relief: number]> = {
  paint: [.68, .35, .00085], alloy: [.60, .90, .00027], rubber: [.89, .015, .00022],
  vinyl: [.63, .025, .00028], cloth: [.94, 0, .00055], paper: [.88, 0, .00009], bark: [.97, 0, .006],
};
const stocks = new Map<Stock, [THREE.DataTexture, THREE.DataTexture]>();

// Periodic value noise. Long corrugations in the paint carry water down the panel,
// while the same coordinates expose oxide, raise the bump and change the wet gloss.
function noiseField(nx: number, ny: number, r: Random) {
  const values = Float32Array.from({ length: nx * ny }, r);
  return (u: number, v: number) => {
    const x = u * nx, y = v * ny, ix = Math.floor(x), iy = Math.floor(y);
    let a = x - ix, b = y - iy;
    a *= a * (3 - 2 * a); b *= b * (3 - 2 * b);
    const at = (dx: number, dy: number) => values[((iy + dy) % ny) * nx + (ix + dx) % nx];
    return THREE.MathUtils.lerp(THREE.MathUtils.lerp(at(0, 0), at(1, 0), a), THREE.MathUtils.lerp(at(0, 1), at(1, 1), a), b);
  };
}

function stockMaps(stock: Stock) {
  let maps = stocks.get(stock);
  if (maps) return maps;
  const n = 192, r = seededRandom(seed(stock)), [rough, metal] = finishes[stock];
  const cloud = noiseField(6, 6, r), pits = noiseField(63, 51, r), runoff = noiseField(49, 3, r);
  const albedo = new Uint8Array(n * n * 4), relief = new Uint8Array(albedo.length);
  for (let y = 0, i = 0; y < n; y++) for (let x = 0; x < n; x++, i += 4) {
    const u = x / n, v = y / n, c = cloud(u, v), p = pits(u, v), s = runoff(u, v), grain = r() - .5;
    let tone = 224 + (c - .5) * 20 + grain * 13, bump = 115 + p * 33 + grain * 19, rust = 0;
    if (stock === 'paint') {
      rust = THREE.MathUtils.smoothstep(c * .54 + p * .32 + s * .14, .71, .84);
      tone -= Math.max(0, s - .50) * 63 + rust * 63;
      bump += rust * (p * 82 - 21);
    } else if (stock === 'bark') {
      const furrow = Math.abs(Math.sin(tau * (u * 17 + c * .8 + p * .16)));
      tone -= furrow * 60 + s * 28; bump -= furrow * 83;
    } else if (stock === 'cloth' || stock === 'paper') {
      const thread = (Math.cos(x * Math.PI / 2) + Math.sin(y * Math.PI / 2)) * (stock === 'cloth' ? 10 : 2);
      tone += thread; bump += thread * 1.7;
    } else if (stock === 'alloy') {
      tone += 6 * Math.sin(tau * y * 61 / n) - 21 * s; bump += (p - .5) * 17;
    } else {
      tone += (p - .5) * 22; bump += (p - .5) * 52;
    }
    albedo.set([Math.min(255, tone), Math.min(255, tone - rust * 54), Math.min(255, tone - rust * 82), 255], i);
    relief.set([bump, Math.min(255, (rough + (c - .5) * .16 + rust * .18) * 255), (metal * (1 - .77 * rust)) * 255, 255], i);
  }
  const mapped = (data: Uint8Array<ArrayBufferLike>, colorSpace: THREE.ColorSpace) => {
    const tex = new THREE.DataTexture(data, n, n);
    tex.colorSpace = colorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true; tex.anisotropy = 4; tex.needsUpdate = true;
    return tex;
  };
  maps = [mapped(albedo, THREE.SRGBColorSpace), mapped(relief, THREE.NoColorSpace)];
  stocks.set(stock, maps);
  return maps;
}

/** Registered albedo, height (R), roughness (G) and metalness (B), in metre-scale relief. */
export function createExpansionFinish(stock: Stock, color: THREE.ColorRepresentation, wet = 0) {
  const [base, surface] = stockMaps(stock);
  const map = base.clone(), relief = surface.clone();
  return new THREE.MeshPhysicalMaterial({
    name: stock, color, map, bumpMap: relief, roughnessMap: relief, metalnessMap: relief, bumpScale: finishes[stock][2],
    metalness: 1, roughness: 1 - wet * .26, clearcoat: wet, clearcoatRoughness: .40, clearcoatRoughnessMap: relief,
  });
}
