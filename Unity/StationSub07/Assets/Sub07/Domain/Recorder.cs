using System;
using System.Collections.Generic;
using System.Linq;

namespace Sub07.Domain
{
    public static partial class OpeningStory
    {
        public static string[] Recorded(OpeningState s) =>
            s.seenDialogues.Where(StationData.Statements.ContainsKey).ToArray();

        public static string PromptFor(string id)
        {
            if (Dialogue(id)?.speaker != "GU") return null;
            var prompts = StationData.Dialogues.Values.SelectMany(n => n.choices)
                .Where(c => c.nextNodeId == id).Select(c => c.text).Distinct().Take(2).ToArray();
            return prompts.Length == 1 ? prompts[0] : null;
        }

        static string SourceOf(string id)
        {
            foreach (var doc in StationData.Documents.Values)
                if (doc.unlocksEvidence.Contains(id) || doc.uvUnlocksEvidence.Contains(id) || doc.backUnlocksEvidence.Contains(id))
                    return doc.id;
            foreach (var tape in StationData.Tapes.Values)
                if (tape.unlocksEvidence == id) return tape.id;
            return id;
        }

        public static string[] Lineup(OpeningState s, string statementId = Intro)
        {
            var clip = Clip(statementId);
            if (clip == null || !s.seenDialogues.Contains(statementId) || !Has(s, clip.proof))
                return Array.Empty<string>();
            var sources = new Dictionary<string, string>();
            foreach (string id in Discoveries(s))
            {
                if (id == "CLUE-GU-CALL" || id == "CLUE-110-CALLED") continue;
                string source = SourceOf(id);
                if (id == clip.proof || !sources.ContainsKey(source)) sources[source] = id;
            }
            var candidates = sources.Values.ToList();
            int index = StationData.Statements.Keys.ToList().IndexOf(statementId);
            int start = Math.Max(0, Math.Min(candidates.Count - 4, candidates.IndexOf(clip.proof) - index % 4));
            return candidates.Skip(start).Take(4).ToArray();
        }

        public static bool Cue(OpeningState s, string statementId, string proofId)
        {
            var clip = Clip(statementId);
            if (s.Finished || s.yard.Reported || clip == null || proofId != clip.proof ||
                !s.seenDialogues.Contains(statementId) || !Has(s, proofId) || s.cuedStatementId == statementId)
                return false;
            s.cuedStatementId = statementId;
            return true;
        }

        public static bool Withdraw(OpeningState s)
        {
            if (s.Finished || s.yard.Reported || string.IsNullOrEmpty(s.cuedStatementId)) return false;
            s.cuedStatementId = null;
            return true;
        }
    }
}
