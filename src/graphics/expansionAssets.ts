import * as THREE from 'three';
import { seededRandom } from './textures';
import { ExpansionGroup, expansionGeometry } from './expansionProps';
import {
  createExpansionDetailTexture, createExpansionFinish, createGateSignageTexture, createLicensePlateTexture,
} from './expansionTextures';

const { box, cableGeometry, extrude, group, hole, imprint, mesh, outline, oval, plaque, rod, rounded, wire } = expansionGeometry;
const { clamp, damp, lerp } = THREE.MathUtils;
const halfPi = Math.PI / 2, tau = Math.PI * 2;
type XYZ = [number, number, number];
type Parent = THREE.Object3D;

function asset(name: string) {
  const root = new ExpansionGroup();
  root.name = name;
  return root;
}

function lathe(parent: Parent, name: string, profile: number[][], mat: THREE.Material, x: number, y: number, z: number, sides = 28) {
  return mesh(parent, name, new THREE.LatheGeometry(profile.map(([r, h]) => new THREE.Vector2(r, h)), sides), mat, x, y, z);
}

function lens(color: number, glow: number) {
  return new THREE.MeshPhysicalMaterial({
    color, emissive: color, emissiveIntensity: glow, metalness: .13, roughness: .32, clearcoat: .77, clearcoatRoughness: .21,
  });
}

// The mesh positions describe the physical emitter. The vertex shader projects
// a closed frustum into the mist, keeping prop framing and collision bounds physical.
function rainBeam(parent: Parent, name: string, color: number, power: number, length: number, spread: number, aperture: number, scattering = .18) {
  const light = new THREE.SpotLight(color, power, length * 1.8, Math.atan(spread), .52, 2);
  light.position.set(0, 0, 0);
  light.name = name; light.target.position.z = 1;
  parent.add(light, light.target);
  const shape = new THREE.CylinderGeometry(1, 1, 1, 32).rotateX(halfPi);
  const p = shape.attributes.position;
  shape.setAttribute('projector', p.clone());
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * aperture, p.getY(i) * aperture, 0);
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, blending: THREE.AdditiveBlending,
    uniforms: { tint: { value: new THREE.Color(color) }, reach: { value: length }, spread: { value: spread },
      aperture: { value: aperture }, gain: { value: .16 }, clock: { value: 0 } },
    vertexShader: `
      attribute vec3 projector;
      uniform float reach, spread, aperture;
      varying vec3 exitPoint, eye;
      void main() {
        float z = (projector.z + 0.5) * reach;
        exitPoint = vec3(projector.xy * (aperture + spread * z), z);
        eye = (inverse(modelViewMatrix) * vec4(0., 0., 0., 1.)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(exitPoint, 1.);
      }`,
    fragmentShader: `
      uniform vec3 tint;
      uniform float reach, spread, aperture, gain, clock;
      varying vec3 exitPoint, eye;
      void main() {
        vec3 ray = normalize(exitPoint - eye);
        float R = reach * spread + aperture;
        vec3 safeRay = mix(vec3(-1.), vec3(1.), step(vec3(0.), ray)) * max(abs(ray), vec3(.00001));
        vec3 t0 = (vec3(-R, -R, 0.) - eye) / safeRay;
        vec3 t1 = (vec3( R,  R, reach) - eye) / safeRay;
        vec3 farSlab = max(t0, t1);
        float farT = min(farSlab.x, min(farSlab.y, farSlab.z));
        bool inside = eye.z >= 0. && eye.z < reach && length(eye.xy) < aperture + eye.z * spread;
        if (gl_FrontFacing == inside) discard;
        // Integrate from the visible entrance face. Testing depth at the far face
        // would cut the luminous core out wherever the beam meets opaque gravel.
        float nearT = inside ? 0. : length(exitPoint - eye);
        float stepSize = max(0., farT - nearT) / 20.;
        float haze = 0.;
        for (int i = 0; i < 20; i++) {
          vec3 q = eye + ray * (nearT + (float(i) + .5) * stepSize);
          float radius = length(q.xy) / max(aperture, aperture + q.z * spread);
          float falloff = 1. - smoothstep(.12, 1., radius);
          float mist = .78 + .22 * sin(q.y * 5. + q.z * 2.7 + clock * 1.9) * sin(q.x * 3. - clock * .8);
          haze += falloff * mist * (1. - smoothstep(.25, 1., q.z / reach)) / (1. + q.z * q.z * .035);
        }
        gl_FragColor = vec4(tint, .43 * (1. - exp(-gain * haze * stepSize)));
        #include <colorspace_fragment>
      }`,
  });
  const volume = mesh(parent, name + ' rain mist', shape, material);
  volume.frustumCulled = volume.castShadow = volume.receiveShadow = false;
  volume.renderOrder = 2;
  return {
    light, update(strength: number, time: number) {
      light.intensity = strength * power;
      volume.visible = light.visible = strength > .001;
      material.uniforms.gain.value = scattering * strength;
      material.uniforms.clock.value = time;
    },
  };
}

function wheel(parent: Parent, x: number, z: number, sign: number, rubber: THREE.Material, steel: THREE.Material, dirt: THREE.Material) {
  const hub = group(parent, 'Wheel', x, .315, z);
  lathe(hub, 'Radial tyre', [[.177,-.073],[.199,-.094],[.260,-.101],[.293,-.091],[.313,-.068],[.315,-.045],
    [.315,.045],[.313,.068],[.293,.091],[.260,.101],[.199,.094],[.177,.073],[.177,-.073]], rubber, 0, 0, 0, 36).rotation.z = halfPi;
  for (const a of [-.041, 0, .041]) {
    mesh(hub, 'Circumferential tread', new THREE.TorusGeometry(.3128, .002, 4, 36), dirt, a, 0, 0).rotation.y = halfPi;
  }
  rod(hub, 'Wheel drum', [0,0,0], [sign * .073,0,0], .184, .177, dirt, 28);
  const pressed = new THREE.Shape().absarc(0, 0, .179, 0, tau, false);
  for (let i = 0; i < 8; i++) {
    const a = tau * i / 8;
    pressed.holes.push(hole(.131 * Math.cos(a), .131 * Math.sin(a), .023));
  }
  mesh(hub, 'Pressed steel rim', extrude(pressed, .011, .0016), steel, sign * .083, 0, 0).rotation.y = sign * halfPi;
  mesh(hub, 'Rolled rim lip', new THREE.TorusGeometry(.182, .008, 7, 36), steel, sign * .087, 0, 0).rotation.y = halfPi;
  rod(hub, 'Hub cap', [sign * .087,0,0], [sign * .110,0,0], .082, .061, steel, 18);
  for (let i = 0; i < 5; i++) {
    const a = tau * i / 5, y = .083 * Math.cos(a), dz = .083 * Math.sin(a);
    rod(hub, 'Lug nut', [sign * .090,y,dz], [sign * .103,y,dz], .013, .010, steel, 6);
  }
}

