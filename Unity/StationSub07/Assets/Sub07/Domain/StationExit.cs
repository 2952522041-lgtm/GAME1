using System;

namespace Sub07.Domain
{
    public static partial class OpeningStory
    {
        public const string SealChen = "SEAL_CHEN";
        public const string SealShen = "SEAL_SHEN";
        public const string SealBoth = "SEAL_BOTH";

        static bool HatchReady(OpeningState s) => s.act == 4 && !s.Finished && !s.InCall &&
            !s.loft.inside && !s.Hidden && !s.Blackout && s.seal != SealShen;

        public static bool ReleaseHatch(OpeningState s)
        {
            if (!HatchReady(s) || s.loft.released) return false;
            return s.loft.released = true;
        }

        public static bool Climb(OpeningState s)
        {
            if (!HatchReady(s)) return false;
            var p = s.search;
            var loft = s.loft;
            bool onSweep = p.Active && !s.Sealed;
            bool known = !s.Sealed && s.seenDialogues.Contains(Handset);
            if (onSweep)
            {
                if (p.phase != SearchPhase.Patrol || p.age < StationData.Timing.loft.ladderDownSec ||
                    p.age >= StationData.Timing.horror.patrolDurationSec - 1.5 || loft.lastWave == p.wave) return false;
                loft.remaining = StationData.Timing.horror.patrolDurationSec - p.age + StationData.Timing.loft.returnWalkSec;
                loft.lastWave = p.wave;
            }
            else if (!loft.released && !known) return false;
            loft.released |= known;
            loft.inside = loft.visited = true;
            loft.bolt = false;
            return true;
        }

        public static bool Descend(OpeningState s)
        {
            if (!s.loft.inside) return false;
            s.loft.inside = s.loft.bolt = false;
            s.loft.remaining = 0;
            return true;
        }

        public static bool DropBolt(OpeningState s)
        {
            if (!s.loft.inside || s.loft.bolt || s.loft.remaining <= 0) return false;
            s.loft.bolt = true;
            s.loft.remaining += StationData.Timing.loft.boltDelaySec;
            return true;
        }

        public static bool TakeHook(OpeningState s)
        {
            if (!s.loft.inside || s.Finished || s.loft.blueTicket) return false;
            s.loft.blueTicket = s.loft.brassKey = true;
            return true;
        }

        public static bool Unplug(OpeningState s)
        {
            if (!s.loft.inside || s.loft.unplugged) return false;
            return s.loft.unplugged = true;
        }

        public static bool CanSealBoth(OpeningState s) =>
            (Has(s, "CLUE-ZHOU-DEAD") || Has(s, "CLUE-WANG-TAPE")) &&
            (Has(s, "CLUE-PHOTO-REFLECTION") || Has(s, "DOC-LEDGER"));

        public static bool Seal(OpeningState s, string choice)
        {
            if (s.Finished || s.act != 4 || s.Sealed || s.InCall || s.loft.inside || s.Hidden ||
                (choice != SealChen && choice != SealShen && choice != SealBoth) ||
                (choice == SealBoth && !CanSealBoth(s))) return false;
            s.seal = choice;
            var p = s.search;
            p.phase = SearchPhase.Dormant;
            p.room = null;
            p.detected = p.phaseTime = 0;
            p.delay = choice == SealBoth ? StationData.Timing.horror.finalChaseDelaySec : 0;
            return Enter(s, choice == SealChen ? "ACT4_SEALED_CHEN" :
                choice == SealShen ? "ACT4_SEALED_SHEN" : "ACT4_SEALED_BOTH");
        }

        public static bool Mount(OpeningState s)
        {
            if (s.Finished || s.OnSurface || s.mounted || (!s.mainWheel && !s.stashOpened)) return false;
            return s.mounted = true;
        }

        public static bool CanCrank(OpeningState s) => s.act == 4 && !s.Finished && !s.InCall && !s.loft.inside &&
            !s.Hidden && s.mounted && s.Sealed && Powered(s, Exit);

        public static bool Crank(OpeningState s, bool held, double seconds)
        {
            if (!Positive(seconds) || s.Finished || s.OnSurface) return false;
            if (!held || !CanCrank(s))
            {
                s.crank = Math.Max(0, s.crank - seconds * .35);
                return false;
            }
            s.crank = Math.Min(1, s.crank + seconds / 3.5);
            if (s.crank < 1 - Eps) return false;
            s.crank = 1;
            s.search.phase = SearchPhase.Dormant;
            s.search.delay = 0;
            s.activeDialogueId = null;
            if (s.seal == SealShen)
                s.ending = s.undergroundEnding = "bad_freed_killer";
            else
            {
                bool together = s.seal == SealChen;
                if (together) TakeTape(s, "TAPE-WANG");
                s.undergroundEnding = together ? "true_dawn_escape" : "secret_seal_both";
                s.yard.shen = together ? "waiting" : "absent";
                s.act = 5;
            }
            return true;
        }
    }
}
