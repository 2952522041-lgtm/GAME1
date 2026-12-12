// Convert authored camera, actor and light tracks at build time. Keys stay in
// seconds, so the Player can interpolate the lens at its actual rendering rate.
import { readFile, writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const file = new URL('../Unity/StationSub07/Assets/Sub07/Content/Resources/Station/Motion.bytes', import.meta.url);
const server = await createServer({ root, configFile:false, appType:'custom',
  server:{ middlewareMode:true, hmr:false, watch:null }, optimizeDeps:{ noDiscovery:true } });
try {
  const bunker = await server.ssrLoadModule('/src/graphics/endingChoreography.ts');
  const yard = await server.ssrLoadModule('/src/graphics/act5Choreography.ts');
  const clips = [];
  const fps = 30;
  const deg = 180 / Math.PI;
  const point = ({x, y=0, z}) => ({x, y, z:-z});
  const actor = pose => pose ? {
    feet:point(pose), yaw:-pose.yaw*deg, stride:pose.stride, opacity:pose.opacity ?? 1,
    crouch:pose.crouch, reach:pose.reach,
  } : undefined;
  const smooth = (x,a,b) => {
    const t = Math.max(0, Math.min(1, (x-a)/(b-a)));
    return t*t*(3-2*t);
  };
  // Original stair run from worldBuilder.setEndingFrame. An actor from the
  // outdoor set continues the motion after the old bunker scene is unloaded.
  function runner(run) {
    const x = 22.11 + 7.89*run, stride = Math.sin(run*34);
    return {x, y:bunker.stairHeight(x)+.035*Math.abs(stride),
      z:-.92+.56*smooth(run,0,.26)-2.94*smooth(run,.5,1),
      yaw:Math.PI/2+.64*smooth(run,.45,.90), stride,
      opacity:smooth(run,0,.045)*(1-smooth(run,.78,1))};
  }
  function track(id, seconds, sample, crossed) {
    const frames = [], marks = [];
    for (let i=0; i<=Math.round(seconds*fps); i++) {
      const f=sample(i/fps);
      const c=f.camera;
      frames.push({
        eye:point(c), angles:{x:-c.pitch*deg,y:-c.yaw*deg,z:c.roll*deg}, fov:f.fov ?? 68,
        subject:actor(f.driver ?? f.chen), shen:actor(f.shenRun == null ? f.shen : runner(f.shenRun)),
        door:f.door, shutter:f.shutter, alarm:f.alarm,
        beacons:f.patrolPosition ? point(f.patrolPosition) : undefined,
        aim:f.patrolAim ? point(f.patrolAim) : undefined,
        red:f.patrolRed, blue:f.patrolBlue, beam:f.patrolHeadlights,
        van:f.vanHeadlights, vanYaw:f.vanHeadlightYaw == null ? undefined : 180-f.vanHeadlightYaw*deg,
        slide:f.vanDoor, exposure:f.exposure, mist:f.mist, rain:f.rain, bloom:f.bloom,
        hypoxia:f.hypoxia, tear:f.tear, wiper:f.wiper, cut:f.cut, powerDown:f.powerDown, blur:f.blur,
      });
    }
    // The authored sound marks have centisecond precision and are half open.
    // Going through the source selectors also catches changes on long frames.
    if (crossed) {
      for(let i=0;i<=Math.ceil(seconds*100);i++)
        for(const name of crossed(id,(i-1)/100,i/100)) marks.push({time:i/100,name});
      if (marks.map(m=>m.name).join() !== crossed(id,-1,seconds).join())
        throw new Error('Cue loss in '+id);
    }
    clips.push({id,seconds,frames,marks});
  }
  for (const [id,seconds] of Object.entries(bunker.ENDING_SECONDS)) {
    const entry = {x:19.51,y:1.65,z:0,yaw:-Math.PI/2,pitch:.18,roll:0};
    if (id==='bad_freed_killer') Object.assign(entry,{x:17.60,pitch:0});
    // Local to the actual point of capture. The runtime picks an unobstructed
    // direction and transforms both the performer and the lens together.
    if (id==='bad_killed_underground') Object.assign(entry,{x:0,yaw:0,pitch:0});
    track(id,seconds,t=>bunker.sampleEnding(id,t/seconds,entry),bunker.crossedEndingCues);
  }
  // The parked van has a *side* loading well. The source track approaches along
  // its long axis. Rotate the take around the vehicle, preserving the timing of
  // the grab, lean, door slide, wiper and cut. Stay clear of the front seat.
  const {EXPANSION_WAYPOINTS} = await server.ssrLoadModule('/src/data/expansionData.ts');
  const [vanX,,vanZ]=EXPANSION_WAYPOINTS.driver_van.position;
  function sideDoor(frame,t) {
    const angle=Math.PI/3, sine=Math.sin(angle), cosine=Math.cos(angle);
    for(const actor of [frame.camera,frame.driver]) {
      if (!actor) continue;
      const x=actor.x-vanX, z=actor.z-vanZ;
      actor.x=vanX+x*cosine+z*sine;
      actor.z=vanZ-x*sine+z*cosine;
      actor.yaw+=angle;
    }
    const pull=smooth(t,2.14,3.17);
    frame.camera.x-=.74*(1-pull);
    frame.camera.pitch+=.16+.09*pull;
    frame.vanHeadlightYaw+=angle;
    return frame;
  }
  for (const [id,seconds] of Object.entries(yard.ACT5_ENDING_DURATIONS)) {
    track(id,seconds,t=>{
      const frame=yard.sampleAct5Ending(id,t);
      return id==='act5_hushed_disappearance' ? sideDoor(frame,t) : frame;
    },yard.crossedAct5Cues);
  }
  for (const dir of ['up','down']) track(dir,yard.LOFT_CLIMB_SECONDS,
    t=>({camera:yard.sampleLoftClimb(dir,t/yard.LOFT_CLIMB_SECONDS)}));
  const json = JSON.stringify({fps,skip:bunker.SKIP_AFTER_SECONDS,clips}, (key,val)=>{
    if (typeof val!=='number') return val;
    if (!Number.isFinite(val)) throw new Error('Invalid '+key+' in motion data');
    return Math.round(val*100000)/100000;
  });
  const data = gzipSync(json,{level:9});
  if (process.argv.includes('--check')) {
    if (!data.equals(await readFile(file))) throw new Error('Desktop camera tracks are stale');
  } else await writeFile(file,data);
  console.log('Station motion:',clips.length,'tracks,',clips.reduce((n,c)=>n+c.marks.length,0),'sound cues,',data.length,'bytes');
} finally {
  await server.close();
}
