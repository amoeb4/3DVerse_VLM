import { parseMpf, type MpfProgram } from "./mpf";

/**
 * The pieces Simulation Training plays (`usePreview`), and their part programs (`.mpf`).
 *
 * A piece is built by one program or several, laid in the order of their names: the tube, by PB_1,
 * PB_2, then PH_3. While one plays, those before it are shown laid already.
 *
 * The pieces that ship with the app are the folders of `mpf_files/`, one piece each, named after
 * its folder, its picture its `piece.webp`: the tube (from the cell's CAM), the large plate and the
 * dome (`scripts/pieces/generate-programs.mjs`); the pictures by
 * `scripts/pieces/render-thumbnails.mts`. Add a folder of `.mpf` files to add a piece. Served as
 * files, fetched when played: some are tens of megabytes. Users can open their own
 * (`pieceFromFiles`), for their session.
 */
const URLS = import.meta.glob("/mpf_files/*/*.mpf", {
  query: "?url",
  import: "default",
  eager: true,
}) as Record<string, string>;

const IMAGES = import.meta.glob("/mpf_files/*/piece.webp", {
  query: "?url",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** The pieces in this order, the first picked at first; any other folder after them, by name. */
const ORDER = ["tube", "large_plate", "dome"];

export type ProgramSource =
  | { kind: "bundled"; name: string; url: string }
  | { kind: "file"; name: string; file: File };

export type Piece = {
  id: string;
  name: string;
  kind: "bundled" | "file";
  /** Laid in this order. */
  programs: readonly ProgramSource[];
  /** Its picture, on a transparent background; none for the user's own. */
  image?: string;
};

const byName = (a: { name: string }, b: { name: string }) =>
  a.name.localeCompare(b.name, undefined, { numeric: true });

/** A folder's name as a piece's: `weird_tube` → "Weird tube". */
const pieceName = (folder: string) => {
  const words = folder.replace(/[_-]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export const BUNDLED_PIECES: readonly Piece[] = (() => {
  const folders = new Map<string, ProgramSource[]>();
  for (const [path, url] of Object.entries(URLS)) {
    const [folder, name] = path.split("/").slice(-2);
    const programs = folders.get(folder) ?? [];
    programs.push({ kind: "bundled", name, url });
    folders.set(folder, programs);
  }
  const rank = (id: string) => {
    const at = ORDER.indexOf(id);
    return at < 0 ? ORDER.length : at;
  };
  return [...folders.entries()]
    .map(([folder, programs]) => ({
      id: folder,
      name: pieceName(folder),
      kind: "bundled" as const,
      programs: programs.sort(byName),
      image: IMAGES[`/mpf_files/${folder}/piece.webp`],
    }))
    .sort((a, b) => rank(a.id) - rank(b.id) || byName(a, b));
})();

/**
 * The piece built in the cell, `waamPart.json`: the tube, made from these programs. The robot
 * follows its build by them (`useBuildFollower`).
 */
export const LIVE_PIECE: Piece | undefined = BUNDLED_PIECES.find(
  (piece) => piece.id === "tube",
);

let uploads = 0;

/** A piece of the user's: their `.mpf` files, laid in the order of their names. */
export function pieceFromFiles(files: readonly File[]): Piece {
  const programs = files
    .map((file) => ({ kind: "file" as const, name: file.name, file }))
    .sort(byName);
  uploads += 1;
  return {
    id: `file-${uploads}`,
    name:
      programs.length === 1
        ? programLabel(programs[0].name)
        : `${programLabel(programs[0].name)} + ${programs.length - 1}`,
    kind: "file",
    programs,
  };
}

/** A program's name without its extension: PB_1. */
export const programLabel = (name: string) => name.replace(/\.mpf$/i, "");

const cache = new Map<string, Promise<MpfProgram>>();
const fileCache = new WeakMap<File, Promise<MpfProgram>>();

/** A program, fetched (or read) and parsed, once only: a piece's programs come round again. */
export function loadProgram(source: ProgramSource): Promise<MpfProgram> {
  if (source.kind === "file") {
    let pending = fileCache.get(source.file);
    if (!pending) {
      pending = source.file.text().then((text) => parseMpf(text, source.name));
      pending.catch(() => fileCache.delete(source.file));
      fileCache.set(source.file, pending);
    }
    return pending;
  }
  let pending = cache.get(source.url);
  if (!pending) {
    pending = fetch(source.url)
      .then((response) => {
        if (!response.ok) {
          throw new Error(
            `${source.name}: ${response.status} ${response.statusText}`,
          );
        }
        return response.text();
      })
      .then((text) => parseMpf(text, source.name));
    // A failed load is tried again next time.
    pending.catch(() => cache.delete(source.url));
    cache.set(source.url, pending);
  }
  return pending;
}
