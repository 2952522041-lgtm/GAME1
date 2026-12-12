using NUnit.Framework;
using Sub07.Domain;

namespace Sub07.Tests
{
    public sealed class OpeningStoryTests
    {
        [TestCase("cooperate", "ACT1_CHEN_WELCOME", 5)]
        [TestCase("demand", "ACT1_CHEN_LOCK", -8)]
        [TestCase("silence", "ACT1_CHEN_WATCH", 0)]
        public void OpeningResponsesUseTheRecordedNodeAndChangeTrustOnce(string choice, string next, int trust)
        {
            var state = new OpeningState();
            Assert.That(OpeningStory.Visit(state, "CR-01"), Is.False);
            Assert.That(OpeningStory.Collect(state, OpeningStory.Order), Is.True);
            Assert.That(OpeningStory.Visit(state, "CR-01"), Is.True);
            Assert.That(state.activeDialogueId, Is.EqualTo(OpeningStory.Intro));
            Assert.That(state.seenDialogues, Does.Contain(OpeningStory.Intro));
            Assert.That(OpeningStory.Choose(state, OpeningStory.Intro, choice), Is.True);
            Assert.That(state.activeDialogueId, Is.EqualTo(next));
            Assert.That(state.seenDialogues, Does.Contain(next));
            Assert.That(OpeningStory.Choose(state, OpeningStory.Intro, choice), Is.False);
            Assert.That(state.chenTrust, Is.EqualTo(trust));
            Assert.That(state.shenTrust, Is.Zero);
            Assert.That(OpeningStory.IsValid(state), Is.True);
        }

        [Test]
        public void IntroWithoutWorkOrderRecordsClipButOffersNoMissingEvidence()
        {
            var state = new OpeningState();
            OpeningStory.Visit(state, "COR-02");
            Assert.That(state.slotNoteSlid, Is.True);
            Assert.That(state.act, Is.EqualTo(1));
            Assert.That(OpeningStory.Lineup(state), Is.Empty);
            Assert.That(OpeningStory.Cue(state, OpeningStory.Intro, OpeningStory.Order), Is.False);
            OpeningStory.Collect(state, OpeningStory.SlotNote);
            Assert.That(OpeningStory.Cue(state, OpeningStory.Intro, OpeningStory.SlotNote), Is.False);
            Assert.That(OpeningStory.Lineup(state), Is.Empty);
            OpeningStory.Collect(state, OpeningStory.Order);
            Assert.That(OpeningStory.Lineup(state), Is.EquivalentTo(new[] { OpeningStory.Order, OpeningStory.SlotNote }));
            Assert.That(OpeningStory.Cue(state, OpeningStory.Intro, OpeningStory.Order), Is.True);
            Assert.That(OpeningStory.Cue(state, OpeningStory.Intro, OpeningStory.Order), Is.False);
            Assert.That(OpeningStory.Withdraw(state), Is.True);
            Assert.That(OpeningStory.Withdraw(state), Is.False);
            Assert.That(OpeningStory.Cue(state, OpeningStory.Intro, OpeningStory.Order), Is.True);
            Assert.That(new OpeningState().seenDialogues, Is.Empty);
        }

        [Test]
        public void UnreadBackIsSeparateFromDocumentOwnershipAndHearingTheRadio()
        {
            var state = new OpeningState();
            Assert.That(OpeningStory.Collect(state, OpeningStory.SlotNote), Is.False);
            Assert.That(OpeningStory.Flip(state, OpeningStory.Order), Is.False);
            OpeningStory.Collect(state, OpeningStory.Order);
            Assert.That(state.viewedBacks, Is.Empty);
            Assert.That(OpeningStory.Lineup(state), Is.Empty);
            Assert.That(OpeningStory.Flip(state, OpeningStory.Order), Is.True);
            Assert.That(OpeningStory.Flip(state, OpeningStory.Order), Is.False);
            Assert.That(state.seenDialogues, Is.EqualTo(new[] { "ACT2_ORDER_BACK" }));
            Assert.That(state.act, Is.EqualTo(1));
            Assert.That(OpeningStory.IsValid(state), Is.True);
        }

        [TestCase("knock_back", "ACT1_SHEN_ANSWER", 6)]
        [TestCase("take_note", null, 0)]
        public void SlotChoicesAwardOneNoteAndAdvanceToActTwo(string choice, string next, int trust)
        {
            var state = new OpeningState();
            OpeningStory.Visit(state, "COR-02");
            OpeningStory.Choose(state, OpeningStory.Intro, "demand");
            OpeningStory.Choose(state, "ACT1_CHEN_LOCK", "end");
            OpeningStory.Visit(state, "COR-02");
            Assert.That(state.activeDialogueId, Is.EqualTo("ACT1_SHEN_SLOT"));
            Assert.That(OpeningStory.Choose(state, "ACT1_SHEN_SLOT", choice), Is.True);
            Assert.That(state.activeDialogueId, Is.EqualTo(next));
            Assert.That(state.shenTrust, Is.EqualTo(trust));
            Assert.That(state.act, Is.EqualTo(2));
            Assert.That(OpeningStory.Collect(state, OpeningStory.SlotNote), Is.False);
            Assert.That(state.documents, Is.EqualTo(new[] { OpeningStory.SlotNote }));
            Assert.That(OpeningStory.Visit(state, "COR-02"), Is.False);
            Assert.That(OpeningStory.IsValid(state), Is.True);
        }

        [Test]
        public void ExplicitRadioCanReplayIntroWithoutDuplicatingRecordings()
        {
            var state = new OpeningState();
            Assert.That(OpeningStory.UseRadio(state), Is.True);
            Assert.That(OpeningStory.UseRadio(state), Is.False);
            OpeningStory.Choose(state, OpeningStory.Intro, "cooperate");
            OpeningStory.Choose(state, "ACT1_CHEN_WELCOME", "last_key");
            OpeningStory.Choose(state, "ACT1_CHEN_KEY", "end");
            Assert.That(OpeningStory.UseRadio(state), Is.True);
            Assert.That(state.seenDialogues.Count, Is.EqualTo(3));
        }

        [Test]
        public void InvalidSaveCannotUnlockEvidenceOrCueAnUnheardClip()
        {
            Assert.That(OpeningStory.IsValid(null), Is.False);
            Assert.That(OpeningStory.IsValid(new OpeningState { act = 2 }), Is.False);
            Assert.That(OpeningStory.IsValid(new OpeningState { cuedStatementId = OpeningStory.Intro }), Is.False);
            Assert.That(OpeningStory.IsValid(new OpeningState { activeDialogueId = OpeningStory.Intro }), Is.False);
            Assert.That(OpeningStory.IsValid(new OpeningState { documents = null }), Is.False);
            Assert.That(OpeningStory.IsValid(new OpeningState { seenDialogues = { "unknown" } }), Is.False);
            Assert.That(OpeningStory.IsValid(new OpeningState { viewedBacks = { OpeningStory.Order } }), Is.False);
            Assert.That(OpeningStory.IsValid(new OpeningState { activeDialogueId = "", cuedStatementId = "" }), Is.True);
        }
    }
}
