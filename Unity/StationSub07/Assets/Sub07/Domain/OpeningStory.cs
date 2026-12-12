using System;
using System.Linq;

namespace Sub07.Domain
{
    public static partial class OpeningStory
    {
        public const string Order = "DOC-ORDER";
        public const string SlotNote = "DOC-SLOT-NOTE";
        public const string Intro = "ACT1_CHEN_INTRO";
        public const string PumpCall = "ACT2_CHEN_PUMP_CALL";
        public const string Unmasked = "ACT3_CHEN_UNMASKED";
        public const string Handset = "ACT3_SHEN_HANDSET";
        const string ShenSlot = "ACT1_SHEN_SLOT";
        const string OrderBack = "ACT2_ORDER_BACK";

        public static bool Visit(OpeningState s, string roomId)
        {
            if (s.act >= 3 || s.Finished) return false;
            bool corridor = roomId == "COR-02";
            bool changed = false;
            if (s.act == 1 && !s.seenDialogues.Contains(Intro) && (corridor || s.documents.Contains(Order)))
                changed = UseRadio(s);
            if (corridor && !s.slotNoteSlid)
            {
                s.slotNoteSlid = true;
                changed = true;
            }
            if (corridor && !s.InCall && !s.seenDialogues.Contains(ShenSlot)) changed = Enter(s, ShenSlot);
            return changed;
        }

        public static bool UseRadio(OpeningState s, string nodeId = null)
        {
            if (s.InCall || s.Finished || s.Sealed || s.OnSurface || s.Blackout || s.loft.inside) return false;
            nodeId ??= s.act == 4 ? "ACT4_FINAL_STANDOFF_CHEN" : Has(s, "CLUE-ZHOU-DEAD") ? PumpCall : Intro;
            switch (nodeId)
            {
                case Intro: if (s.act >= 3 || s.loft.unplugged) return false; break;
                case PumpCall: if (s.act != 2 || !Has(s, "CLUE-ZHOU-DEAD")) return false; break;
                case Handset:
                case "ACT4_FINAL_STANDOFF_SHEN": if (s.act != 4) return false; break;
                case "ACT4_FINAL_STANDOFF_CHEN": if (s.act != 4 || s.loft.unplugged) return false; break;
                case "ACT4_CHEN_LOFT": if (!HasLoftLead(s)) return false; break;
                default: return false;
            }
            return Enter(s, nodeId);
        }

        static bool Enter(OpeningState s, string nodeId)
        {
            if (s.activeDialogueId == nodeId || Dialogue(nodeId) == null) return false;
            s.activeDialogueId = nodeId;
            if (nodeId == OrderBack) Flip(s, Order);
            if (!s.seenDialogues.Contains(nodeId)) s.seenDialogues.Add(nodeId);
            return true;
        }

        public static string ShenStance(OpeningState s) =>
            s.shenTrust <= -20 ? "hostile" : s.shenTrust >= 8 ? "allied" : "cautious";

        static bool HasLoftLead(OpeningState s) => s.act == 4 && !s.Sealed &&
            (s.loft.unplugged || s.loft.blueTicket || s.loft.brassKey || s.tapes.Contains("TAPE-ZHAO") ||
             s.documents.Any(id => Document(id).roomId == "LOFT-08"));

        static bool Allowed(OpeningState s, OpeningChoice choice) =>
            (choice.requiresEvidence == null || Has(s, choice.requiresEvidence)) &&
            (choice.requiresAnyEvidence.Length == 0 || choice.requiresAnyEvidence.Any(id => Has(s, id))) &&
            choice.requiresAllEvidence.All(id => Has(s, id)) &&
            (choice.requiresContradiction == null || Solved(s, choice.requiresContradiction)) &&
            (choice.requiresSeenDialogue == null || s.seenDialogues.Contains(choice.requiresSeenDialogue)) &&
            (choice.requiresShenStance == null || ShenStance(s) == choice.requiresShenStance) &&
            (!choice.requiresMeiName || StationData.MeiWitnesses.Any(s.seenDialogues.Contains)) &&
            s.chenTrust >= (choice.minChenTrust ?? -100) && s.chenTrust <= (choice.maxChenTrust ?? 100) &&
            s.shenTrust >= (choice.minShenTrust ?? -100) && s.shenTrust <= (choice.maxShenTrust ?? 100) &&
            (!choice.triggersBlackout || Has(s, "CLUE-WANG-TAPE") ||
             (Has(s, "CLUE-ZHOU-DEAD") && Has(s, "CLUE-CHEN-LEFT-HAND")));

        public static OpeningChoice[] Choices(OpeningState s)
        {
            var node = Dialogue(s.activeDialogueId);
            if (node == null || s.Finished || (node.speaker == "GU" && !s.yard.answered))
                return Array.Empty<OpeningChoice>();
            var available = node.choices.Where(c => Allowed(s, c));
            if ((node.id == "ACT4_FINAL_STANDOFF_CHEN" || node.id == "ACT4_FINAL_STANDOFF_SHEN")
                && HasLoftLead(s))
                available = available.Append(new OpeningChoice("ask_loft", "说说北阁留下的东西。",
                    nextNodeId: node.speaker == "CHEN" ? "ACT4_CHEN_LOFT" : "ACT4_SHEN_LOFT"));
            return available.ToArray();
        }

        public static bool Choose(OpeningState s, string nodeId, string choiceId)
        {
            if (s.activeDialogueId != nodeId) return false;
            var choice = Array.Find(Choices(s), option => option.id == choiceId);
            if (choice == null) return false;
            s.activeDialogueId = null;
            s.chenTrust = Math.Max(-100, Math.Min(100, s.chenTrust + choice.chenTrustDelta));
            s.shenTrust = Math.Max(-100, Math.Min(100, s.shenTrust + choice.shenTrustDelta));
            if (nodeId == Unmasked && choice.id == "hide") s.lightsOut = true;
            if (choice.unlocksEvidence != null) Collect(s, choice.unlocksEvidence);
            if (choice.triggersBlackout) StartBlackout(s);
            else if (choice.nextNodeId != null) Enter(s, choice.nextNodeId);
            else if (choice.effect != null) ApplySurfaceChoice(s, choice.effect);
            return true;
        }
    }
}
