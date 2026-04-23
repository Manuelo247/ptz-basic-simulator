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

export interface VideoConfig {
  /** Enable ffmpeg publishing. When false, ptz-sim runs headless. */
  enabled: boolean;
  /** RTSP/HLS URL of the equirect panoramic source. */
  pano_source: string;
  /** RTSP base where the dewarped PTZ view is published, one path per profile_token. */
  ptz_publish_base: string;
  /** Output dimensions of the virtual PTZ view. */
  width: number;
  height: number;
  /** Horizontal FOV at zoom=1x. FOV at zoom N = base_hfov_deg / N. */
  base_hfov_deg: number;
  /** Override ffmpeg binary (default: ffmpeg from PATH). */
  ffmpeg_path?: string;
  /** ZMQ base port. Each profile gets zmq_base_port + index. */
  zmq_base_port?: number;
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
  video?: VideoConfig;
}
