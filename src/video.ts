// Per-profile FFmpeg process that consumes the equirectangular pano stream,
// applies the v360 filter with current PTZ state, republishes to MediaMTX.
//
// ffmpeg runs ONCE per profile. Yaw/pitch/h_fov changes are sent live via
// the `zmq` filter over a ZMQ REQ/REP socket — no respawn, no video freeze.

import { spawn, ChildProcess } from "node:child_process";
import { Request as ZmqRequest } from "zeromq";
import type { VideoConfig } from "./types.js";

// Changes smaller than these don't justify a ZMQ command.
const SEND_THRESHOLD_DEG = 0.5;
const SEND_THRESHOLD_ZOOM = 0.05;

interface Params {
  yaw: number;
  pitch: number;
  hFov: number;
}

export class VideoPublisher {
  private proc: ChildProcess | null = null;
  private sock: ZmqRequest | null = null;
  private sentParams: Params | null = null;
  private zmqPort: number;
  private sendQueue: Promise<void> = Promise.resolve();
  private starting = false;

  constructor(
    private profile_token: string,
    private config: VideoConfig,
    private log: (msg: string) => void,
    portIndex: number,
  ) {
    this.zmqPort = (config.zmq_base_port ?? 5555) + portIndex;
  }

  /** Called on each state sync. Sends ZMQ commands when params differ. */
  update(pan_deg: number, tilt_deg: number, zoom: number, _moving: boolean): void {
    // v360 requires yaw in [-180, 180]; sim pan is [0, 360].
    const yaw = pan_deg > 180 ? pan_deg - 360 : pan_deg;
    const hFov = this.hFovForZoom(zoom);
    const next: Params = { yaw, pitch: tilt_deg, hFov };

    if (!this.proc && !this.starting) {
      this.start(next).catch((e) => this.log(`start failed: ${e}`));
      return;
    }
    if (!this.sock || !this.sentParams) return;

    if (!this.diffSignificant(this.sentParams, next)) return;
    this.enqueueUpdate(next);
  }

  stop(): void {
    if (this.sock) { try { this.sock.close(); } catch {} this.sock = null; }
    if (this.proc) { try { this.proc.kill("SIGTERM"); } catch {} this.proc = null; }
  }

  private hFovForZoom(zoom: number): number {
    return this.config.base_hfov_deg / Math.max(1, zoom);
  }

  private diffSignificant(a: Params, b: Params): boolean {
    return Math.abs(a.yaw - b.yaw) > SEND_THRESHOLD_DEG
        || Math.abs(a.pitch - b.pitch) > SEND_THRESHOLD_DEG
        || Math.abs(a.hFov - b.hFov) > SEND_THRESHOLD_ZOOM;
  }

  /** Queue a ZMQ REQ/REP update. REQ sockets require strict send-then-recv. */
  private enqueueUpdate(next: Params): void {
    const prev = this.sentParams;
    this.sentParams = next;
    this.sendQueue = this.sendQueue.then(async () => {
      if (!this.sock) return;
      try {
        if (!prev || Math.abs(prev.yaw - next.yaw) > SEND_THRESHOLD_DEG) {
          await this.sendCmd(`v360 yaw ${next.yaw.toFixed(3)}`);
        }
        if (!prev || Math.abs(prev.pitch - next.pitch) > SEND_THRESHOLD_DEG) {
          await this.sendCmd(`v360 pitch ${next.pitch.toFixed(3)}`);
        }
        if (!prev || Math.abs(prev.hFov - next.hFov) > SEND_THRESHOLD_ZOOM) {
          await this.sendCmd(`v360 h_fov ${next.hFov.toFixed(3)}`);
        }
      } catch (e) {
        this.log(`zmq send failed: ${e}`);
      }
    });
  }

  private async sendCmd(cmd: string): Promise<void> {
    if (!this.sock) return;
    await this.sock.send(cmd);
    const [reply] = await this.sock.receive();
    const text = reply.toString();
    if (!text.startsWith("0 ")) {
      this.log(`zmq: ${cmd} → ${text}`);
    }
  }

  private async start(initial: Params): Promise<void> {
    if (this.starting || this.proc) return;
    this.starting = true;

    const output = `${this.config.ptz_publish_base.replace(/\/$/, "")}/${this.profile_token}`;
    // Double-escape colons so the filter graph parser yields a single `\:` for
    // the filter option parser to consume.
    const filter =
      `[0:v]zmq=bind_address=tcp\\\\://127.0.0.1\\\\:${this.zmqPort},` +
      `v360=equirect:flat:yaw=${initial.yaw}:pitch=${initial.pitch}:h_fov=${initial.hFov}:w=${this.config.width}:h=${this.config.height}[out]`;

    const args = [
      "-hide_banner", "-loglevel", "warning",
      "-fflags", "nobuffer",
      "-rtsp_transport", "tcp",
      "-i", this.config.pano_source,
      "-filter_complex", filter,
      "-map", "[out]",
      "-c:v", "libx264",
      "-preset", "ultrafast",
      "-tune", "zerolatency",
      "-g", "15",
      "-an",
      "-f", "rtsp",
      "-rtsp_transport", "tcp",
      output,
    ];
    this.log(`spawn ffmpeg zmq=:${this.zmqPort} yaw=${initial.yaw.toFixed(1)} pitch=${initial.pitch.toFixed(1)} hfov=${initial.hFov.toFixed(1)}`);

    this.proc = spawn(this.config.ffmpeg_path ?? "ffmpeg", args, {
      stdio: ["ignore", "ignore", "pipe"],
    });
    this.proc.on("exit", (code, sig) => {
      this.starting = false;
      this.proc = null;
      if (this.sock) { try { this.sock.close(); } catch {} this.sock = null; }
      this.sentParams = null;
      if (code !== 0 && code !== null && sig === null) {
        this.log(`ffmpeg exited code=${code}; will restart on next update`);
      }
    });
    this.proc.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString().trim();
      if (text && /error|fatal|invalid/i.test(text)
          && !/reference picture|decode_slice/.test(text)) {
        this.log(`ffmpeg: ${text.split("\n")[0]}`);
      }
    });

    // Wait for ffmpeg to bind the ZMQ socket then connect.
    await this.sleep(1500);
    try {
      const sock = new ZmqRequest();
      sock.receiveTimeout = 1000;
      sock.sendTimeout = 1000;
      await sock.connect(`tcp://127.0.0.1:${this.zmqPort}`);
      this.sock = sock;
      this.sentParams = initial;
      this.starting = false;
      this.log(`zmq connected on :${this.zmqPort}`);
    } catch (e) {
      this.starting = false;
      this.log(`zmq connect failed: ${e}`);
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }
}
