using System.Collections;
using System.Linq;
using NUnit.Framework;
using Sub07.Domain;
using Sub07.Runtime;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.TestTools;
using UnityEngine.UI;

namespace Sub07.Tests
{
    public sealed class PaperInspectionTests
    {
        GameObject canvas;

        [SetUp]
        public void SetUp()
        {
            canvas = new GameObject("Test Canvas", typeof(RectTransform), typeof(Canvas));
            canvas.GetComponent<Canvas>().renderMode = RenderMode.ScreenSpaceOverlay;
        }

        [TearDown]
        public void TearDown() => Object.DestroyImmediate(canvas);

        [UnityTest]
        public IEnumerator TurnsOverWithoutMirroringAndRevealsBackOnlyOnce()
        {
            var doc = OpeningStory.Document(OpeningStory.Order);
            int backs = 0;
            var view = PaperInspection.Create((RectTransform)canvas.transform,
                Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf"), doc, () => backs++);
            var text = view.GetComponentsInChildren<Text>();
            Assert.That(text.Select(t => t.text), Does.Not.Contain(string.Join("\n", doc.backText)));
            Assert.AreEqual(0, backs);
            view.TurnOver();
            yield return new WaitForSecondsRealtime(.6f);
            Assert.True(view.ShowingBack);
            Assert.That(text.Select(t => t.text), Does.Contain(string.Join("\n", doc.backText)));
            Assert.AreEqual(1, backs);
            var print = view.transform.Find("Paper/Ink");
            Assert.Greater(Vector3.Dot(print.forward, view.transform.forward), .99f);
            view.TurnOver();
            yield return new WaitForSecondsRealtime(.6f);
            Assert.False(view.ShowingBack);
            Assert.Greater(Vector3.Dot(print.forward, view.transform.forward), .99f);
            Assert.That(text.Select(t => t.text), Does.Contain(string.Join("\n", doc.frontText)));
            view.TurnOver();
            yield return new WaitForSecondsRealtime(.6f);
            Assert.AreEqual(1, backs);
        }

        [Test]
        public void DragShowsReverseAndWheelChangesScale()
        {
            int backs = 0;
            var view = PaperInspection.Create((RectTransform)canvas.transform,
                Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf"), OpeningStory.Document(OpeningStory.SlotNote), () => backs++);
            var pointer = new PointerEventData(null) { delta = new Vector2(256, 0) };
            view.OnDrag(pointer);
            Assert.True(view.ShowingBack);
            Assert.AreEqual(1, backs);
            var sheet = view.transform.Find("Paper");
            var scale = sheet.localScale.x;
            pointer.scrollDelta = Vector2.up;
            view.OnScroll(pointer);
            Assert.Greater(sheet.localScale.x, scale);
        }
    }
}
