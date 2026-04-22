// Per-profile FFmpeg process that consumes the equirectangular pano stream,
// applies the v360 filter with the current PTZ state, and republishes to
// MediaMTX. Strategy: respawn ffmpeg when the camera state stabilises
// (transitions Moving -> Idle). During an active seek or continuous move we
// keep showing the previously published view; the moment the state stops
// changing, we respawn with the new params. This trades "live" movement for
// stable, predictable video.

import { spawn, ChildProcess } from "node:child_process";
import type { VideoConfig } from "./types.js";

// Minimum param diff to bother respawning on. Sub-pixel-moves aren't worth
// the restart cost.
const RESTART_THRESHOLD_DEG = 3;
const RESTART_THRESHOLD_ZOOM = 0.2;
// After state goes Idle, wait this long before respawning so MediaMTX fully
// releases the previous publisher session.
const IDLE_SETTLE_MS = 700;

interface Params {
  yaw: number;
  pitch: number;
  hFov: number;
}

export class VideoPublisher {
  private proc: ChildProcess | null = null;
  private currentParams: Params | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private lastMoving = false;

  constructor(
    private profile_token: string,
    private config: VideoConfig,
    private log: (msg: string) => void,
  ) {}

  /**
   * Called on each state sync. Respawns ffmpeg when state transitions from
   * Moving to Idle AND the new params differ from the last publish.
   */
  update(pan_deg: number, tilt_deg: number, zoom: number, moving: boolean): void {
    // v360 requires yaw in [-180, 180]; our sim pan is [0, 360].
    const yaw = pan_deg > 180 ? pan_deg - 360 : pan_deg;
    const hFov = this.hFovForZoom(zoom);
    const next: Params = { yaw, pitch: tilt_deg, hFov };

    // First ever call: spawn immediately with whatever state we have.
    if (this.currentParams === null && !moving) {
      this.spawn(next);
      this.lastMoving = moving;
      return;
    }

    // State changed from Idle to Moving: start of a move. Cancel any pending
    // respawn; we'll wait for stability.
    if (!this.lastMoving && moving) {
      this.cancelIdleTimer();
    }

    // State changed from Moving to Idle: queue a respawn once state settles.
    if (this.lastMoving && !moving) {
      this.queueIdleRespawn(next);
    }

    // Still moving: keep the last view, don't respawn.
    this.lastMoving = moving;
  }

  stop(): void {
    this.cancelIdleTimer();
    this.killProcess();
  }

  private queueIdleRespawn(next: Params): void {
    this.cancelIdleTimer();
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.currentParams && !this.diffSignificant(this.currentParams, next)) {
        return; // params effectively unchanged, skip
      }
      this.spawn(next);
    }, IDLE_SETTLE_MS);
  }

  private cancelIdleTimer(): void {
    if (this.idleTimer) { clearTimeout(this.idleTimer); this.idleTimer = null; }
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
      "-hide_banner", "-loglevel", "warning",
      "-fflags", "nobuffer",
      "-rtsp_transport", "tcp",
      "-i", this.config.pano_source,
      "-vf", vf,
      "-c:v", "libx264",
      "-preset", "ultrafast",
      "-tune", "zerolatency",
      "-g", "15",
      "-an",
      "-f", "rtsp",
      "-rtsp_transport", "tcp",
      output,
    ];
    this.log(`spawn ffmpeg yaw=${params.yaw.toFixed(1)} pitch=${params.pitch.toFixed(1)} hfov=${params.hFov.toFixed(1)}`);

    this.proc = spawn(this.config.ffmpeg_path ?? "ffmpeg", args, {
      stdio: ["ignore", "ignore", "pipe"],
    });
    this.proc.on("exit", (code, sig) => {
      if (code !== 0 && code !== null && sig === null) {
        this.log(`ffmpeg exited code=${code}`);
      }
    });
    this.proc.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString().trim();
      if (text && /error|fatal|invalid/i.test(text)
          && !/reference picture|decode_slice/.test(text)) {
        this.log(`ffmpeg: ${text.split("\n")[0]}`);
      }
    });
  }

  private killProcess(): void {
    if (!this.proc) return;
    try { this.proc.kill("SIGTERM"); } catch {}
    this.proc = null;
  }
}
