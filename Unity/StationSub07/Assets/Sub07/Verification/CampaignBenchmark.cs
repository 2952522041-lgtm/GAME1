using System;
using System.Collections;
using System.Globalization;
using System.IO;
using System.Linq;
using Sub07.Runtime;
using UnityEngine;
using UnityEngine.InputSystem;
#if DEVELOPMENT_BUILD
using Unity.Profiling;
using Unity.Profiling.LowLevel.Unsafe;
using System.Collections.Generic;
#endif

namespace Sub07.Verification
{
    public sealed partial class CampaignProbe
    {
        StationSampler sampling;
        bool realTime;
        bool Quick => args.Contains("-sub07-short-profile");

        RouteDisplay measuredDisplay;
        int drawCount;

        // Also track the longest rendered frame per action on complete playthroughs.
        // Keep diagnostic reads and PNG / film capture outside timed benchmarks.
        bool traceFrames;
        double previous, frameMax;
        int frameCount, frameStalls;

        void Update()
        {
            if (traceFrames)
            {
                double now = Time.realtimeSinceStartupAsDouble;
                if (previous > 0 && number > 0)
                {
                    double ms = (now-previous)*1000;
#if DEVELOPMENT_BUILD
                    if (StationTrace.Enabled) ReadMarkers(ms);
#endif
                    frameMax = Math.Max(frameMax,ms);
                    frameCount++;
                    if (ms > 100) frameStalls++;
                }
                previous=now;
            }
            if (sampling == null || !sampling.Active) return;
            sampling.Measure();
            if (!sampling.Active) drawCount=measuredDisplay.Draws;
        }

#if DEVELOPMENT_BUILD
        // Keep the developer Profiler and file formatting out of release builds.
        // Each row describes the last completed frame at the next Update.
        readonly List<ProfilerRecorder> markers=new List<ProfilerRecorder>();
        readonly List<long[]> timings=new List<long[]>();
        string markerNames;

        void StartMarkers()
        {
            var names=new HashSet<string>(new [] {
                "Main Thread","Render Thread","PlayerLoop","BehaviourUpdate","Update.ScriptRunBehaviourUpdate",
                "Physics.Simulate","Physics.Processing","Physics.SyncTransforms","Camera.Render",
                "Canvas.BuildBatch","Canvas.SendWillRenderCanvases","GC.Collect","RenderPipelineManager.DoRenderLoop_Internal",
                "Gfx.WaitForPresentOnGfxThread","WaitForTargetFPS","GC.Alloc","PreloadManager.UpdatePreloading"
            });
            var handles=new List<ProfilerRecorderHandle>();
            ProfilerRecorderHandle.GetAvailable(handles);
            markerNames="frame,step,elapsed_ns";
            foreach (var handle in handles)
            {
                var info=ProfilerRecorderHandle.GetDescription(handle);
                if (info.UnitType!=ProfilerMarkerDataUnit.TimeNanoseconds || !names.Remove(info.Name)) continue;
                var recorder=ProfilerRecorder.StartNew(info.Category,info.Name);
                if (!recorder.Valid) { recorder.Dispose(); continue; }
                markers.Add(recorder);
                markerNames+=","+info.Name;
            }
            Debug.Log("SUB07_DEV_MARKERS "+markerNames);
        }

        void ReadMarkers(double ms)
        {
            if (markerNames==null) StartMarkers();
            var frame=new long[3+markers.Count];
            frame[0]=Time.frameCount-1;
            frame[1]=number;
            frame[2]=(long)(ms*1e6);
            for(int i=0;i<markers.Count;i++) frame[i+3]=markers[i].LastValue;
            timings.Add(frame);
        }

        void ExportMarkers()
        {
            if (markerNames==null) return;
            foreach(var m in markers) m.Dispose();
            using var csv=new StreamWriter(Path.Combine(folder,"dev-markers.csv"));
            csv.WriteLine(markerNames);
            foreach(var frame in timings) csv.WriteLine(string.Join(",",frame));
        }
#endif

        void SetProfile()
        {
            if (!args.Contains("-sub07-measure")) return;
            int cap=Array.IndexOf(args,"-sub07-cap");
            QualitySettings.vSyncCount=0;
            Application.targetFrameRate=cap<0 ? 120 : Mathf.Clamp(int.Parse(args[cap+1],CultureInfo.InvariantCulture),30,360);
            int shadow=Array.IndexOf(args,"-sub07-shadows");
            bool hard=shadow>=0 && args[shadow+1]=="on";
            Player.Eye.GetComponentInChildren<Light>().shadows=hard?LightShadows.Hard:LightShadows.None;
            Debug.Log($"SUB07_STUDY build={Application.buildGUID} dev={Debug.isDebugBuild} api={SystemInfo.graphicsDeviceType} gpu={SystemInfo.graphicsDeviceName} size={Screen.width}x{Screen.height} cap={Application.targetFrameRate} vsync={QualitySettings.vSyncCount} shadows={hard} timings={FrameTimingManager.IsFeatureEnabled()}");
        }

