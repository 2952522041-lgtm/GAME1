using UnityEngine;
using UnityEngine.UI;

namespace Sub07.Runtime
{
    // UI-only vertex gradients keep type readable against the torch or a ceiling
    // lamp. They don't tint the evidence or change exposure in the 3D scene.
    internal sealed class StationShade : MaskableGraphic
    {
        bool cover;

        public static void Add(RectTransform parent, bool title = false)
        {
            var shade = new GameObject("遮光",typeof(RectTransform),typeof(CanvasRenderer),typeof(StationShade))
                .GetComponent<StationShade>();
            shade.cover = title;
            shade.raycastTarget = false;
            shade.rectTransform.SetParent(parent,false);
            StationCanvas.Fill(shade.rectTransform);
        }

        protected override void OnPopulateMesh(VertexHelper mesh)
        {
            mesh.Clear();
            Rect r = rectTransform.rect;
            void Strip(float a,float b,byte left,byte right,bool across)
            {
                var near = new Color32(3,11,13,left);
                var far = new Color32(3,11,13,right);
                int i=mesh.currentVertCount;
                void V(float x,float y,Color32 c) => mesh.AddVert(new Vector3(r.xMin+x*r.width,r.yMin+y*r.height,0),c,Vector2.zero);
                if (across) { V(a,0,near); V(a,1,near); V(b,1,far); V(b,0,far); }
                else { V(0,a,near); V(0,b,far); V(1,b,far); V(1,a,near); }
                mesh.AddTriangle(i,i+1,i+2);
                mesh.AddTriangle(i,i+2,i+3);
            }
            if (cover)
            {
                Strip(0,.18f,255,248,true);
                Strip(.18f,.34f,248,222,true);
                Strip(.34f,.62f,222,40,true);
                Strip(.62f,.78f,40,16,true);
                Strip(.78f,1,16,64,true);
                Strip(0,.3f,180,0,false);
                Strip(.77f,1,0,132,false);
            }
            else
            {
                Strip(0,.135f,168,0,false);
                Strip(.825f,.935f,0,146,false);
                Strip(.935f,1,146,192,false);

                // The first ceiling tube sits directly behind the station code.
                // Extend the shade only under the labels, leaving the centre open.
                void Header(bool right, float flat, float width, float deep)
                {
                    int first=mesh.currentVertCount;
                    for (int y=0;y<4;y++)
                    for (int x=0;x<4;x++)
                    {
                        float w=x==0 ? 0 : x==1 ? flat : x==2 ? (flat+width)*.5f : width;
                        float h=y==0 ? 0 : y==1 ? deep : y==2 ? deep+36 : deep+90;
                        float alpha=(x<2 ? 1 : x==2 ? .40f : 0)*(y<2 ? 1 : y==2 ? .32f : 0);
                        var point=new Vector3(right ? r.xMax-w : r.xMin+w,r.yMax-h,0);
                        mesh.AddVert(point,new Color32(2,9,11,(byte)(alpha*192)),Vector2.zero);
                        if (x==0 || y==0) continue;
                        int n=first+y*4+x;
                        mesh.AddTriangle(n-5,n-4,n);
                        mesh.AddTriangle(n-5,n,n-1);
                    }
                }
                Header(false,380,700,83);
                Header(true,228,390,56);
            }
        }
    }
}
