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
            yield return WaitForTurn(view);
            Assert.True(view.ShowingBack);
            Assert.That(text.Select(t => t.text), Does.Contain(string.Join("\n", doc.backText)));
            Assert.AreEqual(1, backs);
            var print = view.transform.Find("Paper/Ink");
            Assert.Greater(Vector3.Dot(print.forward, view.transform.forward), .99f);
            view.TurnOver();
            yield return WaitForTurn(view);
            Assert.False(view.ShowingBack);
            Assert.Greater(Vector3.Dot(print.forward, view.transform.forward), .99f);
            Assert.That(text.Select(t => t.text), Does.Contain(string.Join("\n", doc.frontText)));
            view.TurnOver();
            yield return WaitForTurn(view);
            Assert.AreEqual(1, backs);
        }

        static IEnumerator WaitForTurn(PaperInspection view)
        {
            // A slow first GPU upload can consume the whole wall-clock delay
            // before the view's first Update. Wait for the actual rotation.
            double deadline = Time.realtimeSinceStartupAsDouble + 3;
            do { yield return null; }
            while (view.Turning && Time.realtimeSinceStartupAsDouble < deadline);
            Assert.False(view.Turning, "The inspection did not finish turning.");
        }

        [Test]
        public void CrossingThePaperEdgeRevealsExactlyOnceEvenWithIrregularSteps()
        {
            int backs=0;
            var view=PaperInspection.Create((RectTransform)canvas.transform,
                Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf"),OpeningStory.Document(OpeningStory.Order),()=>backs++);
            view.TurnOver();
            view.AdvanceTurn(90f/640f);
            Assert.False(view.ShowingBack);
            Assert.AreEqual(0,backs);
            view.AdvanceTurn(.001f);
            Assert.True(view.ShowingBack);
            Assert.AreEqual(1,backs);
            view.AdvanceTurn(.14f);
            Assert.False(view.Turning);
            view.TurnOver();
            view.AdvanceTurn(.7f);
            Assert.False(view.ShowingBack);
            view.ReducedMotion=true;
            view.TurnOver();
            Assert.True(view.ShowingBack);
            Assert.False(view.Turning);
            Assert.AreEqual(1,backs);
        }

        [TestCase(1f)]
        [TestCase(1.5f)]
        public void EveryTranscriptFitsOnBothSidesAndUnderUV(float scale)
        {
            canvas.GetComponent<Canvas>().scaleFactor=scale;
            var font=Font.CreateDynamicFontFromOSFont(new[] {"Microsoft YaHei","SimHei","Noto Sans CJK SC"},32);
            try
            {
                foreach (var doc in StationData.Documents.Values)
                {
                    var view=PaperInspection.Create((RectTransform)canvas.transform,font,doc,null);
                    view.ReducedMotion=true;
                    for(int pose=0;pose<4;pose++)
                    {
                        if (pose==1 || pose==3) view.ToggleUV();
                        if (pose==2) view.TurnOver();
                        foreach(var label in view.GetComponentsInChildren<Text>())
                        {
                            if (string.IsNullOrEmpty(label.text)) continue;
                            Assert.LessOrEqual(label.preferredHeight,label.rectTransform.rect.height+.2f,
                                doc.id+" pose "+pose+" at "+scale+"x: "+label.text);
                        }
                    }
                    Object.DestroyImmediate(view.gameObject);
                }
            }
            finally { Object.DestroyImmediate(font); }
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
