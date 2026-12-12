using UnityEngine;

namespace Sub07.Runtime
{
    public sealed class InvestigationTarget : MonoBehaviour
    {
        [SerializeField] string stableId;
        public string Id => stableId;

        public static InvestigationTarget InSight(Camera eye)
        {
            var ray = new Ray(eye.transform.position, eye.transform.forward);
            if (!Physics.Raycast(ray, out var hit, 2.8f, Physics.DefaultRaycastLayers, QueryTriggerInteraction.Ignore))
                return null;
            return hit.collider.GetComponentInParent<InvestigationTarget>();
        }
    }
}
