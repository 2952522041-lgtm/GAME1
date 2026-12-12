using UnityEngine;

namespace Sub07.Runtime
{
    public sealed class InvestigationTarget : MonoBehaviour
    {
        [SerializeField] string stableId;
        public string Id => stableId;
        public string Caption { get; private set; }
        public StationPivot Pivot { get; private set; }
        public BoxCollider Reach { get; private set; }
        static readonly RaycastHit[] Sight = new RaycastHit[32];

        internal void Configure(StationPivot pivot)
        {
            Pivot = pivot;
            stableId = pivot.id;
            Caption = pivot.caption;
            Reach = gameObject.AddComponent<BoxCollider>();
            Reach.isTrigger = true;
            Reach.center = pivot.center;
            Reach.size = Vector3.Max(pivot.extent, new Vector3(.20f, .12f, .20f));
            if (stableId == "blood_trail")
            {
                Reach.center = new Vector3(9.7f,.019f,.63f) - transform.position;
                Reach.size = new Vector3(7.9f,.033f,1.12f);
            }
            if (stableId == "hide_dorm_bunk" || stableId == "hide_cr_desk")
            {
                Reach.size = new Vector3(pivot.extent.x, .44f, pivot.extent.z);
                Reach.center += Vector3.down * .08f;
            }
        }

        public static InvestigationTarget InSight(Camera eye)
        {
            var ray = new Ray(eye.transform.position, eye.transform.forward);
            int count = Physics.RaycastNonAlloc(ray, Sight, 2.8f, Physics.DefaultRaycastLayers,
                QueryTriggerInteraction.Collide);
            float wall = float.PositiveInfinity, closest = float.PositiveInfinity;
            InvestigationTarget best = null;
            // A switch or a wall-mounted document can be flush with masonry. Always
            // resolve the nearest solid before accepting the tiny target tolerance.
            for (int i = 0; i < count; i++)
            {
                var hit = Sight[i];
                var t = hit.collider.GetComponentInParent<InvestigationTarget>();
                if (!t)
                {
                    if (!hit.collider.isTrigger) wall = Mathf.Min(wall, hit.distance);
                    continue;
                }
                if (!t.enabled) continue;
                if (hit.distance < closest)
                {
                    best = t;
                    closest = hit.distance;
                }
            }
            return closest <= wall + .015f ? best : null;
        }
    }
}
