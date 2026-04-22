// Per-profile PTZ state with interpolation toward a target.
// Continuous mode applies a velocity vector each tick; absolute/relative
// mode interpolates toward target_* at the configured speed.

import type { Config, Preset, PtzStatus, PtzVector } from "./types.js";

type Mode = "idle" | "seeking" | "continuous";

export class PtzState {
  private pan = 0;
  private tilt = 0;
  private zoom = 1;

  private target_pan = 0;
  private target_tilt = 0;
  private target_zoom = 1;

  // Continuous velocities in normalized [-1, 1] space (ONVIF convention).
  private vel_pan = 0;
  private vel_tilt = 0;
  private vel_zoom = 0;

  private mode: Mode = "idle";
  private presets = new Map<string, Preset>();
  private home_position: PtzVector | null = null;
  private next_preset_id = 1;

  constructor(private profile_token: string, private config: Config) {}

  absoluteMove(pan: number, tilt: number, zoom: number): void {
    this.target_pan = this.clampPan(pan);
    this.target_tilt = this.clampTilt(tilt);
    this.target_zoom = this.clampZoom(zoom > 0 ? zoom : this.zoom);
    this.mode = "seeking";
  }

  relativeMove(dpan: number, dtilt: number, dzoom: number): void {
    this.absoluteMove(
      this.pan + dpan,
      this.tilt + dtilt,
      this.zoom + dzoom,
    );
  }

  continuousMove(pan_vel: number, tilt_vel: number, zoom_vel: number): void {
    this.vel_pan = clamp(pan_vel, -1, 1);
    this.vel_tilt = clamp(tilt_vel, -1, 1);
    this.vel_zoom = clamp(zoom_vel, -1, 1);
    this.mode = "continuous";
  }

  stop(pan_tilt: boolean, zoom: boolean): void {
    if (pan_tilt) {
      this.vel_pan = 0;
      this.vel_tilt = 0;
      this.target_pan = this.pan;
      this.target_tilt = this.tilt;
    }
    if (zoom) {
      this.vel_zoom = 0;
      this.target_zoom = this.zoom;
    }
    if (this.vel_pan === 0 && this.vel_tilt === 0 && this.vel_zoom === 0) {
      this.mode = "idle";
    }
  }

  tick(dt_s: number): void {
    const { pan_dps, tilt_dps, zoom_ps } = this.config.ptz_speeds;

    if (this.mode === "continuous") {
      this.pan = this.clampPan(this.pan + this.vel_pan * pan_dps * dt_s);
      this.tilt = this.clampTilt(this.tilt + this.vel_tilt * tilt_dps * dt_s);
      this.zoom = this.clampZoom(this.zoom + this.vel_zoom * zoom_ps * dt_s);
      return;
    }

    if (this.mode === "seeking") {
      this.pan = advance(this.pan, this.target_pan, pan_dps * dt_s);
      this.tilt = advance(this.tilt, this.target_tilt, tilt_dps * dt_s);
      this.zoom = advance(this.zoom, this.target_zoom, zoom_ps * dt_s);
      if (
        this.pan === this.target_pan &&
        this.tilt === this.target_tilt &&
        this.zoom === this.target_zoom
      ) {
        this.mode = "idle";
      }
    }
  }

  getStatus(): PtzStatus {
    const moving = this.mode !== "idle";
    return {
      position: {
        pan_tilt: { x: this.pan, y: this.tilt },
        zoom: this.zoom,
      },
      move_status: moving ? "Moving" : "Idle",
      utc_time: new Date().toISOString(),
    };
  }

  setPreset(name: string, token: string | null): string {
    const t = token ?? `preset-${this.next_preset_id++}`;
    this.presets.set(t, {
      token: t,
      name,
      position: {
        pan_tilt: { x: this.pan, y: this.tilt },
        zoom: this.zoom,
      },
    });
    return t;
  }

  getPresets(): Preset[] {
    return Array.from(this.presets.values());
  }

  gotoPreset(token: string): boolean {
    const preset = this.presets.get(token);
    if (!preset) return false;
    this.absoluteMove(
      preset.position.pan_tilt.x,
      preset.position.pan_tilt.y,
      preset.position.zoom,
    );
    return true;
  }

  removePreset(token: string): boolean {
    return this.presets.delete(token);
  }

  setHome(): void {
    this.home_position = {
      pan_tilt: { x: this.pan, y: this.tilt },
      zoom: this.zoom,
    };
  }

  gotoHome(): boolean {
    if (!this.home_position) return false;
    this.absoluteMove(
      this.home_position.pan_tilt.x,
      this.home_position.pan_tilt.y,
      this.home_position.zoom,
    );
    return true;
  }

  private clampPan(v: number): number {
    // Pan wraps 0-360
    const [min, max] = this.config.ptz_limits.pan;
    const range = max - min;
    return ((((v - min) % range) + range) % range) + min;
  }
  private clampTilt(v: number): number {
    return clamp(v, this.config.ptz_limits.tilt[0], this.config.ptz_limits.tilt[1]);
  }
  private clampZoom(v: number): number {
    return clamp(v, this.config.ptz_limits.zoom[0], this.config.ptz_limits.zoom[1]);
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function advance(current: number, target: number, max_step: number): number {
  const delta = target - current;
  if (Math.abs(delta) <= max_step) return target;
  return current + Math.sign(delta) * max_step;
}
