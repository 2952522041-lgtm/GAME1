using UnityEngine;

namespace Sub07.Runtime
{
    // Text wraps before this adjustment. A larger font and a long testimony can
    // coexist on a short display without pushing navigation below the screen.
    internal sealed class StationPanelFit : MonoBehaviour
    {
        RectTransform panel, area;
        void Awake()
        {
            panel=(RectTransform)transform;
            area=(RectTransform)transform.parent;
        }

        void OnRectTransformDimensionsChange() => Fit();
        void LateUpdate() => Fit();

        void Fit()
        {
            if (!panel || !area || panel.rect.height <= 0 || area.rect.height <= 32) return;
            float scale = Mathf.Min(1,(area.rect.height-32)/panel.rect.height);
            if (Mathf.Abs(scale-panel.localScale.x)>.0001f) panel.localScale=Vector3.one*scale;
        }
    }
}
