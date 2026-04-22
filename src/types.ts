// Mirrors the PtzBackend dataclasses from vergil/daemon/shared/ptz_backends/base.py
// so the Vergil simulator_backend.py can serialize/deserialize transparently.

export interface Vector2D {
  x: number;
  y: number;
}

export interface PtzVector {
  pan_tilt: Vector2D;
  zoom: number;
}

export interface PtzSpeed {
  pan_tilt: Vector2D;
  zoom: number;
}

export interface PtzStatus {
  position: PtzVector;
  move_status: "Idle" | "Moving" | "Unknown";
  utc_time: string | null;
}

export interface Preset {
  token: string;
  name: string;
  position: PtzVector;
}

export interface PtzNode {
  token: string;
  name: string;
  max_presets: number;
  home_supported: boolean;
}

export interface PtzConfiguration {
  token: string;
  node_token: string;
  name: string;
}

export interface Config {
  http_port: number;
  synthetic_offset: { yaw: number; pitch: number; roll: number };
  ptz_speeds: { pan_dps: number; tilt_dps: number; zoom_ps: number };
  ptz_limits: {
    pan: [number, number];
    tilt: [number, number];
    zoom: [number, number];
  };
}
