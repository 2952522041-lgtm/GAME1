// A fixed landscape with the lamp and its reflection drawn into the same plate.
export function drawPass(canvas: HTMLCanvasElement) {
  canvas.width = 1600;
  canvas.height = 960;
  const c = canvas.getContext('2d')!;
  let seed = 11142004;
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  function box(x: number, y: number, w: number, h: number, ink: string | CanvasGradient) {
    c.fillStyle = ink;
    c.fillRect(x, y, w, h);
  }
  function shape(ink: string, ...coords: number[]) {
    c.fillStyle = ink;
    c.beginPath();
    for (let i = 0; i < coords.length; i += 2) c.lineTo(coords[i], coords[i + 1]);
    c.fill();
  }
  function glow(x: number, y: number, r: number, ink: string) {
    const shade = c.createRadialGradient(x, y, 0, x, y, r);
    shade.addColorStop(0, ink);
    shade.addColorStop(1, ink.slice(0, 7) + '00');
    box(x-r, y-r, r*2, r*2, shade);
  }
  const sky = c.createLinearGradient(0, 0, 0, 960);
  ['#1c333e', '#668686', '#a8b3a3', '#1b3036', '#071217'].forEach((ink, i) => sky.addColorStop(i / 4, ink));
  box(0, 0, 1600, 960, sky);
  glow(1150, 190, 400, '#cde5df54');
  for (let k = 0; k < 3; k++) {
    const ink = ['#49666a', '#304b51', '#19343a'][k];
    for (let x = 0; x < 1610; x += 4) {
      const y = 142 + 115 * k + 101 * Math.sin((x + 150 * k) / 152) + 7 * Math.sin(x / 35);
      box(x, y, 5, 620-y, ink);
      const h = rand() * (26 + k * 39);
      for (let i = 1; i <= 5; i++) {
        const w = h * .026 * i, top = y - h + h * .15 * i;
        shape(ink, x, top - h * .26, x-w, top + h * .3, x+w, top + h * .3);
      }
    }
    glow(1250, 460, 400, '#c0dedb55');
  }
  // Road, fence and overhead lines.
  box(0, 610, 1600, 350, '#16262c');
  for (let i = 0; i < 4000; i++) box(rand()*1600, 615 + rand()*345, rand()*49, rand()*3, rand() > .35 ? '#7da2a61c' : '#01080842');
  for (const x of [760, 949, 1500]) {
    box(x, 437, 8, 180, '#111d21');
    for (let y = 449; y < 600; y += 39) box(x, y, 212, 3, '#142429');
  }
  box(998, 118, 14, 515, '#0d1c21');
  for (const y of [146, 193]) {
    box(963, y, 85, 7, '#102023');
    for (const x of [973, 1032]) {
      box(x, y - 13, 8, 13, '#162226');
      c.beginPath();
      c.moveTo(-10, y - x / 3);
      c.quadraticCurveTo(370, y + x/6, x+4, y-11);
      c.quadraticCurveTo(1260, y+105, 1610, y-148);
      c.strokeStyle = '#152428';
      c.lineWidth = 2;
      c.stroke();
    }
  }
  // Corrugated siding and slatted windows.
  shape('#18292a', 1076, 352, 1224, 309, 1224, 623, 1076, 610);
  box(1224, 306, 222, 317, '#302f27');
  for (let x = 1078; x < 1444; x += 8) box(x, 361 - Math.min(48, (x - 1076)*.31), 4, 261 + Math.min(48, (x - 1076)*.31), '#070e1166');
  shape('#0a1619', 1043, 367, 1043, 343, 1226, 279, 1473, 294, 1473, 329, 1226, 314);
  shape('#4b5c56', 1043, 343, 1226, 279, 1473, 294, 1473, 298, 1226, 286);
  box(1242, 366, 76, 255, '#0b1515');
  for (const [x, w] of [[1095, 110], [1251, 58], [1332, 94]]) {
    box(x-6, 370, w+12, 124, '#101718');
    box(x, 376, w, 112, '#fabe67');
    for (let j = 0; j < 12; j++) box(x, 376+9*j, w, 5+rand()*4, '#493c2bd6');
    box(x+w*.5, 373, 6, 119, '#202321');
  }
  glow(1170, 429, 146, '#ff9f2e36');
  glow(1344, 428, 163, '#ffbb5f43');
  box(1236, 321, 112, 34, '#bdad82');
  c.font = 'bold 18px serif';
  c.fillStyle = '#352b24';
  c.fillText('山 口 值 班', 1244, 345);
  box(1012, 300, 77, 6, '#172126');
  shape('#1d2423', 1061, 319, 1074, 301, 1089, 301, 1103, 319);
  box(1067, 319, 29, 6, '#fff1ab');
  glow(1081, 322, 61, '#fff6b3d9');
  glow(1081, 322, 230, '#ffac425c');
  // Rain breaks up the two pools of reflected light.
  for (let i = 0; i < 670; i++) {
    const t = rand();
    const x = (rand() > .58 ? 1080 : 1340) + (rand() - .5) * (96 + t*255);
    box(x, 625+t*334, rand() * 50, rand() * 3, rand() > t ? '#f5b86740' : '#cc872328');
  }
  for (let i = 0; i < 2400; i++) {
    const x = rand()*1600, y = rand()*960;
    c.fillStyle = '#b6ced538';
    c.fillRect(x, y, 1, rand()*8);
  }
  const pixels = c.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const grain = (rand() - .5) * 29;
    for (let j = i; j < i+3; j++) pixels.data[j] += grain;
  }
  c.putImageData(pixels, 0, 0);
}

export function setupSound(toggle: HTMLButtonElement) {
  let audio: AudioContext | undefined;
  function tone(hz: number, time: number, duration: number) {
    if (!audio || audio.state !== 'running') return;
    const oscillator = audio.createOscillator(), gain = audio.createGain(), start = audio.currentTime + time;
    oscillator.frequency.value = hz;
    gain.gain.setValueAtTime(.04, start);
    gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(start);
    oscillator.stop(start + duration);
  }
  toggle.hidden = !window.AudioContext;
  toggle.onclick = async () => {
    if (!audio) {
      audio = new AudioContext();
      const noise = audio.createBuffer(1, audio.sampleRate * 3, audio.sampleRate);
      const samples = noise.getChannelData(0);
      let last = 0;
      for (let i = 0; i < samples.length; i++) samples[i] = last = .92*last + (Math.random()-.5)*.026;
      const rain = audio.createBufferSource();
      rain.buffer = noise;
      rain.loop = true;
      rain.connect(audio.destination);
      rain.start();
      await audio.resume();
    } else if (audio.state === 'running') await audio.suspend();
    else await audio.resume();
    const on = audio.state === 'running';
    toggle.setAttribute('aria-pressed', String(on));
    toggle.textContent = '雨声　' + (on ? '开' : '关');
  };
  return { tick: () => tone(420, 0, .065), ring: () => {
    for (const t of [0, .11, .22, .32]) { tone(878, t, .26); tone(1224, t, .22); }
  } };
}
