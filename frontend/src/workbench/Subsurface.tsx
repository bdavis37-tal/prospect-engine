import { useEffect, useState } from "react";
import type { Prospect, FrontierPoint } from "../types/api.generated";
import type { Demo3DScene } from "../types/demo";
import { SubsurfaceScene } from "../components/three/SubsurfaceScene";
export default function Subsurface({
  sample,
  prospects,
  decisions,
}: {
  sample: "permian" | "gom";
  prospects: Prospect[];
  decisions: FrontierPoint["allocation"];
}) {
  const [scene, setScene] = useState<Demo3DScene | null>(null);
  useEffect(() => {
    (sample === "permian"
      ? import("../data/demos/permian/demo_3d_scene.json")
      : import("../data/demos/gom/demo_3d_scene.json")
    ).then((m) => setScene(m.default as unknown as Demo3DScene));
  }, [sample]);
  if (!scene) return <p>Loading illustration…</p>;
  return (
    <div className="subsurface-container">
      <SubsurfaceScene
        scene3d={scene}
        prospects={prospects}
        decisions={decisions}
      />
    </div>
  );
}
