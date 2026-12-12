using System;
using System.IO;
using System.IO.Compression;
using System.Text;
using Sub07.Runtime;
using UnityEditor;
using UnityEditor.AssetImporters;
using UnityEngine;
using UnityEngine.Rendering;

namespace Sub07.Editor
{
    [ScriptedImporter(2, "sub07world")]
    public sealed class StationWorldImporter : ScriptedImporter
    {
        const string ShaderPath = "Assets/Sub07/Content/StationSurface.shader";

#pragma warning disable 0649 // Field names match scripts/export-unity-world.mjs.
        [Serializable] sealed class Map
        {
            public string label;
            public bool linear, repeat;
        }

        [Serializable] sealed class Finish
        {
            public string label;
            public Color tint, emission;
            public float metal, rough, relief, alpha, cutoff;
            public bool transparent, unlit;
            public int side, albedo, normal, packed, emissive;
        }

        [Serializable] sealed class Part
        {
            public int owner, material, count, triangles;
        }

        [Serializable] sealed class Description
        {
            public int version;
            public StationPivot[] nodes;
            public StationObstacle[] obstacles;
            public Map[] maps;
            public Finish[] materials;
            public Part[] meshes;
        }
#pragma warning restore 0649

        public override void OnImportAsset(AssetImportContext ctx)
        {
            ctx.DependsOnSourceAsset(ShaderPath);
            var shader = AssetDatabase.LoadAssetAtPath<Shader>(ShaderPath);
            if (!shader) throw new InvalidDataException("Cannot load " + ShaderPath);
            using var stream = File.OpenRead(ctx.assetPath);
            using var gzip = new GZipStream(stream, CompressionMode.Decompress);
            using var content = new MemoryStream();
            gzip.CopyTo(content);
            content.Position = 0;
            using var reader = new BinaryReader(content);
            var scene = JsonUtility.FromJson<Description>(Encoding.UTF8.GetString(ReadBlock(reader)));
            if (scene?.version != 1 || scene.nodes.Length < 2) throw new InvalidDataException("Unknown station model format");
            var maps = new Texture2D[scene.maps.Length];
            for (int i = 0; i < maps.Length; i++)
            {
                var def = scene.maps[i];
                var map = new Texture2D(2, 2, TextureFormat.RGBA32, true, def.linear)
                {
                    name = def.label,
                    filterMode = FilterMode.Trilinear,
                    wrapMode = def.repeat ? TextureWrapMode.Repeat : TextureWrapMode.Clamp,
                    anisoLevel = 4
                };
                if (!ImageConversion.LoadImage(map, ReadBlock(reader))) throw new InvalidDataException(def.label);
                if (map.width >= 64 && map.height >= 64 && map.width % 4 == 0 && map.height % 4 == 0)
                    EditorUtility.CompressTexture(map, TextureFormat.DXT5, TextureCompressionQuality.Fast);
                map.Apply(false, true);
                maps[i] = map;
                ctx.AddObjectToAsset("texture" + i, map);
            }

            var finishes = new Material[scene.materials.Length];
            for (int i = 0; i < finishes.Length; i++)
            {
                var f = scene.materials[i];
                var m = new Material(shader) { name = f.label };
                Color tint = f.tint.gamma;
                tint.a = f.alpha;
                m.SetColor("_BaseColor", tint);
                m.SetColor("_Glow", f.emission.gamma);
                m.SetVector("_Finish", new Vector4(f.metal, f.rough, f.normal < 0 ? 0 : f.relief, f.unlit ? 1 : 0));
                m.SetFloat("_Cutoff", f.cutoff);
                m.SetFloat("_HasDetail", f.packed >= 0 ? 1 : 0);
                m.SetFloat("_Cull", f.side == 2 ? 0 : f.side == 1 ? 1 : 2);
                if (f.albedo >= 0) m.SetTexture("_BaseMap", maps[f.albedo]);
                if (f.normal >= 0) m.SetTexture("_Normal", maps[f.normal]);
                if (f.packed >= 0) m.SetTexture("_Packed", maps[f.packed]);
                if (f.emissive >= 0) m.SetTexture("_LightMap", maps[f.emissive]);
                if (f.transparent)
                {
                    m.SetOverrideTag("RenderType", "Transparent");
                    m.renderQueue = (int)RenderQueue.Transparent;
                    m.SetFloat("_Depth", 0);
                    m.SetFloat("_Src", (float)BlendMode.SrcAlpha);
                    m.SetFloat("_Dst", (float)BlendMode.OneMinusSrcAlpha);
                }
                else if (f.cutoff > 0) m.renderQueue = (int)RenderQueue.AlphaTest;
                finishes[i] = m;
                ctx.AddObjectToAsset("finish" + i, m);
            }

            for (int i = 0; i < scene.nodes.Length; i++)
            {
                var node = scene.nodes[i];
                if (node.parent >= i || node.parent < -1 || (i == 0) != (node.parent == -1))
                    throw new InvalidDataException("Invalid parent for " + node.label);
                node.anchor = new GameObject(i == 0 ? node.label : node.label + " [" + i + "]").transform;
                if (i != 0) node.anchor.SetParent(scene.nodes[node.parent].anchor, false);
                node.anchor.position = node.at;
            }

            for (int i = 0; i < scene.meshes.Length; i++)
            {
                var data = scene.meshes[i];
                var finish = scene.materials[data.material];
                var mesh = ReadMesh(reader, data, finish.normal >= 0);
                mesh.name = finish.label + " " + i;
                ctx.AddObjectToAsset("mesh" + i, mesh);
                var go = new GameObject(mesh.name, typeof(MeshFilter), typeof(MeshRenderer));
                go.transform.SetParent(scene.nodes[data.owner].anchor, false);
                go.GetComponent<MeshFilter>().sharedMesh = mesh;
                var renderer = go.GetComponent<MeshRenderer>();
                renderer.sharedMaterial = finishes[data.material];
                renderer.lightProbeUsage = LightProbeUsage.Off;
                renderer.reflectionProbeUsage = ReflectionProbeUsage.Off;
                if (finish.transparent || mesh.bounds.size.sqrMagnitude < .012f)
                    renderer.shadowCastingMode = ShadowCastingMode.Off;
            }
            if (content.Position != content.Length) throw new InvalidDataException("Extra station mesh data");
            var root = scene.nodes[0].anchor.gameObject;
            var sector = root.AddComponent<StationSector>();
            sector.pivots = scene.nodes;
            sector.barriers = scene.obstacles;
            ctx.AddObjectToAsset("sector", root);
            ctx.SetMainObject(root);
        }

