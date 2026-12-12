using System;
using System.IO;
using NUnit.Framework;
using Sub07.Domain;
using Sub07.Runtime;
using UnityEngine;

namespace Sub07.Tests
{
    public sealed class OpeningSaveTests
    {
        string directory;
        OpeningSaveStore store;
        string Primary => Path.Combine(directory, OpeningSaveStore.FileName);

        [SetUp]
        public void SetUp()
        {
            directory = Path.Combine(Path.GetTempPath(), "Sub07-save-test-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(directory);
            store = new OpeningSaveStore(directory);
        }

        [TearDown]
        public void TearDown() => Directory.Delete(directory, true);

        static OpeningSave Sample() => new OpeningSave
        {
            feet = new Vector3(12, 0, -1), yaw = -37f, pitch = 16.5f,
            roomId = "COR-02", crouched = true, flashlightOn = true, story = new OpeningState()
        };

        [TestCase("ITEM-HARDHAT")]
        [TestCase("ITEM-ZHOU-REMAINS")]
        public void InitialEffectTimersSurviveTheVeryFirstPickupFrame(string id)
        {
            var save=Sample();
            var s=save.story;
            Assert.True(OpeningStory.Collect(s,id));
            Assert.True(OpeningSaveStore.Valid(save),"Live state");
            var roundTrip=JsonUtility.FromJson<OpeningSave>(JsonUtility.ToJson(save));
            Assert.True(OpeningSaveStore.Valid(roundTrip),
                $"After JSON {id} rattle {s.rattleSeconds:R} -> {roundTrip.story.rattleSeconds:R}, " +
                $"pump {s.pumpSeconds:R} -> {roundTrip.story.pumpSeconds:R}");
            Assert.True(store.TrySave(save,out var issue),issue);
            Assert.True(store.TryLoad(out var read,out issue),issue);
            Assert.Contains(id,read.story.documents);
            if (id=="ITEM-HARDHAT") s.rattleSeconds+=.000001;
            else s.pumpSeconds+=.000001;
            Assert.False(OpeningSaveStore.Valid(save),"Reject out-of-range timers, even if only a microsecond over.");
        }

        [Test]
        public void AutosavesOwnTheirEvidenceAndCannotOvertakeManualSave()
        {
            var writer=new StationWrites(store);
            var input=Sample();
            writer.Schedule(input);
            OpeningStory.Collect(input.story,OpeningStory.Order);
            input.yaw=66;
            writer.Schedule(input);
            OpeningStory.Flip(input.story,OpeningStory.Order);
            input.yaw=109;
            writer.Finish();
            Assert.IsNull(writer.TakeWarning());
            Assert.True(store.TryLoad(out var saved,out var error),error);
            Assert.AreEqual(66,saved.yaw);
            Assert.Contains(OpeningStory.Order,saved.story.documents);
            Assert.IsEmpty(saved.story.viewedBacks);
            writer.Schedule(input);
            input.yaw=177;
            Assert.IsNull(writer.SaveNow(input));
            Assert.True(store.TryLoad(out saved,out error),error);
            Assert.AreEqual(177,saved.yaw);
            Assert.Contains(OpeningStory.Order,saved.story.viewedBacks);
            File.Delete(Primary);
            Assert.True(store.TryLoad(out var backup,out error),error);
            Assert.AreEqual(109,backup.yaw);
        }

        [Test]
        public void BackgroundFailureIsReportedAndKeepsTheLastWorkingSlot()
        {
            var writer=new StationWrites(store);
            var save=Sample();
            Assert.IsNull(writer.SaveNow(save));
            save.yaw=33;
            using (File.Open(Primary+".lock",FileMode.Open,FileAccess.Write,FileShare.None))
            {
                writer.Schedule(save);
                writer.Finish();
                Assert.That(writer.TakeWarning(),Does.Contain("失败"));
                Assert.IsNull(writer.TakeWarning());
            }
            Assert.True(store.TryLoad(out var old,out var error),error);
            Assert.AreEqual(-37,old.yaw);
            writer.Schedule(save);
            writer.Finish();
            Assert.IsNull(writer.TakeWarning());
            Assert.True(store.TryLoad(out old,out error),error);
            Assert.AreEqual(33,old.yaw);
        }

        [Test]
        public void ReadsPoseAndEvidenceAcrossInstances()
        {
            Assert.False(store.TryLoad(out _, out string message));
            Assert.That(message, Is.Empty);
            var save = Sample();
            Assert.True(OpeningStory.Collect(save.story, OpeningStory.Order));
            Assert.True(OpeningStory.Flip(save.story, OpeningStory.Order));
            Assert.True(OpeningStory.UseRadio(save.story));
            Assert.True(OpeningStory.Cue(save.story, OpeningStory.Intro, OpeningStory.Order));
            Assert.True(store.TrySave(save, out message), message);

            Assert.True(new OpeningSaveStore(directory).TryLoad(out var loaded, out message), message);
            Assert.AreEqual(JsonUtility.ToJson(save), JsonUtility.ToJson(loaded));
        }

        [Test]
        public void RecoversBackupAndRetainsItWhenReplacingDamagedPrimary()
        {
            var save = Sample();
            Assert.True(store.TrySave(save, out _));
            save.yaw = 21;
            Assert.True(store.TrySave(save, out _));
            File.WriteAllText(Primary, "{");
            Assert.True(store.TryLoad(out var old, out string message));
            Assert.That(message, Does.Contain("备份"));
            Assert.AreEqual(-37f, old.yaw);
            Assert.True(store.TrySave(save, out message), message);
            File.Delete(Primary);
            Assert.True(store.TryLoad(out old, out message));
            Assert.AreEqual(-37f, old.yaw);
        }

        [TestCase(false)]
        [TestCase(true)]
        public void PreservesNewerSaveVersion(bool inBackup)
        {
            var save = Sample();
            Assert.True(store.TrySave(save, out _));
            string future = "{\"version\":42,\"future\":true}";
            File.WriteAllText(inBackup ? Primary + ".bak" : Primary, future);
            if (!inBackup)
                Assert.False(store.TryLoad(out _, out _));
            Assert.False(store.TrySave(save, out string message));
            Assert.That(message, Does.Contain("版本"));
            Assert.AreEqual(future, File.ReadAllText(inBackup ? Primary + ".bak" : Primary));
        }

        [Test]
        public void InvalidInputAndConcurrentWriterKeepOriginalSlot()
        {
            var save = Sample();
            Assert.True(store.TrySave(save, out _));
            var original = File.ReadAllBytes(Primary);
            using (File.Open(Primary + ".lock", FileMode.Open, FileAccess.Write, FileShare.None))
                Assert.False(store.TrySave(Sample(), out _));
            save.roomId = "CR-01";
            Assert.False(store.TrySave(save, out _));
            save.roomId = "COR-02";
            save.pitch = float.NaN;
            Assert.False(store.TrySave(save, out _));
            save.pitch = 15f;
            save.story.act = 4;
            Assert.False(store.TrySave(save, out _));
            CollectionAssert.AreEqual(original, File.ReadAllBytes(Primary));
        }

        [Test]
        public void StartingAnotherShiftKeepsArchiveAndReplacesRunOnly()
        {
            var archive = Path.Combine(directory, "archive.json");
            File.WriteAllText(archive, "case history");
            var first = Sample();
            OpeningStory.Collect(first.story, OpeningStory.Order);
            Assert.True(store.TrySave(first, out _));
            Assert.True(store.TrySave(Sample(), out _));
            Assert.True(store.TryLoad(out var newRun, out _));
            Assert.IsEmpty(newRun.story.documents);
            Assert.AreEqual("case history", File.ReadAllText(archive));
        }
    }
}
