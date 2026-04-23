import Fastify from "fastify";
import FastifyCors from "@fastify/cors";
import FastifyStatic from "@fastify/static";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { argv } from "node:process";
import { PtzState } from "./state.js";
import { VideoPublisher } from "./video.js";
import type { Config, PtzNode, PtzConfiguration } from "./types.js";

const configPath = argv.find((a) => a.startsWith("--config="))?.slice(9)
  ?? "config.json";
const config = JSON.parse(readFileSync(configPath, "utf-8")) as Config;

const states = new Map<string, PtzState>();
const publishers = new Map<string, VideoPublisher>();

function getOrCreate(profile_token: string): PtzState {
  let s = states.get(profile_token);
  if (!s) {
    s = new PtzState(profile_token, config);
    states.set(profile_token, s);
    if (config.video?.enabled) {
      const portIndex = publishers.size;
      const pub = new VideoPublisher(profile_token, config.video,
        (msg) => app.log.info(`[video/${profile_token}] ${msg}`),
        portIndex);
      publishers.set(profile_token, pub);
      const initial = s.getStatus();
      const initialMoving = initial.move_status === 'Moving';
      pub.update(initial.position.pan_tilt.x, initial.position.pan_tilt.y, initial.position.zoom, initialMoving);
    }
  }
  return s;
}

const TICK_MS = 50;
setInterval(() => {
  const dt = TICK_MS / 1000;
  for (const s of states.values()) s.tick(dt);
}, TICK_MS);

const VIDEO_SYNC_MS = 300;
setInterval(() => {
  for (const [token, s] of states) {
    const pub = publishers.get(token);
    if (!pub) continue;
    const status = s.getStatus();
    const moving = status.move_status === 'Moving';
    pub.update(status.position.pan_tilt.x, status.position.pan_tilt.y, status.position.zoom, moving);
  }
}, VIDEO_SYNC_MS);

const app = Fastify({ logger: { level: "info" } });

await app.register(FastifyCors, { origin: true });

const publicDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "public");
await app.register(FastifyStatic, { root: publicDir, prefix: "/" });

app.put<{ Body: { profile_token: string; pan: number; tilt: number; zoom: number } }>(
  "/ptz/absolute",
  async (req, reply) => {
    const { profile_token, pan, tilt, zoom } = req.body;
    getOrCreate(profile_token).absoluteMove(pan, tilt, zoom);
    reply.code(204).send();
  },
);

app.put<{ Body: { profile_token: string; pan: number; tilt: number; zoom: number } }>(
  "/ptz/relative",
  async (req, reply) => {
    const { profile_token, pan, tilt, zoom } = req.body;
    getOrCreate(profile_token).relativeMove(pan, tilt, zoom);
    reply.code(204).send();
  },
);

app.put<{ Body: { profile_token: string; pan_vel: number; tilt_vel: number; zoom_vel: number } }>(
  "/ptz/continuous",
  async (req, reply) => {
    const { profile_token, pan_vel, tilt_vel, zoom_vel } = req.body;
    getOrCreate(profile_token).continuousMove(pan_vel, tilt_vel, zoom_vel);
    reply.code(204).send();
  },
);

app.post<{ Body: { profile_token: string; pan_tilt: boolean; zoom: boolean } }>(
  "/ptz/stop",
  async (req, reply) => {
    const { profile_token, pan_tilt, zoom } = req.body;
    getOrCreate(profile_token).stop(pan_tilt, zoom);
    reply.code(204).send();
  },
);

app.get<{ Querystring: { profile_token: string } }>(
  "/ptz/status",
  async (req) => getOrCreate(req.query.profile_token).getStatus(),
);

app.get<{ Querystring: { profile_token: string } }>(
  "/ptz/presets",
  async (req) => ({ presets: getOrCreate(req.query.profile_token).getPresets() }),
);

app.post<{ Body: { profile_token: string; name: string; token?: string } }>(
  "/ptz/preset",
  async (req) => {
    const { profile_token, name, token } = req.body;
    const new_token = getOrCreate(profile_token).setPreset(name, token ?? null);
    return { token: new_token };
  },
);

app.post<{ Body: { profile_token: string; preset_token: string } }>(
  "/ptz/goto_preset",
  async (req, reply) => {
    const ok = getOrCreate(req.body.profile_token).gotoPreset(req.body.preset_token);
    if (!ok) return reply.code(404).send({ error: "preset_not_found" });
    reply.code(204).send();
  },
);

app.delete<{ Querystring: { profile_token: string; preset_token: string } }>(
  "/ptz/preset",
  async (req, reply) => {
    const ok = getOrCreate(req.query.profile_token).removePreset(req.query.preset_token);
    if (!ok) return reply.code(404).send({ error: "preset_not_found" });
    reply.code(204).send();
  },
);

app.post<{ Body: { profile_token: string } }>(
  "/ptz/home/set",
  async (req, reply) => {
    getOrCreate(req.body.profile_token).setHome();
    reply.code(204).send();
  },
);

app.post<{ Body: { profile_token: string } }>(
  "/ptz/home/goto",
  async (req, reply) => {
    const ok = getOrCreate(req.body.profile_token).gotoHome();
    if (!ok) return reply.code(404).send({ error: "home_not_set" });
    reply.code(204).send();
  },
);

app.get("/ptz/nodes", async () => {
  const nodes: PtzNode[] = [{
    token: "sim-ptz-node",
    name: "Simulator PTZ Node",
    max_presets: 255,
    home_supported: true,
  }];
  return { nodes };
});

app.get("/ptz/configurations", async () => {
  const configurations: PtzConfiguration[] = [{
    token: "sim-ptz-config",
    node_token: "sim-ptz-node",
    name: "Simulator PTZ Configuration",
  }];
  return { configurations };
});

app.get("/health", async () => ({
  status: "ok",
  profiles: Array.from(states.keys()),
  config_limits: config.ptz_limits,
  video_enabled: !!config.video?.enabled,
}));

const shutdown = async () => {
  app.log.info("shutting down");
  for (const pub of publishers.values()) pub.stop();
  await app.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

app.listen({ port: config.http_port, host: "0.0.0.0" })
  .then(() => app.log.info(`ptz-sim listening on :${config.http_port}`))
  .catch((err) => { app.log.error(err); process.exit(1); });
