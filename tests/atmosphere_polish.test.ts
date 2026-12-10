import { Canvas, createCanvas, Image, Path2D } from '@napi-rs/canvas';
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXPANSION_WAYPOINTS as W } from '../src/data/expansionData';
import { DOCUMENTS, TAPES } from '../src/data/storyData';
import { FloorFpsController } from '../src/game/GameApp';
import { BodycamOverlay, configureRealisticRenderer } from '../src/graphics/bodycamPost';
import { sampleAct5Ending } from '../src/graphics/act5Choreography';
import { buildAct5World } from '../src/graphics/act5WorldBuilder';
import { sampleEnding } from '../src/graphics/endingChoreography';
import * as textures from '../src/graphics/textures';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const calm = { dread: 0, cmosGlitch: 0, heartbeatIntensity: 0, blackoutActive: false,
  injuries: 0, escapeAlarmActive: false, pumpBlackoutSec: 0 };
const gate = { x: 18.6, y: 1.65, z: 0, yaw: 0, pitch: 0, roll: 0 };
const wetYard = sampleAct5Ending('act5_dawn_witness', 1);
const asElement = (canvas: Canvas) => canvas as unknown as HTMLCanvasElement;

function display(w = 480, h = 300) {
  return Object.assign(createCanvas(w, h), { clientWidth: w, clientHeight: h, style: {},
    classList: { add() {} }, setAttribute() {}, remove: vi.fn() });
}

// Composite over the same scene for both cameras. Comparing the visible signal
// avoids treating RGB noise in nearly transparent pixels as a bright highlight.
function capture(lens: BodycamOverlay, scene?: Canvas) {
  const { width, height } = lens.canvas;
  const g = createCanvas(width, height).getContext('2d');
  g.fillStyle = '#686f72';
  g.fillRect(0, 0, width, height);
  if (scene) g.drawImage(scene, 0, 0, width, height);
  g.drawImage(lens.canvas as unknown as Canvas, 0, 0);
  return g.getImageData(0, 0, width, height);
}

function difference(a: ReturnType<typeof capture>, b: ReturnType<typeof capture>) {
  const signal = new Uint16Array(a.width * a.height);
  for (let p = 0; p < signal.length; p++) {
    const i = 4 * p;
    signal[p] = Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i+1] - b.data[i+1]) + Math.abs(a.data[i+2] - b.data[i+2]);
  }
  return signal;
}
const sum = (signal: Uint16Array) => signal.reduce((total, value) => total + value, 0);
function movement(a: Uint16Array, b: Uint16Array) {
  return a.reduce((total, value, i) => total + Math.abs(value - b[i]), 0);
}

