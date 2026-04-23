# test-stream-360

Loop-publishes a short 360° equirectangular clip as the pano source that
ptz-sim consumes. Point your `video.pano_source` at the target URL
(default: `rtsp://localhost:8554/test360`) and run this script in a
separate terminal before starting ptz-sim.

## Usage

```bash
./test-stream-360
# or with overrides:
VIDEO=/path/to/other.mp4 RTSP_URL=rtsp://somehost:8554/pano ./test-stream-360
```

Env overrides:

| Var | Default | Purpose |
| --- | --- | --- |
| `VIDEO` | `./video360.mp4` | Source clip. |
| `RTSP_URL` | `rtsp://localhost:8554/test360` | RTSP target. Matches ptz-sim's default `pano_source`. |
| `FFMPEG` | `ffmpeg` from PATH | Override binary. |

## About `video360.mp4`

Short equirectangular clip (~12s, downscaled for small file size) from:

> Atardecer — Vídeo 360 VR Realidad Virtual desde Mirador en Salou
> — Mediterráneo RV Puesta del Sol — GrupoAudiovisual.com —
> Insta360 One RS 1-Inch 360 Edition

Full-quality original and license info at:

- Gallery: <https://grupoaudiovisual.com/descargas360/videos-360-gratis/>
- Source file:
  <https://descargas.grupoaudiovisual.com/descargas/360/gratis/Aterdecer%20-%20V%C3%ADdeo%20360%20VR%20Realidad%20Virtual%20desde%20Mirador%20en%20Salou%20-%20Mediterr%C3%A1neo%20RV%20Puesta%20del%20Sol%20-%20GrupoAudiovisual.com%20-%20Insta360%20One%20RS%201-Inch%20360%20Edition.mp4>

Credit stays with GrupoAudiovisual.com — we ship only a trimmed,
low-bitrate copy to keep the repo lightweight for local testing.
