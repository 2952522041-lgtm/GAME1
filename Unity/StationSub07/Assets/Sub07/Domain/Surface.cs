using System;
using System.Collections.Generic;
using System.Linq;

namespace Sub07.Domain
{
    public static partial class OpeningStory
    {
        static bool Free(OpeningState s) => s.OnSurface && !s.Finished && !s.InCall;

        public static bool MeetShen(OpeningState s) =>
            Free(s) && s.seal == SealChen && s.yard.shen == "waiting" && Enter(s, "ACT5_SHEN_RAIN_MEET");

        public static bool Reconnect(OpeningState s)
        {
            if (!Free(s) || s.yard.line) return false;
            return s.yard.line = true;
        }

        public static bool PickUpLandline(OpeningState s)
        {
            if (!Free(s) || !s.yard.line || !string.IsNullOrEmpty(s.yard.call)) return false;
            s.yard.call = "gate_phone";
            return Enter(s, "ACT5_GU_CALL");
        }

        public static bool UnlockGate(OpeningState s, string code)
        {
            if (!Free(s) || s.yard.cabinet ||
                (code == null ? !Has(s, "ITEM-GATE-KEY") : code != StationData.Story.gateCabinetCode)) return false;
            s.yard.cabinet = true;
            return Collect(s, "DOC-GU-STUB");
        }

        public static bool TakePhone(OpeningState s)
        {
            if (!Free(s) || !s.yard.cabinet || s.yard.phone) return false;
            s.yard.phone = true;
            if (string.IsNullOrEmpty(s.yard.call))
            {
                s.yard.call = "player_phone";
                Enter(s, "ACT5_GU_CALL");
            }
            return true;
        }

        public static bool AnswerGu(OpeningState s)
        {
            if (!s.OnSurface || s.Finished || s.yard.answered || string.IsNullOrEmpty(s.yard.call) ||
                s.activeDialogueId != "ACT5_GU_CALL") return false;
            return s.yard.answered = true;
        }

        static void ApplySurfaceChoice(OpeningState s, string action)
        {
            switch (action)
            {
                case "shen_leave": s.yard.shen = "fled"; break;
                case "shen_wrench":
                    s.yard.shen = "distracted_driver";
                    BeginDiversion(s, "shen_wrench");
                    break;
                case "shen_key": s.yard.shen = "traded_key"; break;
                case "gu_hush":
                    s.ending = "act5_hushed_disappearance";
                    s.yard.cause = "money";
                    break;
                case "gu_refuse": break;
            }
        }

        public static bool Report(OpeningState s, string source)
        {
            if (!Free(s) || s.yard.Reported) return false;
            if (source == "gate_phone" ? !s.yard.line || !s.yard.answered : source != "ridge_signal" || !s.yard.phone)
                return false;
            s.yard.police = source;
            return true;
        }

        static OpeningStatement VerifiedClip(OpeningState s)
        {
            var clip = Clip(s.cuedStatementId);
            return clip != null && s.seenDialogues.Contains(clip.id) && Has(s, clip.proof) ? clip : null;
        }

        public static OpeningStatement ReportedClip(OpeningState s) =>
            s.OnSurface && s.Finished && (s.yard.Reported || s.ending != "act5_hushed_disappearance")
                ? VerifiedClip(s) : null;

        public static bool ReachBarrier(OpeningState s)
        {
            if (!Free(s) || (!s.yard.Reported && s.seal != SealBoth)) return false;
            bool full = s.seal == SealBoth || (Has(s, "DOC-LEDGER") && Has(s, "DOC-GU-STUB")) ||
                (s.yard.Reported && VerifiedClip(s)?.implicatesGu == true);
            s.ending = full ? "act5_full_reckoning" : "act5_dawn_witness";
            if (s.yard.shen == "waiting") s.yard.shen = "fled";
            return true;
        }

        public static string[] EndingLines(OpeningState s)
        {
            if (!s.Finished) return Array.Empty<string>();
            var lines = new List<string>(StationData.Endings[s.ending].lines);
            var extra = StationData.EndingDetails;
            if (s.ending == "act5_hushed_disappearance")
                lines.Insert(0, s.yard.cause == "money" ? extra.money : extra.caught);
            if (s.ending == "act5_full_reckoning")
            {
                if (!s.yard.cabinet) lines.Insert(1, extra.policeDrawer);
                if (!s.yard.Reported) lines.Insert(0, extra.dawnRound);
                lines.Add(s.seal == SealBoth ? extra.both : Has(s, "DOC-LEDGER") ? extra.ledger :
                    "接警台传来一段录音。民警把顾承安的原话放给司机听，问他车里还坐过谁。");
            }
            var clip = ReportedClip(s);
            if (clip != null) lines.Add(s.ending != "act5_hushed_disappearance" ? clip.coda :
                "接警台还留着许明放过来的那段录音。值早班的人把事故簿翻回上一页，重新拨了山口的电话。");
            return lines.ToArray();
        }

        static readonly string[] Stops = { "driver_van", "fuel_shed", "gate_porch" };
        public static (double x, double z) Waypoint(string id)
        {
            var v = StationData.Waypoints[id].position;
            return (v[0], -v[2]);
        }

        public static double DistanceTo(Observation input, string id)
        {
            var point = Waypoint(id);
            return Length(input.x - point.x, input.z - point.z);
        }

