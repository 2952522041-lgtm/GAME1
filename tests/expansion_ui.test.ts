import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EXPANSION_DIALOGUES, EXPANSION_ROOM_BOUNDS, EXPANSION_WAYPOINTS as W, GATE_CABINET_CARD, GATE_CABINET_CODE,
  getExpansionRoomAt, type ExpansionWaypointId,
} from '../src/data/expansionData';
import {
  ACT5_ENDING_DURATIONS, LOFT_CLIMB_SECONDS, crossedAct5Cues, sampleAct5Ending, sampleLoftClimb,
  type Act5Cue, type Act5EndingType,
} from '../src/graphics/act5Choreography';
import type { Position } from '../src/graphics/endingChoreography';
import {
  ACT5_PATROL, answerGatePhone, callAct5Police, collectPlayerPhone, createInitialAct5State, getAct5DialogueChoices,
  reconnectGateLine, resolveGuPhoneChoice, unlockGateCabinet, type Act5State, type PolicePhone,
} from '../src/systems/act5Engine';
import { LOFT_TIMING, createInitialLoftState, dropLoftBolt, stepLoftUrgency } from '../src/systems/loftEngine';
import { createExpansionHudController, renderFeaturePhonePanel, renderGateCabinetPanel } from '../src/ui/expansionOverlays';

const coords = ({ x, y, z }: Position): [number, number, number] => [x, y, z];
const endings = Object.keys(ACT5_ENDING_DURATIONS) as Act5EndingType[];
const expectedCues: Record<Act5EndingType, Act5Cue[]> = {
  act5_full_reckoning: ['siren_rise', 'van_headlights_kill', 'bodycam_off'],
  act5_dawn_witness: ['phone_110_connect', 'shen_vanish', 'siren_rise'],
  act5_hushed_disappearance: ['van_door_slam', 'engine_rev'],
};

describe('the service ladder through the north hatch', () => {
  it('settles at the corridor eye and the low loft landing on either approach', () => {
    expect(LOFT_CLIMB_SECONDS).toBe(1.6);
    const bottom = sampleLoftClimb('up', 0), top = sampleLoftClimb('up', 1);
    const [x, floor, z] = W.hatch_foot.position;
    expect(W.hatch_foot.roomId).toBe('COR-02');
    expect(coords(bottom)).toEqual([x, floor + 1.65, z]);
    expect(coords(top)).toEqual([W.loft_landing.position[0], 6.75, W.loft_landing.position[2]]);
    expect(getExpansionRoomAt(coords(bottom))).toBeNull();
    expect(getExpansionRoomAt(coords(top))).toBe('LOFT-08');
    expect(top.y).toBeLessThan(EXPANSION_ROOM_BOUNDS['LOFT-08'].maxY - .5);
    expect(coords(sampleLoftClimb('down', 0))).toEqual(coords(top));
    expect(coords(sampleLoftClimb('down', 1))).toEqual(coords(bottom));
    for (const pose of [top, bottom]) expect([pose.yaw, pose.pitch, pose.roll].every(v => v === 0)).toBe(true);
  });

  it.each(['up', 'down'] as const)('keeps the %s pulls monotone, eases at both stops and stays between the rails', direction => {
    const sign = direction === 'up' ? 1 : -1;
    const sample = (t: number) => sampleLoftClimb(direction, t);
    let previous = sample(0), maxRoll = 0, maxRungBob = 0;
    for (let i = 1; i <= 240; i++) {
      const t = i / 240, pose = sample(t);
      expect([pose.x, pose.z]).toEqual([5.85, -.71]);
      expect(Object.values(pose).every(Number.isFinite)).toBe(true);
      expect(pose.y).toBeGreaterThanOrEqual(1.65);
      expect(pose.y).toBeLessThanOrEqual(6.75);
      expect((pose.y - previous.y) * sign).toBeGreaterThan(0);
      expect(Math.abs(pose.y - previous.y)).toBeLessThan(.042);
      const smoothHeight = sample(0).y + sign * 5.1 * t * t * (3 - 2 * t);
      maxRungBob = Math.max(maxRungBob, Math.abs(pose.y - smoothHeight));
      maxRoll = Math.max(maxRoll, Math.abs(pose.roll));
      previous = pose;
    }
    expect(sample(.5).pitch * sign).toBeGreaterThan(.38);
    expect(maxRungBob).toBeGreaterThan(.014);
    expect(maxRungBob).toBeLessThan(.023);
    expect(maxRoll).toBeGreaterThan(.012);
    expect(maxRoll).toBeLessThan(.025);
    expect(Math.abs(sample(.005).y - sample(0).y)).toBeLessThan(.001);
    expect(Math.abs(sample(.995).y - sample(1).y)).toBeLessThan(.001);
    for (const time of [-3, NaN, Infinity]) expect(sample(time)).toEqual(sample(0));
    expect(sample(1.8)).toEqual(sample(1));
  });
});

