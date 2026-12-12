using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using UnityEngine;
using UnityEngine.Rendering;

namespace Sub07.Runtime
{
    public sealed class OpeningPerformance : MonoBehaviour
    {
        private const int Rounds = 3;
        private const int SampleSeconds = 60;
        private const float DegreesPerPixel = 0.002f * Mathf.Rad2Deg;
        private static readonly string[] Args = Environment.GetCommandLineArgs();
        private static readonly CultureInfo Invariant = CultureInfo.InvariantCulture;
        private static double titleVisibleMs = -1, titleInteractiveMs = -1;
        private readonly FrameTiming[] timing = new FrameTiming[1];
        private readonly List<Sample> samples = new List<Sample>(360 * 120);
        private readonly int[] returns = new int[2 * Rounds];
        private FirstPersonPlayer player;
        private Vector3[] route;
        private int segment = -1;
        private int waypoint;
        private int direction;
        private int toggles;
        private double started, previous, lastProgress;
        private float bestDistance;
        private bool shadow, recording, collect;
        private ulong lastTimingFrame;
        private string output;

        private struct Sample
        {
            public int segment;
            public double sec, ms, cpu, gpu;
        }

        public static bool Requested => Array.IndexOf(Args, "-sub07-perf") >= 0
            || Array.IndexOf(Args, "-sub07-record-route") >= 0;

        private static double MillisecondsFromLaunch()
        {
            DateTime now = DateTime.UtcNow;
            using (var process = System.Diagnostics.Process.GetCurrentProcess())
                return (now - process.StartTime.ToUniversalTime()).TotalMilliseconds;
        }

        public static void MarkTitleVisible()
        {
            if (Requested && titleVisibleMs < 0) titleVisibleMs = MillisecondsFromLaunch();
        }

        public static void MarkTitleInteractive()
        {
            if (Requested && titleInteractiveMs < 0) titleInteractiveMs = MillisecondsFromLaunch();
        }

        public static void StartRoute(FirstPersonPlayer player, Vector3[] path)
        {
            if (!Requested || player.GetComponent<OpeningPerformance>() != null)
                return;
            var run = player.gameObject.AddComponent<OpeningPerformance>();
            run.player = player;
            run.route = path;
        }

        private static string Option(string key, string fallback)
        {
            int index = Array.IndexOf(Args, key);
            return index >= 0 && index + 1 < Args.Length ? Args[index + 1] : fallback;
        }

        private void Start()
        {
            try
            {
                if (route == null || route.Length < 2 || SystemInfo.graphicsDeviceType == GraphicsDeviceType.Null)
                    throw new InvalidOperationException("A rendered Player and a traversable route are required.");
                recording = Array.IndexOf(Args, "-sub07-record-route") >= 0;
                string shadowMode = Option("-sub07-shadows", "off");
                if (shadowMode != "on" && shadowMode != "off")
                    throw new ArgumentException("Use -sub07-shadows on or off.");
                shadow = shadowMode == "on";
                string folder = Option("-sub07-out", null);
                if (!recording && string.IsNullOrWhiteSpace(folder))
                    throw new ArgumentException("Pass -sub07-out with the directory for the CSV files.");
                if (!recording)
                {
                    output = Path.Combine(folder, DateTime.UtcNow.ToString("yyyyMMdd-HHmmss-fff", Invariant)
                        + "-" + Screen.width + "x" + Screen.height + "-" + shadowMode);
                    Directory.CreateDirectory(output);
                }
                Application.runInBackground = true;
                QualitySettings.vSyncCount = 0;
                Application.targetFrameRate = int.Parse(Option("-sub07-cap", "60"), Invariant);
                player.SetExploring(true);
                player.RouteDriven = true;
                Cursor.lockState = CursorLockMode.None;
                Cursor.visible = false;
                player.Eye.GetComponentInChildren<Light>().shadows = shadow ? LightShadows.Hard : LightShadows.None;
                ResetRoute();
                Debug.Log($"SUB07_PERF_BEGIN {Screen.width}x{Screen.height} shadow={shadowMode} record={recording} cap={Application.targetFrameRate}");
                if (!recording) StartCoroutine(AfterRoomPresented());
            }
            catch (Exception e) { Fail(e); }
        }

