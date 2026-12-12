namespace Sub07.Domain
{
    public sealed class OpeningDocument
    {
        public readonly string id, title, subtitle, summary;
        public readonly string[] frontText, backText;

        internal OpeningDocument(string id, string title, string subtitle, string[] frontText, string[] backText, string summary)
        {
            this.id = id;
            this.title = title;
            this.subtitle = subtitle;
            this.frontText = frontText;
            this.backText = backText;
            this.summary = summary;
        }
    }

    public sealed class OpeningDialogue
    {
        public readonly string id, speakerLabel;
        public readonly string[] lines;
        public readonly OpeningChoice[] choices;

        internal OpeningDialogue(string id, string speakerLabel, string[] lines, OpeningChoice[] choices)
        {
            this.id = id;
            this.speakerLabel = speakerLabel;
            this.lines = lines;
            this.choices = choices;
        }
    }

    public sealed class OpeningChoice
    {
        public readonly string id, text;
        internal readonly int chenTrustDelta, shenTrustDelta;
        internal readonly string unlocksEvidence, nextNodeId;

        internal OpeningChoice(string id, string text, int chenTrustDelta = 0, int shenTrustDelta = 0,
            string unlocksEvidence = null, string nextNodeId = null)
        {
            this.id = id;
            this.text = text;
            this.chenTrustDelta = chenTrustDelta;
            this.shenTrustDelta = shenTrustDelta;
            this.unlocksEvidence = unlocksEvidence;
            this.nextNodeId = nextNodeId;
        }
    }

    public sealed class OpeningStatement
    {
        public readonly string id, title, question, proof, match;

        internal OpeningStatement(string id, string title, string question, string proof, string match)
        {
            this.id = id;
            this.title = title;
            this.question = question;
            this.proof = proof;
            this.match = match;
        }
    }
}
