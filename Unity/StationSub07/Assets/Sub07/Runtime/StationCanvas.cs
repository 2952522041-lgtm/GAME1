using System.Collections.Generic;
using UnityEngine;
using UnityEngine.Events;
using UnityEngine.EventSystems;
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.UI;
using UnityEngine.UI;

namespace Sub07.Runtime
{
    // One focus chain for the visible panel. Hidden pages never receive input.
    public sealed class StationCanvas
    {
        public static readonly Color32 Paper = new Color32(231, 231, 211, 255);
        public static readonly Color32 Accent = new Color32(228, 183, 102, 255);
        public static readonly Color32 Mint = new Color32(144, 198, 179, 255);
        public static readonly Color32 Muted = new Color32(168, 181, 172, 255);
        public static readonly Color32 Alert = new Color32(250, 147, 107, 255);

        public readonly RectTransform Root;
        public readonly Font Font;
        readonly EventSystem events;
        readonly List<Selectable> focus = new List<Selectable>();
        RectTransform content, row;
        GameObject surface;
        bool cover;
        public RectTransform Surface => (RectTransform)surface.transform;
        public RectTransform Content => content;
        public bool Large { get; set; }
        public bool Typing => events && events.currentSelectedGameObject &&
            events.currentSelectedGameObject.TryGetComponent<InputField>(out var input) && input.isFocused;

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
            scaler.screenMatchMode = CanvasScaler.ScreenMatchMode.Expand;
            events = new GameObject("Menu Input", typeof(EventSystem), typeof(InputSystemUIInputModule)).GetComponent<EventSystem>();
            events.transform.SetParent(owner, false);
        }

        public void Navigation(bool enabled) => events.sendNavigationEvents = enabled;

        public void Clear()
        {
            focus.Clear();
            cover = false;
            if (surface)
            {
                surface.SetActive(false);
                Object.Destroy(surface);
            }
            row = null;
            surface = new GameObject("Screen", typeof(RectTransform));
            var rect = (RectTransform)surface.transform;
            rect.SetParent(Root, false);
            Fill(rect);
            content = rect;
        }

        public static void Fill(RectTransform rect, float inset = 0)
        {
            rect.anchorMin = Vector2.zero;
            rect.anchorMax = Vector2.one;
            rect.offsetMin = Vector2.one * inset;
            rect.offsetMax = Vector2.one * -inset;
        }

        public static Image Block(RectTransform parent, string name, Color tint)
        {
            var image = new GameObject(name, typeof(RectTransform), typeof(Image)).GetComponent<Image>();
            image.transform.SetParent(parent, false);
            image.color = tint;
            image.raycastTarget = false;
            return image;
        }

        public void Title()
        {
            Clear();
            cover = true;
            StationShade.Add(Surface, true);
            var opposite = new Vector2(1,1);
            var edge = new Vector2(0,0);
            Stamp(Surface, "CAM  /  01        ●  REC", 15,opposite,new Vector2(-54,-28),
                new Vector2(360,30),TextAnchor.MiddleRight,Mint,true);
            Stamp(Surface,"2004.11.14     23:02:00",17,Vector2.right,new Vector2(-54,29),
                new Vector2(360,28),TextAnchor.MiddleRight,Paper,true);
            Stamp(Surface,"↑ ↓   选择       Enter   确认       Esc   返回",16,edge,new Vector2(75,29),
                new Vector2(510,28),TextAnchor.MiddleLeft,Muted);
            content = new GameObject("夜班清场",typeof(RectTransform)).GetComponent<RectTransform>();
            content.SetParent(Surface,false);
            content.anchorMin = content.anchorMax = content.pivot = new Vector2(0,.5f);
            content.anchoredPosition = new Vector2(76,11);
            content.sizeDelta = new Vector2(438,0);
            var layout = content.gameObject.AddComponent<VerticalLayoutGroup>();
            layout.spacing = 9;
            layout.childForceExpandHeight = false;
            content.gameObject.AddComponent<ContentSizeFitter>().verticalFit = ContentSizeFitter.FitMode.PreferredSize;
            Line("S U B    /    0 7         ━━━━         值 班 记 录",16,Mint);
            var name = Line("七号封存站",73);
            name.fontStyle = FontStyle.Bold;
            name.gameObject.AddComponent<LayoutElement>().preferredHeight = 95;
            Line("夜   班   清   场",28,Accent);
            Line("山里只剩一班清场工。广播里有人叫你签字。",17,Muted)
                .gameObject.AddComponent<LayoutElement>().preferredHeight = 59;
        }

