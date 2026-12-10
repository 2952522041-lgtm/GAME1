import { MathUtils, type PerspectiveCamera, type Scene } from 'three';
import { FpsController as PlayerController, type ColliderBoxLike, type MovementTelemetry } from '../player/fpsController';

/** Scale only the bodycam's displacement from the player's unshaken local pose. */
export class FpsController extends PlayerController {
  reduceMotion = false;
  private motionScale = 1;

  constructor(private readonly bodycam: PerspectiveCamera, element: HTMLElement, scene: Scene, colliders: readonly ColliderBoxLike[] = []) {
    super(bodycam, element, scene, colliders);
  }

  override update(dt: number, colliders?: readonly ColliderBoxLike[] | number, dreadLevel?: number,
    injured?: number | boolean, heartbeatIntensity?: number, followFloor?: (x: number, z: number) => void): MovementTelemetry {
    const motion = super.update(dt, colliders, dreadLevel, injured, heartbeatIntensity, followFloor);
    const target = this.reduceMotion ? 0.25 : 1;
    if (this.motionScale !== target) {
      const elapsed = Number.isFinite(dt) ? MathUtils.clamp(dt, 0, 0.25) : 0;
      this.motionScale = MathUtils.damp(this.motionScale, target, 12, elapsed);
      if (Math.abs(this.motionScale - target) < 0.0001) this.motionScale = target;
    }
    if (this.motionScale === 1) return motion;

    // The movement controller keeps eye height and aim separate from gait, roll
    // and injury tremor. Floor elevation is applied by the camera's parent.
    const { pos, pitch, yaw } = super.getPose();
    const { position, rotation } = this.bodycam;
    const scale = this.motionScale;
    position.set(MathUtils.lerp(pos[0], position.x, scale), MathUtils.lerp(pos[1], position.y, scale),
      MathUtils.lerp(pos[2], position.z, scale));
    rotation.set(MathUtils.lerp(pitch, rotation.x, scale), MathUtils.lerp(yaw, rotation.y, scale), rotation.z * scale, 'YXZ');
    this.bodycam.getWorldPosition(motion.position);
    this.bodycam.getWorldDirection(motion.forward);
    return motion;
  }
}
