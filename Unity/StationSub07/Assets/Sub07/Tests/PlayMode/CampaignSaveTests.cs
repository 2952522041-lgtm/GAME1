using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using NUnit.Framework;
using Sub07.Domain;
using Sub07.Runtime;
using UnityEngine;
using static Sub07.Domain.OpeningStory;

namespace Sub07.Tests
{
    public sealed class CampaignSaveTests
    {
        string root;
        OpeningSaveStore store;

        [SetUp]
        public void CreateSlot()
        {
            root = Path.Combine(Path.GetTempPath(), "sub07-campaign-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(root);
            store = new OpeningSaveStore(root);
        }

        [TearDown]
        public void ReleaseSlot() => Directory.Delete(root, true);

        [Serializable]
        class LegacyFile { public int version; public string payload, sha256; }

        [Test]
        public void ReadsTheTwoRoomFormatWithoutInventingProgress()
        {
            const string payload = "{\"story\":{\"act\":1,\"chenTrust\":5,\"shenTrust\":0,\"slotNoteSlid\":false," +
                "\"documents\":[\"DOC-ORDER\"],\"viewedBacks\":[\"DOC-ORDER\"],\"seenDialogues\":[\"ACT2_ORDER_BACK\"]}," +
                "\"feet\":{\"x\":-0.74,\"y\":0.0,\"z\":1.52},\"pitch\":12,\"roomId\":\"CR-01\",\"flashlightOn\":true}";
            using var sha = SHA256.Create();
            var file = new LegacyFile { version = 1, payload = payload,
                sha256 = Convert.ToBase64String(sha.ComputeHash(Encoding.UTF8.GetBytes(payload))) };
            var path = Path.Combine(root, OpeningSaveStore.FileName);
            File.WriteAllText(path, JsonUtility.ToJson(file));
            Assert.True(store.TryLoad(out var save, out string error), error);
            Assert.True(save.flashlightOn);
            Assert.False(save.ultraviolet);
            Assert.AreEqual(100, save.story.battery);
            Assert.AreEqual(7.5, save.story.search.breath);
            Assert.True(Powered(save.story, Corridor));
            Assert.True(save.story.viewedBacks.Contains(Order));
            Assert.True(store.TrySave(save, out error), error);
            Assert.AreEqual(2, JsonUtility.FromJson<LegacyFile>(File.ReadAllText(path)).version);
            Assert.AreEqual(1, JsonUtility.FromJson<LegacyFile>(File.ReadAllText(path + ".bak")).version);
        }

        static OpeningState ReachActFour()
        {
            var s = new OpeningState();
            Assert.True(TakeTape(s, "TAPE-WANG"));
            Assert.True(ToggleZone(s, DormArchive));
            Assert.True(Decode(s, "TAPE-WANG", "slow", false));
            Assert.True(Choose(s, Unmasked, "hide"));
            Assert.True(Hide(s, "hide_cr_desk"));
            Tick(s, new Observation("CR-01", -1.69, 2.87), 28);
            Assert.True(LeaveHide(s));
            return s;
        }

        static OpeningState EnterSurface()
        {
            var s = ReachActFour();
            Assert.True(Seal(s, SealChen));
            Assert.True(Choose(s, s.activeDialogueId, "end"));
            s.mainWheel = true;
            Assert.True(Mount(s));
            ToggleZone(s, Exit);
            Assert.True(Crank(s, true, 3.5));
            return s;
        }

        OpeningSave RoundTrip(OpeningState s, Vector3 feet, bool card = false)
        {
            var save = new OpeningSave { story = s, roomId = OpeningSaveStore.RoomAt(feet), feet = feet, showExitCard = card };
            Assert.True(store.TrySave(save, out string message), message);
            var fresh = new OpeningSaveStore(root);
            Assert.True(fresh.TryLoad(out var copy, out message), message);
            Assert.AreEqual(JsonUtility.ToJson(save), JsonUtility.ToJson(copy));
            return copy;
        }

        [Test]
        public void RestoresLoftFloorAndRejectsFloorConfusion()
        {
            var s = ReachActFour();
            Assert.True(ReleaseHatch(s));
            Assert.True(Climb(s));
            Assert.True(Unplug(s));
            Assert.True(Collect(s, "DOC-LOFT-LOG"));
            var save = RoundTrip(s, new Vector3(8, 5.18f, 0));
            Assert.AreEqual("LOFT-08", save.roomId);
            save.feet = new Vector3(8, 0, 0);
            save.roomId = "COR-02";
            Assert.False(store.TrySave(save, out _));
            save.story.loft.remaining = double.NaN;
            Assert.False(store.TrySave(save, out _));
        }

        [Test]
        public void ContinuingImmediatelyDoesNotDropOrDuplicateTheUndergroundCard()
        {
            var s=EnterSurface();
            var save=new OpeningSave {story=s, roomId="SUR-08", feet=new Vector3(19.5f,0,0), showExitCard=true};
            var writer=new StationWrites(store);
            writer.Schedule(save);
            writer.Schedule(save);
            save.showExitCard=false;
            writer.Schedule(save);
            writer.Finish();
            Assert.IsNull(writer.TakeWarning());
            var archive=store.ReadArchive(out var issue);
            Assert.IsTrue(string.IsNullOrEmpty(issue),issue);
            Assert.AreEqual(1,archive.runs.Count);
            Assert.AreEqual("true_dawn_escape",archive.runs[0].ending);
            Assert.True(store.TryLoad(out var next,out issue),issue);
            Assert.False(next.showExitCard);
        }

        [Test]
        public void RestoresRingingAndAnsweredCallsBeforeAddingSeparateReceipts()
        {
            var s = EnterSurface();
            Assert.True(store.Record(s, out _));
            var surface = RoundTrip(s, new Vector3(19.5f, 0, 0), true);
            Assert.True(surface.showExitCard);
            Assert.True(store.Record(surface.story, out _));
            Assert.True(Reconnect(s));
            Assert.True(PickUpLandline(s));
            var desk = new Vector3(38, 1.82f, 3);
            var call = RoundTrip(s, desk).story;
            Assert.IsEmpty(Choices(call));
            Assert.True(AnswerGu(call));
            call = RoundTrip(call, desk).story;
            Assert.False(AnswerGu(call));
            Assert.IsNotEmpty(Choices(call));
            Assert.True(Choose(call, call.activeDialogueId, "hang_up"));
            Assert.True(Report(call, "gate_phone"));
            Assert.True(ReachBarrier(call));
            Assert.True(store.Record(call, out _));
            var archive = store.ReadArchive(out _);
            Assert.AreEqual(2, archive.runs.Count);
            Assert.AreEqual("true_dawn_escape", archive.runs[0].ending);
            Assert.AreEqual("act5_dawn_witness", archive.runs[1].ending);
            RoundTrip(new OpeningState(), new Vector3(0,0,-2.2f));
            Assert.AreEqual(2, store.ReadArchive(out _).runs.Count);
        }

        [Test]
        public void SettingsAndHistoryDoNotReplaceCorruptOrNewerFiles()
        {
            var prefs = new StationSettings { mute = true, largeCaptions = true, brightness = 1.24f, speech = false };
            Assert.True(store.WriteSettings(prefs, out _));
            Assert.AreEqual(JsonUtility.ToJson(prefs), JsonUtility.ToJson(store.ReadSettings()));
            prefs.sensitivity = float.NaN;
            Assert.False(store.WriteSettings(prefs, out _));
            var file = Path.Combine(root, "archive.json");
            File.WriteAllText(file, "invalid");
            var s = EnterSurface();
            Assert.False(store.Record(s, out _));
            Assert.AreEqual("invalid", File.ReadAllText(file));
            File.WriteAllText(file, "{\"version\":900}");
            Assert.False(store.Record(s, out var hint));
            Assert.That(hint, Does.Contain("版本"));
            Assert.AreEqual("{\"version\":900}", File.ReadAllText(file));
        }
    }
}
