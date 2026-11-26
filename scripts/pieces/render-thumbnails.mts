// Each piece's picture for Simulation Training's list (src/modes/SimulationPanels.tsx): its beads,
// as its programs lay them, in steel, on a transparent background.
//
//   npx tsx scripts/pieces/render-thumbnails.mts [piece…]
//
// Writes mpf_files/<piece>/piece.webp for every folder of mpf_files (or those named). Needs Chrome
// (CHROME_PATH, else Google Chrome, else Playwright's headless shell) and cwebp (brew install webp).
// The pieces are drawn with three.js in a headless page this script serves itself.

import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { parseMpf } from "../../src/preview/mpf.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const PIECES_DIR = join(ROOT, "mpf_files");
const THREE_DIR = join(ROOT, "node_modules", "three");
/** Rendered this size, then scaled down: smoother edges than the renderer's own. */
const RENDER_PX = 768;
const OUTPUT_PX = 320;
/** A bead's points, at most: the picture does not need every one. */
const MAX_POINTS_PER_BEAD = 160;

//------------------------------------------------------------------------------
// The pieces' beads, in the part's space (mm, y up): [X, Z, −Y], as the app draws them.
//------------------------------------------------------------------------------
type Path = [number, number, number][];

function beadsOf(folder: string): Path[] {
  const files = readdirSync(join(PIECES_DIR, folder))
    .filter((f) => /\.mpf$/i.test(f))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const paths: Path[] = [];
  for (const file of files) {
    const program = parseMpf(
      readFileSync(join(PIECES_DIR, folder, file), "utf8"),
      file,
    );
    const p = program.position;
    for (const { start, end } of program.beads) {
      const stride = Math.max(
        1,
        Math.ceil((end - start + 1) / MAX_POINTS_PER_BEAD),
      );
      const path: Path = [];
      for (let i = start; i <= end; i += stride)
        path.push([p[i * 3], p[i * 3 + 2], -p[i * 3 + 1]]);
      if ((end - start) % stride !== 0)
        path.push([p[end * 3], p[end * 3 + 2], -p[end * 3 + 1]]);
      if (path.length >= 2) paths.push(path);
    }
  }
  return paths;
}

//------------------------------------------------------------------------------
// The page: the beads as tubes, lit by a room's reflections, seen from above at an angle, fitted to
// the frame (an orthographic camera, so the fit is exact).
//------------------------------------------------------------------------------
const PAGE = /* html */ `<!doctype html>
<html><body style="margin:0;background:transparent">
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
<script type="module">
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const SIZE = ${RENDER_PX};
const paths = await (await fetch("/beads.json")).json();
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(SIZE, SIZE);
renderer.setClearColor(0x000000, 0);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.9;
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
// Reflections kept low, the key light doing the shading: mid-grey steel, which reads on the light
// panels and on the dark ones alike.
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.45;
const key = new THREE.DirectionalLight(0xffffff, 2.4);
key.position.set(-1, 2.4, 1.6);
scene.add(key);
const rim = new THREE.DirectionalLight(0xcfe0ff, 0.9);
rim.position.set(1.5, 0.6, -1.2);
scene.add(rim);

// Steel, as a WAAM bead.
const material = new THREE.MeshStandardMaterial({ color: 0x8f969e, metalness: 0.85, roughness: 0.34 });
const all = [];
for (const path of paths) {
  const points = path.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  all.push(...points);
  const curve = new THREE.CatmullRomCurve3(points, false, "centripetal");
  const segments = Math.min(400, Math.max(8, points.length * 2));
  scene.add(new THREE.Mesh(new THREE.TubeGeometry(curve, segments, 1.7, 6, false), material));
}

// From above, at an angle: 35° round, 30° up.
const az = THREE.MathUtils.degToRad(35);
const el = THREE.MathUtils.degToRad(30);
const dir = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
const box = new THREE.Box3().setFromPoints(all);
const center = box.getCenter(new THREE.Vector3());
const radius = box.getBoundingSphere(new THREE.Sphere()).radius;
const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, radius * 8);
camera.position.copy(center).addScaledVector(dir, radius * 3);
camera.lookAt(center);
camera.updateMatrixWorld();
// The frame fitted to what is drawn, the bead's width around it.
const view = camera.matrixWorldInverse;
let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
for (const p of all) {
  const v = p.clone().applyMatrix4(view);
  minX = Math.min(minX, v.x); maxX = Math.max(maxX, v.x);
  minY = Math.min(minY, v.y); maxY = Math.max(maxY, v.y);
}
const half = Math.max(maxX - minX, maxY - minY) / 2 * 1.06 + 2;
const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
Object.assign(camera, { left: cx - half, right: cx + half, top: cy + half, bottom: cy - half });
camera.updateProjectionMatrix();

renderer.render(scene, camera);
window.__png = renderer.domElement.toDataURL("image/png");
</script></body></html>`;

