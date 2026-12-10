import * as THREE from 'three';
import type { FlashlightMode, InteractableDef } from '../types';

export interface ColliderBoxLike {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  active: boolean;
}

export interface TargetedInteractable {
  def: InteractableDef;
  object: THREE.Object3D;
  distance: number;
}

export interface MovementTelemetry {
  isMoving: boolean;
  isSprinting: boolean;
  isCrouching: boolean;
  stepped: boolean;
  surface: 'concrete' | 'grate';
  position: THREE.Vector3;
  forward: THREE.Vector3;
}

const RADIUS = 0.35;
const EYE = 1.65;
const CROUCHED_EYE = 1.05;
const TAU = 2 * Math.PI;
const WALK_SPEED = 2.45;
const SPRINT_SPEED = 4.25;
const CROUCH_SPEED = 1.12;
const MAX_ROLL = 0.012;
const MAX_FRAME_TIME = 0.25;
const WHITE_ANGLE = 0.32;
const UV_ANGLE = 0.22;
const { clamp, damp, lerp, smoothstep } = THREE.MathUtils;
const KEYS = new Set(['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown',
  'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'KeyC']);
const CENTER = new THREE.Vector2();
const WHITE = new THREE.Color(0xfff4e3);
const UV = new THREE.Color(0x6131ff);
// The emitter sits in the right hand and crosses the sightline at inspection range.
const BEAM_DIRECTION = new THREE.Vector3(-0.19, 0.18, -2.52).normalize();

// Exact critically damped response to a constant target over dt. For a velocity
// spring the integral is the distance traveled, including the first frame of input.
class DampedAxis {
  value = 0;
  rate = 0;

  reset(value = 0): void {
    this.value = value;
    this.rate = 0;
  }

  advance(target: number, omega: number, dt: number): number {
    const error = this.value - target;
    const slope = this.rate + omega * error;
    const decay = Math.exp(-omega * dt);
    const value = target + (error + slope * dt) * decay;
    const rate = (this.rate - omega * slope * dt) * decay;
    const integral = target * dt + (2 * (this.value - value) + (this.rate - rate) / omega) / omega;
    this.value = value;
    this.rate = rate;
    return integral;
  }
}

function floorSurface(x: number, z: number): MovementTelemetry['surface'] {
  const grate = Math.abs(x - 9.5) <= 2 && Math.abs(z - 6.2) <= 1.6;
  return grate ? 'grate' : 'concrete';
}

function makeCone() {
  const length = 6;
  const geometry = new THREE.ConeGeometry(Math.tan(WHITE_ANGLE) * length, length, 32, 1, true);
  geometry.translate(0, -length / 2, 0);
  geometry.rotateX(Math.PI / 2);
  const material = new THREE.ShaderMaterial({
    uniforms: { tint: { value: WHITE.clone() }, opacity: { value: 0 }, time: { value: 0 } },
    vertexShader: `
      varying float along;
      varying vec3 airPosition;
      varying vec3 viewNormal;
      varying vec3 toEye;
      void main() {
        along = 1.0 - uv.y;
        airPosition = (modelMatrix * vec4(position, 1.0)).xyz;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        viewNormal = normalMatrix * normal;
        toEye = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 tint;
      uniform float opacity;
      uniform float time;
      varying float along;
      varying vec3 airPosition;
      varying vec3 viewNormal;
      varying vec3 toEye;
      void main() {
        float depthFade = smoothstep(0.01, 0.12, along) * (1.0 - smoothstep(0.28, 1.0, along));
        float facing = abs(dot(normalize(viewNormal), normalize(toEye)));
        vec3 air = airPosition * 18.0 + vec3(0.11, -0.24, 0.08) * time;
        float motes = smoothstep(0.68, 0.98, sin(air.x + sin(air.z)) * sin(air.y + air.z * 0.37));
        float scatter = depthFade * smoothstep(0.0, 0.16, facing) * (0.76 + 0.24 * motes);
        gl_FragColor = vec4(tint, opacity * scatter);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    side: THREE.DoubleSide, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false
  });
  return new THREE.Mesh(geometry, material);
}

export class FpsController {
  /** Radians per mouse pixel. */
  sensitivity = 0.002;
  flashlightMode: FlashlightMode = 'off';
  battery = 100;

  private readonly keys = new Set<string>();
  private dragPoint?: { x: number; y: number };
  private enabled = true;
  private disposed = false;
  private yaw = 0;
  private pitch = 0;
  private aimYaw = 0;
  private aimPitch = 0;
  private x = 0;
  private z = 0;
  private eye = EYE;
  private readonly velocityX = new DampedAxis();
  private readonly velocityZ = new DampedAxis();
  private readonly contactNormal = new THREE.Vector2();
  private stride = 0;
  private bobAmount = 0;
  private roll = 0;
  private breathPhase = 0;
  private breathHz = 0.24;
  private tremor = 0;
  private tremorPhase = 0;
  private readonly wristYaw = new DampedAxis();
  private readonly wristPitch = new DampedAxis();
  private readonly wristOffset = new THREE.Euler(0, 0, 0, 'YXZ');
  private whitePower = 0;
  private uvPower = 0;
  private readonly leak?: THREE.Vector3;
  private moisture = 0;
  private flickerIn = 0;
  private flickerDrop = 0;
  private readonly lamp = new THREE.Group();
  private readonly spot = new THREE.SpotLight(WHITE, 0, 23, WHITE_ANGLE, 0.30, 2);
  private readonly fill = new THREE.SpotLight(WHITE, 0, 8, 0.68, 0.96, 2);
  private readonly cone = makeCone();
  private readonly offset = new THREE.Vector3();
  private readonly orientation = new THREE.Quaternion();
  private readonly ray = new THREE.Raycaster();
  private readonly telemetry: MovementTelemetry = {
    isMoving: false, isSprinting: false, isCrouching: false, stepped: false,
    surface: 'concrete', position: new THREE.Vector3(), forward: new THREE.Vector3(0, 0, -1)
  };
  private readonly listeners = new AbortController();

  constructor(private readonly camera: THREE.PerspectiveCamera, private readonly element: HTMLElement,
    scene: THREE.Scene, private colliders: readonly ColliderBoxLike[] = []) {
    this.leak = scene.getObjectByName('Falling condensation')?.getWorldPosition(new THREE.Vector3());
    this.spot.castShadow = true;
    this.spot.shadow.mapSize.set(1024, 1024);
    this.spot.shadow.bias = -0.00035;
    this.spot.shadow.normalBias = 0.036;
    this.spot.shadow.camera.near = 0.12;
    this.spot.position.set(0, 0, 0);
    this.fill.position.set(0, 0, 0);
    this.spot.target.position.copy(BEAM_DIRECTION);
    this.fill.target = this.spot.target;
    this.cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), BEAM_DIRECTION);
    this.lamp.add(this.spot, this.spot.target, this.fill, this.cone);
    scene.add(this.lamp);
    this.setPose([0, EYE, 2.2], 0, 0);

    const doc = element.ownerDocument;
    const options = { signal: this.listeners.signal };
    element.addEventListener('mousedown', e => {
      if (this.enabled && e.button === 0 && !this.isLocked()) {
        e.preventDefault();
        this.dragPoint = { x: e.clientX, y: e.clientY };
      }
    }, options);
    doc.addEventListener('mouseup', e => {
      if (e.button === 0) this.dragPoint = undefined;
    }, options);
    doc.addEventListener('mousemove', e => {
      if (!this.enabled) return;
      let dx = e.movementX, dy = e.movementY;
      if (!this.isLocked()) {
        if (!(e.buttons & 1)) this.dragPoint = undefined;
        if (!this.dragPoint) return;
        dx = e.clientX - this.dragPoint.x;
        dy = e.clientY - this.dragPoint.y;
        this.dragPoint.x = e.clientX;
        this.dragPoint.y = e.clientY;
      }
      this.aimYaw -= dx * this.sensitivity;
      this.aimPitch = clamp(this.aimPitch - dy * this.sensitivity, -1.38, 1.38);
    }, options);
    doc.addEventListener('keydown', e => {
      if (!this.enabled || e.defaultPrevented) return;
      if (e.code === 'KeyF' || e.code === 'KeyU') {
        e.preventDefault();
        if (!e.repeat) {
          const mode = e.code === 'KeyF' ? 'white' : 'uv';
          this.setFlashlightMode(this.flashlightMode === mode ? 'off' : mode);
        }
        return;
      }
      if (!KEYS.has(e.code)) return;
      e.preventDefault();
      this.keys.add(e.code);
    }, options);
    doc.addEventListener('keyup', e => this.keys.delete(e.code), options);
    doc.addEventListener('pointerlockchange', () => {
      if (!this.isLocked()) this.clearInput();
      else {
        this.dragPoint = undefined;
        if (!this.enabled) this.exitPointerLock();
      }
    }, options);
    doc.defaultView?.addEventListener('blur', () => this.clearInput(), options);
  }

  async requestPointerLock(): Promise<void> {
    if (this.disposed || !this.enabled || this.isLocked()) return;
    try {
      await this.element.requestPointerLock?.();
    } catch {
      // Sandboxed pages and some file:// browsers only allow drag-look.
      return;
    }
    if (!this.enabled || this.disposed) this.exitPointerLock();
  }

  exitPointerLock(): void {
    if (this.isLocked()) this.element.ownerDocument.exitPointerLock?.();
  }

  isLocked(): boolean { return this.element.ownerDocument.pointerLockElement === this.element; }

  private clearInput(): void {
    this.dragPoint = undefined;
    this.keys.clear();
    this.velocityX.reset();
    this.velocityZ.reset();
    this.aimYaw = this.yaw;
    this.aimPitch = this.pitch;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled && !this.disposed;
    if (!enabled) {
      this.clearInput();
      this.exitPointerLock();
    }
  }

  setFlashlightMode(mode: FlashlightMode): void {
    this.flashlightMode = mode;
    this.updateLight(0, 0);
  }

  setPose(pos: [number, number, number], yaw: number, pitch: number): void {
    this.x = pos[0];
    this.z = pos[2];
    this.eye = clamp(pos[1], CROUCHED_EYE, EYE);
    this.camera.position.set(this.x, this.eye, this.z);
    this.yaw = yaw;
    this.pitch = clamp(pitch, -1.38, 1.38);
    this.camera.rotation.set(this.pitch, yaw, 0, 'YXZ');
    this.clearInput();
    this.wristYaw.reset(this.yaw);
    this.wristPitch.reset(this.pitch);
    this.stride = this.bobAmount = this.roll = this.breathPhase = 0;
    this.breathHz = 0.24;
    this.tremor = this.tremorPhase = 0;
    this.moisture = this.roomDampness();
    this.updateLight(0, 0);
  }

  getPose(): { pos: [number, number, number]; yaw: number; pitch: number } {
    return { pos: [this.x, this.eye, this.z], yaw: this.yaw, pitch: this.pitch };
  }

  private clipVelocity(nx: number, nz: number): void {
    const vx = this.velocityX, vz = this.velocityZ;
    const inward = Math.min(0, vx.value * nx + vz.value * nz);
    const loading = Math.min(0, vx.rate * nx + vz.rate * nz);
    vx.value -= inward * nx;
    vz.value -= inward * nz;
    vx.rate -= loading * nx;
    vz.rate -= loading * nz;
  }

  // A closing leaf can squeeze the body between two opposing faces. Walk the
  // union of their circular cross-sections to find a clear exit on this axis.
  private clearanceAlong(start: number, across: number, alongX: boolean): number {
    let low = start, high = start;
    for (let pass = 0; pass <= this.colliders.length; pass++) {
      const previousLow = low, previousHigh = high;
      for (const box of this.colliders) {
        if (!box.active) continue;
        const gap = Math.max(0, (alongX ? box.minZ : box.minX) - across,
          across - (alongX ? box.maxZ : box.maxX));
        if (gap >= RADIUS) continue;
        const margin = Math.sqrt(RADIUS * RADIUS - gap * gap);
        const lo = (alongX ? box.minX : box.minZ) - margin;
        const hi = (alongX ? box.maxX : box.maxZ) + margin;
        if (lo < low && low < hi) low = lo;
        if (lo < high && high < hi) high = hi;
      }
      if (low === previousLow && high === previousHigh) break;
    }
    return start - low < high - start ? low - start : high - start;
  }

  private depenetrate(): void {
    const startX = this.x, startZ = this.z;
    for (let pass = 0; pass <= 8; pass++) {
      let clear = true;
      for (const box of this.colliders) {
        if (!box.active) continue;
        let nx = this.x - clamp(this.x, box.minX, box.maxX);
        let nz = this.z - clamp(this.z, box.minZ, box.maxZ);
        const squared = nx * nx + nz * nz;
        if (squared >= (RADIUS - 1e-9) ** 2) continue;
        clear = false;
        if (pass === 8) {
          const dx = this.clearanceAlong(startX, startZ, true);
          const dz = this.clearanceAlong(startZ, startX, false);
          const alongX = Math.abs(dx) < Math.abs(dz);
          this.x = startX + (alongX ? dx : 0);
          this.z = startZ + (alongX ? 0 : dz);
          this.velocityX.reset();
          this.velocityZ.reset();
          return;
        }
        let depth: number;
        if (squared > 0) {
          const distance = Math.sqrt(squared);
          nx /= distance;
          nz /= distance;
          depth = RADIUS - distance;
        } else {
          // A restored pose or moving door may put the center inside the AABB.
          const left = this.x - box.minX, right = box.maxX - this.x;
          const front = this.z - box.minZ, back = box.maxZ - this.z;
          const nearest = Math.min(left, right, front, back);
          if (nearest === left || nearest === right) nx = nearest === left ? -1 : 1;
          else nz = nearest === front ? -1 : 1;
          depth = RADIUS + nearest;
        }
        this.x += nx * depth;
        this.z += nz * depth;
        this.clipVelocity(nx, nz);
      }
      if (clear) return;
    }
  }

  // Sweep against the radius-expanded box. Entry in a corner square needs the
  // ray/circle time of impact so the boot can slide around the actual jamb.
  private sweep(dx: number, dz: number): number {
    const x = this.x, z = this.z;
    const minX = Math.min(x, x + dx) - RADIUS, maxX = Math.max(x, x + dx) + RADIUS;
    const minZ = Math.min(z, z + dz) - RADIUS, maxZ = Math.max(z, z + dz) + RADIUS;
    const lengthSq = dx * dx + dz * dz;
    let first = 1;
    for (const box of this.colliders) {
      if (!box.active || box.minX > maxX || box.maxX < minX || box.minZ > maxZ || box.maxZ < minZ) continue;
      const tx = dx === 0 ? -Infinity : ((dx > 0 ? box.minX - RADIUS : box.maxX + RADIUS) - x) / dx;
      const tz = dz === 0 ? -Infinity : ((dz > 0 ? box.minZ - RADIUS : box.maxZ + RADIUS) - z) / dz;
      let t = Math.max(0, tx, tz);
      if (t >= first) continue;
      const ex = x + dx * t, ez = z + dz * t;
      const cx = clamp(ex, box.minX, box.maxX), cz = clamp(ez, box.minZ, box.maxZ);
      let nx = ex - cx, nz = ez - cz;
      if (nx !== 0 && nz !== 0) {
        const ox = x - cx, oz = z - cz;
        const dot = ox * dx + oz * dz;
        const c = ox * ox + oz * oz - RADIUS * RADIUS;
        const discriminant = dot * dot - lengthSq * c;
        if (dot >= 0 || discriminant <= 0) continue;
        t = Math.max(0, c / (-dot + Math.sqrt(discriminant)));
        if (t >= first) continue;
        nx = ox + dx * t;
        nz = oz + dz * t;
      }
      if (nx * dx + nz * dz >= -1e-12) continue;
      first = t;
      this.contactNormal.set(nx, nz).normalize();
    }
    return first;
  }

  private move(dx: number, dz: number): number {
    let distance = 0;
    for (let pass = 0; pass < 4 && dx * dx + dz * dz > 1e-18; pass++) {
      const time = this.sweep(dx, dz);
      this.x += dx * time;
      this.z += dz * time;
      distance += Math.hypot(dx, dz) * time;
      if (time === 1) break;
      const { x: nx, y: nz } = this.contactNormal;
      const inward = dx * nx + dz * nz;
      dx = (dx - nx * inward) * (1 - time);
      dz = (dz - nz * inward) * (1 - time);
      this.clipVelocity(nx, nz);
    }
    return distance;
  }

  private advanceMotion(forward: number, right: number, crouch: boolean, dt: number): number {
    this.yaw = damp(this.yaw, this.aimYaw, 32, dt);
    this.pitch = damp(this.pitch, this.aimPitch, 32, dt);
    this.wristYaw.advance(this.yaw, 76, dt);
    this.wristPitch.advance(this.pitch, 76, dt);
    const cos = Math.cos(this.yaw), sin = Math.sin(this.yaw);
    const driving = forward !== 0 || right !== 0;
    const speed = Math.hypot(this.velocityX.value, this.velocityZ.value);
    const braking = lerp(44, 28, smoothstep(speed, WALK_SPEED, SPRINT_SPEED));
    const omega = driving ? (crouch ? 19 : 30) : braking;
    const dx = this.velocityX.advance(cos * right - sin * forward, omega, dt);
    const dz = this.velocityZ.advance(-sin * right - cos * forward, omega, dt);
    if (!driving && Math.hypot(this.velocityX.value, this.velocityZ.value) < 0.012) {
      this.velocityX.reset();
      this.velocityZ.reset();
    }
    return this.move(dx, dz);
  }

  private updateCamera(dt: number, crouch: boolean, distance: number, sideSpeed: number): boolean {
    const speed = dt > 0 ? distance / dt : 0;
    this.eye = damp(this.eye, crouch ? CROUCHED_EYE : EYE, 10, dt);
    const standing = (this.eye - CROUCHED_EYE) / (EYE - CROUCHED_EYE);
    const running = smoothstep(speed, WALK_SPEED, SPRINT_SPEED);
    const stepLength = lerp(0.68, 1.16, standing) + 0.29 * running;
    const phase = this.stride + Math.PI * distance / stepLength;
    // Two vertical troughs per figure eight, at 3π/4 and 7π/4.
    const stepped = Math.floor(phase / Math.PI + 0.25) > Math.floor(this.stride / Math.PI + 0.25);
    this.stride = phase % TAU;
    const weight = smoothstep(speed, 0.025, lerp(CROUCH_SPEED, WALK_SPEED, standing));
    const amplitude = lerp(0.009, 0.021, standing) + 0.013 * running;
    this.bobAmount = damp(this.bobAmount, amplitude * weight, 16, dt);
    this.roll = damp(this.roll, -MAX_ROLL * clamp(sideSpeed / WALK_SPEED, -1, 1), 12, dt);

    this.breathPhase = (this.breathPhase + TAU * this.breathHz * dt) % TAU;
    const breath = Math.sin(this.breathPhase) * (1 - smoothstep(this.bobAmount, 0.001, 0.009));
    const side = Math.sin(this.stride) * this.bobAmount * 0.52 + breath * 0.0013;
    const lift = Math.sin(2 * this.stride) * this.bobAmount + breath * 0.003;
    const dx = Math.cos(this.yaw) * side, dz = -Math.sin(this.yaw) * side;
    // Keep the eye inside the same clearance when a step leans into a jamb.
    const clearance = this.sweep(dx, dz);
    this.camera.position.set(this.x + dx * clearance, this.eye + lift, this.z + dz * clearance);
    // Angular shake belongs to the bodycam. Save-game aim and boot contacts stay stable.
    this.tremorPhase = (this.tremorPhase + TAU * 0.91 * dt) % TAU;
    const shakePitch = this.tremor * (0.0016 * Math.sin(9 * this.tremorPhase)
      + 0.0005 * Math.sin(13 * this.tremorPhase + 0.7));
    const shakeYaw = this.tremor * 0.0012 * Math.sin(8 * this.tremorPhase + 1.3);
    this.camera.rotation.set(this.pitch + breath * 0.0012 + shakePitch, this.yaw + shakeYaw, this.roll, 'YXZ');
    return stepped;
  }

  /** A fresh collider list takes effect this frame. Telemetry vectors are reused. */
  update(dt: number, colliders: readonly ColliderBoxLike[] | number = this.colliders, dreadLevel = 0,
    injured: number | boolean = 0, heartbeatIntensity = 0): MovementTelemetry {
    // Also accept the original update(dt, dread) with constructor-supplied colliders.
    if (typeof colliders === 'number') dreadLevel = colliders;
    else this.colliders = colliders;
    const elapsed = this.enabled && Number.isFinite(dt) ? Math.max(0, dt) : 0;
    const step = Math.min(elapsed, MAX_FRAME_TIME);
    const threat = Number.isFinite(dreadLevel) ? clamp(dreadLevel, 0, 100) : 0;
    const wounds = clamp(Number(injured) || 0, 0, 2);
    const pulse = Math.max(threat / 100, clamp(heartbeatIntensity || 0, 0, 1));
    this.breathHz = damp(this.breathHz, 0.24 + 0.22 * pulse + 0.055 * wounds, 2, step);
    this.tremor = damp(this.tremor, Math.max(0.46 * wounds, smoothstep(threat, 75, 100)), 5, step);
    const keys = this.keys;
    const crouch = keys.has('KeyC') || keys.has('ControlLeft') || keys.has('ControlRight');
    const sprint = !crouch && (keys.has('ShiftLeft') || keys.has('ShiftRight'));
    const ahead = Number(keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown'));
    const side = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
    const pace = (crouch ? CROUCH_SPEED : sprint ? SPRINT_SPEED : WALK_SPEED) / Math.max(1, Math.hypot(ahead, side));
    if (this.enabled) this.depenetrate();
    const startX = this.x, startZ = this.z;
    let distance = 0;
    const ticks = Math.ceil(step * 60);
    for (let i = 0; i < ticks; i++) distance += this.advanceMotion(ahead * pace, side * pace, crouch, step / ticks);
    const moving = distance > 0.01 * step;
    const lateral = (this.x - startX) * Math.cos(this.yaw) - (this.z - startZ) * Math.sin(this.yaw);
    const stepped = this.updateCamera(step, crouch, distance, step > 0 ? lateral / step : 0);
    this.updateLight(elapsed, threat);
    const state = this.telemetry;
    state.isMoving = moving;
    state.isCrouching = crouch;
    state.isSprinting = moving && sprint;
    state.stepped = stepped;
    state.surface = floorSurface(this.x, this.z);
    this.camera.getWorldPosition(state.position);
    this.camera.getWorldDirection(state.forward);
    return state;
  }

  private ballastGain(dt: number, threat: number): number {
    const stress = Math.max(clamp((15 - this.battery) / 15, 0, 1), clamp((threat - 70) / 30, 0, 1));
    this.flickerDrop *= Math.exp(-38 * dt);
    if (stress === 0) {
      this.flickerIn = 0;
    } else if (dt > 0 && (this.flickerIn -= dt) <= 0) {
      this.flickerDrop = (0.08 + 0.51 * stress) * (0.55 + 0.45 * Math.random());
      // Occasionally the contact bounces a second time before it settles.
      this.flickerIn = Math.random() < 0.16 ? 0.06 + Math.random() * 0.06
        : (0.65 + Math.random() * 2.5) * (1 - 0.55 * stress);
    }
    return 1 - this.flickerDrop;
  }

  private roomDampness(): number {
    const leak = this.leak ? 1 - smoothstep(Math.hypot(this.x - this.leak.x, this.z - this.leak.z), 0.7, 4.2) : 0;
    const coolingBay = this.x >= 5 && this.x <= 12 && this.z >= 2.2 && this.z <= 9.2;
    return Math.max(leak, coolingBay ? 0.65 : 0.12);
  }

  private updateLight(elapsed: number, threat: number): void {
    const dt = Math.min(elapsed, MAX_FRAME_TIME);
    this.camera.getWorldQuaternion(this.orientation);
    this.camera.getWorldPosition(this.lamp.position);
    this.offset.set(0.19, -0.18, -0.13).applyQuaternion(this.orientation);
    this.lamp.position.add(this.offset);
    const yawLag = clamp(this.wristYaw.value - this.yaw, -0.09, 0.09) * Math.cos(this.pitch);
    const pitchLag = clamp(this.wristPitch.value - this.pitch, -0.07, 0.07);
    this.wristOffset.set(pitchLag, yawLag, 0);
    this.lamp.quaternion.copy(this.orientation);
    this.lamp.quaternion.multiply(this.orientation.setFromEuler(this.wristOffset));

    const mode = this.flashlightMode;
    this.battery = clamp(this.battery + elapsed * (mode === 'off' ? 0.14 : mode === 'uv' ? -0.48 : -0.29), 0, 100);
    const white = Number(mode === 'white' && this.battery > 0);
    const uv = Number(mode === 'uv' && this.battery > 0);
    // Disabled controllers can hand off to a cutscene with no further updates.
    if (!this.enabled || this.battery === 0) {
      this.whitePower = white;
      this.uvPower = uv;
    } else {
      this.whitePower = damp(this.whitePower, white, white ? 26 : 50, dt);
      this.uvPower = damp(this.uvPower, uv, uv ? 19 : 50, dt);
    }
    const power = this.whitePower + this.uvPower;
    this.lamp.visible = power > 0.001;
    const uniforms = this.cone.material.uniforms;
    if (!this.lamp.visible) {
      this.spot.intensity = this.fill.intensity = uniforms.opacity.value = 0;
      this.flickerIn = this.flickerDrop = 0;
      return;
    }
    const mix = this.uvPower / power;
    const gain = this.ballastGain(dt, threat) * Math.min(1, this.battery / 6);
    this.spot.color.lerpColors(WHITE, UV, mix);
    this.fill.color.copy(this.spot.color);
    this.spot.angle = lerp(WHITE_ANGLE, UV_ANGLE, mix);
    this.spot.distance = lerp(23, 15, mix);
    this.fill.angle = lerp(0.68, 0.49, mix);
    this.spot.intensity = gain * (56 * this.whitePower + 26 * this.uvPower);
    this.fill.intensity = gain * (5.0 * this.whitePower + 1.2 * this.uvPower);

    this.moisture = damp(this.moisture, this.roomDampness(), 3, dt);
    const level = 1 - Math.abs(this.offset.copy(BEAM_DIRECTION).applyQuaternion(this.lamp.quaternion).y);
    const width = Math.tan(this.spot.angle) / Math.tan(WHITE_ANGLE);
    this.cone.scale.set(width, width, 1);
    uniforms.tint.value.copy(this.spot.color);
    uniforms.time.value += dt;
    uniforms.opacity.value = gain * (this.whitePower + 0.7 * this.uvPower)
      * (0.014 + 0.018 * this.moisture) * (0.65 + 0.35 * level);
  }

  getTargetedInteractable(interactables: THREE.Object3D[], maxDist = 2.8): TargetedInteractable | null {
    if (!this.enabled || maxDist <= 0) return null;
    this.camera.updateWorldMatrix(true, false);
    this.ray.far = maxDist;
    this.ray.setFromCamera(CENTER, this.camera);
    for (const root of interactables) root.updateWorldMatrix(true, true);
    for (const hit of this.ray.intersectObjects(interactables, true)) {
      let owner: THREE.Object3D | undefined;
      let visible = true;
      for (let node: THREE.Object3D | null = hit.object; node; node = node.parent) {
        if (!node.visible) { visible = false; break; }
        if (!owner && node.userData.interactable) owner = node;
      }
      if (visible && owner) return { def: owner.userData.interactable, object: owner, distance: hit.distance };
    }
    return null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.setEnabled(false);
    this.listeners.abort();
    this.lamp.removeFromParent();
    this.spot.dispose();
    this.fill.dispose();
    this.cone.geometry.dispose();
    this.cone.material.dispose();
  }
}
