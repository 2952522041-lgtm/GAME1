using System.Linq;
using NUnit.Framework;
using Sub07.Domain;
using Sub07.Runtime;
using UnityEngine;

namespace Sub07.Tests
{
    public sealed class PresentationTests
    {
        [Test]
        public void SevenEndingsAndTwoLaddersHaveCompleteFiniteTracks()
        {
            var lib=StationMotion.Library;
            Assert.AreEqual(1.5f,lib.skip);
            CollectionAssert.AreEquivalent(StationData.Endings.Keys.Concat(new[]{"up","down"}),lib.clips.Select(c=>c.id));
            Assert.AreEqual(42,lib.clips.Sum(c=>c.marks.Length));
            foreach (var shot in lib.clips)
            {
                Assert.AreEqual(Mathf.RoundToInt(shot.seconds*lib.fps)+1,shot.frames.Length,shot.id);
                float previous=-1;
                foreach (var cue in shot.marks)
                {
                    Assert.That(cue.time,Is.InRange(0,shot.seconds));
                    Assert.GreaterOrEqual(cue.time,previous);
                    Assert.IsNotEmpty(cue.name);
                    previous=cue.time;
                }
                for (float t=-.1f;t<=shot.seconds+.1f;t+=1/47f)
                {
                    var pose=shot.Evaluate(t,out var look);
                    Assert.That(pose.eye.sqrMagnitude,Is.InRange(.001f,2500));
                    Assert.That((look*Vector3.forward).magnitude,Is.EqualTo(1).Within(.001f));
                    Assert.That(pose.fov,Is.InRange(62,77));
                }
            }
        }

        [Test]
        public void TheLaddersMeetAtTheSameLandings()
        {
            var a=StationMotion.Library.Track("up");
            var b=StationMotion.Library.Track("down");
            Assert.AreEqual(1.6f,a.seconds);
            Assert.AreEqual(a.frames[0].eye,b.frames.Last().eye);
            Assert.AreEqual(b.frames[0].eye,a.frames.Last().eye);
            Assert.AreEqual(1.65f,a.frames[0].eye.y);
            Assert.AreEqual(6.75f,b.frames[0].eye.y);
        }

        [Test]
        public void DriverApproachesThroughTheSlidingDoorAndLightsCut()
        {
            var shot=StationMotion.Library.Track("act5_hushed_disappearance");
            var opening=shot.Evaluate(.52f,out var look);
            Assert.Less(opening.eye.x,31.6f);
            Assert.Greater((look*Vector3.forward).x,.85f);
            Assert.Greater(opening.van,0);
            var slammed=shot.Evaluate(3.6f,out _);
            Assert.AreEqual(1,slammed.slide);
            Assert.AreEqual(0,slammed.subject.opacity);
            Assert.AreEqual(0,slammed.rain);
            Assert.AreEqual(1,shot.frames.Last().cut);
        }

        [Test]
        public void EveryPhysicalDocumentAndTapeCanBeInspected()
        {
            var scene=Resources.Load<GameObject>("Station/Exhibits").GetComponent<StationSector>();
            var expected=StationData.Documents.Keys.Concat(StationData.Tapes.Keys).Concat(new[]{"ITEM-PLAYER-PHONE","ITEM-BLUE-TICKET","wheel"});
            var models=scene.pivots.Where(p=>p.kind=="exhibit").ToArray();
            CollectionAssert.AreEquivalent(expected,models.Select(p=>p.id));
            foreach (var item in models)
            {
                var renderers=item.anchor.GetComponentsInChildren<MeshRenderer>(true);
                Assert.IsNotEmpty(renderers,item.id);
                Assert.IsTrue(renderers.All(r=>r.sharedMaterial && r.sharedMaterial.shader.isSupported),item.id);
            }
        }

        [Test]
        public void BothScenesHaveTheirOwnDoorAndTheGloveIsNotInteractive()
        {
            StationPivot[] Regions(string id) => Resources.Load<GameObject>("Station/"+id).GetComponent<StationSector>().pivots;
            var inside=Regions("Bunker");
            var outside=Regions("Yard");
            Assert.That(inside.Single(p=>p.label=="Inner airlock shutter").at.y,Is.EqualTo(2.42f));
            foreach (var limb in new[]{"Bent elbow","Boot at the ankle","Work glove"})
                Assert.AreEqual(2,inside.Count(p=>p.label==limb && p.anchor.IsChildOf(inside.Single(m=>m.label=="stalkerGroup").anchor)),limb);
            Assert.AreEqual(2,outside.Count(p=>p.label=="Sliding van door" || p.label=="Yard-side cargo door"));
            var hand=Regions("Grip");
            Assert.True(hand.All(p=>string.IsNullOrEmpty(p.id)));
            Assert.True(hand.Any(p=>p.label=="Wrist"));
            Assert.True(hand.Any(p=>p.label=="Thumb slide switch"));
            Assert.True(hand.Any(p=>p.label=="Lens edge in bezel groove" && p.anchor.GetComponentInChildren<Renderer>()));
        }
    }
}
