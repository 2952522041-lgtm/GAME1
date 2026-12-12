using System.Linq;
using NUnit.Framework;
using Sub07.Domain;
using static Sub07.Domain.OpeningStory;

namespace Sub07.Tests
{
    public class ArchiveTests
    {
        [Test]
        public void ASecondSettlementKeepsTheOriginalAndNeverUnlocksNewShiftEvidence()
        {
            var cases = new CaseArchive();
            var s = NightShiftTests.TakeExit(SealBoth);
            Assert.True(cases.Record(s));
            Assert.False(cases.Record(s));
            Assert.True(ReachBarrier(s));
            Assert.True(cases.Record(s));
            Assert.False(cases.Record(s));
            Assert.AreEqual(2, cases.runs.Count);
            Assert.True(cases.Contains("secret_seal_both"));
            Assert.True(cases.Contains("act5_full_reckoning"));
            Assert.True(cases.TimelineOpen("gate-counterfoil"));
            Assert.False(cases.TimelineOpen("unsent-letter"));
            Assert.True(cases.Valid());
            Assert.IsEmpty(Discoveries(new OpeningState()));
        }

        [Test]
        public void EveryTimelineEntryNeedsSourcesAndCanUnlock()
        {
            var archive = new CaseArchive();
            var entry = new Outcome { evidence = StationData.Evidence.Keys.Where(CaseArchive.Physical).ToArray(),
                ending = "true_dawn_escape", run = "route-1", reported = "", contradictions = new string[0] };
            foreach (var id in StationData.Timeline.Keys) Assert.False(archive.TimelineOpen(id));
            archive.runs.Add(entry);
            Assert.True(archive.Valid());
            foreach (var id in StationData.Timeline.Keys) Assert.True(archive.TimelineOpen(id), id);
            entry.reported = "ACT1_CHEN_INTRO";
            Assert.False(archive.Valid());
        }
    }
}
