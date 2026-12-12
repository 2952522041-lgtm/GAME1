using System;
using System.Collections;
using System.IO;
using System.Linq;
using NUnit.Framework;
using Sub07.Domain;
using Sub07.Runtime;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.LowLevel;
using UnityEngine.SceneManagement;
using UnityEngine.TestTools;
using UnityEngine.UI;
using Object = UnityEngine.Object;

namespace Sub07.Tests
{
    public sealed class OpeningRouteTests
    {
        string directory;
        Keyboard keyboard;
        FirstPersonPlayer player;
        InputSettings.BackgroundBehavior backgroundBeforeTest;
        InputSettings.EditorInputBehaviorInPlayMode routingBeforeTest;

        [SetUp]
        public void SetUp()
        {
            directory = Path.Combine(Path.GetTempPath(), "Sub07-route-test-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(directory);
            BootMenu.OverrideSaveDirectoryForTests(directory);
            backgroundBeforeTest = InputSystem.settings.backgroundBehavior;
            routingBeforeTest = InputSystem.settings.editorInputBehaviorInPlayMode;
            InputSystem.settings.backgroundBehavior = InputSettings.BackgroundBehavior.IgnoreFocus;
            InputSystem.settings.editorInputBehaviorInPlayMode = InputSettings.EditorInputBehaviorInPlayMode.AllDeviceInputAlwaysGoesToGameView;
            keyboard = InputSystem.AddDevice<Keyboard>();
        }

        [TearDown]
        public void TearDown()
        {
            BootMenu.OverrideSaveDirectoryForTests(null);
            InputSystem.RemoveDevice(keyboard);
            InputSystem.settings.backgroundBehavior = backgroundBeforeTest;
            InputSystem.settings.editorInputBehaviorInPlayMode = routingBeforeTest;
            Directory.Delete(directory, true);
        }

        [UnityTest]
        public IEnumerator InvestigateWalkOutAndBackThenResumeAndStartIndependentShifts()
        {
            yield return SceneManager.LoadSceneAsync("Boot");
            yield return StartShift("开始夜班清场");
            Aim(new Vector3(-.74f, 0, 1.52f), new Vector3(-.74f, .85f, 2.84f));
            Assert.AreEqual(OpeningStory.Order, InvestigationTarget.InSight(player.Eye)?.Id,
                "Looking down from standing height must not hit our own capsule.");
            var blocker = new GameObject("Temporary wall in the sightline", typeof(BoxCollider));
            blocker.transform.position = player.Eye.transform.position + player.Eye.transform.forward * .7f;
            blocker.transform.localScale = new Vector3(.8f, .8f, .12f);
            Physics.SyncTransforms();
            Assert.IsNull(InvestigationTarget.InSight(player.Eye), "A wall must occlude the order.");
            yield return Tap(Key.E);
            Assert.IsNull(Object.FindFirstObjectByType<PaperInspection>(), "A wall must block the order.");
            Object.DestroyImmediate(blocker);
            Physics.SyncTransforms();

            Assert.AreEqual(OpeningStory.Order, InvestigationTarget.InSight(player.Eye)?.Id, "The clear ray must see the dispatch sheet.");
            yield return Tap(Key.E);
            var inspection = Object.FindFirstObjectByType<PaperInspection>();
            Assert.IsNotNull(inspection, "Picking up the order should open its inspection.");
            Assert.False(inspection.ShowingBack);
            var order = OpeningStory.Document(OpeningStory.Order);
            Assert.False(ActiveText().Any(t => t.Contains(order.backText[0])));
            yield return Submit("翻到另一面");
            yield return WaitUntil(() => inspection.ShowingBack, "dispatch reverse");
            Assert.True(ActiveText().Any(t => t.Contains(order.backText[0])));
            yield return Submit("收起物证");
            yield return Submit("周师傅，从哪儿查？");
            yield return Submit("松开通话键。");

            yield return Tap(Key.Tab);
            yield return Submit("记录仪摘录");
            yield return Submit(order.title);
            yield return Submit("撤下摘录");
            yield return Submit(order.title);
            yield return Submit("返回调查");

            WalkTo(1, 0);
            WalkTo(5.6f, 0);
            Assert.Greater(player.Feet.x, 5f, "The east door should admit the capsule.");
            yield return null;
            yield return Submit("踩住纸条，收好。");
            WalkTo(15.62f, .65f);
            Aim(player.Feet, new Vector3(15.62f, .05f, 1.94f));
            yield return Tap(Key.E);
            yield return Submit("收起物证");
            WalkTo(12f, 0);
            WalkTo(4.1f, 0);
            WalkTo(-.74f, 1.52f);
            yield return Tap(Key.Escape);
            yield return Submit("立即存档");
            var first = Saved();
            Assert.AreEqual("CR-01", first.roomId);
            Assert.AreEqual(2, first.story.act);
            Assert.AreEqual(5, first.story.chenTrust);
            Assert.Contains("ACT1_CHEN_WELCOME", first.story.seenDialogues);
            Assert.Contains(OpeningStory.SlotNote, first.story.documents);
            Assert.Contains(OpeningStory.Order, first.story.viewedBacks);
            Assert.AreEqual(OpeningStory.Intro, first.story.cuedStatementId);

            yield return ReturnToTitle();
            yield return StartShift("继续上次调查");
            Assert.Less(Vector3.Distance(first.feet, player.Feet), .12f);
            Assert.That(Mathf.DeltaAngle(first.yaw, player.Yaw), Is.EqualTo(0f).Within(.1f));
            Assert.That(player.Pitch, Is.EqualTo(first.pitch).Within(.1f));
            Assert.AreEqual(first.flashlightOn, player.FlashlightOn);
            yield return Tap(Key.Escape);
            yield return Submit("立即存档");
            var resumed = Saved();
            // Time passes during the fresh frames between restore and the next Escape.
            // Check those clocks independently, then compare all persistent decisions.
            Assert.That(resumed.story.elapsed, Is.InRange(first.story.elapsed, first.story.elapsed + 3));
            Assert.That(resumed.story.battery, Is.EqualTo(first.story.battery).Within(1));
            Assert.That(resumed.story.search.tickRemainder, Is.InRange(0d,.05d));
            resumed.story.elapsed = first.story.elapsed;
            resumed.story.battery = first.story.battery;
            resumed.story.search.tickRemainder = first.story.search.tickRemainder;
            Assert.AreEqual(JsonUtility.ToJson(first.story), JsonUtility.ToJson(resumed.story));
            yield return ReturnToTitle();

            // The other two answers run from the same slot to catch cross-run trust or recorder leakage.
            yield return RespondOnFreshShift("谁锁的门？", "ACT1_CHEN_LOCK", -8);
            yield return RespondOnFreshShift("等他先说。", "ACT1_CHEN_WATCH", 0);
        }

        IEnumerator RespondOnFreshShift(string response, string expectedNode, int trust)
        {
            yield return Submit("开始夜班清场");
            yield return StartShift("开始新调查");
            Aim(new Vector3(3.50f, 0, 2.63f), new Vector3(4.73f, 1.55f, 2.63f));
            yield return Tap(Key.E);
            yield return Submit(response);
            yield return Submit("松开通话键。");
            yield return Tap(Key.Escape);
            yield return Submit("立即存档");
            var state = Saved().story;
            Assert.AreEqual(1, state.act);
            Assert.AreEqual(trust, state.chenTrust);
            Assert.That(state.seenDialogues, Is.EquivalentTo(new[] { OpeningStory.Intro, expectedNode }));
            Assert.IsEmpty(state.documents);
            Assert.That(state.cuedStatementId, Is.Null.Or.Empty);
            yield return ReturnToTitle();
        }

        static IEnumerator ReturnToTitle()
        {
            yield return Submit("返回标题");
            // LoadSceneAsync can outlive the final click. Do not release the
            // isolated slot or destroy the next fixture's canvas on activation.
            yield return WaitUntil(() => SceneManager.GetActiveScene().name == "Boot" &&
                FindButton("继续上次调查") != null && Object.FindFirstObjectByType<OpeningGame>() == null,
                "return to a fully loaded title");
            yield return null;
        }

        OpeningSave Saved()
        {
            Assert.True(new OpeningSaveStore(directory).TryLoad(out var save, out string message), message);
            return save;
        }

        void Aim(Vector3 feet, Vector3 target)
        {
            var angles = Quaternion.LookRotation(target - feet - Vector3.up * 1.65f).eulerAngles;
            player.RestorePose(feet, angles.y, Mathf.DeltaAngle(0, angles.x), false, player.FlashlightOn);
            Physics.SyncTransforms();
        }

        void WalkTo(float x, float z)
        {
            var start = player.Feet;
            var target = new Vector3(x, start.y, z);
            Aim(start, target + Vector3.up * 1.65f);
            // Fixed steps use the production capsule motor; the scene supplies every wall and doorway.
            for (int frame = 0; frame < 640 && Vector3.ProjectOnPlane(target - player.Feet, Vector3.up).magnitude > .05f; frame++)
                player.Step(Vector2.up, Vector2.zero, false, false, false, 1f / 60f);
            Assert.Less(Vector3.ProjectOnPlane(target - player.Feet, Vector3.up).magnitude, .065f, "Blocked route to " + target);
        }

        IEnumerator StartShift(string caption)
        {
            yield return Submit(caption);
            yield return WaitUntil(() => SceneManager.GetActiveScene().name == "CR-01" &&
                Object.FindFirstObjectByType<FirstPersonPlayer>() != null, "the first-person room");
            player = Object.FindFirstObjectByType<FirstPersonPlayer>();
            yield return null;
        }

        IEnumerator Tap(Key key)
        {
            InputSystem.QueueStateEvent(keyboard, new KeyboardState(key));
            yield return null;
            yield return null;
            InputSystem.QueueStateEvent(keyboard, new KeyboardState());
            yield return null;
            yield return null;
        }

        static string[] ActiveText() => Object.FindObjectsByType<Text>(FindObjectsSortMode.None).Select(t => t.text).ToArray();

        static Button FindButton(string caption) => Object.FindObjectsByType<Button>(FindObjectsSortMode.None)
            .FirstOrDefault(b => b.IsInteractable() && b.GetComponentInChildren<Text>()?.text == caption);

        static IEnumerator Submit(string caption)
        {
            yield return WaitUntil(() => FindButton(caption) != null, caption);
            var button = FindButton(caption);
            var events = EventSystem.current;
            Assert.NotNull(events);
            ExecuteEvents.Execute(button.gameObject, new BaseEventData(events), ExecuteEvents.submitHandler);
            yield return null;
        }

        static IEnumerator WaitUntil(Func<bool> condition, string name)
        {
            float deadline = Time.realtimeSinceStartup + 12;
            while (!condition() && Time.realtimeSinceStartup < deadline) yield return null;
            Assert.True(condition(), "Expected " + name + ". Visible UI: " + string.Join(" | ", ActiveText()));
        }
    }
}
