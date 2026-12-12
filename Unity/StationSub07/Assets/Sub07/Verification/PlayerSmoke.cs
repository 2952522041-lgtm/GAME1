using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;
using UnityEngine.SceneManagement;
using UnityEngine.UI;

namespace Sub07.Verification
{
    public sealed class PlayerSmoke : MonoBehaviour
    {
        private bool testingExit;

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
            var steps = CheckPlayer();
            while (true)
            {
                try
                {
                    if (!steps.MoveNext())
                        break;
                }
                catch (Exception error)
                {
                    testingExit = false;
                    Debug.LogError("SUB07_SMOKE_FAIL " + error);
                    Application.Quit(1);
                    break;
                }
                yield return steps.Current;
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

            Click("开始夜班清场");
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

            Click("返回标题");
            deadline = Time.realtimeSinceStartupAsDouble + 20;
            while (SceneManager.GetActiveScene().name != "Boot" && Time.realtimeSinceStartupAsDouble < deadline)
                yield return null;
            Require(SceneManager.GetActiveScene().name == "Boot", "Return did not restore Boot.");
            yield return null;
            Application.quitting += OnQuitting;
            testingExit = true;
            Click("退出");
            yield return new WaitForSecondsRealtime(5);
            throw new InvalidOperationException("Exit button did not quit the player.");
        }

        private static void Click(string caption)
        {
            var button = FindObjectsByType<Button>(FindObjectsSortMode.None).Single(item => item.name == caption);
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
