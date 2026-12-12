using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using Sub07.Domain;
using UnityEngine;

namespace Sub07.Runtime
{
    internal enum StationCue { Hum, Rain, Wind, Switch, Paper, Click, Metal, Trip, Ladder, Ping, Ring, Tape,
        Step, Boot, Splash, Gasp, Breath, Pipe, Error, Grind, Thud, Pulse, Siren, Starter, Vent, Piston, PowerOff, Slam }

    // All foley is synthesized locally. The noise and room loops share no random
    // state with the investigation. A small fixed pool avoids one source per footstep.
    internal sealed class StationAudio : MonoBehaviour
    {
        const int Hz = 24000;
        const double Tau = 2 * Math.PI;
        readonly Dictionary<StationCue,AudioClip> clips = new Dictionary<StationCue,AudioClip>();
        readonly List<AudioSource> sources = new List<AudioSource>();
        AudioSource background, motor, footsteps, near, far, breath, pulse, shaft;
        AudioLowPassFilter wall;
        StationWorld world;
        FirstPersonPlayer actor;
        float lastStep, beat, drip;
        bool frozen;

        public void Begin(FirstPersonPlayer player, StationWorld location)
        {
            using var elapsedTrace = new StationTrace("sound-setup");
            actor = player;
            world = location;
            var bank = new GameObject("七号站声场").transform;
            bank.SetParent(transform,false);
            AudioSource Channel(string name, float spatial=0)
            {
                var source = new GameObject(name,typeof(AudioSource)).GetComponent<AudioSource>();
                source.transform.SetParent(bank,false);
                source.spatialBlend = spatial;
                source.playOnAwake = false;
                source.minDistance = 1.8f;
                source.maxDistance = 19;
                source.rolloffMode = AudioRolloffMode.Linear;
                source.dopplerLevel = 0;
                sources.Add(source);
                return source;
            }
            near = Channel("随身物件");
            far = Channel("管道与响动", .92f);
            footsteps = Channel("胶靴与碎石");
            background = Channel("风井与雨幕");
            motor = Channel("低频机组", .46f);
            motor.transform.position = new Vector3(8.3f,.7f,-5.9f);
            breath = Channel("呼吸");
            pulse = Channel("心跳");
            shaft = Channel("巡逻者",1);
            wall = shaft.gameObject.AddComponent<AudioLowPassFilter>();
            wall.cutoffFrequency = 7200;
            Loop(background,world.Outside ? StationCue.Rain : StationCue.Wind,.32f);
            Loop(motor,StationCue.Hum,.25f);
            Loop(breath,StationCue.Breath,.025f);
            Loop(pulse,StationCue.Pulse,0);
        }

        void Loop(AudioSource channel,StationCue cue,float volume)
        {
            var clip = Clip(cue);
            channel.volume = volume;
            if (channel.clip == clip) return;
            channel.clip = clip;
            channel.loop = true;
            channel.Play();
        }

        public void Freeze(bool value)
        {
            if (value == frozen) return;
            frozen = value;
            foreach (var channel in sources)
                if (frozen) channel.Pause(); else channel.UnPause();
        }

        public void Play(StationCue cue) => near.PlayOneShot(Clip(cue),.57f);

        void Across(StationCue cue,Vector3 position, float gain)
        {
            far.transform.position = position;
            far.PlayOneShot(Clip(cue),gain);
        }

        public void Drive(OpeningState story,NightEvent events,Observation motion,float dt,bool wheel)
        {
            bool surface = story.OnSurface;
            Loop(background,surface ? StationCue.Rain : StationCue.Wind,
                surface ? motion.room=="GATE-09" ? .21f : .57f : story.Blackout ? .41f : .27f);
            motor.volume = surface || story.Blackout ? 0 : .31f;
            float effort = motion.sprint ? .29f : motion.moving ? .12f : .045f;
            breath.volume = story.search.holding ? 0 : story.Hidden ? .27f : effort;
            float stress = (float)(surface ? story.yard.suspicion : story.search.detected);
            pulse.volume = Mathf.Clamp01(stress*.009f + (story.Blackout ? .17f : 0) + (story.search.injuries>0 ? .11f : 0));
            pulse.pitch = .92f + stress*.004f;
            var source = world.Pursuer;
            shaft.transform.position = source;
            wall.cutoffFrequency = motion.blocked ? 720 : 6400;
            shaft.volume = motion.blocked ? .34f : .79f;
            if ((events & NightEvent.Footsteps) != 0 || (surface && (beat-=dt) <= 0))
            {
                beat = .69f;
                shaft.PlayOneShot(Clip(StationCue.Boot),.89f);
            }
            if (actor.DistanceWalked - lastStep > (motion.crouching ? .56f : motion.sprint ? .97f : .77f))
            {
                lastStep = actor.DistanceWalked;
                bool water = surface ? OpeningStory.DistanceTo(motion,"yard_puddle")<1.8 : motion.room=="COR-02" && Mathf.Abs(actor.Feet.x-10)<1.7f;
                footsteps.pitch = 1 + .055f*Mathf.Sin(lastStep*53);
                footsteps.PlayOneShot(Clip(water ? StationCue.Splash : StationCue.Step),motion.crouching ? .12f : motion.sprint ? .67f : .4f);
            }
            if ((events & NightEvent.Overload) != 0) Play(StationCue.Trip);
            if ((events & NightEvent.Gasp) != 0) Play(StationCue.Gasp);
            if ((events & (NightEvent.Hurt|NightEvent.Caught|NightEvent.End)) != 0) Play(StationCue.Thud);
            if ((events & NightEvent.Restored) != 0) Play(StationCue.Switch);
            if ((events & (NightEvent.Pipes|NightEvent.Knock|NightEvent.Warning))!=0)
                Across(StationCue.Pipe,(events & NightEvent.Pipes)!=0?new Vector3(14,1,4):source,.93f);
            drip -= dt;
            if (wheel && drip > .25f) drip = 0;
            if (drip <= 0)
            {
                if (wheel) Play(StationCue.Grind);
                else if (!surface) Across(StationCue.Ping,new Vector3(10.2f,.05f,.25f),.15f);
                drip = wheel ? .25f : 3.83f;
            }
        }

