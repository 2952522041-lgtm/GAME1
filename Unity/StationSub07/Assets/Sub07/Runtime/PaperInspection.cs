using System;
using Sub07.Domain;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;

namespace Sub07.Runtime
{
    public sealed class PaperInspection : MonoBehaviour, IDragHandler, IScrollHandler
    {
        RectTransform viewport, sheet, printedSide, card;
        StationExhibit exhibit;
        public bool ReducedMotion { get; set; }
        Canvas canvas;
        Image stock;
        Text body, title, latent, stamp, subtitle;
        bool uv;
        public Action<bool> OnScan;
        public bool Lit => uv;
        OpeningDocument document;
        Action onBack;
        float yaw, tilt, zoom = 1f, turnTarget;
        bool turning, hasReadBack;

        public bool ShowingBack { get; private set; }

        public static PaperInspection Create(RectTransform parent, Font font, OpeningDocument doc, Action onBack)
        {
            if (doc == null) throw new ArgumentNullException(nameof(doc));
            var view = new GameObject("Inspect " + doc.id, typeof(RectTransform), typeof(Image),
                typeof(RectMask2D), typeof(PaperInspection)).GetComponent<PaperInspection>();
            view.document = doc;
            view.onBack = onBack;
            view.viewport = (RectTransform)view.transform;
            view.viewport.SetParent(parent, false);
            view.viewport.anchorMin = Vector2.zero;
            view.viewport.anchorMax = Vector2.one;
            view.viewport.offsetMin = new Vector2(0, 100);
            view.viewport.offsetMax = Vector2.zero;
            view.canvas = parent.GetComponentInParent<Canvas>();
            view.GetComponent<Image>().color = Color.clear;

            view.sheet = Rect("Paper", view.viewport);
            view.sheet.anchorMin = view.sheet.anchorMax = new Vector2(.5f, .5f);
            view.sheet.sizeDelta = new Vector2(540,540);
            view.sheet.anchoredPosition = new Vector2(-305,0);
            view.printedSide = Rect("Ink", view.sheet);
            StationCanvas.Fill(view.printedSide);
            view.exhibit = StationExhibit.Attach(view.printedSide,doc.id,false);

            // Keep the faithful printed object on the left. Its accessible
            // transcript stays upright and changes only after crossing the edge.
            view.card = Rect("现场抄录",view.viewport);
            view.card.anchorMin = view.card.anchorMax = new Vector2(.5f,.5f);
            view.card.anchoredPosition = new Vector2(291,0);
            view.card.sizeDelta = new Vector2(580,540);
            view.stock = view.card.gameObject.AddComponent<Image>();
            view.stock.raycastTarget = false;
            view.stamp = Label(view.card,font,16,StationCanvas.Mint,38,37,507,32);
            view.title = Label(view.card,font,30,StationCanvas.Paper,38,83,505,57);
            view.title.fontStyle = FontStyle.Bold;
            view.subtitle = Label(view.card,font,18,StationCanvas.Muted,38,142,505,42);
            view.subtitle.text = doc.subtitle;
            var rule = Rect("抄录分隔", view.card);
            Place(rule,38,190,502,1);
            var line = rule.gameObject.AddComponent<Image>();
            line.color = new Color32(119,156,137,119);
            line.raycastTarget = false;
            view.body = Label(view.card,font,23,StationCanvas.Paper,38,216,508,287);
            view.body.lineSpacing = 1.2f;
            view.latent = Label(view.card,font,22,new Color32(156,246,224,255),38,390,508,119);
            view.latent.lineSpacing = 1.18f;
            Fit(view.subtitle,18);
            view.WriteFace(false);
            view.ApplyRotation();
            view.Resize();
            return view;
        }

        public void TurnOver()
        {
            if (turning) return;
            float target = ShowingBack ? 0 : 180;
            turnTarget = yaw + Mathf.DeltaAngle(yaw, target);
            turning = !ReducedMotion;
            if (ReducedMotion) { yaw=turnTarget; ApplyRotation(); }
        }

        internal bool Turning => turning;
        void Update() => AdvanceTurn(Time.unscaledDeltaTime);

        internal void AdvanceTurn(float seconds)
        {
            if (!turning) return;
            yaw = Mathf.MoveTowards(yaw, turnTarget, 640f * seconds);
            if (yaw == turnTarget) turning = false;
            ApplyRotation();
        }

