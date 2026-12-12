using UnityEngine;
using UnityEngine.Events;
using UnityEngine.EventSystems;
using UnityEngine.InputSystem.UI;
using UnityEngine.UI;

namespace Sub07.Runtime
{
    // Screen-space controls are shared by the title, the recorder and the pause menu.
    public sealed class StationCanvas
    {
        public readonly RectTransform Root;
        public readonly Font Font;
        readonly EventSystem events;
        RectTransform content;
        GameObject surface;
        Button first;

        public StationCanvas(Transform owner)
        {
            Font = Font.CreateDynamicFontFromOSFont(new[] { "Microsoft YaHei", "SimHei", "Microsoft JhengHei",
                "DengXian", "PingFang SC", "Noto Sans CJK SC", "WenQuanYi Zen Hei" }, 32);
            Root = new GameObject("Station UI", typeof(RectTransform), typeof(Canvas), typeof(CanvasScaler),
                typeof(GraphicRaycaster)).GetComponent<RectTransform>();
            Root.SetParent(owner, false);
            Root.GetComponent<Canvas>().renderMode = RenderMode.ScreenSpaceOverlay;
            var scaler = Root.GetComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1280, 720);
            scaler.matchWidthOrHeight = .6f;
            events = new GameObject("Menu Input", typeof(EventSystem), typeof(InputSystemUIInputModule)).GetComponent<EventSystem>();
            events.transform.SetParent(owner, false);
        }

        public void Clear()
        {
            if (surface)
            {
                surface.SetActive(false);
                Object.Destroy(surface);
            }
            first = null;
            surface = new GameObject("Screen", typeof(RectTransform));
            var rect = (RectTransform)surface.transform;
            rect.SetParent(Root, false);
            rect.anchorMin = Vector2.zero;
            rect.anchorMax = Vector2.one;
            rect.sizeDelta = Vector2.zero;
            content = rect;
        }

        public RectTransform Surface => (RectTransform)surface.transform;

        public void Panel(string heading, string eyebrow)
        {
            Clear();
            var backdrop = surface.AddComponent<Image>();
            backdrop.color = new Color32(6, 15, 17, 190);
            content = new GameObject("Panel", typeof(RectTransform), typeof(Image),
                typeof(VerticalLayoutGroup), typeof(ContentSizeFitter)).GetComponent<RectTransform>();
            content.SetParent(surface.transform, false);
            content.anchorMin = content.anchorMax = content.pivot = new Vector2(.5f, .5f);
            Canvas.ForceUpdateCanvases();
            content.sizeDelta = new Vector2(Mathf.Min(690, Root.rect.width - 36), 0);
            content.GetComponent<Image>().color = new Color32(24, 37, 38, 253);
            var layout = content.GetComponent<VerticalLayoutGroup>();
            layout.padding = new RectOffset(30, 30, 22, 24);
            layout.spacing = 6;
            layout.childForceExpandHeight = false;
            content.GetComponent<ContentSizeFitter>().verticalFit = ContentSizeFitter.FitMode.PreferredSize;
            Line(eyebrow, 16, new Color32(165, 201, 182, 255));
            Line(heading, 32);
        }

        public Text Line(string caption, int size = 20, Color? tint = null)
        {
            var label = TextAt(content, caption, size);
            label.color = tint ?? new Color32(234, 235, 219, 255);
            return label;
        }

        public Text TextAt(RectTransform parent, string caption, int size)
        {
            var label = new GameObject("Label", typeof(RectTransform), typeof(Text)).GetComponent<Text>();
            label.transform.SetParent(parent, false);
            label.font = Font;
            label.fontSize = size;
            label.text = caption;
            label.color = Color.white;
            label.alignment = TextAnchor.MiddleLeft;
            label.raycastTarget = false;
            return label;
        }

        public Button Action(string caption, UnityAction callback)
        {
            var button = new GameObject(caption, typeof(RectTransform), typeof(Image), typeof(Button),
                typeof(LayoutElement)).GetComponent<Button>();
            button.transform.SetParent(content, false);
            button.targetGraphic = button.GetComponent<Image>();
            var colors = button.colors;
            colors.normalColor = new Color32(55, 73, 70, 255);
            colors.selectedColor = colors.highlightedColor = new Color32(67, 100, 88, 255);
            colors.pressedColor = new Color32(42, 80, 71, 255);
            button.colors = colors;
            button.GetComponent<LayoutElement>().preferredHeight = 43;
            var label = TextAt((RectTransform)button.transform, caption, 20);
            label.rectTransform.anchorMin = Vector2.zero;
            label.rectTransform.anchorMax = Vector2.one;
            label.rectTransform.offsetMin = new Vector2(14, 0);
            label.rectTransform.offsetMax = new Vector2(-8, 0);
            button.onClick.AddListener(callback);
            if (!first)
            {
                first = button;
                events.SetSelectedGameObject(button.gameObject);
            }
            return button;
        }

        public void DockBottom()
        {
            content = new GameObject("Inspection controls", typeof(RectTransform), typeof(HorizontalLayoutGroup))
                .GetComponent<RectTransform>();
            content.SetParent(surface.transform, false);
            content.anchorMin = content.anchorMax = content.pivot = new Vector2(.5f, 0);
            content.anchoredPosition = new Vector2(0, 20);
            content.sizeDelta = new Vector2(490, 46);
            content.GetComponent<HorizontalLayoutGroup>().spacing = 8;
        }

        public void Dispose() { if (Font) Object.Destroy(Font); }
    }
}
