using System;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using Sub07.Domain;
using Sub07.Runtime;
using UnityEditor;
using UnityEngine;

namespace Sub07.Editor
{
    // The checkout already contains the converted geometry and C# tables.
    // Running the Player build never invokes npm or changes the authoring data.
    public static class StationReport
    {
        const string Base = "Assets/Sub07/Content/Resources/Station/";

        [MenuItem("Sub07/Verify station content")]
        public static void Check()
        {
            var lines = new StringBuilder();
            var revision = Environment.GetEnvironmentVariable("SUB07_BUILD_REVISION") ?? "editor";
            lines.AppendLine($"revision={revision} editor={Application.unityVersion}");
            lines.AppendLine($"schema={StationData.SchemaVersion} sha256={StationData.SourceHash}");
            var source = Path.GetFullPath(Path.Combine(Application.dataPath,"../../../migration/sub07.reference.json"));
            if (File.Exists(source))
            {
                using var sha=SHA256.Create();
                var bytes=Encoding.UTF8.GetBytes(File.ReadAllText(source).Replace("\r\n","\n"));
                string hash=BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","").ToLowerInvariant();
                if (hash!=StationData.SourceHash) throw new InvalidDataException("Station snapshot changed. Review npm run unity:check.");
                lines.AppendLine("snapshot=matched");
            }
            else lines.AppendLine("snapshot=project-only checkout, reference file unavailable");

            lines.AppendLine($"rooms={StationData.Rooms.Count} waypoints={StationData.Waypoints.Count} cameras={StationData.Cameras.Count} zones={StationData.Zones.Count}");
            lines.AppendLine($"documents={StationData.Documents.Count} tapes={StationData.Tapes.Count} evidence={StationData.Evidence.Count} contradictions={StationData.Contradictions.Count}");
            lines.AppendLine($"dialogues={StationData.Dialogues.Count} choices={StationData.Dialogues.Values.Sum(d=>d.choices.Length)} statements={StationData.Statements.Count} hints={StationData.Hints.Count}");
            lines.AppendLine($"endings={StationData.Endings.Count} cards={StationData.Gallery.Count} truths={StationData.Truths.Count} timeline={StationData.Timeline.Count}");
            foreach (var name in new[]{"Bunker","Yard","Reel","Exhibits","Grip"})
            {
                var root=AssetDatabase.LoadAssetAtPath<GameObject>(Base+name+".sub07world");
                var zone=root ? root.GetComponent<StationSector>() : null;
                if (!zone || zone.pivots.Any(p=>!p.anchor)) throw new InvalidDataException("Incomplete station: "+name);
                var meshes=zone.GetComponentsInChildren<MeshFilter>(true);
                if (meshes.Length==0 || meshes.Any(m=>!m.sharedMesh || m.sharedMesh.vertexCount==0))
                    throw new InvalidDataException("Missing mesh: "+name);
                foreach (var r in zone.GetComponentsInChildren<MeshRenderer>(true))
                    if (!r.sharedMaterial || !r.sharedMaterial.shader || r.sharedMaterial.shader.name!="Sub07/Station Surface")
                        throw new InvalidDataException("Unexpected material: "+r.name);
                int ids=zone.pivots.Where(p=>!string.IsNullOrEmpty(p.id)).Select(p=>p.id).Distinct().Count();
                lines.AppendLine($"{name} ids={ids} pivots={zone.pivots.Length} obstacles={zone.barriers.Length} meshes={meshes.Length} vertices={meshes.Sum(m=>m.sharedMesh.vertexCount)}");
            }
            foreach (var name in new[]{"Rain","Feed","Sky"})
                if (!AssetDatabase.LoadAssetAtPath<Shader>(Base+name+".shader"))
                    throw new InvalidDataException("Missing shader: "+name);
            if (!AssetDatabase.LoadAssetAtPath<TextAsset>(Base+"Motion.bytes"))
                throw new InvalidDataException("Missing station motion tracks");
            Directory.CreateDirectory("Logs");
            File.WriteAllText("Logs/station-content.txt",lines.ToString(),new UTF8Encoding(false));
            Debug.Log("SUB07_CONTENT_OK\n"+lines);
        }

        [MenuItem("Sub07/Inspect underground set")]
        static void Bunker() => Inspect("Bunker");
        [MenuItem("Sub07/Inspect outdoor set")]
        static void Yard() => Inspect("Yard");
        static void Inspect(string name)
        {
            var root=AssetDatabase.LoadAssetAtPath<GameObject>(Base+name+".sub07world");
            Selection.activeObject=root;
            EditorGUIUtility.PingObject(root);
        }
    }
}
