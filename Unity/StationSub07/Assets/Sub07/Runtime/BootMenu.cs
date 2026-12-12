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
        StationMenus menus;
        bool isTitle;
        Camera booth;
        StationWorld backdrop;
        float titleClock;

        public static void OverrideSaveDirectoryForTests(string directory) => testDirectory = directory;
        internal static bool PerformanceRun => OpeningPerformance.Requested;
        static bool HasArgument(string flag) => Array.Exists(Environment.GetCommandLineArgs(), arg => arg == flag);

        void Awake()
        {
            Cursor.lockState = CursorLockMode.None;
            Cursor.visible = true;
            ui = new StationCanvas(transform);
            if (PerformanceRun || HasArgument("-sub07-campaign")) RouteDisplay.Attach(Camera.main, ui.Root.GetComponent<Canvas>());
            // Automated tours never replace a player's investigation.
            if (!PerformanceRun) store = CreateStore();
            if (gameObject.scene.name == "Boot")
            {
                pending = null;
                menus = new StationMenus(ui, store);
                StageTitle();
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
            if (!HasArgument("-sub07-smoke") && !HasArgument("-sub07-campaign"))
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

        // Frame the same desk the player will walk up to. No second simulation
        // or duplicate camera is active behind the menu.
        void StageTitle()
        {
            booth = Camera.main;
            var player = FirstPersonPlayer.Create(booth,false);
            player.RestorePose(Vector3.zero,0,0,false,false);
            backdrop = gameObject.AddComponent<StationWorld>();
            player.GetComponent<CharacterController>().enabled = false;
            backdrop.Init(player,new Sub07.Domain.OpeningState(),menus.Options,forTitle:true);
            booth.fieldOfView = 43;
            MoveTitle();
            var audio = gameObject.AddComponent<StationAudio>();
            audio.Begin(player,backdrop);
        }

        void MoveTitle()
        {
            if (!menus.Options.reducedMotion) titleClock += Time.unscaledDeltaTime;
            float drift = Mathf.Sin(titleClock*.18f);
            booth.transform.position = new Vector3(.43f + drift*.09f, 1.49f + drift*.023f, 1.44f);
            booth.transform.rotation = Quaternion.Euler(9.5f + drift*.7f,-72.4f + drift,0);
            backdrop.Advance(Time.deltaTime);
        }

        void Update()
        {
            if (loading || menus == null || PerformanceRun) return;
            MoveTitle();
            var keys = UnityEngine.InputSystem.Keyboard.current;
            ui.Navigate(keys);
            if (keys != null && keys.escapeKey.wasPressedThisFrame && !isTitle) Title();
        }

        void Title()
        {
            isTitle = true;
            ui.Title();
            OpeningSave save = null;
            string message = "";
            bool canResume = store != null && store.TryLoad(out save, out message);
            if (!string.IsNullOrEmpty(message)) ui.Line(message, 18);
            if (canResume) ui.Action("继续上次调查", () => Load(save));
            ui.Action("开始夜班清场", () =>
            {
                if (!canResume) { Load(null); return; }
                isTitle = false;
                ui.Panel("重新开始夜班？", "值班记录");
                ui.Line("新调查会替换本轮进度。");
                ui.Action("保留进度", Title);
                ui.Action("开始新调查", () => Load(null));
            });
            ui.Action("历次案卷", () => { isTitle = false; menus.Archive(Title); });
            ui.BeginRow();
            ui.Action("调查操作", () => { isTitle = false; menus.Help(Title); });
            ui.Action("设置", () => { isTitle = false; menus.Preferences(Title); });
            ui.EndRow();
            ui.Action("退出", Quit);
        }

        void Load(OpeningSave save)
        {
            if (loading) return;
            loading = true;
            pending = save;
            // Disarm the title controls immediately, including on slow disks.
            ui.Clear();
            ui.Navigation(false);
            ui.Surface.gameObject.AddComponent<UnityEngine.UI.Image>().color = new Color32(2,9,11,185);
            ui.Stamp(ui.Surface,save == null ? "接班中    /    值班总控室" : "读取记录    /    " + OpeningGame.RoomName(save.roomId),
                19,Vector2.right,new Vector2(-54,39),new Vector2(520,36),TextAnchor.MiddleRight,StationCanvas.Mint);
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
