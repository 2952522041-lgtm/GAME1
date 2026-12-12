using System;
using System.Collections.Generic;
using System.Linq;

namespace Sub07.Domain
{
    [Serializable]
    public sealed class Outcome
    {
        public string run, ending, reported;
        public double elapsed;
        public string[] evidence, contradictions;
        public bool loftVisited;
    }

    // Receipts are read-only history. No method that grants evidence consults this type.
    [Serializable]
    public sealed class CaseArchive
    {
        public List<Outcome> runs = new List<Outcome>();
        public bool Contains(string ending) => runs.Any(r => r.ending == ending);
        public static bool Physical(string id) => id != null && StationData.Evidence.ContainsKey(id) &&
            id != "CLUE-GU-CALL" && id != "CLUE-110-CALLED";

        public bool Record(OpeningState s)
        {
            string id = s.Finished ? s.ending : s.undergroundEnding;
            if (string.IsNullOrEmpty(id) || runs.Any(r => r.run == s.runId && r.ending == id) ||
                !OpeningStory.IsValid(s)) return false;
            runs.Add(new Outcome
            {
                run = s.runId, ending = id, reported = OpeningStory.ReportedClip(s)?.id,
                elapsed = s.elapsed, loftVisited = s.loft.visited,
                evidence = OpeningStory.Discoveries(s).Where(Physical).OrderBy(value => value).ToArray(),
                contradictions = StationData.Contradictions.Keys.Where(link => OpeningStory.Solved(s, link)).ToArray()
            });
            return true;
        }

        public bool Valid()
        {
            if (runs == null) return false;
            var ids = new HashSet<(string, string)>();
            foreach (var r in runs)
            {
                if (r == null || string.IsNullOrEmpty(r.run) || r.run.Length > 64 || string.IsNullOrEmpty(r.ending) ||
                    !StationData.Gallery.TryGetValue(r.ending, out var card) || !ids.Add((r.run, r.ending)) ||
                    !(r.elapsed >= 0 && r.elapsed <= double.MaxValue) || r.evidence == null || !r.evidence.All(Physical) ||
                    r.contradictions == null || r.contradictions.Any(id => id == null || !StationData.Contradictions.ContainsKey(id)))
                    return false;
                if (!string.IsNullOrEmpty(r.reported) && (card.tier != "surface" ||
                    !StationData.Statements.TryGetValue(r.reported, out var clip) || !r.evidence.Contains(clip.proof))) return false;
            }
            return true;
        }

        public bool TimelineOpen(string id, string[] live = null)
        {
            bool Has(string item) => live?.Contains(item) == true || runs.Any(r => r.evidence.Contains(item));
            return id switch
            {
                "unsent-letter" => Has("DOC-LETTER"),
                "pump-watch" => Has("ITEM-ZHOU-REMAINS") || Has("CLUE-ZHOU-DEAD") ||
                    runs.Any(r => r.contradictions.Contains("dead-zhou")),
                "last-night-shift" => Has("CLUE-PHOTO-REFLECTION") && Has("CLUE-2001-TAPE"),
                "september-receipt" => Has("DOC-ZHAO-NOTES") || Has("CLUE-ZHAO-VOICE"),
                "october-shift" => Has("ITEM-HARDHAT") || Has("CLUE-WANG-TAPE"),
                "chair-rubbing" => Has("DOC-SCRATCH") || Has("CLUE-SCRATCH-STASH"),
                "night-clearance" => Has("DOC-ORDER") || Has("DOC-EXP-LOG") || Has("DOC-GU-STUB") || runs.Count > 0,
                "monitor-desk" => runs.Any(r => r.loftVisited) || Has("DOC-LOFT-LOG") || Has("DOC-ZHAO-NOTES") ||
                    Has("DOC-GU-DISPATCH") || Has("TAPE-ZHAO"),
                "gate-counterfoil" => Has("DOC-GU-STUB") || Contains("act5_full_reckoning"),
                _ => false
            };
        }
    }
}
