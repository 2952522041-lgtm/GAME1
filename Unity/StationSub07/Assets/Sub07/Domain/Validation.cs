using System;
using System.Collections.Generic;
using System.Linq;

namespace Sub07.Domain
{
    public static partial class OpeningStory
    {
        static bool Between(double value, double low, double high) => value >= low && value <= high;
        // JsonUtility can round a freshly started fractional timer upward by
        // one double ULP. Allow a nanosecond only at its upper bound. IDs,
        // counters, coordinates, negative timers and non-finite data stay strict.
        static bool EffectTimer(double value, double duration) => Between(value,0,duration+1e-9);
        static bool UniqueKnown(List<string> ids, Func<string, bool> known) =>
            ids != null && ids.All(id => !string.IsNullOrEmpty(id) && known(id)) && ids.Distinct().Count() == ids.Count;

        public static bool IsValid(OpeningState s)
        {
            if (s == null || s.search == null || s.loft == null || s.yard == null ||
                !Between(s.act, 1, 5) || !Between(s.chenTrust, -100, 100) || !Between(s.shenTrust, -100, 100) ||
                !Between(s.elapsed, 0, double.MaxValue) || !Between(s.battery, 0, 100) || (s.notes?.Length ?? 0) > 2048 ||
                !Between(s.zones, 0, 15) || !Between(s.overloadSeconds, 0, StationData.Timing.overloadSec) ||
                !Between(s.blackoutSeconds, 0, StationData.Timing.blackoutSec) ||
                !EffectTimer(s.pumpSeconds, StationData.Timing.horror.pumpBlackoutSec) ||
                !EffectTimer(s.rattleSeconds, StationData.Timing.horror.dormRattleSec) ||
                (s.overloadSeconds > 0 && !Overloaded(s)) || (s.Blackout && s.zones != 0) ||
                !Between(s.crank, 0, 1) || (s.crank > 0 && (!s.mounted || !s.Sealed))) return false;

            if (!UniqueKnown(s.documents, StationData.Documents.ContainsKey) ||
                !UniqueKnown(s.viewedBacks, s.documents.Contains) ||
                !UniqueKnown(s.scanned, id => s.documents.Contains(id) &&
                    (Document(id).uvFrontText.Length > 0 || (s.viewedBacks.Contains(id) && Document(id).uvBackText.Length > 0))) ||
                !UniqueKnown(s.tapes, StationData.Tapes.ContainsKey) || !UniqueKnown(s.decoded, s.tapes.Contains) ||
                !UniqueKnown(s.seenDialogues, id => id == OrderBack || (Dialogue(id) != null && Dialogue(id).act <= s.act)) ||
                s.hints == null || s.hints.Count > StationData.Hints.Count * 3 ||
                s.hints.Any(id => id == null || !StationData.Hints.TryGetValue(id, out var hint) || hint.act > s.act || HintLevel(s, id) > 3))
                return false;

            bool note = s.documents.Contains(SlotNote);
            if ((!s.slotNoteSlid && (note || s.seenDialogues.Contains(ShenSlot))) ||
                s.viewedBacks.Contains(Order) != s.seenDialogues.Contains(OrderBack) ||
                (s.documents.Contains("DOC-LETTER") && !s.dormUnlocked) ||
                (s.documents.Contains("DOC-PHOTO") && !s.archiveUnlocked) ||
                s.documents.Contains("DOC-LEDGER") != s.stashOpened || (s.stashOpened && !Has(s, "CLUE-SCRATCH-STASH")) ||
                s.documents.Contains("DOC-GU-STUB") != s.yard.cabinet ||
                (s.mounted && !s.mainWheel && !s.stashOpened)) return false;
            bool unmasked = s.seenDialogues.Contains(Unmasked);
            if (unmasked != (s.act >= 3) || (unmasked && !Has(s, "CLUE-WANG-TAPE") &&
                !(Has(s, "CLUE-ZHOU-DEAD") && Has(s, "CLUE-CHEN-LEFT-HAND"))) ||
                (s.act < 3 && (s.act == 2) != (note || Has(s, "CLUE-ZHOU-DEAD"))) ||
                (s.Blackout != (s.act == 3 && !s.Finished)) || (s.Blackout && !s.search.Active)) return false;

            if (s.InCall && (s.Finished || !s.seenDialogues.Contains(s.activeDialogueId) ||
                (Dialogue(s.activeDialogueId).act == 5) != s.OnSurface)) return false;
            if (!string.IsNullOrEmpty(s.cuedStatementId) && VerifiedClip(s) == null) return false;

            var p = s.search;
            if (!Enum.IsDefined(typeof(SearchPhase), p.phase) || !Between(p.x, -5, 19) || !Between(p.z, -9.2, 11) ||
                !Between(p.forwardX, -1.001, 1.001) || !Between(p.forwardZ, -1.001, 1.001) ||
                !Between(p.breath, 0, 7.5) || !EffectTimer(p.gasp, .6) || !Between(p.delay, 0, 30) ||
                !Between(p.age, 0, double.MaxValue) || !Between(p.detected, 0, 100) || !Between(p.phaseTime, 0, 3) ||
                !Between(p.tickRemainder, 0, 120) || !Between(p.injuries, 0, 2) || p.wave < 0 ||
                (p.Active && (s.act < 3 || s.Finished || s.OnSurface)) || (p.holding && !s.Hidden) ||
                (s.Hidden && (!KnownHide(p.hide) || s.OnSurface || s.loft.inside)) ||
                (!string.IsNullOrEmpty(p.room) && !SearchRoom(p.room))) return false;

            var l = s.loft;
            if ((l.inside && (!l.visited || s.act != 4 || s.seal == SealShen)) ||
                (!l.visited && (l.unplugged || l.blueTicket || l.brassKey || s.tapes.Contains("TAPE-ZHAO") ||
                    s.documents.Any(id => Document(id).roomId == "LOFT-08"))) ||
                (s.act < 4 && (l.released || l.visited)) || !Between(l.remaining, 0, 30) ||
                (!l.inside && (l.remaining > 0 || l.bolt)) || l.lastWave > p.wave) return false;
            if (s.Sealed && (s.act < 4 || (s.seal != SealChen && s.seal != SealShen && s.seal != SealBoth) ||
                (s.seal == SealBoth && !CanSealBoth(s)))) return false;
            if (s.OnSurface)
            {
                if (!s.mounted || s.crank != 1 || !s.Sealed || s.seal == SealShen ||
                    (s.seal == SealChen && !s.tapes.Contains("TAPE-WANG")) ||
                    s.undergroundEnding != (s.seal == SealBoth ? "secret_seal_both" : "true_dawn_escape")) return false;
            }
            else if (s.Finished)
            {
                if (s.undergroundEnding != s.ending || (s.ending == "bad_killed_underground" ? p.injuries != 2 :
                    s.ending != "bad_freed_killer" || s.seal != SealShen || s.crank != 1)) return false;
            }
            else if (!string.IsNullOrEmpty(s.undergroundEnding) || p.injuries == 2) return false;
            return ValidYard(s);
        }