        public void Panel(string heading, string eyebrow, float width = 804)
        {
            Clear();
            surface.AddComponent<Image>().color = new Color32(2, 9, 11, 172);
            content = Block(Surface, "Panel", new Color32(13, 24, 24, 249)).rectTransform;
            content.anchorMin = content.anchorMax = content.pivot = new Vector2(.5f, .5f);
            content.sizeDelta = new Vector2(width, 0);
            content.gameObject.AddComponent<StationPanelFit>();
            var layout = content.gameObject.AddComponent<VerticalLayoutGroup>();
            layout.padding = new RectOffset(32, 32, 24, 28);
            layout.spacing = 7;
            layout.childForceExpandHeight = false;
            content.gameObject.AddComponent<ContentSizeFitter>().verticalFit = ContentSizeFitter.FitMode.PreferredSize;
            var rail = Block(content, "Spine", Accent).rectTransform;
            rail.gameObject.AddComponent<LayoutElement>().ignoreLayout = true;
            rail.anchorMin = new Vector2(0, 1);
            rail.anchorMax = new Vector2(0, 1);
            rail.pivot = new Vector2(0, 1);
            rail.sizeDelta = new Vector2(4, 56);
            rail.anchoredPosition = new Vector2(0, -24);
            Line(eyebrow, 15, Accent);
            var headingLabel = Line(heading, 31);
            headingLabel.fontStyle = FontStyle.Bold;
            Rule();
        }

        public void WithObject(string id)
        {
            content.anchoredPosition = new Vector2(240,0);
            content.sizeDelta = new Vector2(680,0);
            var panel = new GameObject("实物旁览",typeof(RectTransform)).GetComponent<RectTransform>();
            panel.SetParent(Surface,false);
            panel.anchorMin=panel.anchorMax=panel.pivot=new Vector2(.5f,.5f);
            panel.anchoredPosition=new Vector2(-355,0);
            panel.sizeDelta=new Vector2(426,426);
            StationExhibit.Attach(panel,id,true);
            Stamp(Surface,"拖动旋转     /     滚轮缩放",17,new Vector2(.5f,.5f),new Vector2(-355,-240),
                new Vector2(420,34),TextAnchor.MiddleCenter,Muted);
        }

        public void Rule()
        {
            Block(content, "Rule", new Color32(123, 165, 146, 90)).gameObject.AddComponent<LayoutElement>().preferredHeight = 1;
        }

        public Text Line(string caption, int size = 20, Color? tint = null)
        {
            var label = TextAt(content, caption, Large && size >= 18 && size <= 25 ? size + 3 : size);
            label.color = tint ?? Paper;
            return label;
        }

        public Text TextAt(RectTransform parent, string caption, int size)
        {
            var label = new GameObject("Label", typeof(RectTransform), typeof(Text)).GetComponent<Text>();
            label.transform.SetParent(parent, false);
            label.font = Font;
            label.fontSize = size;
            label.text = caption;
            label.color = Paper;
            label.supportRichText = false;
            label.alignment = TextAnchor.MiddleLeft;
            label.raycastTarget = false;
            return label;
        }

        public Text Stamp(RectTransform parent, string caption, int size, Vector2 anchor, Vector2 pos,
            Vector2 dimensions, TextAnchor alignment, Color color, bool outline = false)
        {
            var label = TextAt(parent, caption, size);
            var rect = label.rectTransform;
            rect.anchorMin = rect.anchorMax = rect.pivot = anchor;
            rect.anchoredPosition = pos;
            rect.sizeDelta = dimensions;
            label.alignment = alignment;
            label.color = color;
            if (outline)
            {
                var shadow = label.gameObject.AddComponent<Outline>();
                shadow.effectColor = new Color32(0, 0, 0, 202);
                shadow.effectDistance = new Vector2(1.1f, -1.1f);
            }
            return label;
        }

