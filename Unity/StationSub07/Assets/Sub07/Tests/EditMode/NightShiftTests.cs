using System;
using System.Linq;
using NUnit.Framework;
using Sub07.Domain;
using static Sub07.Domain.OpeningStory;

namespace Sub07.Tests
{
    public class NightShiftTests
    {
        static OpeningState Blackout()
        {
            var s = new OpeningState();
            TakeTape(s, "TAPE-WANG");
            ToggleZone(s, DormArchive);
            Assert.True(Decode(s, "TAPE-WANG", "slow", false));
            Assert.True(Choose(s, Unmasked, "hide"));
            Assert.True(s.lightsOut);
            return s;
        }

        static OpeningState Survive()
        {
            var s = Blackout();
            Assert.True(Hide(s, "hide_cr_desk"));
            Tick(s, Quiet, 28);
            Assert.True(LeaveHide(s));
            Assert.AreEqual(4, s.act);
            Assert.True(IsValid(s));
            return s;
        }

        static readonly Observation Quiet = new Observation("CR-01", -1.69, 2.87);

        [TestCase(30)]
        [TestCase(144)]
        public void TimersSurviveFrameSplitsAndPause(int rate)
        {
            var s = Blackout();
            Assert.True(Hide(s, "hide_pwr_tank"));
            var input = new Observation("PWR-03", 9.81, -4.79, hold: true);
            for (int i = 0; i < 8 * rate; i++) Tick(s, input, 1d / rate);
            Assert.AreEqual(0, s.search.breath, 1e-6);
            Assert.True(s.search.exhausted);
            Assert.Greater(s.search.gasp, 0);
            Assert.False(s.search.holding);
            Tick(s, input, 12, paused: true);
            Assert.AreEqual(20, s.blackoutSeconds, 1e-5);
            LeaveHide(s);
            Assert.True(Hide(s, "hide_dorm_bunk"));
            Assert.Less(s.search.breath, .5);
            Tick(s, Quiet, 20);
            Assert.False(s.Blackout);
            Assert.AreEqual(4, s.act);
            Assert.True(Powered(s, Corridor));
            Assert.False(Powered(s, DormArchive));
            Assert.AreEqual(0, s.search.injuries);
            Assert.AreEqual(24, s.search.delay, 1e-4);
            Tick(s, Quiet, 24);
            Assert.True(s.search.Active);
            Tick(s, Quiet, 18);
            Assert.False(s.search.Active);
            Assert.AreEqual(26, s.search.delay, 1e-4);
        }

        [TestCase("hide_cr_desk")]
        [TestCase("hide_pwr_tank")]
        [TestCase("hide_dorm_bunk")]
        [TestCase("hide_arc_cabinet")]
        public void OnlyKnownSpotsAllowBreathHolding(string spot)
        {
            var s = Blackout();
            Assert.False(Hide(s, "unknown"));
            Assert.True(Hide(s, spot));
            Tick(s, new Observation("CR-01", -1.7, 2.8, hold: true), 3.5);
            Assert.AreEqual(4, s.search.breath, 1e-6);
            Assert.True(s.search.holding);
            Assert.True(LeaveHide(s));
            Assert.False(s.search.holding);
        }

        [Test]
        public void NoiseAndLightDrawSearchButCoverBlocksSight()
        {
            var s = Blackout();
            var blocked = new Observation("CR-01", 3, 0, blocked: true);
            Tick(s, blocked, 4);
            Assert.AreEqual(0, s.search.detected);
            Tick(s, new Observation("CR-01", 3, 0, moving: true, sprint: true, white: true), .5);
            CollectionAssert.Contains(new[] { SearchPhase.Approach, SearchPhase.Hunting, SearchPhase.Sweep }, s.search.phase);
            var lit = new Observation("COR-02", 6.2, 0, white: true, moving: true, sprint: true);
            for (int i = 0; i < 280 && s.search.injuries == 0; i++) Tick(s, lit, .05);
            Assert.AreEqual(1, s.search.injuries);
            Assert.False(s.Finished);
            for (int i = 0; i < 800 && !s.Finished; i++) Tick(s, lit, .05);
            Assert.AreEqual("bad_killed_underground", s.ending);
            Assert.True(IsValid(s));
        }