        static bool ValidYard(OpeningState s)
        {
            var p = s.yard;
            if (!s.OnSurface) return !p.line && !p.cabinet && !p.phone && !p.answered && !p.Reported &&
                string.IsNullOrEmpty(p.call) && string.IsNullOrEmpty(p.shen) && p.catches == 0 && p.diversionTicks == 0;
            if (s.seal == SealBoth ? p.shen != "absent" : p.shen != "waiting" && p.shen != "fled" &&
                p.shen != "distracted_driver" && p.shen != "traded_key") return false;
            var timing = StationData.Timing.patrol;
            if (!Between(p.suspicion, 0, 100) || !Between(p.loopTick, 0, 3 * timing.legTicks - 1) ||
                !Between(p.lightTick, 0, timing.lightPeriodTicks - 1) || !Between(p.remainder, 0, 120) ||
                !Between(p.catches, 0, 2) || !Between(p.grace, 0, timing.graceTicks) || p.diversionTicks < 0 ||
                (p.diversionTicks > 0 && ((p.diversion != "yard_breaker" && p.diversion != "shen_wrench" && p.diversion != "fuel_drums") ||
                p.diversionTicks > DiversionTime(p.diversion) || !Between(p.originX, 19, 41) || !Between(p.originZ, -10, 10)))) return false;
            bool called = !string.IsNullOrEmpty(p.call);
            if ((p.phone && !p.cabinet) || (p.answered && !called) ||
                (called && (p.call == "gate_phone" ? !p.line : p.call != "player_phone" || !p.phone)) ||
                (s.InCall && Dialogue(s.activeDialogueId).speaker == "GU" && !called) ||
                (p.Reported && (p.police == "gate_phone" ? !p.line || !p.answered : p.police != "ridge_signal" || !p.phone))) return false;
            if (!s.Finished) return p.catches < 2;
            if (s.ending == "act5_hushed_disappearance") return p.cause == "money" || (p.cause == "caught" && p.catches == 2);
            return (p.Reported || s.seal == SealBoth) &&
                (s.ending == "act5_dawn_witness" || s.ending == "act5_full_reckoning");
        }
    }
}
