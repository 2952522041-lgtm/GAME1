using System;
using UnityEngine;

namespace Sub07.Runtime
{
    [Serializable]
    public sealed class StationPivot
    {
        public int parent;
        public string label, id, kind, caption, room;
        public Vector3 at, center, extent, seat;
        public float look;
        public bool actor, limb, fixture;
        public Transform anchor;
    }

    [Serializable]
    public sealed class StationObstacle
    {
        public string label;
        public float minX, maxX, minZ, maxZ, floor;
    }

    // Stable IDs and pivots survive mesh combining and prefab cloning. Runtime behaviours
    // belong to the loaded sector instance, never the imported read-only asset.
    public sealed class StationSector : MonoBehaviour
    {
        public StationPivot[] pivots;
        public StationObstacle[] barriers;
    }
}
