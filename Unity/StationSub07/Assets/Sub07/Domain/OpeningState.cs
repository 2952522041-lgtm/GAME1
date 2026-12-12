using System;
using System.Collections.Generic;

namespace Sub07.Domain
{
    [Serializable]
    public sealed class OpeningState
    {
        public int act = 1;
        public int chenTrust;
        public int shenTrust;
        public bool slotNoteSlid;
        public string activeDialogueId;
        public string cuedStatementId;
        public List<string> documents = new List<string>();
        public List<string> viewedBacks = new List<string>();
        public List<string> seenDialogues = new List<string>();
    }
}