        public static bool Covered(Observation input) =>
            (input.room == "GATE-09" && (input.z > .2 || input.x > 35.94)) ||
            DistanceTo(input, "pine_shadow") <= 1.6 ||
            (input.crouching && (DistanceTo(input, "drainage_ditch") <= 1.45 || DistanceTo(input, "fuel_drums") <= 1.15));

        static int DiversionTime(string source)
        {
            var d = StationData.Timing.patrol.distractionTicks;
            return source == "yard_breaker" ? d.yard_breaker : source == "shen_wrench" ? d.shen_wrench : d.fuel_drums;
        }

        public static bool Divert(OpeningState s, string source)
        {
            if (!Free(s)) return false;
            if (source == "yard_breaker")
            {
                if (s.yard.breakerOff) return false;
                s.yard.breakerOff = true;
            }
            else if (source != "fuel_drums" || s.yard.diversion == source) return false;
            BeginDiversion(s, source);
            return true;
        }

        static void BeginDiversion(OpeningState s, string source)
        {
            var p = s.yard;
            var pose = Driver(p);
            p.originX = pose.x;
            p.originZ = pose.z;
            p.suspicion = 0;
            p.diversion = source;
            p.diversionTicks = DiversionTime(source);
        }

        static (double x, double z) Mix((double x, double z) a, (double x, double z) b, double t) =>
            (a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t);

        public static (double x, double z, double yaw, double headlights) Driver(YardState p, bool smooth = true)
        {
            var timing = StationData.Timing.patrol;
            double sub = smooth ? Math.Min(1, p.remainder / timing.tickSec) : 0;
            double clock = (p.loopTick + (p.diversionTicks > 0 ? 0 : sub)) % (3 * timing.legTicks);
            int leg = (int)(clock / timing.legTicks);
            var from = Waypoint(Stops[leg]);
            var to = Waypoint(Stops[(leg + 1) % 3]);
            var point = Mix(from, to, Math.Max(0, clock % timing.legTicks - timing.inspectTicks) /
                (timing.legTicks - timing.inspectTicks));
            if (p.diversionTicks > 0)
            {
                double left = p.diversionTicks - sub;
                var target = Waypoint(p.diversion == "yard_breaker" ? "yard_breaker" : "fuel_drums");
                if (left <= 20)
                {
                    from = target;
                    to = point;
                    point = Mix(from, to, 1 - left / 20);
                }
                else
                {
                    from = (p.originX, p.originZ);
                    to = target;
                    point = Mix(from, to, Clamp((DiversionTime(p.diversion) - left - 1) / 20, 1));
                }
            }
            double sweep = (p.lightTick + sub) * 2 * Math.PI / timing.lightPeriodTicks;
            var van = Waypoint("driver_van");
            var awning = Waypoint("shaft_awning");
            // Reflect the Web yaw with the Z coordinate, including the sweeping offset.
            return (point.x, point.z, Math.Atan2(to.x - from.x, to.z - from.z) - .32 * Math.Sin(sweep * 2),
                Math.Atan2(awning.x - van.x, awning.z - van.z) - .34 * Math.Sin(sweep));
        }

        static NightEvent StepYard(OpeningState s, Observation input, double seconds)
        {
            var p = s.yard;
            if (DistanceTo(input, "shaft_awning") <= 1.3 && MeetShen(s)) return NightEvent.Call;
            var timing = StationData.Timing.patrol;
            p.remainder += seconds;
            bool shelter = Covered(input);
            bool splash = input.sprint && DistanceTo(input, "yard_puddle") <= 2.1;
            var events = NightEvent.None;
            for (int i = 0; i < 480 && p.remainder + Eps >= timing.tickSec; i++)
            {
                p.remainder = Math.Max(0, p.remainder - timing.tickSec);
                bool detected = false;
                if (!shelter && p.grace == 0 && p.diversionTicks == 0 && (splash || input.white))
                {
                    var pose = Driver(p, false);
                    double dx = input.x - pose.x, dz = input.z - pose.z, range = Length(dx, dz);
                    bool seen = input.white && !input.blocked && range <= 8 &&
                        (range < .01 || (dx * Math.Sin(pose.yaw) + dz * Math.Cos(pose.yaw) > .68 * range &&
                         -(dx * input.forwardX + dz * input.forwardZ) > .8 * range));
                    detected = seen || (splash && range <= 6);
                }
                double before = p.suspicion;
                p.suspicion = Clamp(before + (detected ? 7 : -8), 100);
                p.lightTick = (p.lightTick + 1) % timing.lightPeriodTicks;
                if (p.grace > 0) p.grace--;
                if (p.diversionTicks == 0) p.loopTick = (p.loopTick + 1) % (timing.legTicks * 3);
                else if (--p.diversionTicks == 0) p.diversion = null;
                if (before < timing.warnAt && p.suspicion >= timing.warnAt) events |= NightEvent.Alert;
                if (p.suspicion < 100) continue;
                if (++p.catches == 2)
                {
                    s.ending = "act5_hushed_disappearance";
                    p.cause = "caught";
                    p.remainder = 0;
                    return events | NightEvent.End;
                }
                p.grace = timing.graceTicks;
                p.suspicion = 0;
                shelter = true;
                events |= NightEvent.Caught;
            }
            return events;
        }
    }
}