//------------------------------------------------------------------------------
function chromePath(): string {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ];
  const playwright = join(homedir(), "Library", "Caches", "ms-playwright");
  if (existsSync(playwright)) {
    for (const dir of readdirSync(playwright)
      .filter((d) => d.startsWith("chromium_headless_shell"))
      .sort()
      .reverse()) {
      for (const sub of readdirSync(join(playwright, dir))) {
        candidates.push(join(playwright, dir, sub, "chrome-headless-shell"));
      }
    }
  }
  const found = candidates.find((c) => c && existsSync(c));
  if (!found) throw new Error("No Chrome found: set CHROME_PATH.");
  return found;
}

const MIME: Record<string, string> = {
  ".js": "text/javascript",
  ".json": "application/json",
  ".html": "text/html",
};

async function main() {
  const wanted = process.argv.slice(2);
  const folders = readdirSync(PIECES_DIR, { withFileTypes: true })
    .filter(
      (d) =>
        d.isDirectory() && (wanted.length === 0 || wanted.includes(d.name)),
    )
    .map((d) => d.name);

  let beads = "[]";
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname === "/") {
      response.writeHead(200, { "Content-Type": "text/html" }).end(PAGE);
    } else if (url.pathname === "/beads.json") {
      response
        .writeHead(200, { "Content-Type": "application/json" })
        .end(beads);
    } else if (url.pathname.startsWith("/three/")) {
      const file = join(THREE_DIR, url.pathname.slice("/three/".length));
      if (!file.startsWith(THREE_DIR) || !existsSync(file))
        return void response.writeHead(404).end();
      response
        .writeHead(200, { "Content-Type": MIME[extname(file)] ?? "text/plain" })
        .end(readFileSync(file));
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;

  const profile = mkdtempSync(join(tmpdir(), "piece-thumbnails-"));
  const chrome = spawn(chromePath(), [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--no-first-run",
    "about:blank",
  ]);
  const wsUrl = await new Promise<string>((resolve, reject) => {
    let text = "";
    chrome.stderr.on("data", (chunk) => {
      text += chunk;
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(text);
      if (match) resolve(match[1]);
    });
    chrome.on("exit", () => reject(new Error(`Chrome exited: ${text}`)));
  });

  try {
    const browser = await cdp(wsUrl);
    for (const folder of folders) {
      beads = JSON.stringify(beadsOf(folder));
      const { targetId } = await browser.send("Target.createTarget", {
        url: "about:blank",
      });
      const { sessionId } = await browser.send("Target.attachToTarget", {
        targetId,
        flatten: true,
      });
      await browser.send(
        "Page.navigate",
        { url: `http://127.0.0.1:${port}/` },
        sessionId,
      );
      let png: string | undefined;
      for (let i = 0; i < 600 && !png; i += 1) {
        await new Promise((r) => setTimeout(r, 100));
        const result = await browser.send(
          "Runtime.evaluate",
          { expression: "window.__png", returnByValue: true },
          sessionId,
        );
        png = result.result?.value;
      }
      await browser.send("Target.closeTarget", { targetId });
      if (!png) throw new Error(`${folder}: the page drew nothing`);

      const pngPath = join(profile, `${folder}.png`);
      writeFileSync(pngPath, Buffer.from(png.split(",")[1], "base64"));
      const out = join(PIECES_DIR, folder, "piece.webp");
      execFileSync("cwebp", [
        "-quiet",
        "-q",
        "88",
        "-alpha_q",
        "100",
        "-resize",
        `${OUTPUT_PX}`,
        `${OUTPUT_PX}`,
        pngPath,
        "-o",
        out,
      ]);
      console.log(
        `${out.slice(ROOT.length + 1)}: ${JSON.parse(beads).length} beads`,
      );
    }
    browser.close();
  } finally {
    // Chrome writes its profile until it has exited.
    const exited = once(chrome, "exit");
    chrome.kill();
    await exited;
    server.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** A minimal Chrome DevTools Protocol client, over the browser's own socket. */
async function cdp(url: string) {
  const socket = new WebSocket(url);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let id = 0;
  const pending = new Map<
    number,
    (message: { result?: unknown; error?: unknown }) => void
  >();
  socket.onmessage = (event) => {
    const message = JSON.parse(String(event.data));
    pending.get(message.id)?.(message);
    pending.delete(message.id);
  };
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    send(
      method: string,
      params: object = {},
      sessionId?: string,
    ): Promise<any> {
      return new Promise((resolve, reject) => {
        id += 1;
        pending.set(id, (message) =>
          message.error
            ? reject(new Error(JSON.stringify(message.error)))
            : resolve(message.result),
        );
        socket.send(JSON.stringify({ id, method, params, sessionId }));
      });
    },
    close: () => socket.close(),
  };
}

await main();
