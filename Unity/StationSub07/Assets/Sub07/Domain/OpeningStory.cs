using System;
using System.Collections.Generic;
using System.Linq;

namespace Sub07.Domain
{
    public static partial class OpeningStory
    {
        public const string Order = "DOC-ORDER";
        public const string SlotNote = "DOC-SLOT-NOTE";
        public const string Intro = "ACT1_CHEN_INTRO";
        private const string ShenSlot = "ACT1_SHEN_SLOT";
        private const string OrderBack = "ACT2_ORDER_BACK";

        public static OpeningDocument Document(string id) =>
            id != null && Documents.TryGetValue(id, out var document) ? document : null;

        public static OpeningDialogue Dialogue(string id) =>
            id != null && Dialogues.TryGetValue(id, out var dialogue) ? dialogue : null;

        // Entry cues run when control returns to exploration, including after a conversation.
        public static bool Visit(OpeningState s, string roomId)
        {
            bool corridor = roomId == "COR-02";
            bool changed = false;
            if (s.act == 1 && !s.seenDialogues.Contains(Intro) && (corridor || s.documents.Contains(Order)))
                changed = UseRadio(s);

            if (corridor && !s.slotNoteSlid)
            {
                s.slotNoteSlid = true;
                changed = true;
            }

            if (corridor && string.IsNullOrEmpty(s.activeDialogueId) && !s.seenDialogues.Contains(ShenSlot))
                changed = Enter(s, ShenSlot);
            return changed;
        }

        public static bool UseRadio(OpeningState s) => Enter(s, Intro);

        public static bool Collect(OpeningState s, string docId)
        {
            if (Document(docId) == null || s.documents.Contains(docId) || (docId == SlotNote && !s.slotNoteSlid))
                return false;

            s.documents.Add(docId);
            if (docId == SlotNote)
            {
                s.act = 2;
                if (string.IsNullOrEmpty(s.activeDialogueId) && !s.seenDialogues.Contains(ShenSlot))
                    Enter(s, ShenSlot);
            }
            return true;
        }

        public static bool Flip(OpeningState s, string docId)
        {
            if (!s.documents.Contains(docId) || s.viewedBacks.Contains(docId))
                return false;

            s.viewedBacks.Add(docId);
            if (docId == Order && !s.seenDialogues.Contains(OrderBack))
                s.seenDialogues.Add(OrderBack);
            return true;
        }

        private static bool Enter(OpeningState s, string nodeId)
        {
            if (s.activeDialogueId == nodeId)
                return false;

            s.activeDialogueId = nodeId;
            if (!s.seenDialogues.Contains(nodeId))
                s.seenDialogues.Add(nodeId);
            return true;
        }

        public static bool Choose(OpeningState s, string nodeId, string choiceId)
        {
            var node = Dialogue(nodeId);
            if (s.activeDialogueId != nodeId || node == null)
                return false;
            var choice = Array.Find(node.choices, option => option.id == choiceId);
            if (choice == null)
                return false;

            s.activeDialogueId = null;
            s.chenTrust = Math.Max(-100, Math.Min(100, s.chenTrust + choice.chenTrustDelta));
            s.shenTrust = Math.Max(-100, Math.Min(100, s.shenTrust + choice.shenTrustDelta));
            if (choice.unlocksEvidence != null)
                Collect(s, choice.unlocksEvidence);
            if (choice.nextNodeId != null)
                Enter(s, choice.nextNodeId);
            return true;
        }

        public static string[] Lineup(OpeningState s) =>
            s.seenDialogues.Contains(Intro) && s.documents.Contains(Statement.proof)
                ? s.documents.ToArray() : Array.Empty<string>();

        public static bool Cue(OpeningState s, string statementId, string proofId)
        {
            if (statementId != Intro || proofId != Statement.proof || !s.seenDialogues.Contains(Intro) ||
                !s.documents.Contains(proofId) || s.cuedStatementId == statementId)
                return false;
            s.cuedStatementId = statementId;
            return true;
        }

        public static bool Withdraw(OpeningState s)
        {
            if (string.IsNullOrEmpty(s.cuedStatementId))
                return false;
            s.cuedStatementId = null;
            return true;
        }

        public static bool IsValid(OpeningState s)
        {
            if (s == null || s.chenTrust < -100 || s.chenTrust > 100 || s.shenTrust < -100 || s.shenTrust > 100)
                return false;
            if (!UniqueKnown(s.documents, id => Document(id) != null) ||
                !UniqueKnown(s.viewedBacks, s.documents.Contains) ||
                !UniqueKnown(s.seenDialogues, id => id == OrderBack || Dialogue(id) != null))
                return false;

            bool note = s.documents.Contains(SlotNote);
            if (s.act != (note ? 2 : 1) || (!s.slotNoteSlid && (note || s.seenDialogues.Contains(ShenSlot))))
                return false;
            if (s.viewedBacks.Contains(Order) != s.seenDialogues.Contains(OrderBack))
                return false;
            if (!string.IsNullOrEmpty(s.activeDialogueId) &&
                (Dialogue(s.activeDialogueId) == null || !s.seenDialogues.Contains(s.activeDialogueId)))
                return false;
            return string.IsNullOrEmpty(s.cuedStatementId) ||
                (s.cuedStatementId == Intro && s.seenDialogues.Contains(Intro) && s.documents.Contains(Statement.proof));
        }

        private static bool UniqueKnown(List<string> ids, Func<string, bool> known) =>
            ids != null && ids.All(id => id != null && known(id)) && ids.Distinct().Count() == ids.Count;
    }
}