describe('bodycam glass and sensor', () => {
  const disconnected = vi.fn();
  beforeEach(() => {
    disconnected.mockClear();
    vi.stubGlobal('window', { innerWidth: 480, innerHeight: 300, devicePixelRatio: 1 });
    vi.stubGlobal('HTMLCanvasElement', Canvas);
    vi.stubGlobal('document', { createElement: () => display(1, 1) });
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect = disconnected; });
    vi.stubGlobal('Path2D', Path2D);
  });

  it('holds a dry sensor field steady and eases cold focus in and out at the corners', () => {
    const lens = new BodycamOverlay(asElement(display())), dry = new BodycamOverlay(asElement(display()));
    function focus(t: number, hold: boolean) {
      lens.update(calm, null, t, hold);
      dry.update(calm, null, t);
      return difference(capture(lens), capture(dry));
    }
    expect(sum(focus(0, false))).toBe(0);
    const field = capture(lens);
    expect(field.data[1]).toBeLessThan(field.data[4*(150*480+240)+1] - 30);
    lens.update(calm, null, .008);
    expect(sum(difference(capture(lens), field))).toBe(0);
    lens.update(calm, null, .05);
    expect(sum(difference(capture(lens), field))).toBeGreaterThan(0);
    const first = sum(focus(.07, true));
    for (let i=1; i<=20; i++) lens.update(calm, null, .07+i/30, true);
    const held = focus(.76, true);
    expect(sum(held)).toBeGreaterThan(first);
    expect(held[150*480+240]).toBe(0);
    expect(held[0]).toBeGreaterThan(25);
    for (let i=1; i<=24; i++) lens.update(calm, null, 1+i/30);
    expect(sum(focus(2, false))).toBe(0);
    lens.dispose(); dry.dispose();
  });

  it('refracts scene detail only through injured facets and clears it after healing or disposal', () => {
    const stage = display(800, 480), g = stage.getContext('2d');
    g.fillStyle = '#212f34'; g.fillRect(0, 0, 800, 480);
    g.fillStyle = '#abb6b8';
    for (let x=0; x<800; x+=6) g.fillRect(x, 0, 2, 480);
    const output = display(), lens = new BodycamOverlay(asElement(output), asElement(stage));
    const marks = new BodycamOverlay(asElement(display()));
    const hurt = { ...calm, injuries: 1 };
    lens.update(hurt, null, 1);
    marks.update(hurt, null, 1);
    const refracted = difference(capture(lens, stage), capture(marks, stage));
    expect(sum(refracted)).toBeGreaterThan(100);
    expect(refracted.some((v,i) => v > 0 && (i%480 < 480*.54 || i/480 > 300*.55))).toBe(false);
    marks.update(calm, null, 1);
    expect(sum(difference(capture(lens, stage), capture(marks, stage)))).toBeGreaterThan(sum(refracted));
    lens.update(calm, null, 1);
    expect(sum(difference(capture(lens, stage), capture(marks, stage)))).toBe(0);
    output.clientWidth = 360; output.clientHeight = 480;
    lens.resize(); lens.update({ ...hurt, injuries: 2 }, wetYard, 2);
    expect([output.width,output.height]).toEqual([360,480]);
    lens.dispose(); lens.dispose(); lens.resize(); lens.update(hurt, wetYard, 3);
    expect(disconnected).toHaveBeenCalledOnce();
    expect(output.remove).not.toHaveBeenCalled();
    expect(output.getContext('2d').getImageData(0,0,360,480).data.some(v => v !== 0)).toBe(false);
    marks.dispose();
  });

  it.each([
    { shot: 'Act 5 yard', frame: wetYard, w: 480, h: 300 },
    { shot: 'escape stairs', frame: sampleEnding('true_dawn_escape', .61, gate), w: 300, h: 480 },
  ])('beads, trickles, then dries on the $shot without crossing the sightline', ({ frame, w, h }) => {
    const lens = new BodycamOverlay(asElement(display(w,h))), dry = new BodycamOverlay(asElement(display(w,h)));
    const dryFrame = { ...frame, rain: 0 };
    function render(t: number, raining: boolean) {
      lens.update(calm, raining ? frame : dryFrame, t);
      dry.update(calm, dryFrame, t);
      const signal = difference(capture(lens), capture(dry));
      expect(signal.some((v,i) => v > 0 && i%w > .15*w && i%w < .85*w && Math.floor(i/w) > .18*h)).toBe(false);
      return signal;
    }
    expect(sum(render(0,false))).toBe(0);
    const first = render(1/60,true), soaked = render(4,true);
    expect(sum(first)).toBeGreaterThan(0);
    expect(sum(soaked)).toBeGreaterThan(sum(first));
    const highlight = (signal: Uint16Array) => signal.reduce((peak,value) => Math.max(peak,value),0);
    expect(highlight(soaked)).toBeGreaterThan(highlight(first)*3);
    expect(soaked.filter(v => v > 0).length).toBeLessThan(w*h*.02);
    const adjacent = movement(soaked,render(4+1/60,true)), later = render(5,true);
    expect(adjacent).toBeLessThan(movement(soaked,later));
    const drying = sum(render(5.25,false));
    expect(drying).toBeGreaterThan(0);
    expect(drying).toBeLessThan(sum(later));
    expect(sum(render(10,false))).toBe(0);
    render(11,true);
    expect(sum(render(0,false))).toBe(0);
    lens.dispose(); dry.dispose();
  });

  it('reuses the optical masks and shows the same rain motion at 30 and 60 fps', () => {
    const fast = new BodycamOverlay(asElement(display())), slow = new BodycamOverlay(asElement(display()));
    const dry = new BodycamOverlay(asElement(display())), hurt = { ...calm, injuries: 1 };
    fast.update(hurt, wetYard, 0); slow.update(hurt, wetYard, 0);
    const allocate = vi.spyOn(document,'createElement');
    for (let i=1; i<=60; i++) {
      fast.update(hurt, wetYard, i/60);
      if (i%2===0) slow.update(hurt, wetYard, i/60);
    }
    expect(allocate).not.toHaveBeenCalled();
    expect(sum(difference(capture(fast),capture(slow)))).toBe(0);
    const reset = sampleEnding('none',0,gate);
    fast.update(calm,reset,1.1); dry.update(calm,reset,1.1);
    expect(sum(difference(capture(fast),capture(dry)))).toBe(0);
    fast.dispose(); slow.dispose(); dry.dispose();
  });

  it('meters the walking camera and resolves wet glass at the two 1280×720 courtyard QA marks', () => {
    const w=1280, h=720, scene=new THREE.Scene();
    const stage = Object.assign(display(w,h), { ownerDocument: new EventTarget(), addEventListener() {} });
    configureRealisticRenderer({ domElement: asElement(stage), shadowMap: {} } as THREE.WebGLRenderer, scene);
    const lens = new BodycamOverlay(asElement(display(w,h)), asElement(stage)), dry = new BodycamOverlay(asElement(display(w,h)));
    // GameApp creates the overlay before the world and FloorFpsController. A CCTV
    // camera inserted first must never become the source of the rain measurement.
    const cctv = new THREE.PerspectiveCamera(); scene.add(cctv);
    const world = buildAct5World(scene);
    const eye=new THREE.PerspectiveCamera(68,w/h,.06,65);
    const player=new FloorFpsController(eye,asElement(stage),scene,world.colliders);
    const g=stage.getContext('2d'), background=g.createLinearGradient(0,0,0,h);
    background.addColorStop(0,'#17212a'); background.addColorStop(1,'#82775f');
    g.fillStyle=background; g.fillRect(0,0,w,h);
    function stand(x: number, floor: number, z: number) {
      player.setFloorY(floor);
      player.setPose([x,floor+1.65,z],-1.25,-.05);
      return lens['courtyardRain']();
    }
    function pixels(t: number) {
      lens.update(calm, null, t); dry.update(calm, null, t);
      const wet=capture(lens,stage).data, clean=capture(dry,stage).data;
      let clearCenter=true, dark=0, energy=0;
      const glints=[0,0,0,0];
      for (let y=0,i=0; y<h; y++) for (let x=0; x<w; x++,i+=4) {
        const diff=wet[i+1]-clean[i+1];
        const rgb=Math.abs(wet[i]-clean[i])+Math.abs(diff)+Math.abs(wet[i+2]-clean[i+2]);
        if (rgb && x>=.175*w && x<.825*w && y>=.175*h && y<.825*h) clearCenter=false;
        if (diff>18) glints[(x<w/2 ? 0 : 1)+(y<.20*h ? 0 : 2)]++;
        if (diff < -10) dark++;
        energy+=rgb;
      }
      expect(clearCenter).toBe(true);
      return { glints, dark, energy };
    }
    try {
      expect(stand(25.5,1.82,1.8)).toBe(0);
      expect(pixels(0).energy).toBe(0);
      world.setVisible(true);
      expect(stand(22.96,1.82,0)).toBeCloseTo(.32);
      const sheltered=pixels(2);
      expect(Math.min(...sheltered.glints)).toBeGreaterThan(7);
      expect(stand(...W.shaft_awning.position)).toBeCloseTo(.32);
      expect(stand(25.06,1.82,-.45)).toBeCloseTo(.66,1);
      expect(stand(25.5,1.82,1.8)).toBe(1);
      const blits=vi.spyOn(lens.canvas.getContext('2d')!,'drawImage');
      const allocate=vi.spyOn(document,'createElement');
      const exposed=pixels(2.35);
      expect(allocate).not.toHaveBeenCalled();
      expect(blits.mock.calls.length).toBeGreaterThan(0);
      for (const args of blits.mock.calls) {
        expect(args).toHaveLength(3);
        expect(Number.isInteger(args[1]) && Number.isInteger(args[2])).toBe(true);
      }
      blits.mockRestore(); allocate.mockRestore();
      expect(Math.min(...exposed.glints)).toBeGreaterThan(60);
      expect(exposed.dark).toBeGreaterThan(100);
      expect(exposed.energy).toBeGreaterThan(2.1*sheltered.energy);
      expect(exposed.energy).toBeGreaterThan(.80*pixels(3).energy);
      expect(stand(35.6,1.82,-1)).toBe(0);
      const drying=pixels(3.35).energy;
      expect(drying).toBeGreaterThan(0); expect(drying).toBeLessThan(exposed.energy*.5);
      expect(pixels(5).energy).toBe(0);
      expect(stand(27.9,1.82,6.98)).toBe(0);
      expect(stand(34.78,1.82,-1)).toBe(0);
      expect(stand(...W.exit_sill.position)).toBe(0);
      expect(stand(...W.ridge_signal.position)).toBe(1); expect(pixels(6).energy).toBeGreaterThan(0);
      expect(stand(...W.hatch_foot.position)).toBe(0); expect(pixels(8).energy).toBe(0);
      world.setVisible(false);
      expect(stand(...W.yard_puddle.position)).toBe(0);
    } finally { player.dispose(); lens.dispose(); dry.dispose(); world.dispose(); }
  });

  it('removes its created canvas exactly once when disposed in the rain', () => {
    const host = { appendChild: vi.fn() };
    const lens = new BodycamOverlay(host as unknown as HTMLElement);
    lens.update(calm, wetYard, 1); lens.dispose(); lens.dispose();
    expect(host.appendChild).toHaveBeenCalledExactlyOnceWith(lens.canvas);
    expect(lens.canvas.remove).toHaveBeenCalledOnce();
    expect(disconnected).toHaveBeenCalledOnce();
  });
});

