using System;

namespace Sub07.Domain
{
    [Flags]
    public enum NightEvent
    {
        None = 0, Overload = 1, Restored = 2, Footsteps = 4, Knock = 8, Gasp = 16, Pipes = 32,
        Hurt = 64, End = 128, Slip = 256, Warning = 512, Caught = 1024, Alert = 2048, Call = 4096
    }

    // All observations use the station's Unity floor plane (+Z towards the archives).
    public readonly struct Observation
    {
        public readonly string room;
        public readonly double x, z, forwardX, forwardZ;
        public readonly bool moving, sprint, crouching, white, uv, hold, blocked;
        public Observation(string room, double x, double z, double forwardX = 0, double forwardZ = 1,
            bool moving = false, bool sprint = false, bool crouching = false, bool white = false,
            bool uv = false, bool hold = false, bool blocked = false)
        {
            this.room = room;
            this.x = x;
            this.z = z;
            this.forwardX = forwardX;
            this.forwardZ = forwardZ;
            this.moving = moving;
            this.sprint = sprint && moving && !crouching;
            this.crouching = crouching;
            this.white = white;
            this.uv = uv;
            this.hold = hold;
            this.blocked = blocked;
        }
    }

    public static partial class OpeningStory
    {
        const double Beat = .05;
        const double Eps = 1e-8;
        const double West = 5.8;
        static double Length(double x, double z) => Math.Sqrt(x * x + z * z);
        static double Clamp(double value, double max) => Math.Min(max, Math.Max(0, value));
        static bool SearchRoom(string room) => room == "CR-01" || room == "PWR-03" ||
            room == "ARC-05" || room == "DOR-04" || room == "DUCT-07";

        public static bool Hide(OpeningState s, string id)
        {
            if (s.Finished || s.Hidden || s.InCall || s.loft.inside || s.OnSurface || !KnownHide(id)) return false;
            s.search.hide = id;
            s.lightsOut = true;
            return true;
        }

        static bool KnownHide(string id) => id == "hide_cr_desk" || id == "hide_dorm_bunk" ||
            id == "hide_pwr_tank" || id == "hide_arc_cabinet";

        public static bool LeaveHide(OpeningState s)
        {
            if (!s.Hidden) return false;
            s.search.hide = null;
            s.search.holding = false;
            return true;
        }

        static NightEvent Breathe(OpeningState s, bool hold)
        {
            var p = s.search;
            p.gasp = Math.Max(0, p.gasp - Beat);
            if (!hold) p.exhausted = false;
            p.holding = s.Hidden && hold && !p.exhausted && p.gasp <= Eps;
            if (p.holding)
            {
                p.breath = Math.Max(0, p.breath - Beat);
                if (p.breath <= Eps)
                {
                    p.holding = false;
                    p.exhausted = true;
                    p.breath = 0;
                    p.gasp = .6;
                    return NightEvent.Gasp;
                }
            }
            else if (p.gasp <= Eps && !p.exhausted) p.breath = Math.Min(7.5, p.breath + Beat * 1.5);
            return NightEvent.None;
        }

        public static NightEvent Tick(OpeningState s, Observation input, double seconds, bool paused = false)
        {
            if (paused || s.Finished || s.InCall || !Positive(seconds)) return NightEvent.None;
            var events = NightEvent.None;
            s.elapsed += seconds;
            s.battery = Clamp(s.battery + seconds * (input.uv ? -.48 : input.white ? -.29 : .14), 100);
            if (s.battery <= 0) s.lightsOut = true;
            if (s.OnSurface) return StepYard(s, input, seconds);
            s.pumpSeconds = Math.Max(0, s.pumpSeconds - seconds);
            s.rattleSeconds = Math.Max(0, s.rattleSeconds - seconds);
            if (TickPower(s, seconds))
            {
                events |= NightEvent.Overload;
                if (s.search.Active && !s.Sealed) Investigate(s.search, "PWR-03");
            }
            // Preserve the sub-step on disk. Limit work per frame, retaining any debt.
            s.search.tickRemainder += seconds;
            for (int step = 0; step < 2400 && s.search.tickRemainder + Eps >= Beat && !s.Finished; step++)
            {
                s.search.tickRemainder = Math.Max(0, s.search.tickRemainder - Beat);
                events |= Breathe(s, input.hold);
                if (s.loft.inside && s.loft.remaining > 0)
                {
                    double before = s.loft.remaining;
                    s.loft.remaining -= Beat;
                    if (s.loft.remaining <= Eps)
                    {
                        Descend(s);
                        events |= NightEvent.Slip;
                    }
                    else if (before > StationData.Timing.loft.warningSec && s.loft.remaining <= StationData.Timing.loft.warningSec)
                        events |= NightEvent.Warning;
                }
                events |= StepSearch(s, input);
            }
            return events;
        }

