using System;
using System.Collections.Generic;
using System.Linq;
using NUnit.Framework;
using Sub07.Domain;
using Sub07.Runtime;
using UnityEngine;
using Object = UnityEngine.Object;

namespace Sub07.Tests
{
    public sealed class SectorTests
    {
        GameObject root;
        FirstPersonPlayer player;
        StationWorld world;
        OpeningState state;

        [SetUp]
        public void SetUp()
        {
            root = new GameObject("Geometry probe");
            var camera = new GameObject("Eye",typeof(Camera)).GetComponent<Camera>();
            camera.transform.position = new Vector3(0,1.65f,-2.2f);
            camera.enabled = false;
            player = FirstPersonPlayer.Create(camera);
            player.RouteDriven = true;
            world = root.AddComponent<StationWorld>();
            state = new OpeningState { slotNoteSlid = true };
            world.Init(player, state, new StationSettings { reducedMotion = true });
        }

        [TearDown]
        public void Clean()
        {
            if (player) Object.DestroyImmediate(player.gameObject);
            Object.DestroyImmediate(root);
        }

        void CheckModel(int count)
        {
            Assert.AreEqual(count, world.Targets.Select(t => t.Id).Distinct().Count());
            var sector = world.Sector;
            Assert.True(sector.pivots.All(p => p.anchor && p.anchor.IsChildOf(sector.transform)));
            foreach (var renderer in sector.GetComponentsInChildren<MeshRenderer>(true))
            {
                Assert.True(renderer.sharedMaterial && renderer.sharedMaterial.shader.isSupported, renderer.name);
                Assert.That(renderer.sharedMaterial.shader.name, Does.StartWith("Sub07/"));
                Assert.Greater(renderer.GetComponent<MeshFilter>().sharedMesh.vertexCount, 0);
            }
        }

        [Test]
        public void BothImportsRetainMaterialsPivotsAndAllInteractions()
        {
            CheckModel(45);
            Assert.AreEqual(15, StationData.Documents.Count);
            var ids = world.Targets.Select(t=>t.Id).ToList();
            state.act = 5;
            world.Load();
            CheckModel(10);
            ids.AddRange(world.Targets.Select(t => t.Id));
            CollectionAssert.IsSubsetOf(StationData.Documents.Keys, ids);
            CollectionAssert.IsSubsetOf(StationData.Tapes.Keys, ids);
        }

        void Stand(float x, float z, float y = 0)
        {
            player.RestorePose(new Vector3(x,y,z),0,0,false,false);
            world.Sync(true);
            Physics.SyncTransforms();
        }

        void Walk(float x, float z)
        {
            var dest = new Vector3(x,0,z);
            for (int i = 0; i < 600; i++)
            {
                var delta = dest - player.Feet;
                delta.y = 0;
                if (delta.magnitude < .05f) break;
                player.Step(new Vector2(delta.x, delta.z).normalized,Vector2.zero,false,false,false,1f/60f);
            }
            var remain = dest - player.Feet;
            remain.y = 0;
            Assert.Less(remain.magnitude,.06f, "Blocked en route to " + dest + " at " + player.Feet);
            Assert.IsNotNull(OpeningSaveStore.RoomAt(player.Feet));
        }

        [Test]
        public void AllFourDoorsAndBothLevelsCanBeTraversed()
        {
            Stand(0,-2.2f);
            Walk(0,0); Walk(7.8f,0); Walk(7.8f,-4.75f); Walk(8.88f,-5.17f);
            Walk(7.8f,-4.5f); Walk(7.8f,0); Walk(7.8f,6.2f);
            Walk(7.8f,0); Walk(14,0); Walk(14,-5.3f); Walk(16.6f,-5.32f);
            Walk(14,-5.3f); Walk(14,0); Walk(14,9.86f); Walk(6.2f,9.89f);
            Assert.True(Physics.Linecast(new Vector3(6,1,10),new Vector3(4,1,10),Physics.DefaultRaycastLayers,QueryTriggerInteraction.Ignore));
            OpeningStory.ToggleZone(state,OpeningStory.Isolation);
            world.Sync(true);
            Physics.SyncTransforms();
            Walk(.02f,9.87f);
            Assert.AreEqual("ISO-06",OpeningSaveStore.RoomAt(player.Feet));
            Walk(14,9.87f); Walk(14,0); Walk(5.86f,0);
            state.loft.inside = true;
            Stand(6.96f,.73f,5.18f);
            Walk(8.62f,.69f); Walk(10.34f,1.21f);
            Assert.AreEqual("LOFT-08",OpeningSaveStore.RoomAt(player.Feet));
            Assert.That(player.Feet.y,Is.EqualTo(5.18f).Within(.08f));
        }

