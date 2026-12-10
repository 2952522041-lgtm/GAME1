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
const KEYS = new Set(['KeyW', 'KeyS', 'KeyA', 'KeyD', 'ArrowUp', 'ArrowDown',
  'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'KeyC']);
const CENTER = new THREE.Vector2();
const WHITE = new THREE.Color(0xfff4e3);
const UV = new THREE.Color(0x6433ff);

function floorSurface(x: number, z: number): MovementTelemetry['surface'] {
  const chamber = x >= -5 && x <= 5 && z >= -11 && z < -4;
  const grate = Math.abs(x - 9.5) <= 2 && Math.abs(z - 6.2) <= 1.6;
  return chamber || grate ? 'grate' : 'concrete';
}

function makeCone() {
  const length = 6;
  const geometry = new THREE.ConeGeometry(Math.tan(0.31) * length, length, 32, 1, true);
  geometry.translate(0, -length / 2, 0);
  geometry.rotateX(Math.PI / 2);
  const material = new THREE.ShaderMaterial({
    uniforms: { tint: { value: WHITE.clone() }, opacity: { value: 0 } },
    vertexShader: `
      varying float along;
      void main() {
        along = uv.y;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 tint;
      uniform float opacity;
      varying float along;
      void main() {
        float dust = smoothstep(0., .65, along) * (1. - smoothstep(.88, 1., along));
        gl_FragColor = vec4(tint, opacity * dust);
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
  private enabled = true;
  private disposed = false;
  private yaw = 0;
  private pitch = 0;
  private aimYaw = 0;
  private aimPitch = 0;
  private eye = EYE;
  private stride = 0;
  private clock = 0;
  private bobAmount = 0;
  private flickerIn = 0;
  private flickerLeft = 0;
  private readonly lamp = new THREE.Group();
  private readonly spot = new THREE.SpotLight(WHITE, 0, 23, 0.34, 0.78, 2);
  private readonly fill = new THREE.PointLight(WHITE, 0, 3, 2);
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
    scene: THREE.Scene, private readonly colliders: readonly ColliderBoxLike[]) {
    this.spot.castShadow = true;
    this.spot.shadow.mapSize.set(1024, 1024);
    this.spot.shadow.bias = -0.00018;
    this.spot.shadow.normalBias = 0.018;
    this.spot.shadow.camera.near = 0.12;
    this.spot.target.position.z = -1;
    this.fill.position.set(0, 0.03, 0.1);
    this.lamp.add(this.spot, this.spot.target, this.fill, this.cone);
    scene.add(this.lamp);
    this.setPose([0, EYE, 2.2], 0, 0);

    const doc = element.ownerDocument;
    const options = { signal: this.listeners.signal };
    doc.addEventListener('mousemove', e => {
      if (!this.enabled || !this.isLocked()) return;
      this.aimYaw -= e.movementX * this.sensitivity;
      this.aimPitch = THREE.MathUtils.clamp(this.aimPitch - e.movementY * this.sensitivity, -1.38, 1.38);
    }, options);
    doc.addEventListener('keydown', e => {
      if (!this.enabled || !this.isLocked() || e.defaultPrevented) return;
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
    }, options);
    doc.defaultView?.addEventListener('blur', () => this.clearInput(), options);
  }

  async requestPointerLock(): Promise<void> {
    if (this.disposed || !this.enabled || this.isLocked()) return;
    await this.element.requestPointerLock();
    if (!this.enabled || this.disposed) this.exitPointerLock();
  }

  exitPointerLock(): void {
    if (this.isLocked()) this.element.ownerDocument.exitPointerLock();
  }

  isLocked(): boolean { return this.element.ownerDocument.pointerLockElement === this.element; }

  private clearInput(): void {
    this.keys.clear();
    this.aimYaw = this.yaw;
    this.aimPitch = this.pitch;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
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
    this.eye = THREE.MathUtils.clamp(pos[1], CROUCHED_EYE, EYE);
    this.camera.position.set(pos[0], this.eye, pos[2]);
    this.yaw = this.aimYaw = yaw;
    this.pitch = this.aimPitch = THREE.MathUtils.clamp(pitch, -1.38, 1.38);
    this.camera.rotation.set(this.pitch, yaw, 0, 'YXZ');
    this.stride = this.bobAmount = 0;
    this.keys.clear();
    this.updateLight(0, 0, true);
  }

  getPose(): { pos: [number, number, number]; yaw: number; pitch: number } {
    return { pos: [this.camera.position.x, this.eye, this.camera.position.z], yaw: this.yaw, pitch: this.pitch };
  }

  // The circular cross-section at the fixed transverse coordinate gives the
  // exact stopping point on either a flat face or a rounded Minkowski corner.
  private slide(start: number, across: number, delta: number, alongX: boolean): number {
    let end = start + delta;
    for (const box of this.colliders) {
      if (!box.active) continue;
      const gap = Math.max(0, (alongX ? box.minZ : box.minX) - across,
        across - (alongX ? box.maxZ : box.maxX));
      if (gap >= RADIUS) continue;
      const margin = Math.sqrt(RADIUS * RADIUS - gap * gap);
      const low = (alongX ? box.minX : box.minZ) - margin;
      const high = (alongX ? box.maxX : box.maxZ) + margin;
      if (delta > 0 && start <= low + 1e-8) end = Math.min(end, low);
      if (delta < 0 && start >= high - 1e-8) end = Math.max(end, high);
    }
    return end;
  }

  /** Advances input, camera and light. Telemetry vectors are reused until the next update. */
  update(dt: number, threatLevel = 0): MovementTelemetry {
    const elapsed = this.enabled && Number.isFinite(dt) ? Math.max(0, dt) : 0;
    const step = Math.min(elapsed, 0.1);
    const smooth = 1 - Math.exp(-32 * step);
    this.yaw += (this.aimYaw - this.yaw) * smooth;
    this.pitch += (this.aimPitch - this.pitch) * smooth;

    const keys = this.keys;
    const crouch = keys.has('KeyC') || keys.has('ControlLeft') || keys.has('ControlRight');
    const sprint = !crouch && (keys.has('ShiftLeft') || keys.has('ShiftRight'));
    const ahead = Number(keys.has('KeyW') || keys.has('ArrowUp')) - Number(keys.has('KeyS') || keys.has('ArrowDown'));
    const side = Number(keys.has('KeyD') || keys.has('ArrowRight')) - Number(keys.has('KeyA') || keys.has('ArrowLeft'));
    const travel = (crouch ? 1.12 : sprint ? 4.25 : 2.45) * step / Math.max(1, Math.hypot(ahead, side));
    const cos = Math.cos(this.yaw), sin = Math.sin(this.yaw);
    const p = this.camera.position;
    const x = this.slide(p.x, p.z, (cos * side - sin * ahead) * travel, true);
    const z = this.slide(p.z, x, (-sin * side - cos * ahead) * travel, false);
    const distance = Math.hypot(x - p.x, z - p.z);
    const moving = distance > 1e-5;
    const previous = this.stride;
    this.stride += TAU * distance / (crouch ? 0.68 : sprint ? 1.45 : 1.16);
    // sin(stride) bottoms out at 3π/2, once per footfall.
    const stepped = Math.floor((this.stride + Math.PI / 2) / TAU) > Math.floor((previous + Math.PI / 2) / TAU);
    this.clock += step;
    this.eye = THREE.MathUtils.damp(this.eye, crouch ? CROUCHED_EYE : EYE, 10, step);
    this.bobAmount = THREE.MathUtils.damp(this.bobAmount, moving ? (crouch ? 0.012 : sprint ? 0.049 : 0.031) : 0, 14, step);
    const bob = Math.sin(this.stride) * this.bobAmount;
    p.set(x, this.eye + bob + 0.002 * Math.sin(this.clock * 1.6), z);
    const roll = Math.cos(this.stride / 2) * this.bobAmount * 0.22 + 0.0018 * Math.sin(this.clock * 1.07);
    this.camera.rotation.set(this.pitch, this.yaw, roll, 'YXZ');
    this.updateLight(elapsed, threatLevel);
    const state = this.telemetry;
    state.isMoving = moving;
    state.isCrouching = crouch;
    state.isSprinting = moving && sprint;
    state.stepped = stepped;
    state.surface = floorSurface(x, z);
    this.camera.getWorldPosition(state.position);
    this.camera.getWorldDirection(state.forward);
    return state;
  }

  private updateLight(dt: number, threat: number, snap = false): void {
    this.camera.getWorldQuaternion(this.orientation);
    this.camera.getWorldPosition(this.lamp.position);
    this.offset.set(0.19, -0.18, -0.13).applyQuaternion(this.orientation);
    this.lamp.position.add(this.offset);
    this.lamp.quaternion.slerp(this.orientation, snap ? 1 : 1 - Math.exp(-9 * dt));
    const mode = this.flashlightMode;
    this.battery = THREE.MathUtils.clamp(this.battery + dt * (mode === 'off' ? 0.14 : mode === 'uv' ? -0.48 : -0.29), 0, 100);
    this.lamp.visible = mode !== 'off' && this.battery > 0;
    if (!this.lamp.visible) return;
    this.flickerLeft = Math.max(0, this.flickerLeft - dt);
    if (threat > 68 && (this.flickerIn -= dt) <= 0) {
      this.flickerLeft = 0.025 + Math.random() * 0.06;
      this.flickerIn = (0.6 + Math.random() * 2.8) * (1 - (threat - 68) / 65);
    }
    const intensity = (threat > 68 && this.flickerLeft > 0 ? 0.32 : 1) * Math.min(1, this.battery / 6);
    const color = mode === 'uv' ? UV : WHITE;
    this.spot.color.copy(color);
    this.fill.color.copy(color);
    this.spot.intensity = (mode === 'uv' ? 26 : 56) * intensity;
    this.fill.intensity = (mode === 'uv' ? 0.27 : 0.6) * intensity;
    this.cone.material.uniforms.tint.value.copy(color);
    this.cone.material.uniforms.opacity.value = 0.026 * intensity;
  }

  getTargetedInteractable(interactables: THREE.Object3D[], maxDist = 2.65): TargetedInteractable | null {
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
