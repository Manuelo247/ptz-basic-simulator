# ptz-sim

Virtual PTZ camera simulator. Pretends to be a PTZ camera over HTTP so
Vergil can drive it via `SimulatorPtzBackend`, letting Galleon exercise
its click-to-aim flow without real hardware.

## Usage

```
cp config.example.json config.json
npm install
npm run start -- --config=config.json
```

Server listens on the configured port (default 9999).

## Endpoints

Mirror `PtzBackend` (see `vergil/daemon/shared/ptz_backends/base.py`):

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

## Config

```jsonc
{
  "http_port": 9999,
  "synthetic_offset": { "yaw": 17, "pitch": -3, "roll": 2 },
  "ptz_speeds": { "pan_dps": 90, "tilt_dps": 60, "zoom_ps": 2 },
  "ptz_limits": {
    "pan": [0, 360],
    "tilt": [-15, 90],
    "zoom": [1, 40]
  }
}
```

`synthetic_offset` is reserved for phase 4 (video stage) when the
dewarp view applies this rotation so Kabsch has something real to
recover. Phase 1 (HTTP-only) ignores it.