const jpegData = import.meta.glob<string>('../src/assets/textures/*.jpg', { eager: true, import: 'default', query: '?inline' });
const records = ['DOC-ORDER','DOC-SLOT-NOTE','DOC-LETTER','DOC-MEDICAL'] as const;
const sides = ['front','back'] as const;
const words = new WeakMap<Canvas,string[]>();

describe('underground texture plates', () => {
  beforeEach(() => {
    vi.stubGlobal('Path2D', Path2D);
    vi.stubGlobal('CanvasRenderingContext2D', createCanvas(1,1).getContext('2d').constructor);
    vi.stubGlobal('document', { createElement() {
      const canvas = createCanvas(1,1), g = canvas.getContext('2d'), printed: string[] = [];
      words.set(canvas,printed);
      const fillText = g.fillText.bind(g);
      g.fillText = (word,x,y,width) => {
        if (g.globalAlpha > .5) printed.push(word);
        fillText(word,x,y,width);
      };
      canvas.getContext = () => {
        expect(Math.min(canvas.width,canvas.height)).toBeGreaterThan(0);
        expect(Math.max(canvas.width,canvas.height)).toBeLessThanOrEqual(1024);
        return g;
      };
      return canvas;
    } });
  });

  it('bundles the twelve original local JPEGs byte for byte', async () => {
    const paths = Object.keys(jpegData).sort();
    expect(paths).toHaveLength(12);
    const bytes = await Promise.all(paths.map(async path => {
      expect(jpegData[path]).toMatch(/^data:image\/jpeg;base64,/);
      return (await fetch(jpegData[path])).arrayBuffer();
    }));
    const digest = await crypto.subtle.digest('SHA-256', await new Blob(bytes).arrayBuffer());
    expect(Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,'0')).join(''))
      .toBe('3486752335c3c6f356b59a9e7a077c63a31216fc6db2331ad2291258946c8a49');
  });

  it.each([
    ['concrete_wall',textures.createConcretePBR], ['concrete_floor',textures.createConcreteFloorPBR],
    ['industrial_tile',textures.createIndustrialTilePBR], ['wood_desk',textures.createWoodDeskPBR],
  ] as const)('loads all three %s photographic channels and bounds their procedural fallbacks', (prefix,make) => {
    vi.stubGlobal('Image',Image);
    const loader = vi.spyOn(THREE.TextureLoader.prototype,'load').mockImplementation(() => new THREE.Texture());
    const material = make();
    for (const [i, channel] of ['albedo','normal','rough'].entries()) {
      const map = [material.map!,material.normalMap!,material.roughnessMap!][i];
      const [url,,,onError] = loader.mock.calls[i];
      expect(url.split('/').at(-1)).toBe(prefix+'_'+channel+'.jpg');
      expect(map).toBe(loader.mock.results[i].value);
      expect(map.colorSpace).toBe(i===0 ? THREE.SRGBColorSpace : THREE.NoColorSpace);
      expect([map.wrapS,map.wrapT]).toEqual([THREE.RepeatWrapping,THREE.RepeatWrapping]);
      onError!(new Error('Image unavailable'));
      expect(map.image).toBeInstanceOf(Canvas);
      map.dispose();
    }
    material.dispose();
  });

  it.each(records)('retains the complete, high-contrast %s inscriptions on independently disposable faces', id => {
    const spec = DOCUMENTS[id];
    for (const side of sides) {
      const plate = textures.createArtifactTexture(spec,side), copy = textures.createArtifactTexture(spec,side);
      const image = plate.image as unknown as Canvas, text = side==='front' ? spec.frontText : spec.backText;
      const visible = words.get(image)!.join('').replace(/\s/gu,'');
      for (const line of text) expect(visible).toContain(line.replace(/\s/gu,''));
      for (const line of textures.artifactUvLines(spec,side)) expect(visible).not.toContain(line.replace(/\s/gu,''));
      expect(plate).not.toBe(copy); expect(plate.source).toBe(copy.source);
      const released = vi.fn(); plate.addEventListener('dispose',released);
      copy.offset.set(.2,.4); copy.dispose();
      expect(released).not.toHaveBeenCalled(); expect(plate.offset.x).toBe(0);
      const blank = textures.createArtifactTexture({ ...spec, [side==='front' ? 'frontText' : 'backText']: [] },side);
      expect(blank.source).not.toBe(plate.source);
      // At a 512px projected sheet height, compare the same stock with and
      // without the inscription. Folds and preprinted form lines cancel out.
      const g = createCanvas(384,512).getContext('2d');
      const read = (canvas: Canvas) => { g.drawImage(canvas,0,0,384,512); return g.getImageData(28,47,328,259).data; };
      const ink = read(image), paper = read(blank.image as unknown as Canvas);
      let strokes = 0;
      for (let i=0; i<ink.length; i+=4) if (paper[i+1]-ink[i+1] > 72) strokes++;
      expect(strokes).toBeGreaterThan(text.join('').length*3);
      expect(paper[0]).toBeGreaterThan(paper[2]);
      plate.dispose(); blank.dispose(); expect(released).toHaveBeenCalledOnce();
    }
  });

  it('leaves clear glass beyond the frost, with broken grains at the drying front and a wiped palm', () => {
    const glass = textures.createGlassCondensationHandprintTexture(), copy = textures.createCondensationAnomalyTexture();
    expect(glass).not.toBe(copy); expect(glass.source).toBe(copy.source); copy.dispose();
    const g = (glass.image as unknown as Canvas).getContext('2d');
    const alpha = (x:number,y:number,w:number,h:number) => g.getImageData(x,y,w,h).data.filter((_,i) => i%4===3);
    expect(alpha(0,0,150,512).some(v => v > 0)).toBe(false);
    const edge = alpha(234,243,24,24);
    expect(Math.max(...edge)-Math.min(...edge)).toBeGreaterThan(12);
    const mean = (x:number,y:number) => alpha(x,y,8,8).reduce((a,b) => a+b,0)/64;
    expect(mean(500,296)).toBeLessThan(mean(462,287)*.75);
    glass.dispose();
  });

  it('keeps the room lettering intact above mineral deposits on the lower lip', () => {
    const make = (zh: string) => textures.createSignageTexture('PWR-03',zh,'Pump room','#ac925b');
    const sign = make('旧泵房'), copy = make('旧泵房'), other = make('旧泵站');
    expect(sign.source).toBe(copy.source); expect(sign.source).not.toBe(other.source); copy.dispose();
    const image = sign.image as unknown as Canvas, g = image.getContext('2d');
    expect(words.get(image)).toEqual(['PWR-03','旧泵房','PUMP ROOM']);
    const chalk = (y:number) => g.getImageData(60,y,904,10).data.filter((v,i) => i%4===1 && v>86).length;
    expect(chalk(297)).toBeGreaterThan(chalk(272)+20);
    sign.dispose(); other.dispose();
  });

  it.each(Object.values(DOCUMENTS))('bounds both $id colour, relief and UV plates to 1024 texels per axis', spec => {
    for (const side of sides) {
      textures.createArtifactTexture(spec,side).dispose();
      textures.createArtifactReliefTexture(spec,side).dispose();
      textures.createArtifactUvTexture(spec,side).dispose();
    }
  });

  it('bounds the print, instrument and decal canvases to 1024 texels per axis', () => {
    for (const kind of ['paper','badge','metal_plate','strip_chart','blueprint'] as const) {
      textures.createDocumentTexture(['夜班'],{kind}).dispose();
      textures.createUvOverlayTexture(['值班'],{kind}).dispose();
    }
    for (const tape of Object.values(TAPES)) {
      for (const side of sides) textures.createTapeLabelTexture(tape,side).dispose();
      textures.createTapeSpineTexture(tape).dispose();
    }
    for (const mode of ['terminal','oscilloscope','off'] as const) textures.createCrtScreenTexture(mode,'待命').dispose();
    textures.createCctvFeedTexture('CAM-04','隔离室').dispose();
    textures.createCalendarTexture().dispose(); textures.createWhiteboardTexture().dispose();
    textures.createFingernailScratchTexture().dispose(); textures.createGlassDirtTexture().dispose();
  });

  it('bounds the packed procedural surface maps to 1024 texels per axis', () => {
    const materials = [textures.createPaperPBR(),textures.createGratePBR(),textures.createBrushedMetalPBR(),
      textures.createRustedSteelPBR(),textures.createAcousticFoamPBR(),textures.createObservationGlassPBR(),
      textures.createBloodDragPBR(),textures.createUvBloodLuminolMaterial(),textures.createValvePaintPBR(true)];
    textures.disposeMeshResources(new THREE.Mesh(new THREE.BoxGeometry(),materials));
  });
});