        public void OnDrag(PointerEventData pointer)
        {
            turning = false;
            float uiScale = canvas != null ? Mathf.Max(.01f, canvas.scaleFactor) : 1f;
            yaw = Mathf.Repeat(yaw - pointer.delta.x * .65f / uiScale + 180, 360) - 180;
            tilt = Mathf.Clamp(tilt + pointer.delta.y * .20f / uiScale, -22, 22);
            ApplyRotation();
        }

        public void OnScroll(PointerEventData pointer)
        {
            zoom = Mathf.Clamp(zoom + pointer.scrollDelta.y * .10f, .70f, 1.5f);
            Resize();
        }

        void ApplyRotation()
        {
            exhibit.Pose(yaw,tilt,1);
            bool back = Mathf.Abs(Mathf.DeltaAngle(0, yaw)) > 90;
            if (back == ShowingBack) return;
            ShowingBack = back;
            if (back && !hasReadBack)
            {
                hasReadBack = true;
                onBack?.Invoke();
            }
            WriteFace(back);
        }

        public void ToggleUV()
        {
            uv = !uv;
            WriteFace(ShowingBack);
        }

        void WriteFace(bool back)
        {
            exhibit.LightInk(uv);
            title.text = document.title + (back ? " · 背面" : "");
            body.text = string.Join("\n", back ? document.backText : document.frontText);
            var traces = back ? document.uvBackText : document.uvFrontText;
            latent.text = uv ? (traces.Length > 0 ? string.Join("\n", traces) : "这一面没有荧光反应。") : "";
            stamp.text = document.roomId + "     /     " + document.id + (back ? "     /     B" : "     /     A") +
                (uv ? "     /     365 nm" : "");
            bool expanded = uv && traces.Length>0;
            body.rectTransform.sizeDelta = new Vector2(508, !uv ? 287 : expanded ? 158 : 212);
            Place(latent.rectTransform,38,expanded ? 390 : 449,508,expanded ? 119 : 60);
            Fit(title,30);
            Fit(body,23);
            Fit(latent,22);
            title.color = uv ? new Color32(223,209,255,255) : StationCanvas.Paper;
            body.color = uv ? new Color32(182,176,212,255) : StationCanvas.Paper;
            subtitle.color = uv ? new Color32(176,167,223,255) : StationCanvas.Muted;
            stamp.color = uv ? new Color32(153,238,206,255) : StationCanvas.Accent;
            if (uv && traces.Length > 0) OnScan?.Invoke(back);
            stock.color = uv ? new Color32(27,25,54,255) : new Color32(18,32,31,255);
        }

        void OnRectTransformDimensionsChange() => Resize();

        void Resize()
        {
            if (viewport == null || sheet == null || card == null) return;
            float fit = Mathf.Clamp(Mathf.Min((viewport.rect.width - 42f) / 1160f, (viewport.rect.height - 30f) / 540f),.05f,1);
            sheet.localScale = Vector3.one * (fit * zoom);
            card.localScale = Vector3.one * fit;
            sheet.anchoredPosition = new Vector2(-305*fit,0);
            card.anchoredPosition = new Vector2(291*fit,0);
        }

        static RectTransform Rect(string name, RectTransform parent)
        {
            var rect = new GameObject(name, typeof(RectTransform)).GetComponent<RectTransform>();
            rect.SetParent(parent, false);
            return rect;
        }

        static void Place(RectTransform rect, float x, float y, float width, float height)
        {
            rect.anchorMin = rect.anchorMax = rect.pivot = new Vector2(0, 1);
            rect.anchoredPosition = new Vector2(x, -y);
            rect.sizeDelta = new Vector2(width, height);
        }

        // Unity's automatic best fit can upload the same Chinese paragraph
        // to the dynamic atlas at a dozen different sizes. Check the actual
        // wrapped height once and step down only if the copy needs it.
        static void Fit(Text label, int maximum)
        {
            if (string.IsNullOrEmpty(label.text)) return;
            var height = label.rectTransform.rect.height;
            label.fontSize = maximum;
            while (label.fontSize>13 && label.preferredHeight > height+.1f)
                label.fontSize=Mathf.Max(13,label.fontSize-2);
        }

        static Text Label(RectTransform parent, Font font, int size, Color color, float x, float y, float w, float h)
        {
            var rect = Rect("Print", parent);
            Place(rect, x, y, w, h);
            var text = rect.gameObject.AddComponent<Text>();
            text.font = font;
            text.fontSize = size;
            text.supportRichText = false;
            text.color = color;
            text.alignment = TextAnchor.UpperLeft;
            text.raycastTarget = false;
            return text;
        }
    }
}