        [Test]
        public void TrustDelaysPatrolAndPipeHelpOccursOncePerWave()
        {
            var s = Blackout();
            s.chenTrust = 8;
            s.shenTrust = 8;
            var near = new Observation("COR-02", 6, 0);
            Assert.True(Tick(s, near, .5).HasFlag(NightEvent.Pipes));
            Assert.False(Tick(s, near, .5).HasFlag(NightEvent.Pipes));
            Hide(s, "hide_cr_desk");
            Tick(s, Quiet, 27);
            Assert.AreEqual(29, s.search.delay, .01);
            Tick(s, Quiet, 29);
            Assert.True(s.search.Active);
            Assert.False(s.search.helped);
        }

        [Test]
        public void BorrowedHatchExpiresKeepsPocketItemsAndBlocksSameWave()
        {
            var s = Survive();
            Assert.False(Climb(s));
            Tick(s, Quiet, 26);
            Assert.True(Climb(s));
            Assert.False(s.loft.released);
            Assert.True(Collect(s, "DOC-LOFT-LOG"));
            Assert.True(TakeTape(s, "TAPE-ZHAO"));
            Assert.False(Decode(s, "TAPE-ZHAO", "normal", false));
            Assert.True(Decode(s, "TAPE-ZHAO", "slow", false));
            Assert.True(DropBolt(s));
            Assert.False(DropBolt(s));
            Assert.True(Descend(s));
            Assert.False(Climb(s));
            // Finish 16 s of this sweep, wait 26 s, then allow the ladder to descend again.
            Tick(s, Quiet, 44);
            Assert.True(Climb(s));
            Assert.True(Tick(s, Quiet, 21).HasFlag(NightEvent.Slip));
            Assert.False(s.loft.inside);
            Assert.True(Has(s, "CLUE-ZHAO-VOICE"));
            Assert.True(Has(s, "DOC-LOFT-LOG"));
            Assert.True(IsValid(s));
        }

        [Test]
        public void ServiceReleaseAndGrilleSurvivePaDisconnect()
        {
            var s = Survive();
            Assert.True(ReleaseHatch(s));
            Assert.True(Climb(s));
            Assert.AreEqual(0, s.loft.remaining);
            Assert.True(Unplug(s));
            Assert.True(Descend(s));
            Assert.False(UseRadio(s));
            Assert.True(UseRadio(s, "ACT4_CHEN_LOFT"));
            Assert.False(UseRadio(s, Handset));
        }

        public static OpeningState TakeExit(string seal, bool photo = true, bool ledger = false)
        {
            var s = Survive();
            Assert.False(Seal(s, "SEAL_BOTH"));
            if (photo)
            {
                UnlockArchive(s, "0419");
                Collect(s, "DOC-PHOTO");
                Flip(s, "DOC-PHOTO");
            }
            Assert.True(Seal(s, seal));
            Assert.False(Seal(s, "SEAL_SHEN"));
            Assert.True(Choose(s, s.activeDialogueId, "end"));
            Assert.False(Mount(s));
            if (ledger)
            {
                Collect(s, "DOC-SCRATCH");
                Assert.True(OpenStash(s));
            }
            else s.mainWheel = true;
            Assert.True(Mount(s));
            Assert.False(Crank(s, true, 7));
            ToggleZone(s, Exit);
            Assert.False(Crank(s, true, 1.75));
            Assert.False(Crank(s, false, 1));
            Assert.AreEqual(.15, s.crank, 1e-7);
            Assert.True(Crank(s, true, 3));
            Assert.False(Crank(s, true, 3.5));
            Assert.True(IsValid(s));
            return s;
        }

        [TestCase("SEAL_SHEN", "bad_freed_killer", false)]
        [TestCase("SEAL_CHEN", "true_dawn_escape", true)]
        [TestCase("SEAL_BOTH", "secret_seal_both", true)]
        public void ExitProducesExactlyOneSettlement(string seal, string card, bool survives)
        {
            var s = TakeExit(seal);
            Assert.AreEqual(card, s.undergroundEnding);
            Assert.AreEqual(survives, s.OnSurface);
            Assert.AreEqual(!survives, s.Finished);
            Assert.False(s.InCall);
        }
    }
}