        private IEnumerator AfterRoomPresented()
        {
            yield return new WaitForEndOfFrame();
            try
            {
                double roomMs = MillisecondsFromLaunch();
                if (titleVisibleMs <= 0 || titleInteractiveMs <= 0)
                    throw new InvalidOperationException("Missing title presentation or input-ready milestone.");
                File.WriteAllLines(Path.Combine(output, "startup.csv"), new[] {
                    "launch_to_title_visible_ms,launch_to_title_interactive_ms,launch_to_room_visible_ms,width,height,build",
                    $"{F(titleVisibleMs)},{F(titleInteractiveMs)},{F(roomMs)},{Screen.width},{Screen.height},{Application.buildGUID}"
                });
                if (Array.IndexOf(Args, "-sub07-startup-only") >= 0)
                {
                    Debug.Log($"SUB07_STARTUP_OK {output}");
                    enabled = false;
                    Application.Quit(0);
                }
            }
            catch (Exception e) { Fail(e); }
        }

        private void ResetRoute()
        {
            started = previous = lastProgress = Time.realtimeSinceStartupAsDouble;
            waypoint = direction = 1;
            toggles = 0;
            bestDistance = float.PositiveInfinity;
            collect = false;
            player.RestorePose(route[0], 0f, 0f, false, true);
        }

        private void Update()
        {
            try { Tick(); }
            catch (Exception e) { Fail(e); }
        }

        private void Tick()
        {
            double now = Time.realtimeSinceStartupAsDouble;
            double elapsed = now - started;
            double dt = now - previous;
            previous = now;
            int warmupSeconds = recording ? 3 : 30;
            if (segment < 0 && elapsed >= warmupSeconds)
            {
                segment = 0;
                ResetRoute();
                return;
            }

            // The interval belongs to the frame rendered after the previous input sample.
            if (collect)
            {
                var sample = new Sample { segment = segment, sec = elapsed, ms = dt * 1000.0 };
                if (FrameTimingManager.GetLatestTimings(1, timing) > 0 && timing[0].frameStartTimestamp != lastTimingFrame)
                {
                    lastTimingFrame = timing[0].frameStartTimestamp;
                    sample.cpu = timing[0].cpuFrameTime;
                    sample.gpu = timing[0].gpuFrameTime;
                }
                samples.Add(sample);
            }
            bool walk = recording ? segment >= 1 : segment >= Rounds;
            bool done = recording ? (walk ? returns[segment] > 0 : elapsed >= 7) : elapsed >= SampleSeconds;
            if (segment >= 0 && done)
            {
                if (walk && returns[segment] == 0)
                    throw new InvalidOperationException("The measured route did not complete a corridor round trip.");
                if (++segment == (recording ? 2 : 2 * Rounds))
                {
                    if (!recording) SaveResults();
                    Debug.Log($"SUB07_PERF_OK {output}");
                    enabled = false;
                    Application.Quit(0);
                }
                else ResetRoute();
                return;
            }

            float step = Mathf.Min((float)dt, 0.25f);
            int lampPhase = (int)(elapsed / 4);
            bool toggle = lampPhase != toggles;
            toggles = lampPhase;
            if (walk) Walk(step, now, toggle);
            else player.Step(Vector2.zero, new Vector2(48f * step / DegreesPerPixel, 0f), false, false, toggle, step);
            collect = segment >= 0 && !recording;
            if (collect) FrameTimingManager.CaptureFrameTimings();
        }

