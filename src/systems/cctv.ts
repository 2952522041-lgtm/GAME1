import type { EvidenceId, GameState, RoomId } from '../types';
import type { HorrorDirectorInput } from './horrorDirector';

export const CCTV_INPUTS = [0, 1, 2, 3] as const;
export type CctvIndex = typeof CCTV_INPUTS[number];
type Point = [number, number, number];
interface Station { code: string; room: RoomId; title: string; eye: Point; aim: Point; fov: number }

export const CCTV_CHANNELS: readonly Station[] = [
  { code: 'CAM-01', room: 'COR-02', title: '中央主廊', eye: [17, 2.25, -.65], aim: [8.1, 1.48, .47], fov: 63 },
  { code: 'CAM-02', room: 'DOR-04', title: '值班宿舍', eye: [12.46, 2.86, 8.82], aim: [15.50, 1.04, 5.42], fov: 65 },
  { code: 'CAM-03', room: 'ISO-06', title: '隔离室', eye: [-3.86, 2.83, -10.52], aim: [.20, 1.10, -6.57], fov: 56 },
  { code: 'CAM-04', room: 'PWR-03', title: '配电与旧泵房', eye: [5.65, 2.86, 3.14], aim: [9.16, .88, 6.25], fov: 65 },
];

export const CCTV_WIDTH = 480, CCTV_HEIGHT = 360;
export const CCTV_PAN_LIMIT = .32;
export function clampCctvPan(angle: number): number {
  return Math.max(-CCTV_PAN_LIMIT, Math.min(CCTV_PAN_LIMIT, angle));
}

type ArchiveImage = 'inhaler' | 'cuff' | 'hardhat' | 'gate' | 'snow';
export interface CctvClip {
  channel: CctvIndex;
  stamp: string;
  image: ArchiveImage;
  caption: string;
}
interface Recording extends CctvClip { proof: EvidenceId[]; damaged: string }
const recordings: readonly Recording[] = [
  { channel: 3, stamp: '2001-11-14 23:11:48', image: 'inhaler', proof: ['DOC-PUMP-LOG', 'CLUE-ZHOU-DEAD', 'ITEM-ZHOU-REMAINS'],
    damaged: '格栅边有一点白。再往下看，全是雪花。', caption: '一只哮喘吸入器滚到格栅边。三秒后，泵房黑了。' },
  { channel: 2, stamp: '2001-11-14 23:18:09', image: 'cuff', proof: ['DOC-PHOTO', 'TAPE-2001'],
    damaged: '观察窗那一截，画面断了。', caption: '一截袖口擦过观察窗。铜扣少了一颗，线头还在。' },
  { channel: 0, stamp: '2004-10-19 02:36:14', image: 'hardhat', proof: ['ITEM-HARDHAT', 'TAPE-WANG'],
    damaged: '这一段只剩白道。钟还在走。', caption: '黄帽子被人领进隔离室。走廊空了，北阁的铁板才合上。' },
  { channel: 0, stamp: '2004-11-14 23:00:05', image: 'gate', proof: [],
    damaged: '', caption: '灰夹克过了主闸。三秒后，门栓从外头插上。' },
];

// The picture and the logbook share this gate. A damaged field contains no subject to uncover.
export function getCctvArchiveClip(index: CctvIndex, evidence: readonly EvidenceId[]): CctvClip {
  const clip = recordings[index];
  const clear = !clip.proof.length || clip.proof.some(id => evidence.includes(id));
  return { channel: clip.channel, stamp: clip.stamp, image: clear ? clip.image : 'snow',
    caption: clear ? clip.caption : clip.damaged };
}

const shiftStart = Date.UTC(2004, 10, 14, 23, 2);
const courtyardStart = Date.UTC(2004, 10, 15, 4, 12);
export function stationClock(elapsedSec: number, preDawn = false): string {
  const seconds = Number.isFinite(elapsedSec) ? Math.max(0, Math.floor(elapsedSec)) : 0;
  const ms = (preDawn ? courtyardStart : shiftStart) + seconds * 1000;
  return new Date(Math.min(ms, 8.64e15)).toISOString().split('.')[0].replace('T', ' ');
}

export function cctvInterruption(state: GameState): 'blackout' | 'power' | 'danger' | null {
  if (state.horror.blackoutActive) return 'blackout';
  if (!state.zones.ZONE_CORRIDOR) return 'power';
  const s = state.horror.stalker;
  const [x, , z] = s.position;
  // Cover the CR-01 room centre and the actual operator, including the east end of the desk.
  if (s.phase === 'hunting' || (s.active && (Math.hypot(x, z) <= 5.5
    || Math.hypot(x - state.playerPos[0], z - state.playerPos[2]) <= 5.5))) return 'danger';
  return null;
}

export function cctvObservation(playerPos: HorrorDirectorInput['playerPos'],
  playerForward: HorrorDirectorInput['playerForward'], lookingAtObservationGlass: boolean): HorrorDirectorInput {
  return { roomId: 'CR-01', playerPos, playerForward, lookingAtObservationGlass, isMoving: false,
    isSprinting: false, isCrouching: true, inHidingSpot: true, flashlightMode: 'off' };
}
