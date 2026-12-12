using System.Linq;
using NUnit.Framework;
using Sub07.Domain;
using static Sub07.Domain.OpeningStory;

namespace Sub07.Tests
{
    public class InvestigationTests
    {
        [Test]
        public void AllReferencesResolveAndChoiceLimitsRetainAbsence()
        {
            Assert.AreEqual(105, StationData.Dialogues.Count);
            Assert.AreEqual(279, StationData.Dialogues.Values.Sum(n => n.choices.Length));
            Assert.AreEqual(32, StationData.Evidence.Count);
            Assert.AreEqual(13, StationData.Statements.Count);
            Assert.AreEqual(10, StationData.Rooms.Count);
            Assert.AreEqual(4, StationData.Cameras.Count);
            foreach (var node in StationData.Dialogues.Values)
            {
                Assert.IsNotEmpty(node.lines);
                Assert.AreEqual(node.choices.Length, node.choices.Select(c => c.id).Distinct().Count());
                foreach (var choice in node.choices)
                    if (choice.nextNodeId != null) Assert.NotNull(Dialogue(choice.nextNodeId));
            }
            Assert.IsNull(Dialogue(Intro).choices[0].maxChenTrust);
            Assert.AreEqual(-20, Dialogue("ACT2_CHEN_THREAT").choices.Single(c => c.id == "read_lunchbox").maxChenTrust);
        }

        [TestCase(false)]
        [TestCase(true)]
        public void OverloadIsContinuousAndRetainsCorridorSwitch(bool corridor)
        {
            var s = new OpeningState();
            if (!corridor) ToggleZone(s, Corridor);
            ToggleZone(s, DormArchive);
            ToggleZone(s, Isolation);
            if (!corridor) ToggleZone(s, Exit);
            Assert.True(Overloaded(s));
            Assert.False(TickPower(s, 4.999));
            ToggleZone(s, Isolation);
            Assert.AreEqual(0, s.overloadSeconds);
            ToggleZone(s, Isolation);
            Assert.False(TickPower(s, 4.999));
            Assert.True(TickPower(s, .001));
            Assert.AreEqual(corridor ? 1 : 0, s.zones);
            Assert.AreEqual(1, s.act);
            Assert.False(TickPower(s, 120));
            Assert.True(IsValid(s));
        }

        [Test]
        public void LocksGuardOwnershipAndPermitRetryOrKey()
        {
            var s = new OpeningState();
            Assert.False(Collect(s, "DOC-LETTER"));
            Assert.False(Collect(s, "DOC-PHOTO"));
            Assert.False(UnlockArchive(s, null));
            Assert.False(UnlockDorm(s, "1141"));
            Assert.True(UnlockDorm(s, "1114"));
            Assert.False(UnlockDorm(s, "1114"));
            Assert.True(Collect(s, "DOC-LETTER"));
            Assert.False(UnlockArchive(s, "419"));
            Assert.True(UnlockArchive(s, null));
            Assert.True(Collect(s, "DOC-PHOTO"));
            Assert.False(Has(s, "CLUE-PHOTO-REFLECTION"));
            Assert.IsNull(Truth(s, "shen_guilt"));
            Assert.True(Flip(s, "DOC-PHOTO"));
            Assert.True(Has(s, "CLUE-PHOTO-REFLECTION"));
            Assert.That(Truth(s, "shen_guilt"), Does.Not.Contain("14"));
            Assert.False(Collect(s, "DOC-LEDGER"));
            Assert.True(IsValid(s));
            Assert.True(UnlockArchive(new OpeningState(), "0419"));
        }

        [Test]
        public void MedicalBackUnderUvUnlocksConfrontationWithoutTape()
        {
            var s = new OpeningState();
            Assert.False(UseRadio(s, "ACT2_CHEN_PUMP_CALL"));
            Assert.True(Collect(s, "ITEM-ZHOU-REMAINS"));
            Assert.AreEqual(2, s.act);
            Assert.AreEqual("ACT2_CHEN_PUMP_CALL", s.activeDialogueId);
            Assert.True(Collect(s, "DOC-MEDICAL"));
            Assert.True(Choose(s, s.activeDialogueId, "accuse"));
            Assert.False(Choose(s, s.activeDialogueId, "show_hand"));
            Assert.False(Scan(s, "DOC-MEDICAL", false));
            Assert.False(Scan(s, "DOC-MEDICAL", true));
            Assert.True(Flip(s, "DOC-MEDICAL"));
            Assert.False(Has(s, "CLUE-CHEN-LEFT-HAND"));
            Assert.True(Scan(s, "DOC-MEDICAL", true));
            Assert.False(Scan(s, "DOC-MEDICAL", true));
            Assert.True(Choose(s, s.activeDialogueId, "show_hand"));
            Assert.AreEqual(3, s.act);
            Assert.AreEqual(28, s.blackoutSeconds);
            Assert.AreEqual(0, s.zones);
            Assert.False(ToggleZone(s, DormArchive));
            Assert.False(UseRadio(s));
            Assert.True(IsValid(s));
        }

        [TestCase("TAPE-WANG", "slow", false)]
        [TestCase("TAPE-2001", "normal", true)]
        public void TapeNeedsPowerOwnershipSpeedAndDirection(string id, string speed, bool reverse)
        {
            var s = new OpeningState();
            string proof = Tape(id).unlocksEvidence;
            Assert.False(Decode(s, id, speed, reverse));
            Assert.True(TakeTape(s, id));
            Assert.False(Decode(s, id, speed, reverse));
            ToggleZone(s, DormArchive);
            Assert.False(Decode(s, id, speed, !reverse));
            Assert.False(Decode(s, id, "fast", reverse));
            Assert.False(Has(s, proof));
            Assert.True(Decode(s, id, speed, reverse));
            Assert.True(Has(s, proof));
            Assert.False(Decode(s, id, speed, reverse));
            Assert.AreEqual(id == "TAPE-WANG" ? 3 : 1, s.act);
            Assert.True(IsValid(s));
        }

        [Test]
        public void HintsStopAtThreeAndCctvNeverLeaksUnrecoveredFrames()
        {
            var s = new OpeningState();
            Assert.False(NextHint(s, "three-slots"));
            Assert.False(NextHint(s, "unknown"));
            for (int i = 1; i <= 3; i++)
            {
                Assert.True(NextHint(s, "lockdown"));
                Assert.AreEqual(i, HintLevel(s, "lockdown"));
            }
            Assert.False(NextHint(s, "lockdown"));
            Assert.False(RecordingClear(s, 0));
            Assert.True(RecordingClear(s, 3));
            Collect(s, "DOC-PUMP-LOG");
            Assert.True(RecordingClear(s, 0));
            Assert.False(RecordingClear(s, 1));
        }
    }
}
