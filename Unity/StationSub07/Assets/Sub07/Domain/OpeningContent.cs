using System.Collections.Generic;

namespace Sub07.Domain
{
    public static partial class OpeningStory
    {
        public static OpeningStatement Statement => StationData.Statements[Intro];
        public static OpeningDocument Document(string id) => Lookup(StationData.Documents, id);
        public static OpeningDialogue Dialogue(string id) => Lookup(StationData.Dialogues, id);
        public static OpeningStatement Clip(string id) => Lookup(StationData.Statements, id);
        public static EvidenceSpec Evidence(string id) => Lookup(StationData.Evidence, id);
        public static TapeSpec Tape(string id) => Lookup(StationData.Tapes, id);

        static T Lookup<T>(IReadOnlyDictionary<string, T> table, string id) where T : class =>
            id != null && table.TryGetValue(id, out var entry) ? entry : null;
    }
}
