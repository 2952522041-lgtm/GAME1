using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using Sub07.Domain;
using Sub07.Runtime;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.LowLevel;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
using UnityEngine.SceneManagement;
using UnityEngine.UI;

namespace Sub07.Verification
{
    public sealed class PlayerSmoke : MonoBehaviour
    {
        private bool testingExit;
        private Keyboard keyboard;

        [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
        private static void Install()
        {
            if (Application.isEditor || !Environment.GetCommandLineArgs().Contains("-sub07-smoke"))
                return;

            var runner = new GameObject("Player smoke check");
            DontDestroyOnLoad(runner);
            runner.AddComponent<PlayerSmoke>();
        }

        private IEnumerator Start()
        {
            Application.runInBackground = true;
            InputSystem.settings.backgroundBehavior = InputSettings.BackgroundBehavior.IgnoreFocus;
            var pending = new Stack<IEnumerator>();
            pending.Push(CheckPlayer());
            while (pending.Count > 0)
            {
                object yielded;
                try
                {
                    var steps = pending.Peek();
                    if (!steps.MoveNext())
                    {
                        pending.Pop();
                        continue;
                    }
                    yielded = steps.Current;
                    if (yielded is IEnumerator nested)
                    {
                        pending.Push(nested);
                        continue;
                    }
                }
                catch (Exception error)
                {
                    testingExit = false;
                    Debug.LogError("SUB07_SMOKE_FAIL " + error);
                    Application.Quit(1);
                    break;
                }
                yield return yielded;
            }
        }

        private IEnumerator CheckPlayer()
        {
            yield return null;
            Require(SceneManager.GetActiveScene().name == "Boot", "Expected Boot on cold start.");
            Require(SystemInfo.graphicsDeviceType != GraphicsDeviceType.Null, "No graphics device.");
            Require(GraphicsSettings.currentRenderPipeline is UniversalRenderPipelineAsset, "URP is inactive.");
            var title = FindObjectsByType<Text>(FindObjectsSortMode.None).Single(label => label.text == "七号封存站");
            Require(title.font != null && title.text.All(title.font.HasCharacter), "Missing glyph in rendered title.");

            string stage = Argument("-sub07-smoke-stage");
            string choice = Argument("-sub07-smoke-choice");
            if (stage != null)
            {
                Require(stage == "save" || stage == "resume" || stage == "desk", "Unknown smoke stage.");
                Require(Guid.TryParse(Argument("-sub07-smoke-slot"), out _), "Save verification needs an isolated slot.");
                Require(choice == "cooperate" || choice == "demand" || choice == "silence", "Unknown opening reply.");
            }
            Click(stage == "resume" || stage == "desk" ? "继续上次调查" : "开始夜班清场");
            double deadline = Time.realtimeSinceStartupAsDouble + 20;
            while (SceneManager.GetActiveScene().name != "CR-01" && Time.realtimeSinceStartupAsDouble < deadline)
                yield return null;
            Require(SceneManager.GetActiveScene().name == "CR-01", "Start did not open CR-01.");
            yield return null;
            var camera = Camera.main;
            Require(camera != null && camera.isActiveAndEnabled, "CR-01 needs an active main camera.");
            Require(Physics.Raycast(camera.transform.position, Vector3.down, out var hit, 4f) &&
                hit.normal.y > 0.9f, "No supporting floor beneath the player.");
            foreach (var renderer in FindObjectsByType<MeshRenderer>(FindObjectsSortMode.None))
                foreach (var material in renderer.sharedMaterials)
                    Require(material != null && material.shader != null && material.shader.isSupported &&
                        material.shader.name != "Hidden/InternalErrorShader", $"Unsupported material on {renderer.name}.");

            var game = FindFirstObjectByType<OpeningGame>();
            Require(game != null, "CR-01 did not create the opening investigation.");
            var player = FindFirstObjectByType<FirstPersonPlayer>();
            player.RouteDriven = true;
            if (stage != null) keyboard = InputSystem.AddDevice<Keyboard>();
            if (stage == "save")
            {
                yield return InvestigateAndSave(game, choice);
                // The exit in the pause menu persists the run before the process shuts down.
                Click("立即存档");
                yield return null;
                yield return ExitPlayer();
                yield break;
            }
            if (stage == "resume")
            {
                VerifyBranch(game, choice);
                var feet = new Vector2(player.Feet.x, player.Feet.z);
                Require(Vector2.Distance(feet, new Vector2(3.50f, 2.63f)) < .12f, "Restored feet differ at the radio.");
                Require(Mathf.Abs(Mathf.DeltaAngle(player.Yaw, 90)) < 2f && player.FlashlightOn,
                    "The orientation or light at the radio was not restored.");
                var intro = OpeningStory.Dialogue(OpeningStory.Intro);
                Require(FindObjectsByType<Text>(FindObjectsSortMode.None).Any(t => t.text == intro.lines[0]),
                    "Resumed dialogue cursor did not restore its subtitles.");
                if (Environment.GetCommandLineArgs().Contains("-sub07-smoke-voice"))
                {
                    var voice = FindFirstObjectByType<OpeningVoice>().Playback;
                    deadline = Time.realtimeSinceStartupAsDouble + 8;
                    while (voice != null && !voice.isPlaying && Time.realtimeSinceStartupAsDouble < deadline)
                        yield return null;
                    Require(voice != null && voice.isPlaying && voice.clip != null && voice.clip.length > 1,
                        "Expected the locally synthesized broadcast to be playing.");
                    float[] buffer = new float[1024];
                    float peak = 0;
                    while (peak < .001f && voice.isPlaying && Time.realtimeSinceStartupAsDouble < deadline)
                    {
                        yield return null;
                        voice.GetOutputData(buffer, 0);
                        foreach (float sample in buffer) peak = Mathf.Max(peak, Mathf.Abs(sample));
                    }
                    Require(peak >= .001f, "The broadcast started but its audio output was silent.");
                    Debug.Log($"SUB07_SMOKE_VOICE rate={voice.clip.frequency} samples={voice.clip.samples} peak={peak:F4}");
                }
                Debug.Log($"SUB07_RESUME_PASS choice={choice} trust={game.State.chenTrust} active={game.State.activeDialogueId} cue={game.State.cuedStatementId}");
                yield return WalkCorridor(game, player, choice);
                yield return Tap(Key.Escape);
                Click("立即存档");
                yield return null;
                yield return ExitPlayer();
                yield break;
            }
            else if (stage == "desk")
            {
                VerifyDesk(game, player, choice);
                Debug.Log($"SUB07_DESK_PASS choice={choice} act={game.State.act} trust={game.State.chenTrust} cue={game.State.cuedStatementId} feet={player.Feet:F2}");
                if (Environment.GetCommandLineArgs().Contains("-sub07-soak"))
                    yield return RepeatInspection(game, player, choice);
            }
            else
            {
                yield return MeasureRoom();
            }

            game.Pause();
            yield return null;
            Click("返回标题");
            deadline = Time.realtimeSinceStartupAsDouble + 20;
            while (SceneManager.GetActiveScene().name != "Boot" && Time.realtimeSinceStartupAsDouble < deadline)
                yield return null;
            Require(SceneManager.GetActiveScene().name == "Boot", "Return did not restore Boot.");
            yield return null;
            yield return ExitPlayer();
        }

        private static IEnumerator MeasureRoom()
        {
            double warmUntil = Time.realtimeSinceStartupAsDouble + 30;
            while (Time.realtimeSinceStartupAsDouble < warmUntil)
                yield return null;
            var samples = new double[300];
            double previous = Time.realtimeSinceStartupAsDouble;
            for (int i = 0; i < samples.Length; i++)
            {
                yield return null;
                double now = Time.realtimeSinceStartupAsDouble;
                samples[i] = (now - previous) * 1000;
                previous = now;
            }
            Array.Sort(samples);
            Debug.Log(FormattableString.Invariant(
                $"SUB07_SMOKE_FRAMES scene=CR-01 samples={samples.Length} warmupSeconds=30 resolution={Screen.width}x{Screen.height} api={SystemInfo.graphicsDeviceType} gpu={SystemInfo.graphicsDeviceName} vsync={QualitySettings.vSyncCount} frameLimit={Application.targetFrameRate} p50ms={samples[149]:F2} p95ms={samples[284]:F2} p99ms={samples[296]:F2} over100ms={samples.Count(ms => ms > 100)}"));

        }

        private static string Argument(string name)
        {
            var args = Environment.GetCommandLineArgs();
            int index = Array.IndexOf(args, name);
            return index >= 0 && index + 1 < args.Length ? args[index + 1] : null;
        }

        private IEnumerator InvestigateAndSave(OpeningGame game, string choice)
        {
            var player = FindFirstObjectByType<FirstPersonPlayer>();
            WalkTo(player, -.74f, 1.52f);
            Aim(player, player.Feet, new Vector3(-.74f, .85f, 2.84f));
            Require(InvestigationTarget.InSight(player.Eye)?.Id == OpeningStory.Order, "The order is obstructed.");
            yield return Tap(Key.E);
            Click("翻到另一面");
            double deadline = Time.realtimeSinceStartupAsDouble + 5;
            while (!game.State.viewedBacks.Contains(OpeningStory.Order) && Time.realtimeSinceStartupAsDouble < deadline)
                yield return null;
            Require(game.State.viewedBacks.Contains(OpeningStory.Order), "Paper did not turn over.");
            Click("收起物证");
            yield return null;
            yield return null;
            Click(OpeningStory.Dialogue(OpeningStory.Intro).choices.Single(c => c.id == choice).text);
            yield return null;
            Click("松开通话键。");
            yield return null;
            yield return Tap(Key.Tab);
            Click("记录仪摘录");
            yield return null;
            Click(OpeningStory.Document(OpeningStory.Order).title);
            yield return null;
            Click("返回调查");
            yield return null;
            WalkTo(player, 3.50f, 2.63f);
            Aim(player, player.Feet, new Vector3(4.73f, 1.55f, 2.63f));
            yield return Tap(Key.E);
            VerifyBranch(game, choice);
            game.Pause();
            yield return null;
        }

        private IEnumerator WalkCorridor(OpeningGame game, FirstPersonPlayer player, string choice)
        {
            // Resume the previous call without changing trust a second time.
            Click("等他先说。");
            yield return null;
            Click("松开通话键。");
            yield return null;
            WalkTo(player, 3.6f, 0);
            WalkTo(player, 5.65f, 0);
            // Crossing the threshold creates these controls in the next Update. Allow
            // that frame's canvas pass to finish before testing the pointer hit.
            yield return null;
            yield return null;
            Click("踩住纸条，收好。");
            yield return null;
            WalkTo(player, 15.62f, .65f);
            Aim(player, player.Feet, new Vector3(15.62f, .025f, 1.94f));
            Require(InvestigationTarget.InSight(player.Eye)?.Id == OpeningStory.SlotNote, "The note is obstructed.");
            yield return Tap(Key.E);
            Click("翻到另一面");
            double deadline = Time.realtimeSinceStartupAsDouble + 5;
            while (!game.State.viewedBacks.Contains(OpeningStory.SlotNote) && Time.realtimeSinceStartupAsDouble < deadline)
                yield return null;
            Click("收起物证");
            yield return null;
            WalkTo(player, 12, 0);
            WalkTo(player, 4.1f, 0);
            WalkTo(player, -.74f, 1.52f);
            Aim(player, player.Feet, new Vector3(-.74f, .85f, 2.84f));
            yield return null;
            VerifyDesk(game, player, choice);
            Debug.Log($"SUB07_CORRIDOR_PASS choice={choice} room={OpeningSaveStore.RoomAt(player.Feet)} act={game.State.act}");
        }

        private IEnumerator RepeatInspection(OpeningGame game, FirstPersonPlayer player, string choice)
        {
            int[] baseline = null;
            for (int pass = 0; pass <= 20; pass++)
            {
                yield return Tap(Key.Tab);
                Click(OpeningStory.Document(OpeningStory.Order).title);
                yield return null;
                Click("收起物证");
                yield return null;
                Click("返回调查");
                yield return null;
                WalkTo(player, 1, 0);
                WalkTo(player, 5.65f, 0);
                yield return null;
                WalkTo(player, 4.1f, 0);
                WalkTo(player, -.74f, 1.52f);
                Aim(player, player.Feet, new Vector3(-.74f, .85f, 2.84f));
                yield return null;
                VerifyDesk(game, player, choice);
                if (pass % 5 != 0) continue;
                var counts = new[] { Camera.allCamerasCount, FindObjectsByType<AudioListener>(FindObjectsSortMode.None).Length,
                    FindObjectsByType<AudioSource>(FindObjectsSortMode.None).Length, Resources.FindObjectsOfTypeAll<Texture>().Length };
                Debug.Log($"SUB07_SOAK pass={pass} cameras={counts[0]} listeners={counts[1]} sources={counts[2]} textures={counts[3]} managedBytes={GC.GetTotalMemory(true)}");
                if (pass == 0) baseline = counts;
                else Require(counts.Take(3).SequenceEqual(baseline.Take(3)) && counts[3] <= baseline[3] + 1,
                    "Unexpected camera, listener, audio source or texture growth.");
            }
        }

        private static void WalkTo(FirstPersonPlayer player, float x, float z)
        {
            Vector3 target = new Vector3(x, player.Feet.y, z);
            Aim(player, player.Feet, target + Vector3.up * 1.65f);
            for (int frame = 0; frame < 640 && Vector3.ProjectOnPlane(target - player.Feet, Vector3.up).magnitude > .042f; frame++)
                player.Step(Vector2.up, Vector2.zero, false, false, false, 1f / 60f);
            Require(Vector3.ProjectOnPlane(target - player.Feet, Vector3.up).magnitude < .05f,
                $"Could not walk from {player.Feet} to {target}.");
        }

        private static void VerifyDesk(OpeningGame game, FirstPersonPlayer player, string choice)
        {
            var state = game.State;
            Require(player.IsExploring && player.FlashlightOn && OpeningSaveStore.RoomAt(player.Feet) == "CR-01" &&
                InvestigationTarget.InSight(player.Eye)?.Id == OpeningStory.Order, "The returned desk pose or light was lost.");
            Require(state.act == 2 && state.chenTrust == (choice == "cooperate" ? 5 : choice == "demand" ? -8 : 0) &&
                state.shenTrust == 0 && state.cuedStatementId == OpeningStory.Intro &&
                state.seenDialogues.Contains("ACT1_SHEN_SLOT") && string.IsNullOrEmpty(state.activeDialogueId),
                "Incorrect branch after visiting the corridor.");
            Require(state.documents.SequenceEqual(new[] { OpeningStory.Order, OpeningStory.SlotNote }) &&
                state.viewedBacks.SequenceEqual(state.documents), "Missing documents or backs at the desk.");
        }

        private static void VerifyBranch(OpeningGame game, string choice)
        {
            var state = game.State;
            var reply = choice == "cooperate" ? "ACT1_CHEN_WELCOME" :
                choice == "demand" ? "ACT1_CHEN_LOCK" : "ACT1_CHEN_WATCH";
            int trust = choice == "cooperate" ? 5 : choice == "demand" ? -8 : 0;
            Require(state.act == 1 && state.chenTrust == trust && state.shenTrust == 0, "Incorrect trust or act.");
            Require(state.documents.SequenceEqual(new[] { OpeningStory.Order }) &&
                state.viewedBacks.SequenceEqual(new[] { OpeningStory.Order }), "Incorrect evidence or reverse side.");
            Require(state.seenDialogues.Count == 3 && state.seenDialogues.Contains(reply) &&
                state.seenDialogues.Contains("ACT2_ORDER_BACK") && state.seenDialogues.Contains(OpeningStory.Intro),
                "Another shift's dialogue history leaked into this run.");
            Require(state.cuedStatementId == OpeningStory.Intro && state.activeDialogueId == OpeningStory.Intro,
                "Incorrect cued clip or active broadcast.");
        }

        private static void Aim(FirstPersonPlayer player, Vector3 feet, Vector3 target)
        {
            var angles = Quaternion.LookRotation(target - feet - Vector3.up * 1.65f).eulerAngles;
            player.RestorePose(feet, angles.y, Mathf.DeltaAngle(0f, angles.x), false, player.FlashlightOn);
            Physics.SyncTransforms();
        }

        private IEnumerator Tap(Key key)
        {
            InputSystem.QueueStateEvent(keyboard, new KeyboardState(key));
            yield return null;
            yield return null;
            InputSystem.QueueStateEvent(keyboard, new KeyboardState());
            yield return null;
            yield return null;
        }

        private IEnumerator ExitPlayer()
        {
            Application.quitting += OnQuitting;
            testingExit = true;
            Click("退出");
            yield return new WaitForSecondsRealtime(5);
            throw new InvalidOperationException("Exit button did not quit the player.");
        }

        private void OnDestroy()
        {
            if (keyboard != null && keyboard.added) InputSystem.RemoveDevice(keyboard);
        }

        internal static void Click(string caption)
        {
            var buttons = FindObjectsByType<Button>(FindObjectsSortMode.None);
            var button = buttons.SingleOrDefault(item => item.name == caption);
            Require(button != null, $"Button '{caption}' missing. Visible buttons: {string.Join(", ", buttons.Select(b => b.name))}");
            var events = EventSystem.current;
            Require(events != null && events.currentInputModule != null && button.IsInteractable(),
                $"Button '{caption}' cannot receive input.");
            Canvas.ForceUpdateCanvases();
            var rect = (RectTransform)button.transform;
            var canvas = rect.GetComponentInParent<Canvas>();
            var camera = canvas.renderMode == RenderMode.ScreenSpaceOverlay ? null : canvas.worldCamera;
            var pointer = new PointerEventData(events)
            {
                position = RectTransformUtility.WorldToScreenPoint(camera, rect.TransformPoint(rect.rect.center)),
                button = PointerEventData.InputButton.Left
            };
            var hits = new List<RaycastResult>();
            events.RaycastAll(pointer, hits);
            Require(hits.Count > 0 && ExecuteEvents.GetEventHandler<IPointerClickHandler>(hits[0].gameObject) == button.gameObject,
                $"Button '{caption}' is obscured or outside the canvas at {pointer.position}, rect={rect.rect}, " +
                $"hits={string.Join(", ", hits.Select(h => h.gameObject.name))}.");
            ExecuteEvents.Execute(button.gameObject, pointer, ExecuteEvents.pointerClickHandler);
        }

        private void OnQuitting()
        {
            if (testingExit)
                Debug.Log("SUB07_SMOKE_PASS");
        }

        private static void Require(bool condition, string message)
        {
            if (!condition)
                throw new InvalidOperationException(message);
        }
    }
}