describe('outdoor CAM-04 endings in elapsed seconds', () => {
  it.each(endings)('%s stays in its walk volume with finite world poses and bounded lens channels', ending => {
    const duration = ACT5_ENDING_DURATIONS[ending];
    const times = [0, 1, duration / 2, duration, ...Array.from({ length: 121 }, (_, i) => duration * (i / 120))];
    for (const t of times) {
      const f = sampleAct5Ending(ending, t);
      expect(f.seconds).toBe(t);
      expect(f.ending).toBe(ending);
      expect(getExpansionRoomAt(coords(f.camera))).toBe(ending === 'act5_dawn_witness' ? 'GATE-09' : 'SUR-08');
      expect(Object.values(f.camera).every(Number.isFinite)).toBe(true);
      expect(Number.isFinite(f.vanHeadlightYaw)).toBe(true);
      const weights = [f.patrolBlue, f.patrolRed, f.patrolHeadlights, f.vanHeadlights, f.vanDoor,
        f.rain, f.mist, f.exposure, f.bloom, f.blur, f.powerDown, f.tear, f.cut, f.wiper];
      expect(weights.every(v => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(true);
      if (f.patrolAim) expect(getExpansionRoomAt(coords(f.patrolAim))).toBe('SUR-08');
      if (f.patrolPosition) expect(getExpansionRoomAt(coords(f.patrolPosition))).toBe('SUR-08');
      for (const actor of [f.shen, f.driver]) {
        if (!actor) continue;
        expect(getExpansionRoomAt(coords(actor))).toBe('SUR-08');
        expect(Object.values(actor).every(Number.isFinite)).toBe(true);
        expect(Math.abs(actor.stride)).toBeLessThanOrEqual(1);
        expect(actor.opacity >= 0 && actor.opacity <= 1).toBe(true);
      }
    }
    const mid = sampleAct5Ending(ending, duration / 2);
    sampleAct5Ending(ending, duration).camera.y = -10;
    expect(sampleAct5Ending(ending, duration / 2)).toEqual(mid);
    expect(sampleAct5Ending(ending, duration + 20)).toEqual(sampleAct5Ending(ending, duration));
    for (const invalid of [-1, NaN, Infinity, -Infinity]) {
      expect(sampleAct5Ending(ending, invalid)).toEqual(sampleAct5Ending(ending, 0));
    }
  });

  it('approaches the barrier, catches the van in alternating patrol light, then lowers and switches off the recorder', () => {
    const at = (t: number) => sampleAct5Ending('act5_full_reckoning', t);
    const [bx, , bz] = W.road_barrier.position, [vx, , vz] = W.driver_van.position;
    const distance = (t: number) => Math.hypot(at(t).camera.x - bx, at(t).camera.z - bz);
    expect(distance(2.5)).toBeLessThan(distance(0) - 1.5);
    expect(at(1).rain).toBeGreaterThan(.8);
    expect(at(2.5).patrolPosition!.y).toBeGreaterThan(at(0).patrolPosition!.y + .9);
    const crest = at(1.9), lamp = crest.patrolPosition!;
    const lx = lamp.x - crest.camera.x, lz = lamp.z - crest.camera.z;
    expect((-Math.sin(crest.camera.yaw) * lx - Math.cos(crest.camera.yaw) * lz) / Math.hypot(lx, lz)).toBeGreaterThan(.85);
    const lamps = Array.from({ length: 30 }, (_, i) => at(1.5 + i / 30));
    expect(lamps.some(f => f.patrolRed > .4 && f.patrolBlue < .02)).toBe(true);
    expect(lamps.some(f => f.patrolBlue > .4 && f.patrolRed < .02)).toBe(true);
    expect(at(2.5).patrolHeadlights).toBe(0);
    expect(at(3.6).patrolHeadlights).toBeGreaterThan(.9);
    expect(at(2.5).patrolAim!.x).toBeLessThan(vx);
    expect(at(5.1).patrolAim!.x).toBeGreaterThan(vx);
    const { camera } = at(4.7), dx = vx - camera.x, dz = vz - camera.z;
    expect((-Math.sin(camera.yaw) * dx - Math.cos(camera.yaw) * dz) / Math.hypot(dx, dz)).toBeCloseTo(1);
    const flicker = [4.38, 4.48, 4.58, 4.68].map(t => at(t).vanHeadlights);
    expect(Math.max(...flicker) - Math.min(...flicker)).toBeGreaterThan(.2);
    expect(at(4.82).vanHeadlights).toBe(0);
    expect(at(5.2).powerDown).toBe(0);
    expect(at(7.5).camera.y).toBeLessThan(at(5.2).camera.y - .2);
    expect(at(7.5)).toMatchObject({ seconds: 7.5, exposure: 1, powerDown: 1, vanHeadlights: 0 });
    expect(at(7.5).bloom).toBeGreaterThan(.9);
  });

  it('holds the porch, finds Shen at the pines, lets her pause once, and leaves the road in pale dawn', () => {
    const at = (t: number) => sampleAct5Ending('act5_dawn_witness', t);
    expect(coords(at(0).camera)).toEqual(coords(at(7).camera));
    expect(at(2.4).exposure).toBeGreaterThan(at(0).exposure);
    expect(at(2.39).shen).toBeNull();
    const approach = at(2.9).shen!, pause = at(3.3).shen!, retreat = at(4.6).shen!;
    expect(approach.x).toBeGreaterThan(pause.x);
    expect(coords(pause)).toEqual(W.pine_shadow.position);
    expect(at(3.8).shen).toEqual(pause);
    expect(Math.abs(pause.stride)).toBe(0);
    expect(retreat.x).toBeLessThan(pause.x);
    expect(retreat.z).toBeLessThan(pause.z);
    expect(retreat.opacity).toBeLessThan(pause.opacity);
    expect(at(4.84).shen).toBeNull();
    expect(Math.abs(at(4.5).camera.yaw - at(2.4).camera.yaw)).toBeGreaterThan(.25);
    expect(at(7)).toMatchObject({ seconds: 7, cut: 0, shen: null });
    expect(at(5).patrolPosition).toBeNull();
    expect(at(7).patrolPosition!.z).toBeGreaterThan(at(5.16).patrolPosition!.z);
    expect(at(7).bloom).toBeGreaterThan(at(5).bloom + .7);
  });

  it('swings the halogens into the lens, brings the driver across them, and shuts the rain outside the van', () => {
    const at = (t: number) => sampleAct5Ending('act5_hushed_disappearance', t);
    const head = at(1), blocked = at(2);
    expect(Math.abs(head.vanHeadlightYaw - at(0).vanHeadlightYaw)).toBeGreaterThan(.5);
    expect(head.bloom).toBeGreaterThan(.85);
    expect(blocked.bloom).toBeLessThan(head.bloom / 3);
    const separation = (t: number) => {
      const { driver, camera } = at(t);
      return Math.hypot(driver!.x - camera.x, driver!.z - camera.z);
    };
    expect(separation(2)).toBeLessThan(separation(0) / 2);
    expect(Math.abs(at(2.38).camera.roll)).toBeGreaterThan(.3);
    expect(at(3.3).camera.y).toBeLessThan(blocked.camera.y - .6);
    expect(at(3.2).vanDoor).toBeGreaterThan(0);
    expect(at(3.2).vanDoor).toBeLessThan(1);
    expect(at(3.46)).toMatchObject({ driver: null, vanDoor: 1, rain: 0, vanHeadlights: 0 });
    expect(at(3.74).wiper).toBeGreaterThan(.1);
    expect(at(4.6).exposure).toBeLessThan(.08);
    expect(at(5.2).tear).toBeGreaterThan(.4);
    expect(at(6.5)).toMatchObject({ seconds: 6.5, exposure: 0, bloom: 0, cut: 1, wiper: 0 });
  });

  it.each(endings)('%s delivers each cue once across uneven, repeated, and skipped frames', ending => {
    const duration = ACT5_ENDING_DURATIONS[ending];
    const times = [-.01, 0, .52, .52, .62, 1.83, 3.46, 4.82, 4.84, 5.16, 5.18, 6.30, duration, duration + 2];
    const fragments = times.slice(1).flatMap((end, i) => crossedAct5Cues(ending, times[i], end));
    expect(fragments).toEqual(expectedCues[ending]);
    expect(crossedAct5Cues(ending, 0, duration + 30)).toEqual(fragments);
    expect(crossedAct5Cues(ending, duration, duration + 1)).toEqual([]);
    for (const t of times) {
      expect(crossedAct5Cues(ending, t, t)).toEqual([]);
      expect(crossedAct5Cues(ending, t, t - .1)).toEqual([]);
    }
  });
});

// Only the browser primitives used by the devices. Tests drive native click events and inspect visible content.
class TestElement extends EventTarget {
  className = '';
  hidden = false;
  disabled = false;
  value = 0;
  max = 1;
  parent: TestElement | null = null;
  children: TestElement[] = [];
  attributes = new Map<string, string>();
  private label = '';
  constructor(readonly tag: string) { super(); }
  get textContent(): string { return this.label + this.children.map(child => child.textContent).join(''); }
  set textContent(text: string) { this.replaceChildren(); this.label = text; }
  get visibleText(): string {
    return this.hidden || this.tag === 'style' ? '' : this.label + this.children.map(child => child.visibleText).join('');
  }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  append(...nodes: TestElement[]) {
    for (const node of nodes) { node.remove(); node.parent = this; this.children.push(node); }
  }
  replaceChildren(...nodes: TestElement[]) {
    for (const child of this.children) child.parent = null;
    this.children = [];
    this.label = '';
    this.append(...nodes);
  }
  remove() {
    if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
  find(predicate: (node: TestElement) => boolean): TestElement | undefined {
    if (this.hidden) return;
    if (predicate(this)) return this;
    for (const child of this.children) {
      const match = child.find(predicate);
      if (match) return match;
    }
  }
  button(label: string) {
    const match = this.find(node => node.tag === 'button' && node.textContent === label);
    if (!match) throw new Error('Missing visible button ' + label);
    return match;
  }
}
function mount() {
  vi.stubGlobal('document', {
    createElement: (tag: string) => new TestElement(tag),
    createElementNS: (_ns: string, tag: string) => new TestElement(tag),
  });
  const host = new TestElement('main');
  return { host, container: host as unknown as HTMLElement };
}
afterEach(() => vi.unstubAllGlobals());

function surface(site: ExpansionWaypointId, patch: Partial<Act5State> = {}): Act5State {
  return { ...createInitialAct5State(), route: 'SEAL_BOTH', playerPos: W[site].position, ...patch };
}

describe('the 04:12 feature phone', () => {
  it('rings, answers, follows the live evidence-gated dialogue and hangs up without accumulating handsets', () => {
    const { host, container } = mount();
    let state = collectPlayerPhone(unlockGateCabinet(surface('gate_cabinet', { evidence: ['DOC-ZHAO-NOTES'] }), '0919'));
    let ringing = true;
    const answer = vi.fn(() => { ringing = false; render(); });
    const choose = vi.fn((id: string) => { state = resolveGuPhoneChoice(state, id); render(); });
    const hang = vi.fn(() => { state = resolveGuPhoneChoice(state, 'hang_up'); ringing = false; render(); });
    function render() {
      renderFeaturePhonePanel(container, { mode: 'incoming_gu', state, ringing, onAnswer: answer, onChoice: choose, onHangUp: hang });
    }
    render();
    expect(host.visibleText).toContain('来电：顾先生');
    const lcd = host.find(n => n.className === 'exp-lcd')!;
    expect(lcd.find(n => n.attributes.get('role') === 'status')?.textContent).toBe('正在振铃...');
    expect(lcd.find(n => n.className === 'exp-ring-waves')).toBeDefined();
    expect(lcd.find(n => n.className === 'exp-lcd-softkeys')!.children.map(n=>n.textContent)).toEqual(['接听','挂断']);
    expect(host.button('接听').className).toContain('exp-answer'); expect(host.button('挂断').className).toContain('exp-hang');
    expect(host.button('7').attributes.get('data-letters')).toBe('PQRS');
    expect(host.visibleText).toContain('04:12');
    expect(host.find(n => n.attributes.get('aria-label') === '电池三格')).toBeDefined();
    expect(host.find(n => n.className === 'exp-signal')!.children.filter(n => n.className === 'is-lit')).toHaveLength(1);
    expect(host.visibleText).not.toContain(EXPANSION_DIALOGUES.ACT5_GU_CALL.lines[0]);
    host.button('接听').click();
    expect(answer).toHaveBeenCalledTimes(1);
    expect(host.visibleText).not.toContain('正在振铃...');
    expect(host.visibleText).toContain(EXPANSION_DIALOGUES.ACT5_GU_CALL.lines[0]);
    host.button('1').click();
    expect(choose).toHaveBeenLastCalledWith('workers');
    const workers = EXPANSION_DIALOGUES.ACT5_GU_WORKERS;
    expect(host.visibleText).toContain(workers.lines[0]);
    const eligible = getAct5DialogueChoices(state).filter(c => c.id !== 'hang_up');
    for (const choice of eligible) expect(host.visibleText).toContain(choice.text);
    expect(host.visibleText).not.toContain(workers.choices.find(c => c.id === 'hat')!.text);
    expect(host.button('9').disabled).toBe(true);
    const index = eligible.findIndex(choice => choice.id === 'zhao');
    host.button(String(index + 1) + '　' + eligible[index].text).click();
    expect(choose).toHaveBeenLastCalledWith('zhao');
    expect(host.visibleText).toContain(EXPANSION_DIALOGUES.ACT5_GU_CAR.lines[0]);
    host.button('1').click(); // Ask another question on the same connected call.
    expect(host.visibleText).toContain(EXPANSION_DIALOGUES.ACT5_GU_CALL.lines[0]);
    expect(host.visibleText).not.toContain('来电：顾先生');
    host.button('挂断').click();
    expect(hang).toHaveBeenCalledTimes(1);
    expect(state.activeDialogueId).toBeNull();
    expect(host.visibleText).toContain('通话已结束');
    expect(host.children).toHaveLength(1);
  });

  it('allows declining at the ring and keeps Shen’s face-to-face choices off the handset', () => {
    const { host, container } = mount();
    const state = surface('shaft_awning', { activeDialogueId: 'ACT5_SHEN_RAIN_MEET' });
    const onHangUp = vi.fn(), onAnswer = vi.fn(), onChoice = vi.fn();
    const props = { mode: 'incoming_gu' as const, state, onHangUp, onAnswer, onChoice };
    renderFeaturePhonePanel(container, { ...props, ringing: true });
    host.button('挂断').click();
    expect(onHangUp).toHaveBeenCalledOnce();
    expect(onAnswer).not.toHaveBeenCalled();
    renderFeaturePhonePanel(container, { ...props, ringing: false });
    expect(host.visibleText).not.toContain(EXPANSION_DIALOGUES.ACT5_SHEN_RAIN_MEET.lines[0]);
    host.button('1').click();
    expect(onChoice).not.toHaveBeenCalled();
  });

  it('gives the no-service directions, an empty signal meter and a working close key', () => {
    const { host, container } = mount(), close = vi.fn();
    renderFeaturePhonePanel(container, { mode: 'signal_search', state: surface('fuel_shed'), onClose: close });
    expect(host.visibleText).toContain('无服务 —— 前往院落高处或修复值班亭线路');
    expect(host.find(n => n.attributes.get('aria-label') === '无移动信号')).toBeDefined();
    expect(host.button('#').disabled).toBe(true);
    host.button('收起').click();
    expect(close).toHaveBeenCalledOnce();
  });

  it('requires the recovered phone and ridge reception, accepts 110 on the pad and displays the dispatch reply', () => {
    const { host, container } = mount();
    let state = surface('ridge_signal');
    const dial = vi.fn((source: PolicePhone) => { state = callAct5Police(state, source); render(); });
    function render() {
      renderFeaturePhonePanel(container, { mode: 'dial_110', source: 'ridge_signal', state, onDial110: dial, onClose: vi.fn() });
    }
    render();
    expect(host.button('拨打 110 报警').disabled).toBe(true);
    state = surface('yard_puddle', { evidence: ['ITEM-PLAYER-PHONE'] });
    render();
    host.button('拨打 110 报警').click();
    expect(dial).not.toHaveBeenCalled();
    state = { ...state, playerPos: W.ridge_signal.position };
    render();
    expect(host.button('拨打 110 报警').disabled).toBe(false);
    for (const d of '119') host.button(d).click();
    expect(host.find(n => n.tag === 'output')!.textContent).toBe('119');
    expect(host.button('拨打 110 报警').disabled).toBe(true);
    host.button('#').click();
    expect(dial).not.toHaveBeenCalled();
    host.button('*').click();
    for (const d of '110') host.button(d).click();
    host.button('#').click();
    expect(dial.mock.calls).toEqual([['ridge_signal']]);
    expect(state.policeCall).toBe('ridge_signal');
    expect(host.visibleText).toContain('110 · 已接通');
    expect(host.visibleText).toContain('接警员：七号站山口');
    host.button('#').click();
    expect(dial).toHaveBeenCalledOnce();
  });

  it('keeps 110 off a broken or occupied landline, then dials directly and restores the wired dispatch transcript', () => {
    const { host, container } = mount();
    let state = surface('gate_phone');
    const dial = vi.fn((source: PolicePhone) => { state = callAct5Police(state, source); render(); });
    function render() {
      renderFeaturePhonePanel(container, { mode: 'dial_110', source: 'gate_phone', state, onDial110: dial, onClose: vi.fn() });
    }
    render();
    expect(host.button('拨打 110 报警').disabled).toBe(true);
    state = { ...reconnectGateLine({ ...state, playerPos: W.gate_junction.position }), playerPos: W.gate_phone.position };
    render();
    expect(host.button('拨打 110 报警').disabled).toBe(true);
    state = answerGatePhone(state);
    render();
    expect(host.visibleText).toContain('线路占用');
    host.button('拨打 110 报警').click();
    expect(dial).not.toHaveBeenCalled();
    state = resolveGuPhoneChoice(state, 'hang_up');
    render();
    expect(host.button('拨打 110 报警').disabled).toBe(false);
    host.button('拨打 110 报警').click();
    expect(dial.mock.calls).toEqual([['gate_phone']]);
    expect(state.policeCall).toBe('gate_phone');
    render();
    expect(host.visibleText).toContain('110 · 已接通');
    expect(host.visibleText).toContain('把摇柄搁下');
    expect(host.visibleText).not.toContain('拨打 110 报警');
  });
});

describe('the guardhouse third compartment', () => {
  it('offers the brass key alongside the keypad and calls the engine with no code', () => {
    const { host, container } = mount(), close = vi.fn();
    let state = surface('gate_cabinet', { evidence: ['ITEM-GATE-KEY'] });
    const unlock = vi.fn((code?: string) => { state = unlockGateCabinet(state, code); return state.gateCabinetUnlocked; });
    renderGateCabinetPanel(container, { state, onUnlock: unlock, onClose: close });
    expect(host.visibleText).toContain('山口铁柜 · 第三格');
    expect(host.button('开锁').disabled).toBe(true);
    host.button('使用三号柜黄铜钥匙开锁').click();
    expect(unlock.mock.calls).toEqual([[]]);
    expect(state.evidence).toContain('DOC-GU-STUB');
    expect(host.visibleText).toContain('第三格已打开');
    expect(host.find(n=>n.className.includes('is-third'))?.textContent).toBe('叁已开');
    expect(host.visibleText).not.toContain('使用三号柜黄铜钥匙开锁');
    host.button('合上').click();
    expect(close).toHaveBeenCalledOnce();
  });

  it('keeps both dates and their owners outside the lock, clears partial and wrong codes, and submits all four digits', () => {
    const { host, container } = mount();
    let state = surface('gate_cabinet');
    const unlock = vi.fn((code?: string) => { state = unlockGateCabinet(state, code); return state.gateCabinetUnlocked; });
    renderGateCabinetPanel(container, { state, onUnlock: unlock, onClose: vi.fn() });
    expect(host.visibleText).not.toContain('使用三号柜黄铜钥匙开锁');
    expect(host.visibleText).toContain('九月十一日 / 十月十九日');
    for (const line of GATE_CABINET_CARD) expect(host.visibleText).toContain(line);
    const display = host.find(n => n.tag === 'output')!;
    const enter = (digits: string) => { for (const d of digits) host.button(d).click(); };
    enter('01');
    expect(display.textContent).toBe('01··');
    host.button('开锁').click();
    expect(unlock).not.toHaveBeenCalled();
    host.button('清除').click();
    expect(display.textContent).toBe('····');
    enter('09110');
    expect(display.textContent).toBe('0911');
    host.button('开锁').click();
    expect(display.textContent).toBe('····');
    expect(host.visibleText).toContain('拨轮没咬合');
    expect(host.button('开锁').disabled).toBe(true);
    enter('0919');
    expect(display.textContent).toBe(GATE_CABINET_CODE);
    host.button('开锁').click();
    expect(unlock.mock.calls).toEqual([['0911'], ['0919']]);
    expect(state.gateCabinetUnlocked).toBe(true);
    expect(host.visibleText).toContain('第三格已打开');
    renderGateCabinetPanel(container, { state, onUnlock: unlock, onClose: vi.fn() });
    expect(host.children).toHaveLength(1);
    expect(host.visibleText).not.toContain('清除');
  });

  it('turns four independent mechanical wheels in either direction and shares their digits with both keypads', () => {
    const { host, container } = mount(), state = surface('gate_cabinet');
    const unlock = vi.fn((code?:string)=>unlockGateCabinet(state,code).gateCabinetUnlocked);
    function render(open=false) {
      renderGateCabinetPanel(container,{state:{...state,gateCabinetUnlocked:open},onUnlock:unlock,onClose:vi.fn()});
    }
    render();
    const face=host.find(n=>n.attributes.get('role')==='dialog')!, display=host.find(n=>n.tag==='output')!;
    const slots=host.find(n=>n.className==='exp-compartments')!.children;
    expect(slots.map(n=>n.textContent)).toEqual(['壹已锁','贰已锁','叁已锁']);
    const shackles = (tabs: TestElement[]) => tabs.map(tab => {
      const icon = tab.find(n=>n.tag==='svg' && n.attributes.get('class')==='exp-lock-icon')!;
      expect(icon.children[1].attributes.get('d')).toBe('M3 9h12v7H3z');
      return icon.children[0].attributes.get('d');
    });
    const closed='M5 10V6a4 4 0 0 1 8 0v4', open='M5 10V6a4 4 0 0 1 8 0';
    expect(shackles(slots)).toEqual([closed,closed,closed]);
    const wheel = (i:number) => {
      const w=display.children[i];
      return [w.attributes.get('data-prev'),w.textContent,w.attributes.get('data-next')];
    };
    for (let i=0;i<4;i++) expect(wheel(i)).toEqual(['','·','']);
    expect(display.children.every(w => w.className === 'is-undialed')).toBe(true);
    const turn=(i:number,up:boolean)=>host.find(n=>n.attributes.get('aria-label')==='第'+i+'轮向'+(up?'上':'下')+'拨')!.click();
    const press=(key:string)=>face.dispatchEvent(Object.assign(new Event('keydown',{cancelable:true}),{key}));
    turn(4,false); expect(display.textContent).toBe('···9');
    turn(4,true); expect(display.textContent).toBe('···0');
    expect(wheel(3)).toEqual(['9','0','1']);
    expect(display.children[3].className).not.toBe('is-undialed');
    turn(4,false); turn(2,false); expect(display.textContent).toBe('·9·9');
    host.button('0').click(); press('2'); expect(display.textContent).toBe('0929');
    turn(3,false); expect(display.textContent).toBe('0919'); expect(host.button('开锁').disabled).toBe(false);
    press('Backspace'); expect(display.textContent).toBe('091·'); expect(host.button('开锁').disabled).toBe(true);
    expect(wheel(3)).toEqual(['','·','']);
    expect(display.children[3].className).toBe('is-undialed');
    turn(4,false); press('Enter');
    expect(unlock.mock.calls).toEqual([['0919']]); expect(slots[2].className).toContain('is-open');
    expect(shackles(slots)).toEqual([closed,closed,open]);
    render(true);
    const restored=host.find(n=>n.className==='exp-compartments')!.children;
    expect(restored.map(n=>n.textContent)).toEqual(['壹已锁','贰已锁','叁已开']);
    expect(shackles(restored)).toEqual([closed,closed,open]);
  });
});

describe('the expansion HUD strip', () => {
  it('shows only an active loft raid, rounds seconds up and removes the bolt hint on the eight-second delay', () => {
    const { host, container } = mount(), hud = createExpansionHudController(container);
    const strip = host.children[0];
    let loft = createInitialLoftState();
    expect(strip.hidden).toBe(true);
    hud.update({ roomId: 'LOFT-08', loft: { ...loft, playerInLoft: true } });
    expect(strip.hidden).toBe(true);
    loft = { ...loft, playerInLoft: true, loftEscapeUrgencySec: 10.25 };
    hud.update({ roomId: 'COR-02', loft });
    expect(strip.hidden).toBe(true);
    hud.update({ roomId: 'LOFT-08', loft });
    expect(strip.visibleText).toContain('陈默即将返回北阁梯口 · 11 秒');
    expect(strip.visibleText).toContain('[F/E] 落门栓拖延 8 秒');
    expect(strip.className).not.toContain('is-danger');
    loft = stepLoftUrgency(loft, 10.25 - LOFT_TIMING.warningSec);
    hud.update({ roomId: 'LOFT-08', loft });
    expect(strip.className).toContain('is-danger');
    expect(strip.find(n => n.tag === 'meter')!.value).toBe(7);
    loft = dropLoftBolt(loft);
    hud.update({ roomId: 'LOFT-08', loft });
    expect(strip.visibleText).toContain('15 秒');
    expect(strip.visibleText).not.toContain('落门栓');
    expect(strip.className).not.toContain('is-danger');
    hud.update({ roomId: 'LOFT-08', loft: stepLoftUrgency(loft, 15) });
    expect(strip.hidden).toBe(true);
  });

  it('switches between rain cover, a headlight sweep and ridge or guardhouse signal conditions', () => {
    const { host, container } = mount(), hud = createExpansionHudController(container);
    const strip = host.children[0], act5 = surface('fuel_drums', { evidence: ['ITEM-PLAYER-PHONE'] });
    hud.update({ roomId: 'SUR-08', act5: createInitialAct5State() });
    expect(strip.hidden).toBe(true);
    hud.update({ roomId: 'SUR-08', act5 });
    expect(strip.visibleText).toContain('暴雨掩护中 · 泥地脚步已压低');
    expect(strip.visibleText).toContain('信号微弱 · 需前往山口值班亭');
    hud.update({ roomId: 'SUR-08', act5, inHeadlights: true });
    expect(strip.visibleText).toBe('车灯扫过 —— 伏低隐蔽！');
    expect(strip.className).toContain('is-danger');
    hud.update({ roomId: 'SUR-08', act5: { ...act5, vanPatrol: { ...act5.vanPatrol, detection: ACT5_PATROL.warnAt } } });
    expect(strip.visibleText).toContain('车灯扫过');
    hud.update({ roomId: 'SUR-08', act5: { ...act5, playerPos: W.ridge_signal.position } });
    expect(strip.visibleText).not.toContain('信号微弱');
    expect(strip.className).not.toContain('is-danger');
    const shack = { ...act5, playerPos: W.gate_phone.position };
    hud.update({ roomId: 'GATE-09', act5: shack, inHeadlights:true });
    expect(strip.visibleText).toContain('铁皮屋顶'); expect(strip.visibleText).not.toContain('泥地脚步');
    expect(strip.className).not.toContain('is-danger');
    expect(strip.visibleText).toContain('检查亭外接线盒');
    hud.update({ roomId: 'GATE-09', act5: { ...shack, gateLineConnected: true } });
    expect(strip.visibleText).toContain('使用亭内电话');
    hud.update({ roomId: 'GATE-09', act5: { ...shack, policeCall: 'gate_phone' } });
    expect(strip.visibleText).not.toContain('信号微弱');
    hud.update({ roomId:'GATE-09', act5:{...shack,vanPatrol:{...shack.vanPatrol,detection:ACT5_PATROL.warnAt}} });
    expect(strip.visibleText).toBe('巡逻手电逼近 · 避开窗沿'); expect(strip.className).toContain('is-danger');
    hud.update({roomId:'SUR-08',act5});
    expect(strip.visibleText).toContain('暴雨掩护中'); expect(strip.visibleText).not.toContain('铁皮屋顶');
    hud.update({ roomId: 'GATE-09', act5: { ...shack, ending: 'act5_dawn_witness' } });
    expect(strip.hidden).toBe(true);
  });

  it('clears without touching other HUD nodes and cannot remount itself after disposal', () => {
    const { host, container } = mount();
    const sibling = new TestElement('span');
    sibling.textContent = 'CAM-04';
    host.append(sibling);
    const hud = createExpansionHudController(container), strip = host.children[1];
    const active = { roomId: 'SUR-08' as const, act5: surface('shaft_awning') };
    hud.update(active);
    hud.clear();
    expect(strip.hidden).toBe(true);
    expect(host.visibleText).toBe('CAM-04');
    hud.update(active);
    expect(host.children[1]).toBe(strip);
    expect(strip.hidden).toBe(false);
    hud.update({ ...active, roomId: 'CR-01' });
    expect(strip.hidden).toBe(true);
    hud.dispose();
    hud.clear();
    hud.update(active);
    hud.dispose();
    expect(host.children).toEqual([sibling]);
  });
});