        static NightEvent StepSearch(OpeningState s, Observation input)
        {
            var p = s.search;
            if (!p.Active)
            {
                if (p.delay <= 0) return NightEvent.None;
                p.delay -= Beat;
                if (p.delay > Eps) return NightEvent.None;
                p.delay = p.age = p.detected = p.phaseTime = p.z = p.forwardZ = 0;
                p.x = West;
                p.forwardX = 1;
                p.phase = SearchPhase.Patrol;
                p.room = null;
                p.helped = false;
                p.wave++;
                return NightEvent.Footsteps;
            }
            p.age += Beat;
            p.phaseTime = Math.Max(0, p.phaseTime - Beat);
            bool blackout = s.Blackout;
            if (blackout) s.blackoutSeconds = Math.Max(0, s.blackoutSeconds - Beat);
            double left = blackout ? s.blackoutSeconds : StationData.Timing.horror.patrolDurationSec - p.age;
            bool final = s.seal == "SEAL_BOTH";
            if (!final && left <= Eps)
            {
                p.phase = SearchPhase.Dormant;
                p.detected = p.phaseTime = 0;
                p.room = null;
                p.delay = blackout ? StationData.Timing.horror.firstPatrolDelaySec + (s.chenTrust >= 8 ? 5 : 0)
                    : StationData.Timing.horror.patrolCooldownSec + (s.chenTrust >= 8 ? 4 : s.chenTrust <= -20 ? -3 : 0);
                if (!blackout) return NightEvent.None;
                s.blackoutSeconds = 0;
                s.act = 4;
                s.zones = Bit(Corridor);
                return NightEvent.Restored;
            }

            var events = (int)((p.age + Eps) * 20) % 48 == 24 ? NightEvent.Footsteps : NightEvent.None;
            if (!final && left <= Math.Max(1.5, (Math.Abs(p.x - West) + Math.Abs(p.z)) / 3.3 + .25))
                p.phase = SearchPhase.Return;
            if (p.phase == SearchPhase.Return || p.phase == SearchPhase.Retreat)
            {
                MoveViaHall(p, West, 0, 3.3);
                if (p.phase == SearchPhase.Retreat && p.phaseTime <= Eps) p.phase = SearchPhase.Patrol;
                return events;
            }
            double dx = input.x - p.x, dz = input.z - p.z, range = Length(dx, dz);
            if (!p.helped && !s.Sealed && s.shenTrust >= 8 && !s.loft.inside && (range <= 3 || p.detected >= 45))
            {
                p.helped = true;
                p.phase = SearchPhase.Diverted;
                p.phaseTime = 3;
                p.detected = Math.Max(0, p.detected - 35);
                p.room = null;
                events |= NightEvent.Pipes;
            }
            if (p.phase == SearchPhase.Diverted)
            {
                MoveViaHall(p, 14, 2.1, 2.85);
                if (p.phaseTime <= Eps) p.phase = SearchPhase.Patrol;
                return events;
            }
            if (p.phase == SearchPhase.Arriving)
            {
                if (p.age < 1.5) return events;
                p.phase = SearchPhase.Patrol;
            }

            bool hearing = !s.loft.inside && (input.sprint || p.gasp > Eps || (input.moving && !input.crouching && range < 5));
            bool inBeam = range < 7.5 && dx * p.forwardX + dz * p.forwardZ > range *
                (Math.Abs(p.z) > 2.2 || p.phase == SearchPhase.Sweep ? Math.Cos(.30) : .78);
            bool dark = input.crouching && !input.white && !input.uv && !input.sprint && input.room != "COR-02" &&
                (blackout || !input.moving || !inBeam);
            bool follows = p.phase == SearchPhase.Hunting;
            bool visible = !s.loft.inside && !input.blocked && !s.Hidden && !dark &&
                (inBeam || range < 1.35 || follows || (input.room == "COR-02" && Math.Abs(p.z) <= 2.2 && range < 7.5));
            bool gasp = !s.loft.inside && p.gasp > Eps && range <= 5.5;
            if (visible)
            {
                double gain = input.white || input.sprint ? 52 : 34;
                p.detected = Math.Min(100, p.detected + Beat * gain * (!s.Sealed && !follows && s.chenTrust <= -20 ? 1.12 : 1));
            }
            else if (gasp) p.detected = Math.Min(100, p.detected + Beat * 28);
            else if (s.Hidden && !p.holding && p.phase == SearchPhase.Sweep && range < 5.5)
                p.detected = p.detected > 24 ? Math.Max(24, p.detected - Beat * 44) : Math.Min(24, p.detected + Beat * 4);
            else p.detected = Math.Max(0, p.detected - Beat * (p.holding ? 68 : 44));

            if (p.detected >= 100 - Eps && range < 1.8 && (visible || gasp)) return events | Grab(s);
            if (p.detected >= 65 && (visible || gasp)) p.phase = SearchPhase.Hunting;
            if (p.phase == SearchPhase.Hunting)
            {
                if (p.detected < 5 || s.loft.inside) p.phase = SearchPhase.BackOut;
                else
                {
                    if (input.room == "COR-02" || (input.room == p.room && !input.blocked))
                        MoveDirect(p, input.x, input.z, 3.1 * Beat);
                    else if (SearchRoom(input.room))
                    {
                        p.room = input.room;
                        var target = SearchPoint(p.room);
                        MoveViaHall(p, target.x, target.z, 3.1);
                    }
                    return events;
                }
            }

            if (p.phase == SearchPhase.Patrol && SearchRoom(input.room) && !s.loft.inside &&
                (hearing || (!input.blocked && input.white && range < 8)))
            {
                Investigate(p, input.room);
                events |= NightEvent.Knock;
            }
            switch (p.phase)
            {
                case SearchPhase.Approach:
                    var spot = SearchPoint(p.room);
                    if (p.phaseTime <= Eps && MoveViaHall(p, spot.x, spot.z, 2.25))
                    {
                        p.phase = SearchPhase.Sweep;
                        p.phaseTime = 2.9;
                    }
                    break;
                case SearchPhase.Sweep:
                    double yaw = Math.Atan2(p.room == "CR-01" ? -1 : 0, Math.Sign(p.z)) + .7 * Math.Cos(Math.PI * p.phaseTime / 2.9);
                    p.forwardX = Math.Sin(yaw);
                    p.forwardZ = Math.Cos(yaw);
                    if (p.phaseTime <= Eps) p.phase = SearchPhase.BackOut;
                    break;
                case SearchPhase.BackOut:
                    if (MoveDirect(p, Math.Max(West, p.x), 0, Beat * 2.4))
                    {
                        p.phase = SearchPhase.Patrol;
                        p.room = null;
                    }
                    break;
                case SearchPhase.Patrol:
                    Patrol(p, blackout, final);
                    break;
            }
            return events;
        }

