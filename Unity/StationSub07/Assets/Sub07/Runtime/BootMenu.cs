using UnityEngine;
using UnityEngine.Events;
using UnityEngine.EventSystems;
using UnityEngine.InputSystem.UI;
using UnityEngine.SceneManagement;
using UnityEngine.UI;

namespace Sub07.Runtime
{
    public sealed class BootMenu : MonoBehaviour
    {
        private static readonly string[] FontFamilies =
        {
            "Microsoft YaHei", "Microsoft JhengHei", "SimHei", "DengXian",
            "PingFang SC", "Noto Sans CJK SC", "WenQuanYi Zen Hei"
        };

        private Font menuFont;
        private RectTransform panel;
        private bool leaving;

        private void Awake()
        {
            Cursor.lockState = CursorLockMode.None;
            Cursor.visible = true;
            menuFont = Font.CreateDynamicFontFromOSFont(FontFamilies, 40);
            var canvasObject = new GameObject("Station UI", typeof(RectTransform), typeof(Canvas),
                typeof(CanvasScaler), typeof(GraphicRaycaster));
            canvasObject.transform.SetParent(transform, false);
            canvasObject.GetComponent<Canvas>().renderMode = RenderMode.ScreenSpaceOverlay;
            var scaler = canvasObject.GetComponent<CanvasScaler>();
            scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
            scaler.referenceResolution = new Vector2(1280, 720);
            scaler.matchWidthOrHeight = 0.5f;

            bool atTitle = gameObject.scene.name == "Boot";
            panel = new GameObject("Menu", typeof(RectTransform), typeof(Image)).GetComponent<RectTransform>();
            panel.SetParent(canvasObject.transform, false);
            panel.GetComponent<Image>().color = new Color32(17, 25, 27, 245);
            panel.anchorMin = panel.anchorMax = panel.pivot =
                atTitle ? new Vector2(0.5f, 0.5f) : new Vector2(0, 1);
            panel.anchoredPosition = atTitle ? Vector2.zero : new Vector2(20, -20);
            panel.sizeDelta = atTitle ? new Vector2(540, 292) : new Vector2(312, 98);

            Button first;
            if (atTitle)
            {
                Label(panel, "七号封存站", 52, 30, 22, 480, 76);
                Label(panel, "夜班清场", 26, 32, 100, 480, 40);
                first = MenuButton("开始夜班清场", 32, 168, 320, 62, () => OpenScene("CR-01"));
                MenuButton("退出", 366, 168, 142, 62, Quit);
            }
            else
            {
                Label(panel, "CR-01  总控室", 23, 14, 6, 280, 36);
                first = MenuButton("返回标题", 14, 46, 154, 40, () => OpenScene("Boot"));
                MenuButton("退出", 180, 46, 118, 40, Quit);
            }

            var events = new GameObject("Menu Input", typeof(EventSystem), typeof(InputSystemUIInputModule));
            events.transform.SetParent(transform, false);
            events.GetComponent<EventSystem>().firstSelectedGameObject = first.gameObject;
        }

        private Button MenuButton(string caption, int x, int y, int width, int height, UnityAction action)
        {
            var button = new GameObject(caption, typeof(RectTransform), typeof(Image), typeof(Button))
                .GetComponent<Button>();
            Place((RectTransform)button.transform, panel, x, y, width, height);
            button.targetGraphic = button.GetComponent<Image>();
            var colors = button.colors;
            colors.normalColor = new Color32(48, 65, 65, 255);
            colors.selectedColor = colors.highlightedColor = new Color32(61, 99, 93, 255);
            colors.pressedColor = new Color32(40, 76, 70, 255);
            button.colors = colors;
            button.onClick.AddListener(action);
            Label((RectTransform)button.transform, caption, 22, 0, 0, width, height)
                .alignment = TextAnchor.MiddleCenter;
            return button;
        }

        private Text Label(RectTransform parent, string caption, int size, int x, int y, int width, int height)
        {
            var label = new GameObject("Label", typeof(RectTransform), typeof(Text)).GetComponent<Text>();
            Place(label.rectTransform, parent, x, y, width, height);
            label.font = menuFont;
            label.fontSize = size;
            label.alignment = TextAnchor.MiddleLeft;
            label.color = new Color32(232, 235, 222, 255);
            label.raycastTarget = false;
            label.text = caption;
            return label;
        }

        private static void Place(RectTransform rect, RectTransform parent, int x, int y, int width, int height)
        {
            rect.SetParent(parent, false);
            rect.anchorMin = rect.anchorMax = rect.pivot = new Vector2(0, 1);
            rect.anchoredPosition = new Vector2(x, -y);
            rect.sizeDelta = new Vector2(width, height);
        }

        private void OpenScene(string sceneName)
        {
            if (leaving)
                return;

            leaving = true;
            SceneManager.LoadSceneAsync(sceneName);
        }

        private void Quit()
        {
            if (leaving)
                return;

            leaving = true;
#if UNITY_EDITOR
            UnityEditor.EditorApplication.isPlaying = false;
#else
            Application.Quit();
#endif
        }

        private void OnDestroy()
        {
            if (menuFont != null)
                Destroy(menuFont);
        }
    }
}