/** Positive Z is the nose. The axle line, door hinges and wiper pivots are in local metres. */
export function buildPickupVan() {
  const root = asset('SUR-08 pickup van');
  const paint = createExpansionFinish('paint', 0xc5c6bb, .48), inset = createExpansionFinish('paint', 0xa4aa9e, .40);
  const steel = createExpansionFinish('alloy', 0x9a9e94, .29), rust = createExpansionFinish('paint', 0x877661, .22);
  const rubber = createExpansionFinish('rubber', 0x313431, .15), gasket = createExpansionFinish('rubber', 0x202724, .19);
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x263c40, roughness: .24, metalness: .29, clearcoat: .82,
    clearcoatRoughness: .19, roughnessMap: paint.roughnessMap, bumpMap: paint.bumpMap, bumpScale: .00026,
    transparent: true, opacity: .82, side: THREE.DoubleSide });
  const rearGlass = glass.clone(); rearGlass.color.setHex(0x293837); rearGlass.opacity = .95;
  const flank: number[][] = [[-2.12,.34]];
  for (const z of [-1.32, 1.29]) for (let i = 0; i <= 16; i++) {
    const a = Math.PI * (1 - i / 16);
    flank.push([z + .373 * Math.cos(a), .34 + .373 * Math.sin(a)]);
  }
  const upper = [[2.085,.34],[2.12,.65],[2.078,.964],[2.008,1.045],[1.44,1.752],[1.23,1.863],
    [-1.94,1.863],[-2.105,1.756],[-2.125,1.65],[-2.12,.34]];
  flank.push(...upper);
  const skin = extrude(outline(flank), .035, .004).rotateY(-halfPi);
  const plate = imprint(createLicensePlateTexture(), inset);
  box(root, 'Underframe', 1.38, .16, 3.95, gasket, 0, .43, -.02, .04);
  box(root, 'Load deck', 1.60, .085, 4.15, inset, 0, .69, -.02);
  for (let i = 1; i < upper.length; i++) {
    if (i === 4) continue; // The raked aperture has its own punched surround.
    const [z0, y0] = upper[i - 1], [z1, y1] = upper[i];
    const panel = box(root, 'Folded body panel', 1.647, Math.hypot(z1 - z0, y1 - y0), .030, paint,
      0, (y1 + y0) / 2, (z1 + z0) / 2);
    panel.rotation.x = Math.atan2(z1 - z0, y1 - y0);
  }
  box(root, 'Roof pressing', 1.646, .061, 3.26, paint, 0, 1.883, -.345, .029);
  for (let i = 0; i < 5; i++) box(root, 'Roof stiffening bead', .036, .019, 2.87, inset, (i - 2) * .27, 1.909, -.38, .007);

  function sidePanel(s: number, name: string, yz: number[][], stock: THREE.Material, offset: number) {
    return mesh(root, name, extrude(outline(yz), .006, .0016).rotateY(-halfPi), stock, s * offset, 0, 0);
  }
  function sideWindow(s: number, shape: number[][]) {
    sidePanel(s, 'Glazing rubber', shape, gasket, .842);
    const zc = shape.reduce((n, p) => n + p[0], 0) / shape.length, yc = shape.reduce((n, p) => n + p[1], 0) / shape.length;
    sidePanel(s, 'Tinted side glass', shape.map(([z, y]) => [lerp(zc, z, .96), lerp(yc, y, .92)]), rearGlass, .848);
  }
  for (const s of [-1, 1]) {
    mesh(root, 'Wheel-arched side pressing', skin, paint, s * .819, 0, 0);
    for (const z of [-1.32, 1.29]) {
      wheel(root, s * .749, z, s, rubber, steel, gasket);
      const lip: XYZ[] = [];
      for (let i = 0; i <= 14; i++) {
        const a = Math.PI * i / 14;
        lip.push([s * .837, .341 + .376 * Math.sin(a), z + .376 * Math.cos(a)]);
      }
      wire(root, 'Oxidised arch hem', lip, .011, rust);
      box(root, 'Mud flap', .162, .19, .025, rubber, s * .748, .247, z - .323, .009);
    }
    sideWindow(s, [[.48,1.075],[1.87,1.075],[1.389,1.692],[1.251,1.746],[.48,1.746]]);
    sideWindow(s, [[-.82,1.106],[.342,1.106],[.342,1.744],[-.82,1.744]]);
    sidePanel(s, 'Blind cargo pressing', [[-1.986,1.11],[-.938,1.11],[-.938,1.728],[-1.90,1.728],[-1.986,1.64]], inset, .840);
    for (const [a, b] of [[.42, 1.83], [-.89, .401]]) {
      const door: XYZ[] = [[s*.841,.744,b],[s*.841,.737,a+.032],[s*.841,.799,a],[s*.841,1.70,a],[s*.841,1.782,a+.038]];
      wire(root, 'Door shut line', door, .0049, gasket);
      box(root, 'Recessed pull handle', .029, .043, .155, gasket, s*.846, .979, a+.153, .014);
      box(root, 'Handle grip', .031, .018, .109, steel, s*.857, .985, a+.153, .008);
    }
    box(root, 'Side rubbing strip', .030, .069, 2.05, gasket, s * .841, .804, -.44, .012);
    box(root, 'Sliding door guide channel', .028, .044, 1.43, steel, s * .842, 1.021, -1.175, .009);
    box(root, 'Sliding rail rebate', .012, .013, 1.34, gasket, s * .855, 1.018, -1.165);
    box(root, 'Roof drip rail', .043, .026, 3.37, steel, s * .841, 1.859, -.33, .008);
    rod(root, 'Wing mirror stem', [s*.836,1.12,1.71], [s*.858,1.18,1.68], .014, .010, gasket);
    box(root, 'Folded wing mirror', .044, .142, .103, rubber, s*.858, 1.238, 1.67, .020);
  }
  // Mount the glass and sweep mechanism in the actual plane of the windscreen.
  const wind = group(root, 'Raked windscreen', 0, 1.3985, 1.724);
  wind.rotation.x = Math.atan2(-.568, .707);
  const opening = rounded(1.647,.915,.014), seal = rounded(1.532,.83,.075);
  opening.holes.push(rounded(1.504,.810,.069)); seal.holes.push(rounded(1.468,.774,.061));
  mesh(wind, 'Windscreen surround', extrude(opening,.031,.004), paint);
  mesh(wind, 'Windshield seal', extrude(seal, .019, .005), gasket, 0, 0, .014);
  mesh(wind, 'Laminated windshield', new THREE.ShapeGeometry(rounded(1.482,.786,.068)), glass, 0, 0, .020);
  box(root, 'Dashboard', 1.48,.130,.280,gasket,0,1.010,1.786,.043);
  for (const s of [-1,1]) {
    box(root, 'Front seat back', .453,.568,.150,rubber,s*.409,1.105,.829,.052).rotation.x=-.108;
    box(root, 'Head restraint', .258,.167,.120,rubber,s*.409,1.433,.791,.047);
  }
  const steering = mesh(root,'Steering wheel',new THREE.TorusGeometry(.162,.016,8,28),gasket,-.405,1.140,1.476);
  steering.rotation.x=-.65;
  const wipers = [-.60,.103].map(x => {
    const pivot = group(wind, 'Wiper spindle', x, -.368, .043);
    rod(pivot, 'Wiper linkage', [0,0,0], [.264,.147,.009], .009, .006, steel);
    rod(pivot, 'Rubber blade', [.117,.055,.010], [.51,.279,.010], .011, .008, gasket);
    return pivot;
  });
  const head = lens(0xffdc9d, 5.4), red = lens(0x9c271d, .83), amber = lens(0xa46b31, .23);
  const glowPixels = new Uint8Array(64 * 64 * 4);
  for (let i = 0; i < 64 * 64; i++) {
    const r = Math.hypot((i % 64 - 31.5) / 31.5, (Math.floor(i / 64) - 31.5) / 31.5);
    glowPixels.set([255, 255, 255, 255 * Math.max(0, 1 - r) ** 2], i * 4);
  }
  const bloom = new THREE.DataTexture(glowPixels, 64, 64);
  bloom.magFilter = bloom.minFilter = THREE.LinearFilter; bloom.needsUpdate = true;
  const halo = new THREE.MeshBasicMaterial({ color: 0xffcf87, map: bloom, transparent: true,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const beams: ReturnType<typeof rainBeam>[] = [];
  box(root, 'Stamped grille', .753, .249, .052, gasket, 0, .845, 2.094, .018);
  for (let i = 0; i < 5; i++) box(root, 'Grille louvre', .735, .015, .020, steel, 0, .748 + i*.044, 2.124, .005);
  for (const s of [-1,1]) {
    const x = .605 * s;
    box(root, 'Headlamp bucket', .373, .204, .065, gasket, x, .865, 2.105, .027);
    box(root, 'Halogen lens', .328, .161, .047, head, x, .870, 2.135, .022);
    const fringe = plaque(root, 'Halogen lens bloom', .56, .34, halo, x, .870, 2.165);
    fringe.receiveShadow = false;
    for (let i = -3; i <= 3; i++) box(root, 'Pressed glass prism', .0052, .133, .005, head, x+i*.038,.870,2.159, .002);
    box(root, 'Side indicator', .059, .135, .043, amber, s*.789, .862, 2.115, .011);
    const aim = group(root, 'Dipped beam axis', x, .87, 2.164);
    aim.rotation.set(.092, s * .018, 0);
    beams.push(rainBeam(aim, 'Halogen ' + (s < 0 ? 'left' : 'right'), 0xffd18b, 310, 15, .245, .085, .72));
    box(root, 'Rear cargo door', .774, 1.31, .035, paint, s*.394,1.022,-2.134,.020);
    box(root, 'Rear window gasket', .612,.478,.023,gasket,s*.397,1.391,-2.153,.045);
    box(root, 'Tinted backlight', .579,.446,.018,rearGlass,s*.397,1.391,-2.169,.040);
    for (const y of [.62,1.52]) box(root,'Rear door hinge',.084,.054,.048,steel,s*.749,y,-2.154,.008);
    box(root, 'Tail lamp housing', .112,.305,.043,gasket,s*.764,.794,-2.155,.016);
    box(root, 'Stop and tail lens', .088,.184,.036,red,s*.764,.752,-2.180,.012);
    box(root, 'Rear indicator', .088,.077,.035,amber,s*.764,.887,-2.180,.010);
  }
  box(root, 'Rear latch', .137,.034,.040,gasket,.136,1.014,-2.163,.010);
  for (const s of [-1,1]) {
    box(root, 'Impact bumper', 1.691,.154,.120,rubber,0,.444,s*2.14,.047);
    const tag = plaque(root, '青C·40917', .440,.140,plate,0,s > 0 ? .599 : .751,s > 0 ? 2.146 : -2.158);
    if (s < 0) tag.rotation.y = Math.PI;
  }
  function update(dt: number, time: number, headlightsIntensity = 1) {
    const power = clamp(headlightsIntensity, 0, 1);
    beams.forEach(b => b.update(power, time));
    head.emissiveIntensity = power * 5.4; halo.opacity = power * .74;
    wipers.forEach((p, i) => {
      const sweep = .5 - .5 * Math.cos(time * 4.05 + i * .085);
      p.rotation.z = damp(p.rotation.z, -.32 + 1.64 * sweep, 25, Math.max(0, dt));
    });
  }
  update(1, 0);
  return Object.assign(root, { update });
}

// Horizontal contour rings with a continuous UV seam down the back of the garment.
function coatShell(sections: number[][], pleat: number, count = 40) {
  const positions: number[] = [], uv: number[] = [], ix: number[] = [];
  sections.forEach(([y, rx, rz, centerZ, weight], row) => {
    for (let i = 0; i <= count; i++) {
      const a = i / count * tau + Math.PI;
      const ripple = weight * pleat * (Math.cos(9*a + y*3) + .55*Math.sin(5*a - y*2) + .29*Math.sin(14*a));
      positions.push((rx + ripple) * Math.sin(a), y + weight * .009 * Math.sin(5*a + .8), centerZ + (rz + ripple) * Math.cos(a));
      uv.push(i / count, row / (sections.length - 1));
      if (row && i < count) {
        const n = row * (count + 1) + i, p = n - count - 1;
        ix.push(p, p+1, n, n, p+1, n+1);
      }
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(ix); geo.computeVertexNormals();
  return geo;
}

function hoodGeometry() {
  const positions: number[] = [], uv: number[] = [], ix: number[] = [], count = 36;
  const rings = [[-.153,.008,.012,-.001],[-.138,.083,.114,-.007],[-.088,.120,.165,-.005],[-.006,.140,.179,0],
    [.062,.127,.157,-.004],[.119,.104,.129,-.009],[.127,.093,.118,-.008],[.089,.090,.113,-.009]];
  rings.forEach(([z, rx, ry, cy], row) => {
    for (let i=0; i<=count; i++) {
      const a = i/count*tau, c = Math.cos(a), s = Math.sin(a);
      const rim = Math.max(0, row-3)/4;
      positions.push(rx*c*(1+.018*Math.sin(a*6)), cy+ry*s, z+rim*(.043*s+.008*Math.sin(a*3)));
      uv.push(i/count, row/(rings.length-1));
      if (row && i<count) {
        const n=row*(count+1)+i, p=n-count-1;
        ix.push(p,p+1,n,n,p+1,n+1);
      }
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions,3)); geo.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  geo.setIndex(ix); geo.computeVertexNormals(); return geo;
}

function faceGeometry() {
  const geo = new THREE.PlaneGeometry(1,1,32,40), p = geo.attributes.position, uv = geo.attributes.uv;
  const relief = (x: number, y: number, cx: number, cy: number, rx: number, ry: number) =>
    Math.exp(-(((x-cx)/rx)**2 + ((y-cy)/ry)**2));
  for(let i=0;i<p.count;i++) {
    const u=uv.getX(i), v=uv.getY(i), cheek=Math.sin(Math.PI*v)**.43;
    const x=(u-.5)*(.113+.068*cheek), y=-.133+.248*v, dx=Math.abs(x);
    let z=.039+.064*Math.sqrt(1-((u-.5)*1.96)**2)*(.56+.44*cheek);
    z+=.011*relief(dx,v,.037,.632,.029,.054)-.011*relief(dx,v,.035,.592,.024,.039);
    z+=.011*relief(dx,v,.044,.470,.029,.099)+.022*relief(x,v,0,.526,.012,.127);
    z+=.029*relief(x,v,0,.412,.015,.055)+.008*relief(dx,v,.013,.397,.010,.033);
    z+=.008*relief(x,v,0,.290,.029,.034)+.005*relief(x,v,0,.261,.026,.024);
    z+=.013*relief(x,v,0,.166,.036,.073);
    p.setXYZ(i,x,y,z);
  }
  geo.computeVertexNormals();
  return geo;
}

function upperSleeve(sign: number) {
  const cloth=coatShell([[-.279,.071,.073,.009,.60],[-.256,.079,.083,.009,.82],[-.236,.074,.075,.008,.75],
    [-.212,.084,.082,.006,.70],[-.115,.090,.091,.003,.45],[-.047,.099,.098,0,.24],
    [.003,.094,.092,-.003,.14],[.042,.068,.072,-.003,.11],[.052,.031,.034,-.003,0]],.0084,26);
  const p=cloth.attributes.position;
  for(let i=0;i<p.count;i++) p.setX(i,p.getX(i)+sign*.047*clamp(-p.getY(i)/.255,0,1));
  cloth.computeVertexNormals();
  return cloth;
}

export interface SurfaceDriverPose {
  position: THREE.Vector3Like | readonly [number, number, number];
  yaw: number;
  walking: boolean | number;
  alert: boolean | number;
  dt: number;
  time: number;
}

export function buildSurfaceDriver() {
  const root = asset('SUR-08 raincoat driver');
  const coat = createExpansionFinish('vinyl', 0x494d3f, .53), hem = createExpansionFinish('cloth', 0x46473a, .30);
  coat.side = THREE.DoubleSide;
  const trousers = createExpansionFinish('cloth', 0x494c45, .18), rubber = createExpansionFinish('rubber', 0x323834, .39);
  const steel = createExpansionFinish('alloy', 0x9a9986, .38), lampPaint = createExpansionFinish('paint', 0x7a795d, .46);
  const skin = imprint(createExpansionDetailTexture('hood-face')); skin.roughness=.89;
  const shade = new THREE.MeshStandardMaterial({ color: 0x342f2a, roughness: .96 });
  const torso = group(root, 'Shoulders and coat');
  mesh(torso, 'Weighted poncho skirt and yoke', coatShell([
    [.682,.281,.204,-.016,1],[.704,.285,.205,-.015,1],[.84,.268,.190,-.012,.94],[1.04,.242,.166,0,.85],
    [1.22,.230,.151,.004,.64],[1.355,.251,.147,.004,.48],[1.424,.223,.129,.005,.30],
    [1.472,.151,.104,.008,.15],[1.493,.089,.087,.010,.08],
  ], .016), coat);
  mesh(torso, 'Storm flap', coatShell([[1.269,.245,.166,.007,.54],[1.287,.245,.171,.007,.52],
    [1.414,.231,.135,.007,.28],[1.482,.092,.092,.01,.06]],.011), coat);
  mesh(torso,'Turned storm collar',coatShell([[1.443,.122,.113,.018,.28],[1.483,.118,.106,.008,.31],
    [1.521,.109,.113,.007,.25],[1.534,.107,.110,.007,.18]],.008),hem);
  wire(torso, 'Welded front seam', [[.015,.698,.199],[.009,.89,.181],[.012,1.16,.158],[.009,1.30,.166],[.013,1.45,.116]], .0043, hem);
  for (const y of [.94,1.095,1.245,1.357]) oval(torso, 'Press stud', .0056,.0056,.0033, steel,.013,y,y>1.32?.147:.169);
  const hood = group(torso, 'Drawn storm hood', 0, 1.601, .004);
  mesh(hood, 'Peak and turned hood lining', hoodGeometry(), coat);
  oval(hood, 'Deep hood opening', .096,.126,.037, shade,0,-.012,.045);
  mesh(hood,'Face under storm hood',faceGeometry(),skin);
  for (const s of [-1,1]) {
    wire(hood,'Hood drawcord',[[s*.081,-.076,.103],[s*.090,-.136,.107],[s*.080,-.190,.125]],.0029,hem);
  }
  wire(hood,'Crown seam',[[0,-.094,-.130],[0,.078,-.129],[0,.172,-.034],[0,.160,.061],[0,.115,.152]],.0033,hem);
  const legs = [-1,1].map(s => {
    const boot = group(root, 'Rubber boot');
    box(boot,'Treaded sole',.111,.045,.247,rubber,0,.0225,.041,.015);
    oval(boot,'Boot vamp',.055,.066,.119,rubber,0,.068,.043);
    lathe(boot,'Boot shaft',[[.050,.059],[.054,.110],[.047,.146],[.057,.245],[.066,.284],[.066,.293],[.058,.293]],
      rubber,0,0,-.017,16);
    const thigh = mesh(root,'Trouser thigh',new THREE.CylinderGeometry(.095,.071,1,12),trousers);
    const shin = mesh(root,'Trouser shin',new THREE.CylinderGeometry(.075,.055,1,12),trousers);
    const knee = oval(root,'Gathered trouser knee',.075,.071,.076,trousers);
    return { s, boot, thigh, shin, knee };
  });
  const arms = [-1,1].map(s => {
    const upper = group(torso, 'Shoulder', s*.207,1.385,.006);
    mesh(upper,'Cut raglan sleeve',upperSleeve(s),coat);
    const elbow = group(upper,'Elbow',s*.046,-.253,.009);
    mesh(elbow,'Gauntlet sleeve',coatShell([[-.228,.055,.058,.011,.29],[-.214,.063,.064,.010,.66],
      [-.196,.057,.061,.009,.90],[-.176,.068,.070,.007,.63],[-.089,.074,.076,.003,.46],
      [-.028,.080,.080,0,.69],[.018,.071,.071,0,.50]],.0079,24),coat);
    rod(elbow,'Sewn cuff',[s*.012,-.207,.012],[s*.012,-.226,.012],.060,.060,hem,14);
    const hand = group(elbow, 'Gloved hand', s*.013,-.249,.018);
    oval(hand,'Leather glove',.047,.067,.044,rubber);
    oval(hand,'Folded thumb',.021,.037,.020,rubber,-s*.038,-.002,.015);
    return { s, upper, elbow, hand };
  });
  const lamp = group(arms[1].hand, 'Handheld searchlight', 0,-.029,0);
  wire(lamp,'Bale handle',[[-.047,-.071,0],[-.052,-.006,0],[-.040,.014,0],[.043,.014,0],[.054,-.002,0],[.049,-.076,0]],.0085,steel);
  box(lamp,'Battery case',.131,.128,.168,lampPaint,0,-.131,-.020,.021);
  const reflector = lathe(lamp,'Flared reflector',[[.048,-.070],[.063,-.040],[.086,.037],[.086,.047],[.078,.052]],
    lampPaint,0,-.119,.083); reflector.rotation.x = halfPi;
  const lampGlass = lens(0xffe2ac,1.1);
  rod(lamp,'Convex lantern glass',[0,-.119,.131],[0,-.119,.140],.076,.074,lampGlass,28);
  for (const x of [-.032,.032]) rod(lamp,'Lens guard',[x,-.183,.143],[x,-.055,.143],.0027,.0027,steel);
  const axis = group(lamp,'Searchlight aim',0,-.119,.146);
  const beam = rainBeam(axis,'Industrial searchlight',0xffe4b4,60,7.8,.18,.033);
  let gait = 0, aim = 0;
  function segment(part: THREE.Mesh, x: number, y0: number, z0: number, y1: number, z1: number) {
    part.position.set(x,(y0+y1)*.5,(z0+z1)*.5);
    part.rotation.x = Math.atan2(z0-z1,y0-y1);
    part.scale.y = Math.hypot(y1-y0,z1-z0);
  }
  function update({ position, yaw, walking, alert, dt, time }: SurfaceDriverPose) {
    if ('x' in position) root.position.copy(position); else root.position.set(...position);
    root.rotation.y = yaw;
    gait = damp(gait,clamp(Number(walking),0,1),7,Math.max(0,dt));
    aim = damp(aim,clamp(Number(alert),0,1),5,Math.max(0,dt));
    const phase = time * 5.5, step = Math.sin(phase) * gait;
    torso.position.set(.012 * step, -.012 * gait * Math.cos(phase)**2, 0);
    torso.rotation.set(.025*gait, -.055*step + .036*Math.sin(time*.67)*(1-gait), -.021*step);
    hood.rotation.set(.034 - .072*aim, .15*Math.sin(time*.86)*(1-aim), .015*step);
    for (const { s, boot, thigh, shin, knee } of legs) {
      const z = .166 * step * s, lift = .083 * gait * Math.max(0, s * Math.cos(phase))**2;
      const x = .102*s, hipY = .861+torso.position.y, ankleY = .204+lift, ankleZ = z-.018;
      const dy = hipY-ankleY, distance = Math.hypot(dy,ankleZ);
      const bend = Math.sqrt(Math.max(0,.355**2-(distance*.5)**2));
      const kneeY=(hipY+ankleY)*.5+bend*ankleZ/distance, kneeZ=ankleZ*.5+bend*dy/distance;
      boot.position.set(x,lift,z);
      segment(thigh,x,hipY,0,kneeY,kneeZ); segment(shin,x,kneeY,kneeZ,ankleY,ankleZ);
      knee.position.set(x,kneeY,kneeZ);
    }
    for (const {s,upper,elbow} of arms) {
      upper.rotation.x = s === 1 ? -.30-.68*aim+.20*step*(1-aim) : -.04-.37*step;
      elbow.rotation.x = s === 1 ? -.63-.30*aim : -.20-.14*Math.max(0,step);
      upper.rotation.z = s*.105;
    }
    lamp.rotation.set(-arms[1].upper.rotation.x-arms[1].elbow.rotation.x+.16-.17*aim,
      (.33*Math.sin(time*1.14)+.09*step)*(1-.86*aim),-.10);
    beam.update(.76+.24*aim,time);
  }
  update({position:[0,0,0],yaw:0,walking:false,alert:false,dt:0,time:0});
  return Object.assign(root,{ update });
}

interface BranchBuffer { p: number[]; colors: number[]; uv?: number[]; }

function colouredTriangle(buffer: BranchBuffer, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, color: THREE.Color) {
  buffer.p.push(a.x,a.y,a.z,b.x,b.y,b.z,c.x,c.y,c.z);
  for (let i=0; i<3; i++) buffer.colors.push(color.r,color.g,color.b);
}

function branchWood(buffer: BranchBuffer, a: THREE.Vector3, b: THREE.Vector3, ra: number, rb: number, color: THREE.Color) {
  const axis = b.clone().sub(a).normalize(), cross = new THREE.Vector3(0,1,0).cross(axis).normalize(), up = axis.clone().cross(cross);
  const perimeter = Array.from({length:6}, (_,i) => cross.clone().multiplyScalar(Math.cos(i*tau/5)).addScaledVector(up,Math.sin(i*tau/5)));
  for (let i=0; i<5; i++) {
    const a0=a.clone().addScaledVector(perimeter[i],ra), a1=a.clone().addScaledVector(perimeter[i+1],ra);
    const b0=b.clone().addScaledVector(perimeter[i],rb), b1=b.clone().addScaledVector(perimeter[i+1],rb);
    colouredTriangle(buffer,a0,a1,b0,color); colouredTriangle(buffer,b0,a1,b1,color);
  }
}

function branchMesh(parent: Parent, name: string, buffer: BranchBuffer, material: THREE.Material) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(buffer.p,3));
  geo.setAttribute('color',new THREE.Float32BufferAttribute(buffer.colors,3));
  if(buffer.uv) geo.setAttribute('uv',new THREE.Float32BufferAttribute(buffer.uv,2));
  geo.computeVertexNormals(); return mesh(parent,name,geo,material);
}

function needleFan(buffer: BranchBuffer & {uv:number[]}, base: THREE.Vector3, spine: THREE.Vector3,
                   lateral: THREE.Vector3, width: number, tilt: number, color: THREE.Color) {
  function edge(u: number, sign: number) {
    const v=base.clone().addScaledVector(spine,1.18*u).addScaledVector(lateral,sign*width);
    v.y+=width*(.36*Math.sin(u*Math.PI)-.48*u*u+sign*tilt);
    return v;
  }
  for(let i=0;i<4;i++) {
    const u=i/4,v=(i+1)/4;
    const a=edge(u,-1),b=edge(u,1),c=edge(v,-1),d=edge(v,1);
    colouredTriangle(buffer,a,b,c,color); colouredTriangle(buffer,c,b,d,color);
    buffer.uv.push(u,0,u,1,v,0, v,0,u,1,v,1);
  }
}

/** Each whorl has woody spars and drooping, two-sided needle sprays with open sky between them. */
export function buildMountainPine(seed = 819, height = 6.4) {
  if (!Number.isFinite(height) || height <= 0) throw new RangeError('Pine height must be positive and finite');
  const root=asset('Mountain pine'), r=seededRandom(seed), tiers=10+Math.floor(r()*3);
  const bark=createExpansionFinish('bark',0x756852,.17);
  const wood=new THREE.MeshStandardMaterial({vertexColors:true,roughness:.88,side:THREE.DoubleSide});
  const needles=new THREE.MeshPhysicalMaterial({vertexColors:true,roughness:.84,side:THREE.DoubleSide,clearcoat:.16,clearcoatRoughness:.49});
  const fans=needles.clone();
  fans.alphaMap=createExpansionDetailTexture('pine-needles'); fans.alphaTest=.28; fans.alphaToCoverage=true;
  const twigColor=new THREE.Color(0x574938);
  const trunk=lathe(root,'Tapered bark bole',[[0,0],[.030*height,0],[.022*height,.045*height],[.016*height,.24*height],
    [.011*height,.51*height],[.006*height,.76*height],[.0007*height,height],[0,height]],bark,0,0,0,13);
  const pos=trunk.geometry.attributes.position, lean=(r()-.5)*.049*height, bend=(r()-.5)*.033*height;
  for(let i=0;i<pos.count;i++){
    const y=pos.getY(i)/height, x=pos.getX(i),z=pos.getZ(i), a=Math.atan2(z,x);
    const ridge=1+.16*Math.cos(a*5+.7)*(1-y)**7+.045*Math.sin(a*8+y*6);
    pos.setXYZ(i,x*ridge+lean*y*y,pos.getY(i),z*ridge+bend*y*y);
  }
  trunk.geometry.computeVertexNormals();
  const crowns: {whorl: THREE.Group; level: number; phase: number}[]=[];
  const shade=new THREE.Color(0x253a32), sun=new THREE.Color(0x58614a);
  const start=.17+r()*.07, twist=r()*tau;
  for(let row=0; row<tiers; row++) {
    const t=row/(tiers-1), level=lerp(start,.966,t)+Math.sin(t*Math.PI)*(r()-.5)*.034;
    const whorl=group(root,'Branch whorl '+(row+1),lean*level*level,level*height,bend*level*level);
    const stems: BranchBuffer={p:[],colors:[]}, leaves: BranchBuffer={p:[],colors:[]};
    const sprays: BranchBuffer & {uv:number[]}={p:[],colors:[],uv:[]};
    const count=6+Math.floor(r()*3), angle=twist+row*2.39996;
    for(let j=0;j<count;j++) {
      const a=angle+j*tau/count+(r()-.5)*.31, dir=new THREE.Vector3(Math.cos(a),0,Math.sin(a));
      const side=new THREE.Vector3(-dir.z,0,dir.x), radius=height*(.041+.215*(1-t)**.72)*(.78+.36*r());
      const droop=radius*(.15+.19*r()), skew=(r()-.5)*radius*.32;
      const point=(u:number) => {
        const v=dir.clone().multiplyScalar(radius*u).addScaledVector(side,skew*u*u);
        v.y=radius*.19*Math.sin(u*Math.PI)-droop*u*u; return v;
      };
      for(let k=0;k<4;k++) branchWood(stems,point(k/4),point((k+1)/4),radius*(.024-.005*k),radius*(.019-.005*k),twigColor);
      for(let k=0;k<7;k++) for(const sign of [-1,1]) {
        const u=.13+k*.117+r()*.035, base=point(u);
        const spread=radius*(.12+.31*Math.sin(Math.PI*u))*(.77+.38*r());
        const tip=base.clone().addScaledVector(side,sign*spread).addScaledVector(dir,spread*.65);
        tip.y-=spread*(.22+.65*r());
        const spine=tip.clone().sub(base), lateral=new THREE.Vector3(-spine.z,0,spine.x).normalize();
        const color=shade.clone().lerp(sun,.12+.39*r()+t*.18);
        needleFan(sprays,base,spine,lateral,spread*(.38+.15*r()),sign*(.33+.48*r()),color);
        for(let tuft=0;tuft<4;tuft++) {
          const f=tuft/4, center=base.clone().addScaledVector(spine,f);
          center.y+=.10*spread*Math.sin(f*Math.PI);
          const width=spread*(.22-.12*f);
          const tail=center.clone().addScaledVector(spine,.31);
          tail.y-=width*.43;
          for(const s of [-1,1]) {
            const edge=center.clone().addScaledVector(lateral,width*s).addScaledVector(spine,.22);
            edge.y-=width*(.5+r()*.85);
            colouredTriangle(leaves,center,edge,tail,color);
            const tooth=tail.clone().addScaledVector(lateral,s*width*.69).addScaledVector(spine,.14);
            tooth.y-=width*.87;
            colouredTriangle(leaves,edge,tooth,tail,color);
          }
        }
      }
    }
    branchMesh(whorl,'Woody boughs',stems,wood); branchMesh(whorl,'Needle sprays',leaves,needles);
    branchMesh(whorl,'Needle fans',sprays,fans);
    // Wind can roll a long low spray towards the soil. Shorten the downward
    // travel of the whole whorl, retaining the shape and tips of each twig.
    const lowest = new THREE.Box3().setFromObject(whorl).min.y, clearance = .022*height;
    if (lowest < clearance) whorl.scale.y = (whorl.position.y-clearance)/(whorl.position.y-lowest);
    crowns.push({whorl,level,phase:r()*tau});
  }
  function update(time:number) {
    for(const {whorl,level,phase} of crowns) {
      whorl.rotation.z=(.006+.014*level)*Math.sin(time*1.17+level*2.6)+.005*Math.sin(time*1.83+phase);
      whorl.rotation.x=.009*level*Math.sin(time*.93+phase*.24);
    }
  }
  return Object.assign(root,{update});
}

export function buildDutyStool(timber: THREE.MeshStandardMaterial) {
  const stool = new THREE.Group();
  stool.name = 'Wooden duty stool';
  const seat = timber.clone();
  seat.color.setHex(0xbda786);
  seat.roughness = .72;
  const top = lathe(stool, 'Worn elm seat', [[0,.425],[.194,.425],[.216,.435],[.219,.455],[.209,.467],[0,.467]], seat, 0, 0, 0);
  // Keep the grain running across the top plank and around its rubbed bevel.
  const { position, normal, uv } = top.geometry.attributes;
  for (let i = 0; i < position.count; i++) {
    if (normal.getY(i) > .35) uv.setXY(i, .48 + position.getX(i), .52 + position.getZ(i));
  }
  // Splayed legs and through-tenons leave the stool stable on the seamed tin.
  for (let i=0; i<3; i++) {
    const a = i*tau/3, b = (i+1)*tau/3, x = Math.cos(a), z = Math.sin(a);
    rod(stool, 'Splayed stool leg', [.190*x,.005,.190*z], [.133*x,.438,.133*z], .021, .030, timber, 12);
    rod(stool, 'Stool stretcher', [.17*x,.162,.17*z], [.17*Math.cos(b),.162,.17*Math.sin(b)], .012, .012, timber);
    rod(stool, 'Exposed seat tenon', [.133*x,.465,.133*z], [.133*x,.468,.133*z], .014, .014, timber, 12);
  }
  return stool;
}

export function buildGuardhouseCabinet() {
  const root = asset('GATE-09 山口铁柜');
  const paint = createExpansionFinish('paint',0x737c62,.20), inner = createExpansionFinish('paint',0x535b4c);
  const hingeStock = createExpansionFinish('alloy',0x9b9480), dark = createExpansionFinish('rubber',0x383d34);
  const oxide = createExpansionFinish('paint',0x826f53);
  box(root,'Recessed plinth',.632,.088,.401,oxide,0,.044,-.004,.005);
  box(root,'Back of carcass',.695,1.761,.021,inner,0,.966,-.216);
  for (const s of [-1,1]) {
    box(root,'Rolled upright',.023,1.769,.441,paint,s*.339,.968,0,.004);
    box(root,'Front return lip',.034,1.75,.022,paint,s*.332,.969,.219,.003);
  }
  const base=.087, h=.58;
  for(let i=0;i<=3;i++) box(root,'Compartment dividing pan',.692,.021,.441,paint,0,base+i*h,0,.004);
  box(root,'Rolled top lip',.709,.041,.462,paint,0,1.844,-.002,.008);
  const doors: THREE.Group[]=[];
  for(let number=1;number<=3;number++) {
    const cy=base+(3.5-number)*h;
    const pivot=group(root,'Compartment '+number+' hinge',-.316,cy,.224), x=.313;
    doors.push(pivot);
    box(pivot,'Pressed door '+number,.621,.551,.026,paint,x,0,0,.009);
    box(pivot,'Inside folded return',.580,.511,.011,inner,x,0,-.018,.003);
    for(const y of [-.177,.177]) rod(root,'Hinge knuckle',[-.317,cy+y-.033,.224],[-.317,cy+y+.033,.224],.012,.012,hingeStock);
    const label=createExpansionDetailTexture('locker'); label.repeat.x=1/3; label.offset.x=(number-1)/3;
    box(pivot,'Card frame',.080,.080,.007,hingeStock,.129,.146,.014,.003);
    plaque(pivot,'Cabinet number '+number,.066,.066,imprint(label,paint),.129,.146,.018);
    for(let i=0;i<4;i++) {
      box(pivot,'Louvre opening',.194,.012,.004,dark,.360,.176-i*.026,.0131,.003);
      box(pivot,'Louvre pressing',.197,.012,.012,paint,.360,.182-i*.026,.016,.004);
    }
    rod(pivot,'Lock escutcheon',[.527,-.018,.012],[.527,-.018,.026],.024,.023,hingeStock,18);
    box(pivot,'Keyway',.004,.013,.002,dark,.527,-.019,.027);
    wire(pivot,'Folded door pull',[[.517,-.143,.017],[.517,-.141,.051],[.517,-.078,.054],[.517,-.072,.018]],.0085,hingeStock);
  }
  function shelf(id: string,y: number) {
    box(root,'Evidence shelf',.612,.010,.368,inner,0,y,-.010,.003);
    wire(root,'Shelf keeper',[[-.292,y+.020,.164],[-.292,y+.028,.170],[.292,y+.028,.170],[.292,y+.020,.164]],.004,hingeStock);
    const slot=group(root,id,0,y+.015,.095);
    slot.rotation.x=-halfPi;
    return slot;
  }
  const slots={'DOC-GU-STUB':shelf('DOC-GU-STUB',.197),'ITEM-PLAYER-PHONE':shelf('ITEM-PLAYER-PHONE',.397)};
  function setThirdDoorOpen(open: boolean,dt=1/60) {
    doors[2].rotation.y=damp(doors[2].rotation.y,open?-1.92:0,6.5,Math.max(0,dt));
  }
  return Object.assign(root,{slots,setThirdDoorOpen});
}

export function buildYardBreakerBox() {
  const root=asset('GATE-09 yard breaker');
  const enamel=createExpansionFinish('paint',0x818578,.54), lip=createExpansionFinish('paint',0x726552,.37);
  const zinc=createExpansionFinish('alloy',0xa5a797,.40), porcelain=createExpansionFinish('vinyl',0xbabba5,.25);
  const bakelite=createExpansionFinish('rubber',0x3e3d32,.28), brass=createExpansionFinish('alloy',0xa89465,.35);
  box(root,'Concrete anchor shoe',.40,.089,.318,createExpansionFinish('paint',0x75766a),0,.0445,0,.009);
  for(const s of [-1,1]) {
    box(root,'Galvanised leg',.038,.68,.064,zinc,s*.137,.393,-.051,.003);
    rod(root,'Gland sleeve',[s*.087,.107,-.053],[s*.087,.622,-.053],.023,.023,bakelite);
  }
  box(root,'Utility enclosure',.523,.661,.254,enamel,0,.936,0,.018);
  box(root,'Door gasket',.485,.620,.017,bakelite,0,.933,.131,.010);
  box(root,'Rain-darkened access plate',.470,.604,.022,enamel,0,.934,.146,.009);
  const hood=box(root,'Sloping rain hood',.597,.034,.355,enamel,0,1.292,.018,.007); hood.rotation.x=.118;
  box(root,'Drip nose',.594,.026,.026,lip,0,1.260,.188,.005);
  box(root,'Back flashing',.569,.049,.029,enamel,0,1.304,-.138,.004);
  const sign=createGateSignageTexture(); sign.repeat.y=1/3;
  plaque(root,'高压配电箱 · 防雨',.379,.079,imprint(sign,enamel),0,1.166,.158);
  box(root,'Knife-switch mounting',.182,.255,.019,bakelite,-.053,.907,.168,.010);
  for(const x of [-.111,.003]) {
    for(const y of [.850,1.022]) {
      rod(root,'Porcelain standoff',[x,y,.171],[x,y,.207],.019,.017,porcelain,12);
      rod(root,'Contact ferrule',[x,y,.205],[x,y,.224],.014,.011,brass,12);
    }
  }
  const lever=group(root,'Knife lever pivot',-.054,.850,.224);
  for(const x of [-.057,.057]) box(lever,'Brass knife blade',.013,.171,.009,brass,x,.080,0,.003);
  rod(lever,'Insulated cross handle',[-.092,.170,.004],[.092,.170,.004],.021,.021,bakelite,16);
  rod(root,'Pilot rim',[.140,1.022,.154],[.140,1.022,.172],.033,.033,zinc,20);
  const pilot=lens(0xa2ae78,.9), green=new THREE.Color(0xa3b284), off=new THREE.Color(0x4d5143);
  oval(root,'Wet pilot glass',.025,.025,.014,pilot,.140,1.022,.174);
  for(const x of [-.204,.204]) for(const y of [.664,1.198]) rod(root,'Captive fastener',[x,y,.154],[x,y,.165],.009,.007,zinc,6);
  let supply=1;
  function setPowered(on: boolean,dt=1/60) {
    supply=damp(supply,Number(on),8,Math.max(0,dt));
    lever.rotation.x=lerp(2.47,.045,supply);
    pilot.color.copy(off).lerp(green,supply); pilot.emissiveIntensity=supply*1.15;
  }
  setPowered(true,0);
  return Object.assign(root,{setPowered});
}

function crt(parent: Parent, id: 'crt-road'|'crt-booth'|'crt-shaft', x: number,y: number,
             housing: THREE.MeshStandardMaterial, gasket: THREE.MeshStandardMaterial, fittings: THREE.Material) {
  const unit=group(parent,id,x,y,.023);
  box(unit,'Phenolic CRT cabinet',.443,.300,.228,housing,0,.150,.022,.017);
  box(unit,'CRT neck housing',.308,.226,.167,housing,0,.152,-.134,.030);
  box(unit,'Glass bezel',.345,.258,.026,gasket,-.030,.157,.142,.021);
  const screenMat=imprint(createExpansionDetailTexture(id),housing);
  screenMat.emissive.set(0xc8d1b9); screenMat.emissiveMap=screenMat.map; screenMat.emissiveIntensity=.59;
  screenMat.roughness=.39;
  const geo=new THREE.PlaneGeometry(.308,.231,20,14), pos=geo.attributes.position;
  for(let i=0;i<pos.count;i++) {
    const u=pos.getX(i)/.154,v=pos.getY(i)/.1155;
    pos.setXYZ(i,pos.getX(i)*(1-.050*v**6),pos.getY(i)*(1-.065*u**6),.014*(1-u*u)*(1-v*v));
  }
  geo.computeVertexNormals();
  mesh(unit,'Curved phosphor glass',geo,screenMat,-.030,.157,.157);
  for(let i=0;i<9;i++) box(unit,'Front speaker grille',.043,.0028,.002,gasket,.178,.195-i*.008,.137);
  for(let i=0;i<7;i++) box(unit,'Chassis vent',.0024,.073,.008,gasket,.2218,.184,-.068+i*.023);
  for(const cx of [-.148,.150]) box(unit,'Foot',.060,.013,.139,gasket,cx,.0065,.006,.005);
  rod(unit,'Vertical hold', [.171,.032,.130],[.171,.032,.145],.010,.010,fittings,12);
}

function foldedCot(parent: Parent) {
  const stand=group(parent,'Folded canvas camp cot',.890,.032,-.020);
  const frame=createExpansionFinish('alloy',0x8e9486), canvas=createExpansionFinish('cloth',0x84836b);
  const strap=createExpansionFinish('cloth',0x595b49);
  for(let side=0;side<2;side++) {
    const panel=group(stand,'Folded half',0,0,side*.109);
    panel.rotation.x=-.075-.039*side;
    const cloth=new THREE.PlaneGeometry(.522,.832,16,15), p=cloth.attributes.position;
    for(let i=0;i<p.count;i++){
      const x=p.getX(i),y=p.getY(i);
      p.setZ(i,-.030*(1-(x/.261)**2)*Math.cos(y*2.5)+.006*Math.sin(39*y+.6*Math.sin(17*x)));
    }
    cloth.computeVertexNormals(); canvas.side=THREE.DoubleSide;
    mesh(panel,'Woven folded canvas',cloth,canvas,0,.453,.003);
    for(const s of [-1,1]) {
      box(stand,'Cot foot',.035,.042,.037,strap,s*.269,-.011,side*.109,.004);
      rod(panel,'Cot rail',[s*.269,0,0],[s*.269,.890,0],.014,.014,frame);
      rod(panel,'Folding leg',[s*.244,.078,-.018],[-s*.181,.664,-.021],.009,.009,frame);
      rod(panel,'Pivot rivet',[s*.069,.390,-.028],[s*.069,.390,.016],.013,.013,frame);
    }
    rod(panel,'End crossbar',[-.270,.884,0],[.270,.884,0],.014,.014,frame);
  }
  for(const y of [.238,.672]) {
    box(stand,'Cot webbing',.558,.044,.016,strap,0,y,.103,.005);
    for(const x of [-.275,.275]) box(stand,'Webbing return',.016,.044,.120,strap,x,y,.048,.003);
    box(stand,'Buckle',.055,.052,.013,frame,.117,y,.115,.004);
    box(stand,'Buckle tongue',.035,.033,.005,strap,.117,y,.123);
  }
}

export function buildLoftMonitorRig() {
  const root=asset('LOFT-08 陈默监控架');
  const angle=createExpansionFinish('paint',0x70776b), steel=createExpansionFinish('alloy',0xa4a495);
  const shelf=createExpansionFinish('paint',0x929384), brown=createExpansionFinish('paint',0x827461);
  const crtCase=createExpansionFinish('vinyl',0x727469), black=createExpansionFinish('rubber',0x363a35);
  for(const x of [-.616,.616]) for(const z of [-.251,.251]) {
    const s=Math.sign(x), f=Math.sign(z);
    box(root,'Steel foot',.091,.017,.091,brown,x,.0085,z,.003);
    box(root,'Angle upright flange',.031,1.764,.004,angle,x-s*.013, .899,z);
    box(root,'Angle upright web',.004,1.764,.031,angle,x,.899,z-f*.013);
    for(const y of [.179,.603,.979,1.359,1.740]) rod(root,'Shelf bolt',[x,y,z],[x,y,z+f*.008],.007,.007,steel,6);
  }
  for(const y of [.178,.599,.979,1.359,1.743]) {
    box(root,'Folded steel shelf',1.225,.021,.490,shelf,0,y,-.001,.003);
    box(root,'Shelf front angle',1.225,.029,.009,angle,0,y-.010,.242);
  }
  for(const s of [-1,1]) rod(root,'Rear diagonal brace',[s*.597,.206,-.247],[-s*.592,1.714,-.247],.008,.008,angle);
  crt(root,'crt-shaft',-.320,.611,crtCase,black,steel);
  crt(root,'crt-road',-.311,.991,crtCase,black,steel);
  crt(root,'crt-booth',-.320,1.371,crtCase,black,steel);
  for(let i=0;i<3;i++) {
    const y=.71+i*.38, x=-.142+i*.024;
    wire(root,'Coax from monitor '+(i+1),[[x,y,-.180],[x+.013,y-.016,-.250],
      [x+.079,y-.107,-.275-i*.009],[.472-i*.026,y-.092,-.278-i*.009],[.553-i*.012,.561,-.264],
      [.505-i*.021,.414,-.250],[.405,.396,-.224]],.0048,black);
  }
  const amp=group(root,'PA amplifier',.291,.709,.047);
  box(amp,'PA chassis',.499,.184,.301,angle,0,0,0,.012);
  plaque(amp,'扩音机',.469,.115,imprint(createExpansionDetailTexture('amplifier'),angle),0,.016,.1515);
  for(let i=0;i<3;i++) rod(amp,'Bakelite control',[i*.080-.188,-.038,.153],[i*.080-.188,-.038,.177],.018,.016,black,16);
  const lampMat=lens(0xbf8646,.92);
  oval(amp,'PA pilot',.0095,.0095,.005,lampMat,.101,.042,.157);
  rod(amp,'Socket flange',[.176,-.038,.151],[.176,-.038,.165],.025,.024,steel,18);
  rod(amp,'Recessed coax socket',[.176,-.038,.165],[.176,-.038,.168],.014,.014,black,16);
  const rest:XYZ=[.176,-.038,.250], pulled:XYZ=[.176,-.038,.317], loose:XYZ=[.195,-.171,.305];
  const plug=group(amp,'Detachable coax plug',...rest);
  rod(plug,'Exposed centre pin',[0,0,-.102],[0,0,-.066],.003,.003,steel,12);
  rod(plug,'Nickel barrel',[0,0,-.090],[0,0,-.045],.012,.015,steel,18);
  rod(plug,'Knurled plug body',[0,0,-.055],[0,0,-.017],.020,.017,black,16);
  rod(plug,'Cable strain relief',[0,0,-.023],[0,0,0],.014,.007,black,14);
  for(let i=0;i<3;i++) rod(plug,'Grip rib',[0,0,-.053+i*.011],[0,0,-.049+i*.011],.019,.019,steel,16);
  function flex(tip:XYZ,drop:number) {
    return cableGeometry([tip,[tip[0]+.005,tip[1]-.014-drop*.033,tip[2]+.041],
      [.240,-.271-drop*.047,.263],[.262,-.353,.189],[.262,-.211,-.139],[.211,-.096,-.208]],.0065,32);
  }
  const cord=flex(rest,0), shapes=[flex(pulled,0),flex(loose,1)];
  cord.morphAttributes.position=shapes.map(g=>g.attributes.position);
  cord.morphAttributes.normal=shapes.map(g=>g.attributes.normal);
  shapes.forEach(g=>g.dispose());
  const tether=mesh(amp,'Flexible coax lead',cord,black);
  wire(amp,'Microphone neck',[[-.143,.096,.015],[-.145,.194,.012],[-.104,.229,.040],[-.079,.237,.076]],.007,steel);
  const mic=oval(amp,'Microphone grille',.031,.022,.037,black,-.074,.239,.093);
  mic.rotation.x=.46;
  for(let i=0;i<4;i++) wire(amp,'Grille rib',[[-.097,.224+i*.008,.104],[-.077,.225+i*.008,.126],[-.054,.224+i*.008,.105]],.0018,steel);

  foldedCot(root);
  let sabotage=0;
  function setSabotaged(sabotaged:boolean,dt=1/60) {
    sabotage=damp(sabotage,Number(sabotaged),6,Math.max(0,dt));
    const slide=THREE.MathUtils.smoothstep(sabotage,0,.40), drop=THREE.MathUtils.smoothstep(sabotage,.40,1);
    const weights=tether.morphTargetInfluences!;
    weights[0]=slide*(1-drop); weights[1]=drop;
    plug.position.set(lerp(lerp(rest[0],pulled[0],slide),loose[0],drop),lerp(rest[1],loose[1],drop),
      lerp(lerp(rest[2],pulled[2],slide),loose[2],drop));
    plug.rotation.set(drop*1.11,drop*.14,-drop*.18);
    lampMat.emissiveIntensity=(1-slide)*.92;
  }
  return Object.assign(root,{setSabotaged});
}

/** Fittings sit on a shared desk-surface origin, in metres. */
export function buildLoftDeskFittings() {
  const root=asset('Writing desk fittings');
  const steel=createExpansionFinish('alloy',0xa4a495), brown=createExpansionFinish('paint',0x84765d);
  const black=createExpansionFinish('rubber',0x363a35), crtCase=createExpansionFinish('vinyl',0x727469);
  const lamp=group(root,'Gooseneck work lamp',.61,0,-.25);
  box(lamp,'Cast lamp foot',.160,.029,.115,brown,0,.015,0,.011);
  wire(lamp,'Flexible gooseneck',[[0,.029,0],[.012,.165,-.018],[-.010,.271,-.015],[-.094,.304,.013],[-.154,.245,.063]],.010,steel);
  const hood=group(lamp,'Lamp reflector',-.157,.240,.064);
  lathe(hood,'Pressed enamel shade',[[.081,-.092],[.088,-.092],[.088,-.086],[.066,-.035],[.032,-.012],[.013,0]],brown,0,0,0);
  const enamelLining=new THREE.MeshStandardMaterial({color:0xe1c69f,roughness:.83,emissive:0xf4bc77,emissiveIntensity:.22,side:THREE.DoubleSide});
  lathe(hood,'Warm reflector lining',[[.026,-.019],[.061,-.040],[.081,-.092]],enamelLining,0,0,0);
  rod(hood,'Bulb socket',[0,-.037,0],[0,-.013,0],.017,.020,steel);
  const glass=new THREE.MeshPhysicalMaterial({color:0xffe4b7,emissive:0xffcf88,emissiveIntensity:.65,
    roughness:.34,transparent:true,opacity:.42,depthWrite:false});
  oval(hood,'Amber bulb',.029,.035,.029,glass,0,-.063,0);
  wire(hood,'Tungsten filament',[[-.011,-.044,0],[-.009,-.073,0],[0,-.079,0],[.009,-.073,0],[.011,-.044,0]],
    .0025,lens(0xffcf88,3.2));
  const pool=new THREE.SpotLight(0xffc178, 2.2, 1.9, 1.12, .70, 2);
  pool.name='Reading lamp'; pool.position.set(0,-.097,0); hood.add(pool);
  pool.target.position.set(-.08, .018, .09); root.add(pool.target);
  const aim = pool.target.position.clone().sub(lamp.position).sub(hood.position).normalize();
  hood.quaternion.setFromUnitVectors(new THREE.Vector3(0,-1,0), aim);

  const tin=group(root,'Biscuit tin of confiscated phones',.245,0,-.15);
  box(tin,'Tin base',.446,.010,.262,brown,0,.005,0,.004);
  for(const s of [-1,1]) {
    box(tin,'Turned tin end',.008,.091,.263,brown,s*.219,.048,0,.003);
    box(tin,'Turned tin side',.443,.091,.008,brown,0,.048,s*.128,.003);
    rod(tin,'Rolled tin rim',[-.218,.095,s*.128],[.218,.095,s*.128],.0036,.0036,steel);
  }
  const deadScreen=new THREE.MeshStandardMaterial({color:0x687263,metalness:.18,roughness:.48});
  for(let i=0;i<4;i++) {
    const phone=group(tin,'Confiscated handset',-.142+i*.092,.039+(i%2)*.007,0);
    phone.rotation.set(-1.04+.11*(i%2),.09,i*.099-.18);
    box(phone,'Candybar shell',.052,.119,.023,i%2?crtCase:black,0,.026,0,.009);
    box(phone,'Unpowered LCD',.038,.029,.002,deadScreen,0,.052,.012,.001);
    for(let row=0;row<4;row++) box(phone,'Rubber key row',.037,.005,.003,black,0,.025-row*.010,.012,.0013);
  }
  const ash=group(root,'Overflowing tin ashtray',-.67,0,-.12);
  lathe(ash,'Stamped ash dish',[[0,0],[.072,0],[.086,.010],[.093,.031],[.093,.036],[.086,.038],[.079,.015],[.057,.010],[0,.010]],steel,0,0,0);
  const ashStock=createExpansionFinish('paper',0x77766a), filter=createExpansionFinish('paper',0xb09a71);
  oval(ash,'Ash heap',.072,.018,.057,ashStock,0,.017,0);
  const r=seededRandom(1114);
  for(let i=0;i<11;i++) {
    const a=r()*tau, radius=r()*.060, butt=group(ash,'Spent cigarette',Math.sin(a)*radius,.028+r()*.011,Math.cos(a)*radius);
    butt.rotation.set(r()*.33,r()*tau,r()*.27);
    rod(butt,'Filter',[0,0,-.021],[0,0,.003],.0043,.0043,filter);
    rod(butt,'Ash tip',[0,0,.003],[0,0,.013+r()*.008],.0043,.0038,ashStock);
  }
  const mug=group(root,'Dented enamel mug',.65,0,-.09);
  const enamel=createExpansionFinish('paint',0xb8b29c,.20);
  const cup=lathe(mug,'Chipped enamel cup',[[0,0],[.044,0],[.049,.010],[.052,.101],[.054,.106],[.050,.108],[.048,.101],[.045,.010],[0,.010]],enamel,0,0,0);
  const vertices=cup.geometry.attributes.position;
  for(let i=0;i<vertices.count;i++) {
    const d=(vertices.getX(i)-.018)/.023;
    const dent=.010*Math.exp(-d*d)*Math.max(0,vertices.getZ(i)/.054);
    vertices.setZ(i,vertices.getZ(i)-dent);
  }
  cup.geometry.computeVertexNormals();
  wire(mug,'Bent mug handle',[[.047,.088,0],[.078,.088,0],[.089,.061,0],[.078,.034,0],[.048,.027,0]],.006,enamel);
  return root;
}
