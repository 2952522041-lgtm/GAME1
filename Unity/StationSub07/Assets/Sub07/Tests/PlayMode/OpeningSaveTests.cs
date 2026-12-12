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
