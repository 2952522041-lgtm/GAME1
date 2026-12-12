using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using Unity.Profiling;
using UnityEngine;

namespace Sub07.Verification
{
    // Wall-clock deltas measured between frames, independently from the game's
    // simulation step. Disk writes, allocations for sorting and captures are
    // kept outside each measurement. Absent platform counters stay blank.
    internal sealed class StationSampler : IDisposable
    {
        struct Frame
        {
            internal double elapsed, ms, cpu, gpu;
            internal long batches, triangles, memory;
        }

        readonly List<Frame> frames = new List<Frame>(60*180);
        readonly FrameTiming[] timings = new FrameTiming[1];
        ProfilerRecorder batches, triangles, memory;
        ulong timingId;
        long fileTime;
        double started, last, until;
        public bool Active { get; private set; }
        public double Elapsed => Time.realtimeSinceStartupAsDouble-started;

        public void Start(int seconds)
        {
            batches=ProfilerRecorder.StartNew(ProfilerCategory.Render,"Batches Count");
            triangles=ProfilerRecorder.StartNew(ProfilerCategory.Render,"Triangles Count");
            memory=ProfilerRecorder.StartNew(ProfilerCategory.Memory,"Total Used Memory");
            fileTime=DateTime.UtcNow.ToFileTimeUtc();
            started=last=Time.realtimeSinceStartupAsDouble;
            until=started+seconds;
            Active=true;
            FrameTimingManager.CaptureFrameTimings();
        }

        static long Read(ProfilerRecorder recorder) => recorder.Valid ? recorder.LastValue : 0;

        public void Measure()
        {
            if (!Active) return;
            double now=Time.realtimeSinceStartupAsDouble;
            var frame=new Frame
            {
                elapsed=now-started, ms=(now-last)*1000,
                batches=Read(batches), triangles=Read(triangles), memory=Read(memory)
            };
            if (FrameTimingManager.GetLatestTimings(1,timings)>0 && timings[0].frameStartTimestamp!=timingId)
            {
                timingId=timings[0].frameStartTimestamp;
                frame.cpu=timings[0].cpuFrameTime;
                frame.gpu=timings[0].gpuFrameTime;
            }
            frames.Add(frame);
            last=now;
            if (now>=until) Active=false;
            else FrameTimingManager.CaptureFrameTimings();
        }

        static string N(double value) => value.ToString("F3",CultureInfo.InvariantCulture);
        static string Available(double value) => value>0 ? N(value) : "";
        static string Count(long value) => value>0 ? value.ToString(CultureInfo.InvariantCulture) : "";
        static string Quantile(double[] values,double p) =>
            values.Length==0 ? "" : N(values[(int)Math.Ceiling(values.Length*p)-1]);

        public void Write(string folder,string label,int draws,int cycles)
        {
            if (Active || frames.Count==0 || draws < frames.Count-3 || cycles==0)
                throw new InvalidOperationException($"Incomplete graphics sample {label}: {frames.Count} frames, {draws} draws, {cycles} actions.");
            using(var csv=new StreamWriter(Path.Combine(folder,label+".frames.csv")))
            {
                csv.WriteLine("elapsed_sec,wall_ms,cpu_ms,gpu_ms,batches,triangles,used_bytes");
                foreach(var f in frames)
                    csv.WriteLine($"{N(f.elapsed)},{N(f.ms)},{Available(f.cpu)},{Available(f.gpu)},{Count(f.batches)},{Count(f.triangles)},{Count(f.memory)}");
            }
            var wall=frames.Select(f=>f.ms).OrderBy(v=>v).ToArray();
            var cpu=frames.Select(f=>f.cpu).Where(v=>v>0).OrderBy(v=>v).ToArray();
            var gpu=frames.Select(f=>f.gpu).Where(v=>v>0).OrderBy(v=>v).ToArray();
            int spikes=wall.Count(v=>v>100);
            string line=$"{label},{N(last-started)},{frames.Count},{Quantile(wall,.5)},{Quantile(wall,.95)},{Quantile(wall,.99)},{N(wall.Last())},{spikes},{cpu.Length},{Quantile(cpu,.5)},{gpu.Length},{Quantile(gpu,.5)},{Count(frames.Max(f=>f.batches))},{Count(frames.Max(f=>f.triangles))},{Count(frames.Max(f=>f.memory))},{cycles},{draws},{fileTime},{fileTime+(long)((last-started)*TimeSpan.TicksPerSecond)}";
            File.WriteAllLines(Path.Combine(folder,label+".sample.csv"),new[] {
                "segment,duration_sec,frames,p50_ms,p95_ms,p99_ms,max_ms,over_100ms,cpu_samples,cpu_p50_ms,gpu_samples,gpu_p50_ms,peak_batches,peak_triangles,peak_used_bytes,actions,urp_draws,start_filetime,end_filetime",line
            });
            Debug.Log("SUB07_MEASURE " + line);
        }

        public void Dispose()
        {
            if (batches.Valid) batches.Dispose();
            if (triangles.Valid) triangles.Dispose();
            if (memory.Valid) memory.Dispose();
        }
    }
}