        IEnumerator TurnAround(int seconds)
        {
            double start=Time.realtimeSinceStartupAsDouble;
            int phase=0;
            do
            {
                int now=(int)((Time.realtimeSinceStartupAsDouble-start)/4);
                var dt=Time.deltaTime;
                Player.Step(Vector2.zero,new Vector2(dt*48/(.002f*Mathf.Rad2Deg),0),false,false,now!=phase,dt);
                phase=now;
                yield return null;
            } while (Time.realtimeSinceStartupAsDouble-start<seconds);
        }

        IEnumerator MonitorRound()
        {
            yield return Action("use cctv_desk");
            yield return new WaitForSecondsRealtime(.47f);
            yield return Press("CAM-02");
            yield return new WaitForSecondsRealtime(.29f);
            yield return Press("查看录像");
            yield return Press("CAM-04");
            yield return new WaitForSecondsRealtime(.64f);
            yield return Press("返回调查");
            yield return Action("use DOC-ORDER");
            yield return Action("flip");
            yield return Press("收起物证");
            yield return KeyDown(Key.Tab);
            yield return Press("返回调查");
        }

        IEnumerator ClimbRound()
        {
            yield return Action("use loft_hatch_up");
            Require(S.loft.inside, "North ladder remained closed.");
            yield return Walk(9.65f,.92f,"");
            yield return Action("look DOC-LOFT-LOG");
            yield return new WaitForSecondsRealtime(.7f);
            yield return Walk(6.95f,.72f,"");
            yield return Action("use loft_hatch_down");
            Require(!S.loft.inside,"Ladder down failed.");
            yield return Walk(6.53f,.47f,"");
        }

        IEnumerator Profile(string label)
        {
            Require(args.Contains("-sub07-measure") && !pictures,"Separate profiling from capture.");
            var display=Player.Eye.GetComponent<RouteDisplay>();
            game.RouteSeconds=null;
            realTime=true;
            if (label=="warmup")
            {
                yield return TurnAround(Quick?2:30);
                realTime=false;
                game.RouteSeconds=0;
                yield break;
            }
            int span=Quick?8:60;
            measuredDisplay=display;
            int draws=display.Draws, cycles=0;
            sampling=new StationSampler();
            sampling.Start(span);
            switch(label)
            {
                case "control-room-turn":
                    yield return TurnAround(span);
                    cycles++;
                    break;
                case "corridor-return":
                    do
                    {
                        yield return Walk(0,0,"");
                        yield return Walk(16,0,"");
                        yield return Walk(0,0,"");
                        yield return Walk(0,-2.2f,"");
                        cycles++;
                    } while(sampling.Active);
                    break;
                case "monitor-evidence":
                    do
                    {
                        yield return MonitorRound();
                        cycles++;
                    } while(sampling.Active);
                    break;
                case "blackout-search":
                    Require(S.Hidden && S.Blackout,"Start the search from cover.");
                    bool held=false;
                    while (sampling.Active)
                    {
                        bool down=(sampling.Elapsed%9)<3.5;
                        if (held!=down)
                        {
                            InputSystem.QueueStateEvent(keyboard,down ?
                                new UnityEngine.InputSystem.LowLevel.KeyboardState(Key.Space) : default);
                            held=down;
                            cycles++;
                        }
                        Player.Step(Vector2.zero,new Vector2(Mathf.Cos((float)sampling.Elapsed*.66f)*Time.deltaTime*240,0),true,false,false,Time.deltaTime);
                        yield return null;
                    }
                    InputSystem.QueueStateEvent(keyboard,default(UnityEngine.InputSystem.LowLevel.KeyboardState));
                    yield return null;
                    Require(S.Hidden && (Quick || !S.Blackout),"Search did not resolve from shelter.");
                    break;
                case "loft-return":
                    Require(S.loft.released && S.Sealed, "Benchmark both ladder directions after the seal.");
                    do { yield return ClimbRound(); cycles++; } while(sampling.Active);
                    break;
                case "yard-ending":
                    Require(S.OnSurface && S.yard.Reported,"Missing yard report.");
                    while (sampling.Elapsed < span - (Quick?4:11))
                    {
                        float angle=(float)sampling.Elapsed*.71f;
                        float desired= -32+Mathf.Sin(angle)*74;
                        Player.Step(Vector2.zero,new Vector2(Mathf.DeltaAngle(Player.Yaw,desired)/(.002f*Mathf.Rad2Deg),0),false,false,false,Time.deltaTime);
                        yield return null;
                    }
                    yield return Walk(30.62f,-9.33f,"");
                    yield return Walk(34.4f,-9.33f,"");
                    yield return Action("use act5_barrier");
                    Require(S.Finished,"Barrier did not open.");
                    cycles++;
                    break;
                default: throw new InvalidOperationException("Unknown measurement " + label);
            }
            while (sampling.Active) yield return null;
            if (label=="yard-ending" && !Buttons.Contains("查看历次案卷")) yield return KeyDown(Key.Space);
            if (label=="monitor-evidence" && !Quick)
                Require(cycles>=20,"Need at least twenty complete inspection cycles.");
            sampling.Write(folder,label,drawCount-draws,cycles);
            sampling.Dispose();
            sampling=null;
            realTime=false;
            game.RouteSeconds=0;
            if (label=="blackout-search" && Quick) yield return Wait(52);
        }
    }
}
