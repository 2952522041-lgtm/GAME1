using System;
using System.Linq;

namespace Sub07.Domain
{
    public static partial class OpeningStory
    {
        public const string Corridor = "ZONE_CORRIDOR";
        public const string DormArchive = "ZONE_DORM_ARC";
        public const string Isolation = "ZONE_ISO";
        public const string Exit = "ZONE_EXIT_VALVE";

        static int Bit(string id) => id switch
        {
            Corridor => 1, DormArchive => 2, Isolation => 4, Exit => 8, _ => 0
        };
        public static bool Powered(OpeningState s, string zone) => !s.Blackout && (s.zones & Bit(zone)) != 0;
        public static bool Overloaded(OpeningState s)
        {
            int count = 0;
            for (int mask = s.zones; mask > 0; mask &= mask - 1) count++;
            return count > StationData.Story.maxSafeZones;
        }

        public static bool ToggleZone(OpeningState s, string id)
        {
            int bit = Bit(id);
            if (bit == 0 || s.Finished || s.Blackout || s.OnSurface) return false;
            s.zones ^= bit;
            if (!Overloaded(s)) s.overloadSeconds = 0;
            return true;
        }

        public static bool TickPower(OpeningState s, double seconds)
        {
            if (s.Finished || s.OnSurface || !Overloaded(s) || !Positive(seconds)) return false;
            s.overloadSeconds += seconds;
            if (s.overloadSeconds + 1e-8 < StationData.Timing.overloadSec) return false;
            s.zones &= Bit(Corridor);
            s.overloadSeconds = 0;
            return true;
        }

        static bool Positive(double n) => n > 0 && !double.IsInfinity(n);

        public static bool UnlockDorm(OpeningState s, string code)
        {
            if (s.Finished || s.OnSurface || s.dormUnlocked || code != StationData.Story.dormLockerCode) return false;
            return s.dormUnlocked = true;
        }

        public static bool UnlockArchive(OpeningState s, string code)
        {
            if (s.Finished || s.OnSurface || s.archiveUnlocked) return false;
            if (code == null ? !s.dormUnlocked : code != StationData.Story.archiveCabinetCode) return false;
            return s.archiveUnlocked = true;
        }

        public static bool OpenStash(OpeningState s)
        {
            if (s.Finished || s.OnSurface || s.stashOpened || !Has(s, "CLUE-SCRATCH-STASH")) return false;
            s.stashOpened = true;
            return Collect(s, "DOC-LEDGER");
        }

        public static bool TraceBlood(OpeningState s,bool ultraviolet)
        {
            if (s.Finished || s.OnSurface || !ultraviolet || s.battery<=0 || s.bloodTrail) return false;
            return s.bloodTrail=true;
        }

        public static bool Collect(OpeningState s, string docId)
        {
            var doc = Document(docId);
            if (s.Finished || doc == null || s.documents.Contains(docId) ||
                (docId == SlotNote && !s.slotNoteSlid) || (docId == "DOC-LETTER" && !s.dormUnlocked) ||
                (docId == "DOC-PHOTO" && !s.archiveUnlocked) || (docId == "DOC-LEDGER" && !s.stashOpened) ||
                (doc.roomId == "LOFT-08" && !s.loft.inside) || (doc.roomId == "GATE-09") != s.OnSurface ||
                (docId == "DOC-GU-STUB" && !s.yard.cabinet)) return false;

            s.documents.Add(docId);
            if (docId == SlotNote || docId == "ITEM-ZHOU-REMAINS") s.act = Math.Max(2, s.act);
            if (docId == SlotNote && !s.InCall && !s.seenDialogues.Contains(ShenSlot) && s.act == 2)
                Enter(s, ShenSlot);
            if (docId == "ITEM-ZHOU-REMAINS")
            {
                s.pumpOpened = true;
                s.pumpSeconds = StationData.Timing.horror.pumpBlackoutSec;
                if (s.act == 2 && !s.InCall) UseRadio(s, PumpCall);
            }
            if (docId == "ITEM-HARDHAT") s.rattleSeconds = StationData.Timing.horror.dormRattleSec;
            return true;
        }

        public static bool Flip(OpeningState s, string docId)
        {
            if (s.Finished || !s.documents.Contains(docId) || s.viewedBacks.Contains(docId)) return false;
            s.viewedBacks.Add(docId);
            if (docId == Order && !s.seenDialogues.Contains(OrderBack)) s.seenDialogues.Add(OrderBack);
            return true;
        }

        public static bool Scan(OpeningState s, string docId, bool back)
        {
            var doc = Document(docId);
            if (s.Finished || doc == null || !s.documents.Contains(docId) || s.scanned.Contains(docId) ||
                (back && !s.viewedBacks.Contains(docId)) || (back ? doc.uvBackText : doc.uvFrontText).Length == 0)
                return false;
            s.scanned.Add(docId);
            return true;
        }

        public static bool TakeTape(OpeningState s, string id)
        {
            var tape = Tape(id);
            if (s.Finished || tape == null || s.tapes.Contains(id) || s.OnSurface ||
                (tape.roomId == "LOFT-08" && !s.loft.inside)) return false;
            s.tapes.Add(id);
            return true;
        }

