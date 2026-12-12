using System;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEngine;

namespace Sub07.Editor
{
    public static class WindowsBuild
    {
        [MenuItem("Sub07/Build Windows x64")]
        public static void Build() => BuildPlayer(false);

        [MenuItem("Sub07/Build Windows x64 with Profiler")]
        public static void BuildDevelopment() => BuildPlayer(true);

        static void BuildPlayer(bool development)
        {
            var scenes = EditorBuildSettings.scenes.Where(scene => scene.enabled).Select(scene => scene.path).ToArray();
            if (scenes.Length == 0 || Path.GetFileNameWithoutExtension(scenes[0]) != "Boot")
                throw new InvalidOperationException("Boot must be the first enabled build scene.");

            if (scenes.Length != 2 || Path.GetFileNameWithoutExtension(scenes[1]) != "CR-01")
                throw new InvalidOperationException("Expected Boot and CR-01.");
            StationReport.Check();
            var folder = development ? "Builds/Development" : "Builds/Windows";
            var output = Path.Combine(folder,"StationSub07.exe");
            Directory.CreateDirectory(Path.GetDirectoryName(output));
            var report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
            {
                scenes = scenes,
                locationPathName = output,
                target = BuildTarget.StandaloneWindows64,
                options = development ? BuildOptions.Development : BuildOptions.None
            });
            if (report.summary.result != BuildResult.Succeeded)
                throw new InvalidOperationException($"Windows build {report.summary.result} ({report.summary.totalErrors} errors).");
            var fingerprint = File.ReadAllText("Logs/station-content.txt") +
                $"build={report.summary.guid} target={report.summary.platform} development={development.ToString().ToLowerInvariant()}\n";
            File.WriteAllText(Path.Combine(folder,"BUILD.txt"),fingerprint,new System.Text.UTF8Encoding(false));
            Debug.Log($"SUB07_BUILD_OK {output} guid={report.summary.guid} warnings={report.summary.totalWarnings}");
        }
    }
}