        public void Movie(StationMotion.Frame f)
        {
            Loop(background,world.Outside ? StationCue.Rain : StationCue.Wind,world.Outside ? .61f*f.rain : .17f);
            motor.volume = world.Outside ? 0 : .15f;
            breath.volume = .12f + f.hypoxia*.66f;
            pulse.volume = f.alarm*.27f;
            shaft.volume = 0;
        }

        public void Cue(string id)
        {
            switch (id)
            {
                case "siren_rise": Play(StationCue.Siren); break;
                case "phone_110_connect": Play(StationCue.Ping); break;
                case "bodycam_off": case "stop": Play(StationCue.PowerOff); break;
                case "van_door_slam": case "slam": Play(StationCue.Slam); break;
                case "engine_rev": Play(StationCue.Starter); break;
                case "van_headlights_kill": Play(StationCue.Switch); break;
                case "shen_vanish": case "boot": Play(StationCue.Boot); break;
                case "hydraulics": Play(StationCue.Piston); break;
                case "duct": Across(StationCue.Pipe,new Vector3(16,1,5),1); break;
                case "loft": Across(StationCue.Metal,new Vector3(14,4,-1),1); break;
                case "step": Play(StationCue.Step); break;
                case "hiss": Play(StationCue.Vent); break;
                case "heart": Play(StationCue.Pulse); break;
                case "phone": Play(StationCue.Ring); break;
                case "drop": Play(StationCue.Thud); break;
                default: throw new ArgumentException("Missing sound mark: "+id);
            }
        }

        public void Cut()
        {
            near.Stop();
            far.Stop();
            background.volume = .15f;
            breath.volume = pulse.volume = motor.volume = 0;
        }

        // Sample synthesis uses System.Math only. It can run while the title
        // scene streams in, and the next shift can reuse the same waveforms.
        // AudioClip creation and destruction always stay on the main thread.
        static readonly Lazy<float[]>[] Samples = SampleBank();

