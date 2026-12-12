using System;
using System.Linq;
using NUnit.Framework;
using Sub07.Domain;
using static Sub07.Domain.OpeningStory;

namespace Sub07.Tests
{
    public class SurfaceTests
    {
        static OpeningState Arrive(bool ledger = false)
        {
            var s = NightShiftTests.TakeExit(SealChen, ledger: ledger);
            Assert.True(MeetShen(s));
            return s;
        }

        static void Answer(OpeningState s, params string[] responses)
        {
            foreach (string id in responses)
            {
                Assert.True(Choose(s, s.activeDialogueId, id), "Missing " + id + " at " + s.activeDialogueId);
                Assert.True(IsValid(s), "Invalid state after " + id);
            }
        }

        static void Phone(OpeningState s)
        {
            Assert.False(PickUpLandline(s));
            Assert.False(Report(s, "gate_phone"));
            Assert.True(Reconnect(s));
            Assert.True(PickUpLandline(s));
            Assert.False(Has(s, "CLUE-GU-CALL"));
            Assert.IsEmpty(Choices(s));
            Assert.True(AnswerGu(s));
            Assert.False(AnswerGu(s));
            Assert.True(Has(s, "CLUE-GU-CALL"));
        }

        [TestCase(true, "act5_dawn_witness")]
        [TestCase(false, "act5_full_reckoning")]
        public void NameMustBeHeardAndOnlyReportedClipChangesEnding(bool withdraw, string expected)
        {
            var s = Arrive();
            Answer(s, "show_photo", "take_key");
            Assert.True(Has(s, "ITEM-GATE-KEY"));
            Phone(s);
            Answer(s, "old_shift", "mei", "say_mei", "find_gate");
            Assert.AreEqual("ACT5_GU_POSTER", s.activeDialogueId);
            Assert.False(Report(s, "gate_phone"));
            Answer(s, "hang_up");
            var lineup = Lineup(s, "ACT5_GU_POSTER");
            Assert.Contains("DOC-PHOTO", lineup);
            Assert.That(lineup, Does.Not.Contain("CLUE-PHOTO-REFLECTION"));
            Assert.False(Cue(s, "ACT5_GU_POSTER", "TAPE-WANG"));
            Assert.True(Cue(s, "ACT5_GU_POSTER", "DOC-PHOTO"));
            if (withdraw) Assert.True(Withdraw(s));
            Assert.False(ReachBarrier(s));
            Assert.True(Report(s, "gate_phone"));
            Assert.False(Withdraw(s));
            Assert.False(Cue(s, "ACT5_SHEN_PHOTO", "DOC-PHOTO"));
            Assert.False(Report(s, "gate_phone"));
            Assert.True(ReachBarrier(s));
            Assert.False(ReachBarrier(s));
            Assert.AreEqual(expected, s.ending);
            Assert.AreEqual(!withdraw, EndingLines(s).Any(line => line.Contains("罗冬梅")));
            Assert.True(IsValid(s));
        }

        [TestCase(true)]
        [TestCase(false)]
        public void PhotoAloneCannotSupplyMeiAndRidgeNeedsMobile(bool ledger)
        {
            var s = Arrive(ledger);
            Answer(s, "let_pass");
            Assert.False(Report(s, "ridge_signal"));
            Assert.False(UnlockGate(s, null));
            Assert.False(UnlockGate(s, "919"));
            Assert.True(UnlockGate(s, "0919"));
            Assert.True(TakePhone(s));
            Assert.False(TakePhone(s));
            Assert.True(AnswerGu(s));
            Answer(s, "old_shift", "mei");
            Assert.False(Choices(s).Any(c => c.id == "say_mei"));
            Assert.False(Choose(s, s.activeDialogueId, "say_mei"));
            Answer(s, "hang_up");
            Assert.True(Report(s, "ridge_signal"));
            Assert.True(ReachBarrier(s));
            Assert.AreEqual(ledger ? "act5_full_reckoning" : "act5_dawn_witness", s.ending);
            Assert.True(IsValid(s));
        }

        [Test]
        public void DualSealCanWaitForDawnWithoutACall()
        {
            var s = NightShiftTests.TakeExit(SealBoth);
            Assert.False(MeetShen(s));
            Assert.True(ReachBarrier(s));
            Assert.AreEqual("act5_full_reckoning", s.ending);
            Assert.Contains(StationData.EndingDetails.dawnRound, EndingLines(s));
            Assert.True(IsValid(s));
        }

        [Test]
        public void TakingMoneyBeforeReportingDoesNotTransferClip()
        {
            var s = Arrive();
            Answer(s, "show_photo", "no_deal");
            Assert.True(Cue(s, "ACT5_SHEN_PHOTO", "DOC-PHOTO"));
            Phone(s);
            Answer(s, "terms", "take_money");
            Assert.AreEqual("act5_hushed_disappearance", s.ending);
            Assert.IsNull(ReportedClip(s));
            Assert.False(Report(s, "gate_phone"));
        }

        [TestCase(30)]
        [TestCase(144)]
        public void QuarterSecondPatrolAndConversations(int fps)
        {
            var s = Arrive();
            var quiet = new Observation("SUR-08", 26.8, 2.7, crouching: true);
            Tick(s, quiet, 5);
            Assert.AreEqual(0, s.yard.loopTick);
            Answer(s, "let_pass");
            for (int i = 0; i < fps * 8; i++) Tick(s, quiet, 1d / fps);
            Assert.AreEqual(32, s.yard.loopTick);
            Assert.AreEqual(0, s.yard.remainder, 1e-6);
            Assert.AreEqual(0, s.yard.suspicion);
            Assert.True(Divert(s, "yard_breaker"));
            Assert.False(Divert(s, "yard_breaker"));
            Tick(s, quiet, 16);
            Assert.AreEqual(32, s.yard.loopTick);
            Assert.True(Divert(s, "fuel_drums"));
            Assert.False(Divert(s, "fuel_drums"));
            Assert.True(IsValid(s));
        }

        [Test]
        public void TwoSurfaceCatchesKeepOnlyTheReportedRecording()
        {
            var s = Arrive();
            Answer(s, "show_photo", "no_deal");
            Assert.True(Cue(s, "ACT5_SHEN_PHOTO", "DOC-PHOTO"));
            Phone(s);
            Answer(s, "hang_up");
            Assert.True(Report(s, "gate_phone"));
            var splash = new Observation("SUR-08", 32.25, -4.8, moving: true, sprint: true);
            for (int i = 0; i < 600 && !s.Finished; i++) Tick(s, splash, .25);
            Assert.AreEqual(2, s.yard.catches);
            Assert.AreEqual("act5_hushed_disappearance", s.ending);
            Assert.AreEqual("ACT5_SHEN_PHOTO", ReportedClip(s)?.id);
            Assert.That(EndingLines(s), Does.Not.Contain(ReportedClip(s).coda));
            Assert.True(IsValid(s));
        }
    }
}
