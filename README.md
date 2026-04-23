# ptz-sim

Virtual PTZ camera simulator. Exposes the same HTTP surface a real PTZ
backend would, maintains pan/tilt/zoom state per profile, and publishes
a live dewarped RTSP stream so the full click-to-aim pipeline can be
exercised without real hardware.

## Requirements

- **Node.js 20+**
- **ffmpeg built with both `v360` and `zmq` filters.**  
  The `v360` filter exists in most builds, `zmq` does not. The
  `ffmpeg` shipped by Debian 12 (5.1) also has a runtime bug where
  ZMQ commands to `v360` report success but do not recompute the
  rotation matrix consistently.  
  Recommended: the static `ffmpeg-master-latest-linux64-gpl` build
  from [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds/releases/tag/latest)
  (v7+, both filters enabled). Extract it somewhere persistent
  (`/tmp` gets wiped on reboot) and point `video.ffmpeg_path` at
  the binary.
- **A running MediaMTX** (or compatible RTSP server) reachable at the
  host you publish to. Default expected ports: RTSP 8554, HLS 8888,
  WebRTC 8889.
- **An equirectangular 360° source stream** already published to
  MediaMTX at the path referenced by `video.pano_source`
  (default `rtsp://localhost:8554/test360`). ptz-sim consumes this
  stream, applies `v360` with the current aim, and republishes the
  flat view.  
  A ready-to-use loop publisher with a short sample clip lives in
  [`tools/test-stream-360/`](tools/test-stream-360/) — run it in a
  second terminal and ptz-sim's defaults will pick it up.

Quick verify:

```bash
ffmpeg -filters 2>/dev/null | grep -E 'v360|zmq'
# Should list both filters.
```

## Usage

```bash
cp config.example.json config.json
npm install
npm start
```

Once running:

- **HTTP API** on `http://localhost:<http_port>` (default `:9999`).
- **Viewer page** on the same port at `/` — an HTML page with the
  WebRTC stream of the virtual PTZ plus a compass pad, absolute move
  form, presets, quick-aim buttons and a live log. Useful for driving
  the simulator by hand without writing a client.

## Endpoints

Mirror `PtzBackend`:

| Method | Path                  | Purpose                             |
| ------ | --------------------- | ----------------------------------- |
| PUT    | /ptz/absolute         | absolute_move                       |
| PUT    | /ptz/relative         | relative_move                       |
| PUT    | /ptz/continuous       | continuous_move                     |
| POST   | /ptz/stop             | stop                                |
| GET    | /ptz/status           | get_status                          |
| GET    | /ptz/presets          | get_presets                         |
| POST   | /ptz/preset           | set_preset (returns token)          |
| POST   | /ptz/goto_preset      | goto_preset                         |
| DELETE | /ptz/preset           | remove_preset                       |
| POST   | /ptz/home/set         | set_home_position                   |
| POST   | /ptz/home/goto        | goto_home_position                  |
| GET    | /ptz/nodes            | get_nodes                           |
| GET    | /ptz/configurations   | get_configurations                  |
| GET    | /health               | liveness + current profiles         |

Every state-carrying call takes a `profile_token` (body field or
query string). State is created on first use — any token works.

## How it works

1. Vergil (or any client) sends HTTP commands to mutate per-profile
   state: pan, tilt, zoom, velocities.
2. ptz-sim interpolates the state toward the target at the configured
   speeds (`ptz_speeds`), clamped to `ptz_limits`.
3. A background ticker (50 ms) updates state; every 300 ms, if any
   significant change is pending, it sends `v360 yaw|pitch|h_fov`
   commands over ZMQ to the per-profile ffmpeg process.
4. ffmpeg runs once per profile for its whole lifetime — no respawn on
   move — so the published stream has no freeze gaps.

## Config

```jsonc
{
  "http_port": 9999,
  "synthetic_offset": { "yaw": 17, "pitch": -3, "roll": 2 },
  "ptz_speeds":       { "pan_dps": 90, "tilt_dps": 60, "zoom_ps": 2 },
  "ptz_limits": {
    "pan":  [0, 360],
    "tilt": [-90, 90],
    "zoom": [1, 40]
  },
  "video": {
    "enabled": true,
    "pano_source":      "rtsp://localhost:8554/test360",
    "ptz_publish_base": "rtsp://localhost:8554/test360-ptz",
    "width":         1280,
    "height":        720,
    "base_hfov_deg": 70,
    "ffmpeg_path":   "/home/node/.local/ffmpeg-btbn/bin/ffmpeg",
    "zmq_base_port": 5555
  }
}
```

| Field | Meaning |
| --- | --- |
| `http_port` | Port for the Fastify HTTP server (API + viewer). |
| `synthetic_offset` | Fixed rotation applied when producing the dewarped view. Gives calibration routines a known ground truth to recover. |
| `ptz_speeds` | Interpolation rates for continuous moves and absolute targets. |
| `ptz_limits` | Per-axis clamps applied to every mutation. Zoom `[1, N]` maps to FOV `base_hfov_deg / N`. |
| `video.enabled` | When `false`, the HTTP API still runs but no ffmpeg is spawned. Useful for unit tests. |
| `video.pano_source` | Source equirect stream consumed by ffmpeg. Must already be published. |
| `video.ptz_publish_base` | Publish target. One path per profile: `<base>/<profile_token>`. |
| `video.width` / `height` | Output dimensions of the dewarped view. |
| `video.base_hfov_deg` | Horizontal FOV at `zoom=1`. FOV at zoom `N` = `base_hfov_deg / N`. |
| `video.ffmpeg_path` | Binary override. Point at a v360+zmq-capable build. |
| `video.zmq_base_port` | Base TCP port for the ZMQ REP socket. Each profile gets `base + index`. |

## Troubleshooting

- **`ffmpeg: No such filter: 'zmq'` / `'v360'`** — your ffmpeg lacks
  one of the required filters. Check with
  `ffmpeg -filters | grep -E 'v360|zmq'`. Install a BtbN GPL build.
- **v360 commands return `0 Success` but video doesn't move** —
  almost always ffmpeg 5.1 (Debian 12). Upgrade to 7+.
- **`ENOENT: spawn /tmp/ffmpeg-btbn/bin/ffmpeg`** — `/tmp` was
  wiped (reboot / new container). Re-extract to a persistent path
  like `~/.local/ffmpeg-btbn` and update `ffmpeg_path`.
- **ZMQ timeouts / `zmq: Function not implemented`** — ZMQ target
  label must match the filter class name (`v360`), not a user label.
  ptz-sim already uses the class name. If you see timeouts, the ffmpeg
  process likely died — check its stderr.
- **`yaw out of range`** — v360 expects yaw in `[-180, 180]` while
  the simulator stores pan in `[0, 360]`. ptz-sim normalizes before
  sending, but if you inject frames manually, keep it in mind.
- **Viewer shows "stream not found"** — ffmpeg hasn't started yet.
  It spawns lazily on the first `update()` call. Send any move
  command (or click the compass) and reload.
