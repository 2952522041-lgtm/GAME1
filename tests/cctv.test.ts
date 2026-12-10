import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { writeCctvPhosphor } from '../src/graphics/cctvScreen';
import { CCTV_CHANNELS, CCTV_INPUTS, CCTV_PAN_LIMIT, cctvInterruption, cctvObservation,
  clampCctvPan, getCctvArchiveClip, stationClock } from '../src/systems/cctv';
import { stepHorrorDirector } from '../src/systems/horrorDirector';
import { collectTape, createInitialGameState, discoverDocument, togglePowerZone } from '../src/systems/storyEngine';
import type { EvidenceId } from '../src/types';

describe('the four fragments on the watch desk', () => {
  it('offers only the arrival on a fresh shift, with the other three subjects absent from both picture and caption', () => {
    const clips = CCTV_INPUTS.map(i => getCctvArchiveClip(i, []));
    expect(clips.map(c => c.image)).toEqual(['snow', 'snow', 'snow', 'gate']);
    expect(clips.map(c => [c.stamp, CCTV_CHANNELS[c.channel].code])).toEqual([
      ['2001-11-14 23:11:48', 'CAM-04'], ['2001-11-14 23:18:09', 'CAM-03'],
      ['2004-10-19 02:36:14', 'CAM-01'], ['2004-11-14 23:00:05', 'CAM-01'],
    ]);
    expect(JSON.stringify(clips.slice(0, 3))).not.toMatch(/吸入器|哮喘|袖口|铜扣|沈岚|黄帽|王磊|外包/);
    expect(clips[3].caption).toContain('三秒');
  });

  it.each(['DOC-PUMP-LOG', 'ITEM-ZHOU-REMAINS'] as const)('recovers the pump field after handling %s', doc => {
    const state = discoverDocument(createInitialGameState(), doc);
    expect(getCctvArchiveClip(0, state.discoveredEvidence).image).toBe('inhaler');
    expect(getCctvArchiveClip(1, state.discoveredEvidence).image).toBe('snow');
    expect(getCctvArchiveClip(2, state.discoveredEvidence).image).toBe('snow');
  });

  it.each(['DOC-PHOTO', 'TAPE-2001'] as const)('shows the missing button after %s without naming the wearer', id => {
    const s = createInitialGameState();
    const found = id === 'DOC-PHOTO' ? discoverDocument({ ...s, archiveCabinetUnlocked: true }, id) : collectTape(s, id);
    const clip = getCctvArchiveClip(1, found.discoveredEvidence);
    expect(clip.image).toBe('cuff');
    expect(clip.caption).toContain('铜扣');
    expect(clip.caption).not.toMatch(/沈岚|04号/);
    expect(getCctvArchiveClip(2, found.discoveredEvidence).image).toBe('snow');
  });

  it.each(['ITEM-HARDHAT', 'TAPE-WANG'] as const)('recovers the October walk after %s without revealing the cuff', id => {
    const s = createInitialGameState();
    const found = id === 'ITEM-HARDHAT' ? discoverDocument(s, id) : collectTape(s, id);
    expect(getCctvArchiveClip(2, found.discoveredEvidence)).toMatchObject({ image: 'hardhat', caption: expect.stringContaining('黄帽') });
    expect(getCctvArchiveClip(1, found.discoveredEvidence).image).toBe('snow');
  });

  it('keeps unrelated proof and failed photo pickups out of the archive gates', () => {
    const s = discoverDocument(createInitialGameState(), 'DOC-PHOTO');
    const proof: readonly EvidenceId[] = Object.freeze([...s.discoveredEvidence, 'DOC-ORDER', 'DOC-MEDICAL', 'DOC-LETTER'] as const);
    expect(CCTV_INPUTS.map(i => getCctvArchiveClip(i, proof).image)).toEqual(['snow', 'snow', 'snow', 'gate']);
  });
});

