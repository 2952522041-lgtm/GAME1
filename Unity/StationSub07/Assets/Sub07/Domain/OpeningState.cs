using System;
using System.Collections.Generic;

namespace Sub07.Domain
{
    [Serializable]
    public sealed class OpeningState
    {
        public string runId = Guid.NewGuid().ToString("N");
        public int act = 1;
        public int chenTrust, shenTrust;
        public bool slotNoteSlid;
        public string activeDialogueId, cuedStatementId;
        public List<string> documents = new List<string>();
        public List<string> viewedBacks = new List<string>();
        public List<string> seenDialogues = new List<string>();
        public List<string> scanned = new List<string>();
        public List<string> tapes = new List<string>();
        public List<string> decoded = new List<string>();
        public List<string> hints = new List<string>();
        public string notes = "";
        public bool dormUnlocked, archiveUnlocked, pumpOpened, bloodTrail, stashOpened, mainWheel;
        public int zones = 1;
        public double elapsed, overloadSeconds, blackoutSeconds, pumpSeconds, rattleSeconds;
        public double battery = 100;
        public bool lightsOut;
        public SearchState search = new SearchState();
        public LoftState loft = new LoftState();
        public YardState yard = new YardState();
        public string seal, undergroundEnding, ending;
        public bool mounted;
        public double crank;
        public bool Finished => !string.IsNullOrEmpty(ending);
        public bool Sealed => !string.IsNullOrEmpty(seal);
        public bool OnSurface => act == 5;
        public bool Blackout => blackoutSeconds > 0;
        public bool Hidden => !string.IsNullOrEmpty(search.hide);
        public bool InCall => !string.IsNullOrEmpty(activeDialogueId);
    }

    [Serializable]
    public sealed class SearchState
    {
        public string hide, room;
        public double breath = 7.5, gasp, delay, age, detected, phaseTime, tickRemainder;
        public double x = 5.8, z, forwardX = 1, forwardZ;
        public bool exhausted, holding, helped;
        public int injuries, wave;
        public SearchPhase phase;
        public bool Active => phase != SearchPhase.Dormant;
    }

    public enum SearchPhase { Dormant, Arriving, Patrol, Approach, Sweep, BackOut, Diverted, Hunting, Retreat, Return }

    [Serializable]
    public sealed class LoftState
    {
        public bool released, inside, visited, unplugged, bolt;
        public double remaining;
        public int lastWave = -1;
        public bool blueTicket, brassKey;
    }

    [Serializable]
    public sealed class YardState
    {
        public bool line, cabinet, phone, answered, breakerOff;
        public string shen, call, police, cause, diversion;
        public double remainder, suspicion, originX, originZ;
        public int loopTick, lightTick, catches, grace, diversionTicks;
        public bool Reported => !string.IsNullOrEmpty(police);
    }
}
