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
                Require(stage == "save" || stage == "resume", "Unknown smoke stage.");
                Require(Guid.TryParse(Argument("-sub07-smoke-slot"), out _), "Save verification needs an isolated slot.");
                Require(choice == "cooperate" || choice == "demand" || choice == "silence", "Unknown opening reply.");
            }
            Click(stage == "resume" ? "继续上次调查" : "开始夜班清场");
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
            if (stage == "save")
            {
                keyboard = InputSystem.AddDevice<Keyboard>();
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
                var player = FindFirstObjectByType<FirstPersonPlayer>();
                var feet = new Vector2(player.Feet.x, player.Feet.z);
                Require(Vector2.Distance(feet, new Vector2(3.50f, 2.63f)) < .12f, "Restored feet differ at the radio.");
                Require(Mathf.Abs(Mathf.DeltaAngle(player.Yaw, 90)) < 2f && player.FlashlightOn,
                    "The orientation or light at the radio was not restored.");
                var intro = OpeningStory.Dialogue(OpeningStory.Intro);
                Require(FindObjectsByType<Text>(FindObjectsSortMode.None).Any(t => t.text == intro.lines[0]),
                    "Resumed dialogue cursor did not restore its subtitles.");
                if (Environment.GetCommandLineArgs().Contains("-sub07-smoke-voice"))
                {
                    var voice = FindFirstObjectByType<OpeningVoice>().GetComponentInChildren<AudioSource>();
                    deadline = Time.realtimeSinceStartupAsDouble + 8;
                    while (voice != null && !voice.isPlaying && Time.realtimeSinceStartupAsDouble < deadline)
                        yield return null;
                    Require(voice != null && voice.isPlaying && voice.clip != null && voice.clip.length > 1,
                        "Expected the locally synthesized broadcast to be playing.");
                    Debug.Log($"SUB07_SMOKE_VOICE rate={voice.clip.frequency} samples={voice.clip.samples}");
                }
                Debug.Log($"SUB07_RESUME_PASS choice={choice} trust={game.State.chenTrust} active={game.State.activeDialogueId} cue={game.State.cuedStatementId}");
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
            Aim(player, new Vector3(-.74f, 0, 1.52f), new Vector3(-.74f, .85f, 2.84f));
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
            Aim(player, new Vector3(3.50f, 0, 2.63f), new Vector3(4.73f, 1.55f, 2.63f));
            yield return Tap(Key.E);
            VerifyBranch(game, choice);
            game.Pause();
            yield return null;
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
            player.RestorePose(feet, angles.y, Mathf.DeltaAngle(0f, angles.x), false, true);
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

        private static void Click(string caption)
        {
            var buttons = FindObjectsByType<Button>(FindObjectsSortMode.None);
            var button = buttons.SingleOrDefault(item => item.name == caption);
            Require(button != null, $"Button '{caption}' missing. Visible buttons: {string.Join(", ", buttons.Select(b => b.name))}");
            var events = EventSystem.current;
            Require(events != null && events.currentInputModule != null && button.IsInteractable(),
                $"Button '{caption}' cannot receive input.");
            Canvas.ForceUpdateCanvases();
            var rect = (RectTransform)button.transform;
            var pointer = new PointerEventData(events)
            {
                position = RectTransformUtility.WorldToScreenPoint(null, rect.TransformPoint(rect.rect.center)),
                button = PointerEventData.InputButton.Left
            };
            var hits = new List<RaycastResult>();
            events.RaycastAll(pointer, hits);
            Require(hits.Count > 0 && ExecuteEvents.GetEventHandler<IPointerClickHandler>(hits[0].gameObject) == button.gameObject,
                $"Button '{caption}' is obscured or outside the canvas.");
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