        [Test]
        public void TheFourteenStepsLeadToTheShackAndBack()
        {
            state.act = 5;
            world.Load();
            Stand(19.5f,0);
            Walk(24.6f,0);
            Assert.That(player.Feet.y,Is.EqualTo(1.82f).Within(.075f));
            Walk(34,.96f); Walk(37,.96f); Walk(38,2.86f);
            Assert.AreEqual("GATE-09",OpeningSaveStore.RoomAt(player.Feet));
            Walk(37,.96f); Walk(34,.96f); Walk(24,0); Walk(19.48f,0);
            Assert.That(player.Feet.y,Is.LessThan(.075f));
        }

        [Test]
        public void EveryTargetHasAnUnobstructedReachFromSolidGround()
        {
            var seen = new HashSet<string>();
            var details = new List<string>();
            void Survey()
            {
                foreach (var item in world.Targets)
                {
                    if (seen.Contains(item.Id) || !item.gameObject.activeSelf || !item.Reach.enabled) continue;
                    float floor = world.Outside ? 1.82f : item.Pivot.room == "LOFT-08" ? 5.18f : 0;
                    Vector3 aim = item.transform.TransformPoint(item.Reach.center);
                    int bases = 0, free = 0, floors = 0;
                    string obstruction = "";
                    for (int i = 0; i < 72 && !seen.Contains(item.Id); i++)
                    {
                        float angle = (i%24) * Mathf.PI/12;
                        float distance = i < 24 ? 1.55f : i < 48 ? .85f : 2.1f;
                        float x = aim.x + Mathf.Cos(angle)*distance, z = aim.z + Mathf.Sin(angle)*distance;
                        var feet = new Vector3(x,floor,z);
                        if (OpeningSaveStore.RoomAt(feet) != item.Pivot.room) continue;
                        bases++;
                        Stand(x,z,floor);
                        var hits = Physics.OverlapCapsule(feet+Vector3.up*.38f, feet+Vector3.up*1.43f, .325f,
                            ~0, QueryTriggerInteraction.Ignore);
                        if (hits.Any(hit => hit.gameObject != player.gameObject))
                        {
                            obstruction = string.Join(",", hits.Select(h => h.name));
                            continue;
                        }
                        free++;
                        if (!Physics.Raycast(feet+Vector3.up*.2f,Vector3.down,.25f,Physics.DefaultRaycastLayers,QueryTriggerInteraction.Ignore)) continue;
                        floors++;
                        player.Eye.transform.LookAt(aim);
                        var target = InvestigationTarget.InSight(player.Eye);
                        if (target?.Id == item.Id) seen.Add(item.Id);
                        else obstruction = target?.Id ?? "no hit";
                    }
                    if (!seen.Contains(item.Id)) details.Add($"{item.Id} at {aim}/{bases}/{free}/{floors}/{obstruction} active={item.gameObject.activeInHierarchy}");
                }
            }
            Survey();
            state.dormUnlocked = state.archiveUnlocked = state.stashOpened = state.pumpOpened = true;
            world.Sync(true);
            Survey();
            state.act = 5;
            state.yard.shen = "waiting";
            world.Load();
            Survey();
            state.yard.cabinet = true;
            world.Sync(true);
            Survey();
            var all = Resources.Load<GameObject>("Station/Bunker").GetComponent<StationSector>().pivots
                .Concat(world.Sector.pivots).Where(p=>!string.IsNullOrEmpty(p.id)).Select(p=>p.id).Distinct().ToArray();
            CollectionAssert.IsEmpty(all.Except(seen), "Missing reachable interactions " + string.Join(" | ", details.Take(9)));
        }
    }
}