describe('live watch', () => {
  it('frames the hatch, four side entrances, rations, bunks, glass, chair and pump machinery at neutral pan', () => {
    const landmarks = [
      [[5.85, 3, -.71], [5.85, .12, -.71], [7.8, 1, 2.2], [7.8, 1, -2.2], [14, 1, 2.2], [14, 1, -2.2]],
      [[13.72, .88, 6.97], [14.90, .88, 6.97], [14, 1.6, 2.2], [18.06, 1.5, 4.60], [18.06, 1.5, 7.58]],
      [[0, .05, -7.51], [0, 1.83, -7.51], [.37, 1.6, -4.38], [0, 1.75, -4]],
      [[6.62, .8, 6.66], [11.76, 1.43, 4.97], [9.5, 0, 7.525]],
    ];
    expect(CCTV_CHANNELS.map(c => c.room)).toEqual(['COR-02', 'DOR-04', 'ISO-06', 'PWR-03']);
    CCTV_CHANNELS.forEach((station, index) => {
      const c = new PerspectiveCamera(station.fov, 4 / 3, .12, 32);
      c.position.set(...station.eye); c.lookAt(...station.aim); c.updateMatrixWorld();
      for (const landmark of landmarks[index]) {
        const p = new Vector3().fromArray(landmark).project(c);
        expect(Math.max(Math.abs(p.x), Math.abs(p.y))).toBeLessThan(.94);
        expect(p.z).toBeGreaterThan(-1); expect(p.z).toBeLessThan(1);
      }
    });
  });

  it('stops the pan at either mount limit and keeps small corrections', () => {
    expect([-2, -.13, 0, .18, 2].map(clampCctvPan)).toEqual([-CCTV_PAN_LIMIT, -.13, 0, .18, CCTV_PAN_LIMIT]);
  });

  it('turns a bottom-up field upright and preserves left/right luminance in green phosphor', () => {
    const input = Uint8Array.of(0,0,0,255, 255,255,255,255, 255,0,0,255, 0,255,0,255);
    const out = new Uint8ClampedArray(input.length);
    writeCctvPhosphor(input, out, 2, 2);
    const green = [out[1], out[5], out[9], out[13]];
    expect([...green].sort((a,b) => a-b)).toEqual([green[2], green[0], green[1], green[3]]);
    for (let i=0; i<out.length; i+=4) {
      expect(out[i+1]).toBeGreaterThan(out[i]); expect(out[i+1]).toBeGreaterThan(out[i+2]); expect(out[i+3]).toBe(255);
    }
  });

  it('uses the shift clock, including the midnight rollover', () => {
    expect(stationClock(0)).toBe('2004-11-14 23:02:00');
    expect(stationClock(58 * 60 - .01)).toBe('2004-11-14 23:59:59');
    expect(stationClock(58 * 60 + 4.8)).toBe('2004-11-15 00:00:04');
  });

  it('interrupts on circuit loss, blackout, pursuit, or a live approach within 5.5 metres', () => {
    const s = createInitialGameState();
    expect(cctvInterruption(togglePowerZone(s, 'ZONE_CORRIDOR'))).toBe('power');
    s.horror.blackoutActive = true;
    expect(cctvInterruption(s)).toBe('blackout');
    s.horror.blackoutActive = false;
    const man = s.horror.stalker;
    man.position = [0, 0, 0];
    expect(cctvInterruption(s)).toBeNull();
    man.active = true; man.phase = 'patrolling'; man.position = [5.5, 0, 0];
    expect(cctvInterruption(s)).toBe('danger');
    man.position[0] = 5.51;
    expect(cctvInterruption(s)).toBeNull();
    s.playerPos = [1, 1.65, -1.5];
    expect(cctvInterruption(s)).toBe('danger');
    man.position[0] = 16; man.phase = 'hunting';
    expect(cctvInterruption(s)).toBe('danger');
  });

  it('lets a wounded operator watch a patrol leave the loft and return without a grab or room-entry clues', () => {
    let s = createInitialGameState();
    s.act = 4; s.horror.act3Triggered = s.horror.act3Survived = true;
    s.horror.injuries = 1; s.horror.stalker.nextWaveSec = 1;
    const input = cctvObservation([-2.3, 1.65, -1.5], [0,0,-1], true);
    expect(input).toMatchObject({ isMoving:false, isSprinting:false, isCrouching:true, inHidingSpot:true, flashlightMode:'off' });
    let active = false, farthest = 0;
    for (let i=0; i<205; i++) {
      s = stepHorrorDirector(s, input, .1).state;
      expect(cctvInterruption(s)).toBeNull();
      if (s.horror.stalker.active) { active = true; farthest = Math.max(farthest,s.horror.stalker.position[0]); }
    }
    expect(active).toBe(true); expect(farthest).toBeGreaterThan(14);
    expect(s.horror.stalker.active).toBe(false); expect(s.horror.injuries).toBe(1);
    expect(s.currentRoom).toBe('CR-01'); expect(s.discoveredEvidence).toEqual([]);
  });

  it('hands control back on the very field a new patrol enters the operator radius', () => {
    const s = createInitialGameState();
    s.act = 4; s.horror.act3Triggered = s.horror.act3Survived = true;
    s.playerPos = [.8, 1.65, -1.4]; s.horror.injuries = 1;
    s.horror.stalker.nextWaveSec = .08;
    const watch = cctvObservation(s.playerPos, [0,0,-1], false);
    expect(cctvInterruption(s)).toBeNull();
    const next = stepHorrorDirector(s, watch, .1);
    expect(cctvInterruption(next.state)).toBe('danger');
    expect(next.state.horror.injuries).toBe(1); expect(next.state.ending).toBe('none');
    expect(next.events.some(ev => ev.type === 'stalker_grab_hit')).toBe(false);
  });
});
