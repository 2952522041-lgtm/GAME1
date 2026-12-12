using System;
using Sub07.Domain;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;

namespace Sub07.Runtime
{
    public sealed class PaperInspection : MonoBehaviour, IDragHandler, IScrollHandler
    {
        RectTransform viewport, sheet, printedSide;
        Canvas canvas;
        Image stock;
        Text body, title;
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
            view.sheet.sizeDelta = new Vector2(590, 376);
            view.stock = view.sheet.gameObject.AddComponent<Image>();
            view.stock.raycastTarget = false;
            view.printedSide = Rect("Ink", view.sheet);
            view.printedSide.anchorMin = Vector2.zero;
            view.printedSide.anchorMax = Vector2.one;
            view.printedSide.offsetMin = view.printedSide.offsetMax = Vector2.zero;
            var ink = new Color32(52, 55, 47, 255);
            view.title = Label(view.printedSide, font, 30, ink, 40, 39, 514, 52);
            var subtitle = Label(view.printedSide, font, 18, new Color32(95, 89, 71, 255), 40, 95, 514, 32);
            subtitle.text = doc.subtitle;
            var rule = Rect("Printed rule", view.printedSide);
            Place(rule, 40, 139, 510, 2);
            var line = rule.gameObject.AddComponent<Image>();
            line.color = new Color32(140, 117, 89, 255);
            line.raycastTarget = false;
            view.body = Label(view.printedSide, font, 24, ink, 40, 164, 510, 188);
            view.body.lineSpacing = 1.14f;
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
            turning = true;
        }

        void Update()
        {
            if (!turning) return;
            yaw = Mathf.MoveTowards(yaw, turnTarget, 640f * Time.unscaledDeltaTime);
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
            sheet.localRotation = Quaternion.Euler(tilt, yaw, 0);
            bool back = Mathf.Abs(Mathf.DeltaAngle(0, yaw)) > 90;
            if (back == ShowingBack) return;
            ShowingBack = back;
            WriteFace(back);
            if (!back || hasReadBack) return;
            hasReadBack = true;
            onBack?.Invoke();
        }

        void WriteFace(bool back)
        {
            printedSide.localRotation = Quaternion.Euler(0, back ? 180 : 0, 0);
            title.text = document.title + (back ? " · 背面" : "");
            body.text = string.Join("\n", back ? document.backText : document.frontText);
            stock.color = back ? new Color32(213, 202, 170, 255) : new Color32(232, 224, 200, 255);
        }

        void OnRectTransformDimensionsChange() => Resize();

        void Resize()
        {
            if (viewport == null || sheet == null) return;
            float fit = Mathf.Min((viewport.rect.width - 24f) / 590f, (viewport.rect.height - 16f) / 376f);
            sheet.localScale = Vector3.one * (Mathf.Clamp(fit, .05f, 1f) * zoom);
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

        static Text Label(RectTransform parent, Font font, int size, Color color, float x, float y, float w, float h)
        {
            var rect = Rect("Print", parent);
            Place(rect, x, y, w, h);
            var text = rect.gameObject.AddComponent<Text>();
            text.font = font;
            text.fontSize = size;
            text.color = color;
            text.alignment = TextAnchor.UpperLeft;
            text.raycastTarget = false;
            return text;
        }
    }
}
