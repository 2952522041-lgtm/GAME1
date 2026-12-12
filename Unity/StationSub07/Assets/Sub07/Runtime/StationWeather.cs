using UnityEngine;
using UnityEngine.Rendering;

namespace Sub07.Runtime
{
    // The GPU wraps each streak through a fixed world-space column. A stationary
    // observer sees the same drops as a walking one and pausing stops the storm.
    public sealed class StationWeather : MonoBehaviour
    {
        Material rain;
        Mesh drops;
        static readonly int State = Shader.PropertyToID("_Storm");

        public void Begin()
        {
            var shader = Resources.Load<Shader>("Station/Rain");
            if (!shader) return;
            rain = new Material(shader);
            var holder = new GameObject("雨幕", typeof(MeshRenderer), typeof(MeshFilter));
            holder.transform.SetParent(transform, false);
            holder.GetComponent<MeshRenderer>().sharedMaterial = rain;
            holder.GetComponent<MeshRenderer>().shadowCastingMode = ShadowCastingMode.Off;
            drops = new Mesh { name = "山口阵雨" };
            const int count = 5700;
            var vertices = new Vector3[count * 4];
            var uv = new Vector2[count * 4];
            var tris = new int[count * 6];
            var random = new System.Random(431);
            float Next() => (float)random.NextDouble();
            for (int i = 0; i < count; i++)
            {
                var p = new Vector3(18 + Next() * 20, Next(), Next() * 22 - 11);
                for (int j = 0; j < 4; j++)
                {
                    vertices[4*i+j] = p;
                    uv[4*i+j] = new Vector2(j & 1, j >> 1);
                }
                tris[6*i] = i*4; tris[6*i+1] = i*4+1; tris[6*i+2] = i*4+2;
                tris[6*i+3] = i*4+1; tris[6*i+4] = i*4+3; tris[6*i+5] = i*4+2;
            }
            drops.vertices = vertices;
            drops.uv = uv;
            drops.triangles = tris;
            drops.bounds = new Bounds(new Vector3(28,6,0), new Vector3(23,15,26));
            drops.UploadMeshData(true);
            holder.GetComponent<MeshFilter>().sharedMesh = drops;
        }

        public void Drive(Vector3 eye, float time, float dawn, bool steady, float amount = 1)
        {
            if (rain) rain.SetVector(State, new Vector4(time, dawn, amount * (steady ? .45f : 1), 0));
        }

        void OnDestroy()
        {
            if (rain) Destroy(rain);
            if (drops) Destroy(drops);
        }
    }
}
