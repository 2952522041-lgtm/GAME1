using NUnit.Framework;
using Sub07.Runtime;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.LowLevel;

namespace Sub07.Tests
{
    public sealed class FirstPersonPlayerTests
    {
        private readonly Vector3 origin = new Vector3(256f, 0f, 256f);
        private GameObject fixture;
        private FirstPersonPlayer player;
        private Keyboard keyboard;
#if UNITY_EDITOR
        private InputSettings.BackgroundBehavior oldBackground;
        private InputSettings.EditorInputBehaviorInPlayMode oldRouting;
#endif

        [SetUp]
        public void SetUp()
        {
#if UNITY_EDITOR
            // The batch editor has no focused Game view. Route the virtual keyboard to the
            // player buffer so edge and held-state checks observe the same input update.
            oldBackground = InputSystem.settings.backgroundBehavior;
            oldRouting = InputSystem.settings.editorInputBehaviorInPlayMode;
            InputSystem.settings.backgroundBehavior = InputSettings.BackgroundBehavior.IgnoreFocus;
            InputSystem.settings.editorInputBehaviorInPlayMode = InputSettings.EditorInputBehaviorInPlayMode.AllDeviceInputAlwaysGoesToGameView;
#endif
            keyboard = InputSystem.AddDevice<Keyboard>();
            fixture = new GameObject("Player test geometry");
            Box(new Vector3(0f, -0.25f, 0f), new Vector3(32f, 0.5f, 32f));
            var camera = new GameObject("Eye", typeof(Camera)).GetComponent<Camera>();
            camera.transform.position = origin + Vector3.up * 1.65f;
            player = FirstPersonPlayer.Create(camera);
            Physics.SyncTransforms();
        }

        [TearDown]
        public void TearDown()
        {
            Object.DestroyImmediate(player.gameObject);
            Object.DestroyImmediate(fixture);
            InputSystem.RemoveDevice(keyboard);
#if UNITY_EDITOR
            InputSystem.settings.backgroundBehavior = oldBackground;
            InputSystem.settings.editorInputBehaviorInPlayMode = oldRouting;
#endif
        }

        private void Box(Vector3 localPosition, Vector3 size)
        {
            var obj = new GameObject("Obstacle", typeof(BoxCollider));
            obj.transform.SetParent(fixture.transform, false);
            obj.transform.position = origin + localPosition;
            obj.GetComponent<BoxCollider>().size = size;
        }

        private void Advance(Vector2 axes, int frames = 60, bool crouch = false, bool sprint = false)
        {
            for (int frame = 0; frame < frames; frame++)
                player.Step(axes, Vector2.zero, crouch, sprint, false, 1f / 60f);
        }

        [TestCase(false, false, 2.45f)]
        [TestCase(false, true, 4.25f)]
        [TestCase(true, true, 1.12f)]
        public void DiagonalSpeedMatchesStraightSpeed(bool crouch, bool sprint, float expected)
        {
            Advance(Vector2.one, crouch: crouch, sprint: sprint);
            Vector3 horizontal = Vector3.ProjectOnPlane(player.Feet - origin, Vector3.up);
            Assert.That(horizontal.magnitude, Is.EqualTo(expected).Within(0.015f));
        }

        [Test]
        public void WallStopsCapsuleAndDoorwayPermitsReturn()
        {
            Box(new Vector3(-2.55f, 1f, 1.5f), new Vector3(4f, 2f, 0.25f));
            Box(new Vector3(2.55f, 1f, 1.5f), new Vector3(4f, 2f, 0.25f));
            Physics.SyncTransforms();
            player.RestorePose(origin + Vector3.right, 0f, 0f, false, true);
            Advance(Vector2.up);
            Assert.That(player.Feet.z - origin.z, Is.InRange(0.90f, 1.13f));
            Advance(Vector2.left, 24);
            Advance(Vector2.up);
            Assert.That(player.Feet.z - origin.z, Is.GreaterThan(3.1f));
            Advance(Vector2.down, 90);
            Assert.That(player.Feet.z - origin.z, Is.LessThan(0f));
        }