        private void Walk(float step, double now, bool toggle)
        {
            Vector3 delta = route[waypoint] - player.Feet;
            delta.y = 0f;
            float distance = delta.magnitude;
            if (distance < 0.09f)
            {
                if (waypoint == 0) { returns[segment]++; direction = 1; }
                if (waypoint == route.Length - 1) direction = -1;
                waypoint += direction;
                bestDistance = float.PositiveInfinity;
                lastProgress = now;
            }
            else if (distance < bestDistance - 0.03f) { bestDistance = distance; lastProgress = now; }
            else if (now - lastProgress > 5) throw new InvalidOperationException($"Corridor blocked before waypoint {waypoint}, feet={player.Feet}");

            Vector3 forward = delta.normalized;
            float target = Mathf.Atan2(forward.x, forward.z) * Mathf.Rad2Deg;
            float turn = Mathf.Clamp(Mathf.DeltaAngle(player.Yaw, target), -step * 180f, step * 180f);
            Vector3 local = Quaternion.Euler(0f, -player.Yaw - turn, 0f) * forward;
            Vector2 axes = new Vector2(local.x, local.z) * Mathf.Clamp01(distance / Mathf.Max(0.001f, 2.45f * step));
            player.Step(axes, new Vector2(turn / DegreesPerPixel, 0f), false, false, toggle, step);
        }

        private static string F(double value) => value.ToString("0.000", Invariant);
        private static string Optional(double value) => value > 0 ? F(value) : "";
        private static string Percentile(double[] sorted, double fraction) => sorted.Length == 0 ? ""
            : F(sorted[Math.Max(0, (int)Math.Ceiling(sorted.Length * fraction) - 1)]);

        private void SaveResults()
        {
            long peak = System.Diagnostics.Process.GetCurrentProcess().PeakWorkingSet64;
            using (var csv = new StreamWriter(Path.Combine(output, "frames.csv")))
            {
                csv.WriteLine("segment,round,elapsed_sec,wall_ms,cpu_ms,gpu_ms");
                foreach (var s in samples)
                    csv.WriteLine($"{Name(s.segment)},{s.segment % Rounds + 1},{F(s.sec)},{F(s.ms)},{Optional(s.cpu)},{Optional(s.gpu)}");
            }
            using (var csv = new StreamWriter(Path.Combine(output, "summary.csv")))
            {
                csv.WriteLine("segment,round,frames,p50_ms,p95_ms,p99_ms,max_ms,over_100ms,cpu_samples,cpu_p50_ms,gpu_samples,gpu_p50_ms,round_trips");
                for (int i = 0; i < 2 * Rounds; i++)
                {
                    var frames = samples.Where(s => s.segment == i).ToArray();
                    var wall = frames.Select(s => s.ms).OrderBy(ms => ms).ToArray();
                    var cpu = frames.Select(s => s.cpu).Where(ms => ms > 0).OrderBy(ms => ms).ToArray();
                    var gpu = frames.Select(s => s.gpu).Where(ms => ms > 0).OrderBy(ms => ms).ToArray();
                    csv.WriteLine($"{Name(i)},{i % Rounds + 1},{wall.Length},{Percentile(wall, 0.50)},{Percentile(wall, 0.95)},{Percentile(wall, 0.99)},{Percentile(wall, 1)},{wall.Count(ms => ms > 100)},{cpu.Length},{Percentile(cpu, 0.50)},{gpu.Length},{Percentile(gpu, 0.50)},{returns[i]}");
                }
            }
            File.WriteAllLines(Path.Combine(output, "machine.txt"), new[] {
                $"build={Application.buildGUID} engine={Application.unityVersion} os={SystemInfo.operatingSystem}",
                $"cpu={SystemInfo.processorType} ramMB={SystemInfo.systemMemorySize} peakProcessWorkingSetBytes={peak}",
                $"gpu={SystemInfo.graphicsDeviceName} api={SystemInfo.graphicsDeviceType} driver={SystemInfo.graphicsDeviceVersion}",
                $"resolution={Screen.width}x{Screen.height} quality={QualitySettings.names[QualitySettings.GetQualityLevel()]} vSync={QualitySettings.vSyncCount} cap={Application.targetFrameRate} torchShadows={shadow}",
                $"frameTimingEnabled={FrameTimingManager.IsFeatureEnabled()} warmup=30s samples=3x60s per segment"
            });
        }

        private static string Name(int i) => i < Rounds ? "control-room-turn" : "corridor-return";

        private void Fail(Exception error)
        {
            Debug.LogError($"SUB07_PERF_FAIL {error}");
            enabled = false;
            Application.Quit(2);
        }
    }
}