        static (double x, double z) SearchPoint(string room) => room switch
        {
            "CR-01" => (2.65, 0), "PWR-03" => (7.8, -4.4), "ARC-05" => (7.8, 4.3),
            "DOR-04" => (14, -4.45), "DUCT-07" => (14, 4), _ => (West, 0)
        };

        static void Investigate(SearchState p, string room)
        {
            p.room = room;
            p.phase = SearchPhase.Approach;
            p.phaseTime = .8;
        }

        static void Patrol(SearchState p, bool blackout, bool final)
        {
            double age = p.age % 18;
            double x = age < 3.5 ? 7.8 : age < 8 ? 14 : age < 10 ? 17.5 : age < 13 ? 14 : 7.8;
            if (blackout || final) x = p.age % 12 < 6 ? 17.5 : West;
            if (!MoveViaHall(p, x, 0, final ? 2.9 : 2.25)) return;
            p.forwardX = x == 17.5 ? -1 : 0;
            p.forwardZ = x == 17.5 ? 0 : age < 3.5 || (age >= 10 && age < 13) ? 1 : -1;
        }

        static bool MoveViaHall(SearchState p, double x, double z, double speed)
        {
            if (Math.Abs(p.x - x) > Eps)
            {
                if (Math.Abs(p.z) > Eps) { MoveDirect(p, p.x, 0, speed * Beat); return false; }
                return MoveDirect(p, x, 0, speed * Beat) && z == 0;
            }
            return MoveDirect(p, x, z, speed * Beat);
        }

        static bool MoveDirect(SearchState p, double x, double z, double travel)
        {
            double dx = x - p.x, dz = z - p.z, length = Length(dx, dz);
            if (length < Eps) return true;
            p.forwardX = dx / length;
            p.forwardZ = dz / length;
            p.x += p.forwardX * Math.Min(travel, length);
            p.z += p.forwardZ * Math.Min(travel, length);
            return length <= travel + Eps;
        }

        static NightEvent Grab(OpeningState s)
        {
            var p = s.search;
            LeaveHide(s);
            if (++p.injuries >= 2)
            {
                s.ending = s.undergroundEnding = "bad_killed_underground";
                s.activeDialogueId = null;
                s.blackoutSeconds = 0;
                p.phase = SearchPhase.Dormant;
                return NightEvent.End;
            }
            p.phase = SearchPhase.Retreat;
            p.phaseTime = 2.6;
            p.detected = 0;
            p.room = null;
            return NightEvent.Hurt;
        }
    }
}
