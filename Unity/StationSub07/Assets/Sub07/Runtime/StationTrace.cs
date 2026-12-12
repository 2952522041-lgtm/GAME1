using System;
using System.Diagnostics;
using System.Linq;
using UnityEngine;

namespace Sub07.Runtime
{
    // Opt-in CPU spans for investigating first-use stalls. No log allocation,
    // synchronous clock or frame capture in retail play or sampled benchmarks.
    internal readonly struct StationTrace : IDisposable
    {
        static readonly string[] Args = Environment.GetCommandLineArgs();
        internal static readonly bool Enabled = Args.Contains("-sub07-campaign") && Args.Contains("-sub07-trace") &&
            !Args.Contains("-sub07-measure") && !Args.Contains("-sub07-film") && !Args.Contains("-sub07-stills");
        readonly string label;
        readonly long start;

        internal StationTrace(string label)
        {
            this.label=label;
            start=Enabled ? Stopwatch.GetTimestamp() : 0;
        }

        public void Dispose()
        {
            if (!Enabled) return;
            double elapsed=(Stopwatch.GetTimestamp()-start)*1000d/Stopwatch.Frequency;
            if (elapsed>=1)
                UnityEngine.Debug.Log(FormattableString.Invariant($"SUB07_SPAN frame={(System.Threading.Thread.CurrentThread.IsThreadPoolThread ? -1 : Time.frameCount)} ms={elapsed:F3} operation={label}"));
        }
    }
}