        public void BeginRow(float height = 43)
        {
            row = new GameObject("Actions", typeof(RectTransform), typeof(HorizontalLayoutGroup),
                typeof(LayoutElement)).GetComponent<RectTransform>();
            row.SetParent(content, false);
            row.GetComponent<LayoutElement>().preferredHeight = height;
            row.GetComponent<HorizontalLayoutGroup>().spacing = 8;
        }

        public void EndRow() => row = null;

        public Button Action(string caption, UnityAction callback, string number = null)
        {
            var button = new GameObject(caption, typeof(RectTransform), typeof(Image), typeof(Button),
                typeof(LayoutElement)).GetComponent<Button>();
            var rect = (RectTransform)button.transform;
            rect.SetParent(row ? row : content, false);
            button.targetGraphic = button.GetComponent<Image>();
            var colors = button.colors;
            colors.normalColor = cover ? new Color32(14,31,31,214) : new Color32(33,50,49,255);
            colors.selectedColor = cover ? new Color32(49,92,80,255) : new Color32(58,93,80,255);
            colors.highlightedColor = new Color32(65, 98, 86, 255);
            colors.pressedColor = new Color32(95, 104, 71, 255);
            colors.disabledColor = new Color32(28, 37, 37, 170);
            // A new button must never fade from default white across its label.
            colors.fadeDuration = 0f;
            button.colors = colors;
            var layout = button.GetComponent<LayoutElement>();
            layout.preferredHeight = cover ? 48 : Large ? 46 : 42;
            layout.flexibleWidth = 1;
            var label = TextAt(rect, caption, Large ? 22 : 19);
            Fill(label.rectTransform);
            label.rectTransform.offsetMin = new Vector2(number == null ? 16 : 56, 0);
            label.rectTransform.offsetMax = new Vector2(-10, 0);
            label.resizeTextForBestFit = true;
            label.resizeTextMinSize = 14;
            label.resizeTextMaxSize = label.fontSize;
            if (number != null)
                Stamp(rect, number, 16, new Vector2(0,.5f), new Vector2(16,0), new Vector2(36,34), TextAnchor.MiddleLeft, Accent);
            button.onClick.AddListener(callback);
            Register(button);
            return button;
        }

        public InputField Notes(string value, UnityAction<string> changed)
        {
            var area = Block(content, "备忘录", new Color32(5, 13, 15, 255));
            area.raycastTarget = true;
            area.gameObject.AddComponent<LayoutElement>().preferredHeight = 290;
            var text = TextAt(area.rectTransform, value, Large ? 24 : 20);
            Fill(text.rectTransform, 14);
            text.alignment = TextAnchor.UpperLeft;
            var field = area.gameObject.AddComponent<InputField>();
            field.targetGraphic = area;
            field.textComponent = text;
            field.characterLimit = 2048;
            field.lineType = InputField.LineType.MultiLineNewline;
            field.text = value ?? "";
            field.onValueChanged.AddListener(changed);
            Register(field);
            return field;
        }

        void Register(Selectable item)
        {
            focus.Add(item);
            if (focus.Count == 1 && events && !events.alreadySelecting)
                events.SetSelectedGameObject(item.gameObject);
        }

        public void Navigate(Keyboard keyboard)
        {
            if (keyboard == null || !keyboard.tabKey.wasPressedThisFrame || focus.Count == 0 || !events) return;
            int index = focus.FindIndex(o => o && o.gameObject == events.currentSelectedGameObject);
            for (int i = 0; i < focus.Count; i++)
            {
                index = (index + (keyboard.shiftKey.isPressed ? -1 : 1) + focus.Count) % focus.Count;
                var element = focus[index];
                if (!element || !element.isActiveAndEnabled || !element.IsInteractable()) continue;
                events.SetSelectedGameObject(element.gameObject);
                break;
            }
        }

        public void DockBottom(float width = 720)
        {
            content = new GameObject("Inspection controls", typeof(RectTransform), typeof(HorizontalLayoutGroup))
                .GetComponent<RectTransform>();
            content.SetParent(surface.transform, false);
            content.anchorMin = content.anchorMax = content.pivot = new Vector2(.5f, 0);
            content.anchoredPosition = new Vector2(0, 22);
            content.sizeDelta = new Vector2(width, 46);
            content.GetComponent<HorizontalLayoutGroup>().spacing = 8;
        }

        public void Dispose() { if (Font) Object.Destroy(Font); }
    }
}
