using System.Collections;
using System.IO;
using System.Linq;
using NUnit.Framework;
using Sub07.Runtime;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.SceneManagement;
using UnityEngine.TestTools;
using UnityEngine.UI;

namespace Sub07.Tests
{
    public sealed class BootstrapTests
    {
        private string saveDirectory;

        [SetUp]
        public void IsolateSave()
        {
            saveDirectory = Path.Combine(Path.GetTempPath(), "Sub07-bootstrap-" + System.Guid.NewGuid().ToString("N"));
            BootMenu.OverrideSaveDirectoryForTests(saveDirectory);
        }

        [TearDown]
        public void ReleaseSave()
        {
            BootMenu.OverrideSaveDirectoryForTests(null);
            if (Directory.Exists(saveDirectory)) Directory.Delete(saveDirectory, true);
        }

        [UnityTest]
        public IEnumerator StartNightShiftAndReturnToTitle()
        {
            Assert.That(Path.GetFileNameWithoutExtension(SceneUtility.GetScenePathByBuildIndex(0)), Is.EqualTo("Boot"));
            yield return SceneManager.LoadSceneAsync("Boot");
            yield return null;

            var menu = Object.FindFirstObjectByType<BootMenu>();
            Assert.That(menu, Is.Not.Null);
            var title = menu.GetComponentsInChildren<Text>().Single(label => label.text == "七号封存站");
            Assert.That(title.font, Is.Not.Null);
            foreach (char glyph in title.text)
                Assert.That(title.font.HasCharacter(glyph), Is.True, $"Missing title glyph {glyph}");

            yield return SubmitAndWaitForScene(menu, "开始夜班清场", "CR-01");

            Assert.That(Camera.main, Is.Not.Null);
            Assert.That(Physics.Raycast(Camera.main.transform.position, Vector3.down, 4f), Is.True,
                "Expected a solid floor below the camera.");
            menu = Object.FindFirstObjectByType<BootMenu>();
            Assert.That(menu, Is.Not.Null);
            var game = Object.FindFirstObjectByType<OpeningGame>();
            Assert.That(game, Is.Not.Null);
            var before=game.State.elapsed;
            game.PauseOnFocusLoss();
            Assert.False(game.Exploring);
            Assert.False(game.Player.IsExploring);
            game.Advance(.25f, true, true);
            yield return null;
            Assert.AreEqual(before,game.State.elapsed);
            Assert.False(game.State.search.holding);
            yield return SubmitAndWaitForScene(menu, "返回标题", "Boot");
            Assert.That(Object.FindObjectsByType<EventSystem>(FindObjectsSortMode.None).Length, Is.EqualTo(1));
        }

        private static IEnumerator SubmitAndWaitForScene(BootMenu menu, string caption, string expected)
        {
            var button = menu.GetComponentsInChildren<Button>().Single(item => item.name == caption);
            var events = EventSystem.current;
            Assert.That(events, Is.Not.Null);
            Assert.That(events.currentInputModule, Is.Not.Null);
            ExecuteEvents.Execute(button.gameObject, new BaseEventData(events), ExecuteEvents.submitHandler);

            if (expected == "CR-01")
            {
                Assert.That(menu.GetComponentsInChildren<Button>(), Is.Empty, "Title controls must not process a second click");
                Assert.That(menu.GetComponentsInChildren<Text>().Any(label => label.text.Contains("值班总控室")));
            }
            float deadline = Time.realtimeSinceStartup + 20f;
            while (SceneManager.GetActiveScene().name != expected && Time.realtimeSinceStartup < deadline)
                yield return null;

            Assert.That(SceneManager.GetActiveScene().name, Is.EqualTo(expected));
            yield return null;
        }
    }
}
