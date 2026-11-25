// Uploads the bokeh skybox to 3dverse and sets it as the skybox of the machines' scenes.
//
//   node scripts/skybox/generate-bokeh-skybox.mjs
//   API_KEY=<key with write access> node scripts/skybox/apply-bokeh-skybox.mjs [options]
//
// Options:
//   --hdr <path>        the panorama to upload (default: scripts/skybox/out/bokeh-skybox.hdr)
//   --folder <id>       the 3dverse folder to upload it to (default: the project's "Public" folder)
//   --skybox <id>       skip the upload: set this cubemap, already converted, as the skybox
//   --scene <id>        a scene to set it on, repeatable (default: NJ130 and NJ40)
//   --dry-run           show what would change, change nothing
//
// The key is read from API_KEY, else from backend/.env. The public token the app runs with is
// read-only, so it cannot do this.
//
// 3dverse converts the HDR into three cubemaps: `<name>_skybox`, the background, and the
// radiance and irradiance cubemaps that light the scene. Only the skybox is set: the scene's
// `Environment` entity keeps its lighting, so the machine looks the same, only what is behind it
// changes. The app draws the skybox in the dark theme only (`themeCameraSettings`).

import { readFileSync, existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const HERE = dirname(fileURLToPath(import.meta.url));
const API = "https://api.3dverse.com/app/v1";

const SCENES = {
  "759ed8c4-fb60-432c-a41e-cf0f39f92d6f": "NJ130",
  "a1d7bb38-1a12-46fb-8485-36b29460cd2c": "NJ40",
};
const PUBLIC_FOLDER = "6fba6a5b-51ff-4f4c-ae85-d1de58e9b92d";

const { values: args } = parseArgs({
  options: {
    hdr: { type: "string", default: join(HERE, "out", "bokeh-skybox.hdr") },
    folder: { type: "string", default: PUBLIC_FOLDER },
    skybox: { type: "string" },
    scene: { type: "string", multiple: true },
    "dry-run": { type: "boolean", default: false },
  },
});
const sceneIds = args.scene ?? Object.keys(SCENES);
const dryRun = args["dry-run"];

//------------------------------------------------------------------------------
function readApiKey() {
  if (process.env.API_KEY) return process.env.API_KEY.trim();
  const envFile = join(HERE, "..", "..", "backend", ".env");
  if (existsSync(envFile)) {
    const line = readFileSync(envFile, "utf8")
      .split(/\r?\n/)
      .find((l) => l.startsWith("API_KEY="));
    if (line) return line.slice("API_KEY=".length).replace(/^["']|["']$/g, "").trim();
  }
  throw new Error("No API key: set API_KEY, or API_KEY in backend/.env.");
}
const API_KEY = readApiKey();

async function api(method, path, body) {
  const isForm = body instanceof FormData;
  const response = await fetch(API + path, {
    method,
    headers: {
      api_key: API_KEY,
      ...(body && !isForm ? { "Content-Type": "application/json" } : {}),
    },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${method} ${path}: ${response.status} ${text}`);
  }
  return text ? JSON.parse(text) : undefined;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

//------------------------------------------------------------------------------
async function uploadSkybox() {
  if (!existsSync(args.hdr)) {
    throw new Error(`${args.hdr} not found: run generate-bokeh-skybox.mjs first.`);
  }
  const form = new FormData();
  form.append("conversion_pipeline", "auto-detect");
  form.append("files", new Blob([readFileSync(args.hdr)]), basename(args.hdr));

  console.log(`Uploading ${basename(args.hdr)} to folder ${args.folder}…`);
  const { upload_task_id } = await api("POST", `/folders/${args.folder}/source-files`, form);

  let task;
  for (;;) {
    task = await api("GET", `/upload-tasks/${upload_task_id}`);
    process.stdout.write(`\r  ${task.status} ${Math.round(task.progress ?? 0)}%   `);
    if (["success", "error", "rejected"].includes(task.status)) break;
    await sleep(2000);
  }
  process.stdout.write("\n");
  if (task.status !== "success") {
    throw new Error(`Conversion ${task.status}: ${JSON.stringify(task.conversion_tasks)}`);
  }

  const sourceFileId = task.conversion_tasks[0].source_file_id;
  const assets = await api("GET", `/source-files/${sourceFileId}/assets`);
  const cubemaps = assets.cubemaps ?? [];
  console.log("  cubemaps:", cubemaps.map((c) => `${c.name} (${c.asset_id})`).join(", "));
  const skybox = cubemaps.find((c) => /skybox$/i.test(c.name)) ?? (cubemaps.length === 1 ? cubemaps[0] : undefined);
  if (!skybox) throw new Error("No skybox among the converted cubemaps.");
  return skybox.asset_id;
}

async function setSkybox(sceneId, skyboxId) {
  const label = SCENES[sceneId] ?? sceneId;
  const scene = await api("GET", `/assets/scenes/${sceneId}/description`);
  const entity = scene.entities.find((e) => e.environment);
  if (!entity) {
    console.warn(`${label}: no entity with an environment component, skipped.`);
    return;
  }
  const environment = { ...entity.environment, skyboxUUID: skyboxId };
  console.log(
    `${label}: "${entity.debug_name?.value}" skybox ${entity.environment.skyboxUUID ?? "none"} → ${skyboxId}`,
  );
  if (!dryRun) {
    await api("PATCH", `/assets/scenes/${sceneId}/entities/${entity.euid.value}`, { environment });
  }
}

//------------------------------------------------------------------------------
const skyboxId = args.skybox ?? (dryRun ? "<new skybox>" : await uploadSkybox());
for (const sceneId of sceneIds) {
  await setSkybox(sceneId, skyboxId);
}
console.log(dryRun ? "Dry run: nothing changed." : "Done.");