        static byte[] ReadBlock(BinaryReader reader)
        {
            int length = reader.ReadInt32();
            if (length < 1 || length > 33554432) throw new InvalidDataException("Invalid block length");
            byte[] bytes = reader.ReadBytes(length);
            if (bytes.Length != length) throw new EndOfStreamException();
            return bytes;
        }

        static Mesh ReadMesh(BinaryReader reader, Part part, bool normalMap)
        {
            int n = part.count;
            if (n <= 0 || n > 5000000 || part.triangles < 1 || part.triangles > 10000000)
                throw new InvalidDataException("Invalid geometry");
            var vert = new Vector3[n];
            var normals = new Vector3[n];
            var uv = new Vector2[n];
            var colors = new Color32[n];
            var indices = new int[part.triangles * 3];
            for (int i = 0; i < n; i++)
            {
                vert[i] = new Vector3(reader.ReadInt32(), reader.ReadInt32(), reader.ReadInt32()) / 10000;
                normals[i] = new Vector3(reader.ReadInt16(), reader.ReadInt16(), reader.ReadInt16()) / 32767;
                uv[i] = new Vector2(reader.ReadInt32(), reader.ReadInt32()) / 65536;
                colors[i] = new Color32(reader.ReadByte(), reader.ReadByte(), reader.ReadByte(), reader.ReadByte());
            }
            for (int i = 0; i < indices.Length; i++) indices[i] = reader.ReadInt32();
            var mesh = new Mesh { indexFormat = n > 65534 ? IndexFormat.UInt32 : IndexFormat.UInt16 };
            mesh.vertices = vert;
            mesh.normals = normals;
            mesh.uv = uv;
            mesh.colors32 = colors;
            mesh.triangles = indices;
            if (normalMap) mesh.RecalculateTangents();
            mesh.RecalculateBounds();
            mesh.UploadMeshData(true);
            return mesh;
        }
    }
}
