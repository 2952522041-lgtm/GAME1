using System;
using System.Collections;
using System.IO;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace Sub07.Runtime
{
    public sealed class BootMenu : MonoBehaviour
    {
        static OpeningSave pending;
        static string testDirectory;
        StationCanvas ui;
        OpeningSaveStore store;
        bool loading;

        public static void OverrideSaveDirectoryForTests(string directory) => testDirectory = directory;
        internal static bool PerformanceRun => OpeningPerformance.Requested;
        static bool HasArgument(string flag) => Array.Exists(Environment.GetCommandLineArgs(), arg => arg == flag);

        void Awake()
        {
            Cursor.lockState = CursorLockMode.None;
            Cursor.visible = true;
            ui = new StationCanvas(transform);
            if (PerformanceRun) RouteDisplay.Attach(Camera.main, ui.Root.GetComponent<Canvas>());
            // Automated tours never replace a player's investigation.
            if (!PerformanceRun) store = CreateStore();
            if (gameObject.scene.name == "Boot")
            {
                pending = null;
                Title();
                if (PerformanceRun) StartCoroutine(StartPerformanceRun());
            }
            else
            {
                var save = pending;
                pending = null;
                gameObject.AddComponent<OpeningGame>().Begin(ui, store, save);
            }
        }

        static OpeningSaveStore CreateStore()
        {
            if (!HasArgument("-sub07-smoke"))
                return new OpeningSaveStore(testDirectory ?? Application.persistentDataPath);
            var args = Environment.GetCommandLineArgs();
            int slot = Array.IndexOf(args, "-sub07-smoke-slot");
            if (slot >= 0 && slot + 1 < args.Length && Guid.TryParse(args[slot + 1], out var id))
                return new OpeningSaveStore(Path.Combine(Path.GetTempPath(), "Sub07-smoke-" + id.ToString("N")));
            return null;
        }

        IEnumerator StartPerformanceRun()
        {
            var display = Camera.main.GetComponent<RouteDisplay>();
            yield return new WaitForEndOfFrame();
            if (display.Draws == 0)
            {
                Debug.LogError("SUB07_PERF_FAIL No title render. A hidden Player needs -sub07-offscreen.");
                Application.Quit(2);
                yield break;
            }
            OpeningPerformance.MarkTitleVisible();
            var events = UnityEngine.EventSystems.EventSystem.current;
            while (events == null || events.currentInputModule == null)
            {
                yield return null;
                events = UnityEngine.EventSystems.EventSystem.current;
            }
            OpeningPerformance.MarkTitleInteractive();
            yield return null;
            Load(null);
        }

        void Title()
        {
            ui.Panel("七号封存站", "SUB-07     /     夜班清场");
            OpeningSave save = null;
            string message = "";
            bool canResume = store != null && store.TryLoad(out save, out message);
            if (!string.IsNullOrEmpty(message)) ui.Line(message, 18);
            if (canResume) ui.Action("继续上次调查", () => Load(save));
            ui.Action("开始夜班清场", () =>
            {
                if (!canResume) { Load(null); return; }
                ui.Panel("重新开始夜班？", "值班记录");
                ui.Line("新调查会替换本轮进度。");
                ui.Action("开始新调查", () => Load(null));
                ui.Action("保留进度", Title);
            });
            ui.Action("退出", Quit);
        }

        void Load(OpeningSave save)
        {
            if (loading) return;
            loading = true;
            pending = save;
            SceneManager.LoadSceneAsync("CR-01");
        }

        public static void Quit()
        {
#if UNITY_EDITOR
            UnityEditor.EditorApplication.isPlaying = false;
#else
            Application.Quit();
#endif
        }

        void OnDestroy() => ui?.Dispose();
    }
}
