// Per-profile FFmpeg process that consumes the equirectangular pano stream,
// applies the v360 filter with the current PTZ state, and republishes to
// MediaMTX. On significant state changes we respawn ffmpeg with new params
// (cheapest way to get "the PTZ is moving" in a demo; no ZMQ filter needed).

import { spawn, ChildProcess } from "node:child_process";
import type { VideoConfig } from "./types.js";

const RESTART_THRESHOLD_DEG = 2;
const RESTART_THRESHOLD_ZOOM = 0.2;
const DEBOUNCE_MS = 400;

interface Params {
  yaw: number;
  pitch: number;
  hFov: number;
}

export class VideoPublisher {
  private proc: ChildProcess | null = null;
  private currentParams: Params | null = null;
  private pendingParams: Params | null = null;
  private debounceTimer: NodeJS.Timeout | null = null;

  constructor(
    private profile_token: string,
    private config: VideoConfig,
    private log: (msg: string) => void,
  ) {}

  /** Update the camera target. Respawn ffmpeg if the change is significant. */
  update(pan_deg: number, tilt_deg: number, zoom: number): void {
    const hFov = this.hFovForZoom(zoom);
    const next: Params = { yaw: pan_deg, pitch: tilt_deg, hFov };

    if (this.currentParams === null) {
      this.spawn(next);
      return;
    }
    if (!this.diffSignificant(this.currentParams, next)) return;

    // Significant change — debounce respawn so rapid updates coalesce.
    this.pendingParams = next;
    if (this.debounceTimer) return;
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      if (this.pendingParams) {
        this.spawn(this.pendingParams);
        this.pendingParams = null;
      }
    }, DEBOUNCE_MS);
  }

  stop(): void {
    if (this.debounceTimer) { clearTimeout(this.debounceTimer); this.debounceTimer = null; }
    this.killProcess();
  }

  private hFovForZoom(zoom: number): number {
    return this.config.base_hfov_deg / Math.max(1, zoom);
  }

  private diffSignificant(a: Params, b: Params): boolean {
    return Math.abs(a.yaw - b.yaw) > RESTART_THRESHOLD_DEG
        || Math.abs(a.pitch - b.pitch) > RESTART_THRESHOLD_DEG
        || Math.abs(a.hFov - b.hFov) > RESTART_THRESHOLD_ZOOM;
  }

  private spawn(params: Params): void {
    this.killProcess();
    this.currentParams = params;

    const output = `${this.config.ptz_publish_base.replace(/\/$/, "")}/${this.profile_token}`;
    const vf = `v360=equirect:flat:yaw=${params.yaw}:pitch=${params.pitch}:h_fov=${params.hFov}:w=${this.config.width}:h=${this.config.height}`;

    const args = [
      "-fflags", "nobuffer",
      "-rtsp_transport", "tcp",
      "-i", this.config.pano_source,
      "-vf", vf,
      "-c:v", "libx264",
      "-preset", "ultrafast",
      "-tune", "zerolatency",
      "-g", "30",
      "-an",
      "-f", "rtsp",
      "-rtsp_transport", "tcp",
      output,
    ];
    this.log(`spawn ffmpeg yaw=${params.yaw.toFixed(1)} pitch=${params.pitch.toFixed(1)} hfov=${params.hFov.toFixed(1)} → ${output}`);

    this.proc = spawn(this.config.ffmpeg_path ?? "ffmpeg", args, {
      stdio: ["ignore", "ignore", "pipe"],
    });
    this.proc.on("exit", (code, sig) => {
      this.log(`ffmpeg exited code=${code} sig=${sig}`);
    });
    this.proc.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      if (/error|fatal/i.test(text)) this.log(`ffmpeg: ${text.trim()}`);
    });
  }

  private killProcess(): void {
    if (!this.proc) return;
    try { this.proc.kill("SIGTERM"); } catch {}
    this.proc = null;
  }
}