        static Lazy<float[]>[] SampleBank()
        {
            var cues=(StationCue[])Enum.GetValues(typeof(StationCue));
            var samples=new Lazy<float[]>[cues.Length];
            foreach (var cue in cues) samples[(int)cue]=new Lazy<float[]>(()=>Synthesize(cue));
            return samples;
        }

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.BeforeSceneLoad)]
        static void Prime()
        {
            _ = Task.Run(() =>
            {
                foreach(var cue in new []{StationCue.Wind,StationCue.Hum,StationCue.Breath,StationCue.Pulse,StationCue.Step,StationCue.Paper})
                    _ = Samples[(int)cue].Value;
                foreach(var data in Samples) _ = data.Value;
            });
        }

        AudioClip Clip(StationCue kind)
        {
            if (clips.TryGetValue(kind,out var existing)) return existing;
            var data=Samples[(int)kind].Value;
            var clip = AudioClip.Create("SUB-07 / " + kind,data.Length,1,Hz,false);
            clip.SetData(data,0);
            clips.Add(kind,clip);
            return clip;
        }

        static float[] Synthesize(StationCue kind)
        {
            double duration = kind switch
            {
                StationCue.Siren => 5.5, StationCue.Starter => 1.5, StationCue.Vent => 4.8, StationCue.Piston => 1.68,
                StationCue.Slam => .89, StationCue.PowerOff => .36,
                StationCue.Rain or StationCue.Wind => 5, StationCue.Hum => 2, StationCue.Breath => 3.4,
                StationCue.Pulse => .88, StationCue.Pipe or StationCue.Trip => 1.1, StationCue.Gasp => .6,
                StationCue.Ring => 2.4, StationCue.Paper => .36, StationCue.Click => .08, StationCue.Switch => .15,
                _ => .48
            };
            var data = new float[(int)(duration * Hz)];
            var random = new System.Random(71001 + (int)kind);
            bool metal = kind is StationCue.Piston or StationCue.Slam or StationCue.Metal or StationCue.Trip or
                StationCue.Ladder or StationCue.Boot or StationCue.Pipe;
            double low=0, mid=0, narrow=0;
            for (int i=0;i<data.Length;i++)
            {
                double t=(double)i/Hz, f=t/duration, white=random.NextDouble()*2-1;
                low += (white-low)*.026;
                mid += (white-mid)*.28;
                narrow += (low-narrow)*.010;
                double hi=white-mid, hiss=mid-low, a = t*Tau;
                double tap = Math.Exp(-22*t), hit = Math.Exp(-8*t);
                double tone = metal ? Math.Sin(a*512)+.36*Math.Sin(a*879)+.25*Math.Sin(a*1321) : 0;
                double y=kind switch
                {
                    StationCue.Siren => (.16*Math.Sin(a*654+258*Math.Sin(a*.62))+.08*Math.Sin(a*658+244*Math.Sin(a*.62))) *
                        Math.Min(1,f*3)*Math.Min(1,(1-f)*6),
                    StationCue.Starter => (.14*Math.Sin(a*(38+42*t))+.13*Math.Sin(a*(76+84*t))+.9*low+.24*narrow)*Math.Sin(f*Math.PI),
                    StationCue.Vent => (.23*hiss+.11*hi+.65*low)*Math.Min(1,t*6)*Math.Min(1,4-4*f),
                    StationCue.Piston => (.55*low+.16*hiss+.16*Math.Sin(a*(91+12*f)+.43*Math.Cos(a*13)))*Math.Sin(f*Math.PI)+tone*.11*hit,
                    StationCue.Slam => (low*1.9 + .6*Math.Sin(a*67)+.28*hiss+.31*Math.Sin(a*195))*hit+.16*tone*Math.Exp(-5*t),
                    StationCue.PowerOff => .16*Math.Sin(a*(1014-1175*t))*hit+.26*hi*tap,
                    StationCue.Hum => .15*Math.Sin(a*50)+.061*Math.Sin(a*100)+.018*Math.Sin(a*150)+.12*narrow,
                    StationCue.Wind => narrow*(.65+.18*Math.Sin(a*.4))+.12*low+.008*Math.Sin(a*174),
                    StationCue.Rain => .17*hiss+.049*hi+.34*low+(white>.996?.13:0),
                    StationCue.Click => (hi*.28+.4*Math.Sin(a*910))*Math.Exp(-63*t),
                    StationCue.Switch => (hiss+.56*Math.Sin(a*246))*(Math.Exp(-65*t)+.56*Math.Exp(-65*Math.Abs(t-.062))),
                    StationCue.Paper => (.25*hiss+.12*hi)*Math.Sin(Math.PI*f)*(.65+.35*Math.Sin(a*19)),
                    StationCue.Metal => .37*tone*hit+2*low*tap+.4*hiss*tap,
                    StationCue.Trip => (2*low+.62*Math.Sin(a*(90-25*t))+.22*hiss)*Math.Exp(-5*t)+.15*tone*tap,
                    StationCue.Ladder => (.28*tone+.8*low)*Math.Exp(-16*(t%.18)),
                    StationCue.Ping => .22*(Math.Sin(a*(1500-240*t))+.61*Math.Sin(a*2840))*Math.Exp(-13*t),
                    StationCue.Ring => t%1.2 < .56 ? .19*(Math.Sin(a*440)+Math.Sin(a*480))*(.76+.24*Math.Sin(a*18)) : 0,
                    StationCue.Tape => .23*hiss+.14*Math.Sin(a*310)*hit,
                    StationCue.Step => (.75*Math.Sin(a*(112-80*t))+low*2.8+hiss*.24)*Math.Exp(-15*t),
                    StationCue.Boot => (.66*Math.Sin(a*(76-32*t))+low*2+.17*hiss)*Math.Exp(-11*t)+.3*tone*tap,
                    StationCue.Splash => (hiss*.81+hi*.14+low*2.5)*hit,
                    StationCue.Breath => (.31*hiss+.81*low)*Math.Pow(Math.Abs(Math.Sin(Tau*f)),3),
                    StationCue.Gasp => (.77*hiss+.9*low)*Math.Sin(Math.PI*Math.Sqrt(f)),
                    StationCue.Pulse => .39*Math.Sin(a*68)*(Math.Exp(-35*t)+.64*Math.Exp(-33*Math.Abs(t-.178))),
                    StationCue.Pipe => (.43*tone+.33*Math.Sin(a*191))*Math.Exp(-6*t),
                    StationCue.Grind => (.44*hiss+.21*Math.Sin(a*144)+.9*low)*hit,
                    StationCue.Error => .22*(Math.Sin(a*148)+Math.Sin(a*157))*hit,
                    _ => (.66*Math.Sin(a*(79-65*t))+low*2.4)*hit
                };
                double edge = Math.Min(1,Math.Min(i,data.Length-1-i)/68d);
                data[i] = (float)(Math.Max(-.94,Math.Min(.94,y))*edge);
            }
            return data;
        }

        void OnDestroy()
        {
            foreach (var clip in clips.Values) Destroy(clip);
            clips.Clear();
        }
    }
}