        public static bool Decode(OpeningState s, string id, string speed, bool reverse)
        {
            var tape = Tape(id);
            if (s.Finished || s.OnSurface || tape == null || !s.tapes.Contains(id) || s.decoded.Contains(id) ||
                (id == "TAPE-ZHAO" ? !s.loft.inside : !Powered(s, DormArchive)) ||
                tape.requiredMode.speed != speed || tape.requiredMode.reverse != reverse) return false;
            s.decoded.Add(id);
            if (id == "TAPE-WANG" && s.act < 3) StartBlackout(s);
            return true;
        }

        static void StartBlackout(OpeningState s)
        {
            if (s.act >= 3 || s.Finished) return;
            s.act = 3;
            s.zones = 0;
            s.overloadSeconds = 0;
            s.blackoutSeconds = StationData.Timing.blackoutSec;
            s.search.phase = SearchPhase.Arriving;
            s.search.wave++;
            Enter(s, Unmasked);
        }

        // Resolve derived clues from their actual sources. Saves cannot grant a bare
        // clue independently of its document, scan, recording or completed call.
        public static bool Has(OpeningState s, string id)
        {
            if (id == null) return false;
            if (s.documents.Contains(id) || s.tapes.Contains(id)) return true;
            switch (id)
            {
                case "CLUE-BLOOD-TRAIL-UV": return s.bloodTrail;
                case "ITEM-GATE-KEY": return s.loft.brassKey || s.yard.shen == "traded_key";
                case "ITEM-BLUE-TICKET": return s.loft.blueTicket;
                case "ITEM-PLAYER-PHONE": return s.yard.phone;
                case "CLUE-GU-CALL": return s.yard.answered;
                case "CLUE-110-CALLED": return s.yard.Reported;
            }
            foreach (string tape in s.decoded) if (Tape(tape).unlocksEvidence == id) return true;
            foreach (string doc in s.documents) if (Document(doc).unlocksEvidence.Contains(id)) return true;
            foreach (string doc in s.viewedBacks) if (Document(doc).backUnlocksEvidence.Contains(id)) return true;
            foreach (string doc in s.scanned) if (Document(doc).uvUnlocksEvidence.Contains(id)) return true;
            return false;
        }

        public static string[] Discoveries(OpeningState s) => StationData.Evidence.Keys.Where(id => Has(s, id)).ToArray();

        public static bool Solved(OpeningState s, string id) =>
            StationData.Contradictions.TryGetValue(id, out var link) && Has(s, link.evidenceA) &&
            (Has(s, link.evidenceB) || Has(s, link.alternateEvidenceB));

        public static LinkSpec Compare(OpeningState s, string a, string b)
        {
            if (!Has(s, a) || !Has(s, b) || a == b) return null;
            foreach (var link in StationData.Contradictions.Values)
            {
                var other = a == link.evidenceA ? b : b == link.evidenceA ? a : null;
                if (other != null && (other == link.evidenceB || other == link.alternateEvidenceB)) return link;
            }
            return null;
        }

        public static string Truth(OpeningState s, string id)
        {
            switch (id)
            {
                case "chen_fake":
                    if (!Has(s, "CLUE-ZHOU-DEAD") && !Solved(s, "dead-zhou"))
                        return Solved(s, "left-hand-smoker") ? "职工簿上，周海用右手，陈默改用左手。谁在替谁交班？" : null;
                    if (!Has(s, "DOC-MEDICAL")) return "饭盒上刻着周海的名字。喇叭里那个人用哪只手签字？";
                    break;
                case "monthly_trap":
                    if (!Has(s, "CLUE-WANG-TAPE"))
                        return Solved(s, "monthly-bait") || Solved(s, "fresh-blood-trap")
                            ? "清场工的派工单还在开。上一班的人去了哪儿？" : null;
                    break;
                case "shen_guilt":
                    if (!Has(s, "DOC-LEDGER")) return Has(s, "CLUE-PHOTO-REFLECTION")
                        ? "玻璃倒影里，沈岚正给04号扣皮带。她为什么肯帮我？" : null;
                    if (!Has(s, "CLUE-PHOTO-REFLECTION")) return "总账里有沈岚的十四个手印。她在站里做过什么？";
                    break;
                default: return null;
            }
            return StationData.Truths[id].summary;
        }

        public static int HintLevel(OpeningState s, string id) => s.hints.Count(item => item == id);

        public static bool NextHint(OpeningState s, string id)
        {
            if (s.Finished || id == null || !StationData.Hints.TryGetValue(id, out var hint) ||
                hint.act > s.act || HintLevel(s, id) >= 3) return false;
            s.hints.Add(id);
            return true;
        }

        public static bool RecordingClear(OpeningState s, int index) => index switch
        {
            0 => Has(s, "DOC-PUMP-LOG") || Has(s, "CLUE-ZHOU-DEAD") || Has(s, "ITEM-ZHOU-REMAINS"),
            1 => Has(s, "DOC-PHOTO") || Has(s, "TAPE-2001"),
            2 => Has(s, "ITEM-HARDHAT") || Has(s, "TAPE-WANG"),
            3 => true,
            _ => false
        };
    }
}
