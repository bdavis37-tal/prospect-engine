// 3D Scene types
export interface GeologicalLayer {
  name: string;
  depth_ft: number;
  color: string;
  opacity: number;
}

export interface Prospect3D {
  prospect_id: string;
  water_depth_ft?: number;
  target_depth_ft: number;
  formation: string;
}

export interface Infrastructure3D {
  name: string;
  latitude: number;
  longitude: number;
  type: string;
  water_depth_ft?: number;
}

export interface TiebackConnection {
  from_prospect: string;
  to_infrastructure: string;
  distance_miles: number;
  type: string;
}

export interface Pipeline3D {
  from: string;
  to: string;
  diameter_in: number;
}

export interface CameraPreset {
  position: [number, number, number];
  target: [number, number, number];
}

export interface Demo3DScene {
  scene_type: "onshore" | "offshore";
  bounds: {
    lat_min: number;
    lat_max: number;
    lon_min: number;
    lon_max: number;
  };
  surface_elevation_ft?: number;
  sea_level_ft?: number;
  geological_layers: GeologicalLayer[];
  prospect_3d: Prospect3D[];
  infrastructure: Infrastructure3D[];
  tieback_connections?: TiebackConnection[];
  pipelines: Pipeline3D[];
  camera_presets: Record<string, CameraPreset>;
}
