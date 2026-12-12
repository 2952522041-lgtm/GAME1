// Recompute statistics from captured frames without launching an editor or a player.
// A quick run is useful for adapter selection. It cannot satisfy the release gate.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const args = process.argv.slice(2);
const quick = args.includes('--quick');
const full = args.includes('--full');
assert(!quick || !full,'Choose either --quick or --full');
assert(args.every(s=>!s.startsWith('--') || ['--quick','--full'].includes(s) || s.startsWith('--csv=')), 'Unknown option');
const csv = args.find(s=>s.startsWith('--csv='))?.slice(6);
const folders = args.filter(s=>!s.startsWith('--'));
assert(folders.length, 'Pass station-profile directories. Optional --quick and --csv=output.csv');
const required = new Set(['control-room-turn','corridor-return','monitor-evidence','blackout-search','loft-return','yard-ending']);
const rows = [], rounds = new Set(), groups = new Map();
let build, cap, api;

async function table(file) {
  // Powershell Export-Csv quotes all columns. The Player's frame files are numeric.
  const lines=(await readFile(file,'utf8')).trim().split(/\r?\n/);
  const split=line=>line.startsWith('"') ? line.slice(1,-1).split('","').map(s=>s.replaceAll('""','"')) : line.split(',');
  const keys=split(lines.shift());
  return lines.map(line=>{
    const fields=split(line);
    assert.equal(fields.length,keys.length,file);
    return Object.fromEntries(fields.map((s,i)=>[keys[i],s]));
  });
}

for (const folder of folders) {
  const summary=await table(path.join(folder,'summary.csv'));
  assert(summary.length, 'Empty summary in '+folder);
  const counters=new Map();
  for (const r of summary) {
    const group=[r.gpu,r.preset,r.segment].join(' / ');
    const key=group+' #'+r.round;
    assert(required.has(r.segment) && /^(720p-off|1080p-(off|on))$/.test(r.preset),key);
    assert(!rounds.has(key),'Duplicate measurement '+key);
    rounds.add(key);
    assert.match(r.build,/^[0-9a-f]{32}$/i);
    assert.equal(build??=r.build,r.build,'Different players');
    assert.equal(cap??=r.cap,r.cap,'Different frame caps');
    assert.equal(api??=r.api,r.api,'Different rendering APIs');
    assert(+r.duration_sec>=(quick?8:60) && +r.frames>0 && +r.actions>0,key);
    assert(r.gpu && r.api && +r.cap>0 && +r.peak_working_set_bytes>0,'Missing hardware or memory data '+key);
    const run=path.join(folder,r.preset+'-'+r.round);
    if (+r.gpu_3d_windows>0) {
      if (!counters.has(run)) counters.set(run,await table(path.join(run,'engine-utilization.csv')));
      const valid=counters.get(run).filter(x=>BigInt(x.start)>=BigInt(r.start_filetime) && BigInt(x.end)<=BigInt(r.end_filetime));
      assert.equal(valid.length,+r.gpu_3d_windows,key+' GPU intervals');
      const mean=valid.reduce((sum,x)=>sum+Number(x.busy),0)/valid.length;
      assert(Math.abs(mean-Number(r.gpu_3d_pct))<=.005001,key+' GPU utilization');
    }
    assert(+r.urp_draws>=+r.frames-3,'Missing URP draws for '+key);
    if (!quick && r.segment==='monitor-evidence') assert(+r.actions>=20,key);
    const raw=await table(path.join(folder,r.preset+'-'+r.round,r.segment+'.frames.csv'));
    assert.equal(raw.length,+r.frames,key);
    assert.equal(raw.at(-1).elapsed_sec,r.duration_sec,key);
    const times=raw.map(x=>+x.wall_ms).sort((a,b)=>a-b);
    assert(times.every(x=>Number.isFinite(x)&&x>=0),key);
    for(const [column,q] of [['p50_ms',.5],['p95_ms',.95],['p99_ms',.99],['max_ms',1]])
      assert.equal(times[Math.ceil(times.length*q)-1],+r[column],key+' '+column);
    // Three decimal places in the CSV. A value rounded to exactly 100 is ambiguous.
    assert(times.filter(t=>t>100).length<=+r.over_100ms && times.filter(t=>t>=100).length>=+r.over_100ms,key);
    for (const field of ['cpu','gpu']) {
      const ms=raw.filter(x=>x[field+'_ms']!=='').map(x=>Number(x[field+'_ms'])).sort((a,b)=>a-b);
      assert.equal(ms.length,+r[field+'_samples'],key+' '+field+' samples');
      if (ms.length) assert.equal(ms[Math.ceil(ms.length/2)-1],+r[field+'_p50_ms'],key+' '+field+' median');
      else assert.equal(r[field+'_p50_ms'],'',key+' missing '+field+' samples');
    }
    for (const field of ['batches','triangles','used_bytes'])
      assert.equal(raw.reduce((peak,x)=>Math.max(peak,Number(x[field])),0),+r['peak_'+field],key+' '+field);
    if (!groups.has(group)) groups.set(group,[]);
    groups.get(group).push(r);
    rows.push(r);
  }
}

const packs = new Set(rows.map(r=>[r.gpu,r.preset].join(' / ')));
const failures=[];
for (const label of packs) {
  const tests=[];
  for (const segment of required) {
    const set=groups.get(label+' / '+segment);
    assert(set && set.length>=(quick?1:3),'Missing rounds for '+label+' / '+segment);
    tests.push(set.map(row=>+row.round).sort((a,b)=>a-b));
    assert.deepEqual(tests.at(-1),tests[0],'Mismatched rounds '+label);
  }
}
if (full) {
  for (const preset of ['720p-off','1080p-off','1080p-on'])
    assert(rows.some(r=>r.preset===preset),'Missing preset '+preset);
  assert.equal(api,'Direct3D11');
}
const total=(set,field)=>set.reduce((n,r)=>n+Number(r[field]),0);
const max=(set,field)=>Math.max(...set.map(r=>+r[field]));
const report=[];
for (const [label,set] of groups) {
  const ceiling=set[0].preset.startsWith('720')?33.3:16.7;
  const p95=max(set,'p95_ms');
  if (!quick && p95>ceiling) failures.push(label);
  report.push({label,rounds:set.length,frames:total(set,'frames'),p50:max(set,'p50_ms'),p95,
    p99:max(set,'p99_ms'),max:max(set,'max_ms'),over100:total(set,'over_100ms'),
    peakMiB:Math.round(max(set,'peak_working_set_bytes')/104857.6)/10});
}
console.table(report);
console.log(quick?'Diagnostic only':'Release measurements',build,api,cap+' fps',
  rows.length+' segments',total(rows,'frames')+' frames',total(rows,'over_100ms')+' over 100ms');
if (csv) {
  const keys=Object.keys(rows[0]).filter(k=>!['start_filetime','end_filetime'].includes(k));
  const encode=v=>'"'+String(v??'').replaceAll('"','""')+'"';
  await writeFile(csv,[keys.join(','),...rows.map(r=>keys.map(k=>encode(r[k])).join(','))].join('\n')+'\n',{flag:'wx'});
}
if (failures.length) {
  console.error('Check P95:',failures);
  process.exitCode=1;
}