        [Test]
        public void ReleasingCrouchUnderDeskWaitsForClearance()
        {
            Box(new Vector3(0f, 1.40f, 1.8f), new Vector3(2f, 0.2f, 1.8f));
            Physics.SyncTransforms();
            Advance(Vector2.up, 90, crouch: true);
            Assert.That(player.Feet.z - origin.z, Is.GreaterThan(1.50f));
            Advance(Vector2.zero, 1);
            Assert.That(player.IsCrouched, Is.True);
            Assert.That(player.Eye.transform.localPosition.y, Is.EqualTo(1.05f));
            Advance(Vector2.down, 100);
            Assert.That(player.IsCrouched, Is.False);
            Assert.That(player.Eye.transform.localPosition.y, Is.EqualTo(1.65f));
        }

        [TestCase(30)]
        [TestCase(144)]
        public void SameMouseTravelGivesSameViewAtDifferentFrameRates(int frames)
        {
            for (int frame = 0; frame < frames; frame++)
                player.Step(Vector2.zero, new Vector2(400f, -100f) / frames, false, false, false, 1f / frames);
            Assert.That(player.Yaw, Is.EqualTo(0.8f * Mathf.Rad2Deg).Within(0.03f));
            Assert.That(player.Pitch, Is.EqualTo(0.2f * Mathf.Rad2Deg).Within(0.03f));
            Assert.That(Vector3.Angle(player.transform.up, Vector3.up), Is.LessThan(0.01f));
        }

        [Test]
        public void ResumeDropsHeldMovementAndFlashlightConsumesOnlyPressEdge()
        {
            SendKeys(Key.W, Key.UpArrow, Key.RightShift);
            FirstPersonPlayer.ReadKeyboard(out var axes, out var crouch, out var sprint, out var toggle);
            Assert.That(axes, Is.EqualTo(Vector2.up));
            Assert.That(sprint, Is.True);
            Assert.That(crouch || toggle, Is.False);
            player.SetExploring(false);
            player.Step(axes, Vector2.right * 200f, false, sprint, true, 1f);
            player.SetExploring(true);
            Advance(axes, 12, sprint: true);
            Assert.That(Mathf.Abs(player.Feet.z - origin.z), Is.LessThan(0.01f));
            Assert.That(player.Yaw, Is.EqualTo(0f).Within(0.01f));
            Assert.That(player.FlashlightOn, Is.True);
            SendKeys();
            Advance(Vector2.zero, 1);
            SendKeys(Key.F, Key.W);
            FirstPersonPlayer.ReadKeyboard(out axes, out crouch, out sprint, out toggle);
            Assert.That(toggle, Is.True);
            player.Step(axes, Vector2.zero, crouch, sprint, toggle, 1f / 60f);
            InputSystem.Update();
            FirstPersonPlayer.ReadKeyboard(out axes, out crouch, out sprint, out toggle);
            Assert.That(toggle, Is.False);
            player.Step(axes, Vector2.zero, crouch, sprint, toggle, 1f / 60f);
            Assert.That(player.FlashlightOn, Is.False);
            Assert.That(player.Feet.z - origin.z, Is.GreaterThan(0.05f));
        }

        [Test]
        public void RestoresFeetLookCrouchAndLight()
        {
            Vector3 feet = origin + Vector3.right * 2f;
            player.RestorePose(feet, 92f, -24f, true, false);
            Assert.That(player.Feet, Is.EqualTo(feet));
            Assert.That(player.Yaw, Is.EqualTo(92f).Within(0.01f));
            Assert.That(player.Pitch, Is.EqualTo(-24f).Within(0.01f));
            Assert.That(player.IsCrouched, Is.True);
            Assert.That(player.FlashlightOn, Is.False);
        }

        private void SendKeys(params Key[] pressed)
        {
            InputSystem.QueueStateEvent(keyboard, new KeyboardState(pressed));
            InputSystem.Update();
        }
    }
}
