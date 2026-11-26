"use client";
import { useContext, useEffect, useRef } from "react";
import { LivelinkContext, useEntity } from "@3dverse/livelink-react";
import type { Entity } from "@3dverse/livelink";

import { recordWeld } from "./live/weldLog";
import { TORCH_EUID } from "./components/weld/torch";
import { useWritesWeld } from "./components/weld/useWritesWeld";

const MATERIAL_REFS = [
  "5a54e41e-164c-47f8-bf4b-c8d00c3b61aa",
  "561b317b-017f-410b-a04e-f925519dea62",
  "3a2488f6-aa20-4698-883a-6eb5693964f9",
  "cdcbac06-a458-4f35-b868-34ac8d57ddaa",
  "92548856-c45a-45b5-a9d5-45c77bc7660b",
  "63b13bc0-5491-414e-8980-ba67e32ff91f",
  "21514595-395d-45a7-9c20-2a12bc1b520c",
  "529dd88c-c943-41f0-88a7-b96419e1e8b8",
  "de9844ab-3c9e-4ce7-9e2b-dec91474d11d",
  "58ab98c3-25d3-4187-a407-24158f213996",
] as const;

export const getMaterialFromTemperature = (temp: number) => {
  const index = Math.min(MATERIAL_REFS.length - 1, Math.floor(temp / 10));
  return MATERIAL_REFS[index];
};

export const getScaleFromTemperature = (
  temp: number,
): [number, number, number] => {
  const t = temp / 100;
  const min = 0.002;
  const max = 0.006;
  const value = min + (max - min) * t;
  return [value, value * 2.5, value];
};

export const createEntity = async (
  instance: any,
  position: [number, number, number],
  temperature: number,
): Promise<Entity> => {
  const bead = await instance.scene.newEntity({
    name: "Weld Bead",
    components: {
      local_transform: {
        position,
        scale: getScaleFromTemperature(temperature),
      },
      mesh_ref: { value: "53daef4f-eef0-4b09-9815-50733891ed10" },
      material_ref: {
        value: getMaterialFromTemperature(temperature),
      },
    },
    // Gone with the viewer that laid it: the session keeps its edits, and a running machine lays
    // beads all day.
    options: { delete_on_client_disconnection: true },
  });
  recordWeld(temperature);
  return bead;
};

/** The temperature beads are laid at, 0–100: Simulation Training's slider sets it (`WeldingPanel`). */
let beadTemperature = 50;

export const getBeadTemperature = () => beadTemperature;

export function setBeadTemperature(value: number) {
  beadTemperature = value;
}

const MAX_CONCURRENT_CREATES = 5;

const SAMPLE_INTERVAL_MS = 32;

const MIN_MOVE_DISTANCE = 0.008;

/** The beads a viewer keeps in the scene: past this, the oldest go as new ones are laid. */
const MAX_BEADS = 1500;

const distance = (a: number[], b: number[]) =>
  Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);

//------------------------------------------------------------------------------
/**
 * Lays the bead along the torch's path while the arc burns: a "Weld Bead" entity in the shared
 * scene every `MIN_MOVE_DISTANCE` the tip moves, the last `MAX_BEADS` kept. Only the viewer that
 * writes the weld lays them (`useWritesWeld`), so the session gets one bead, not one per viewer.
 *
 * Simulation Training's only (`enabled`), for its weld by hand (Start Weld, `EntityCreator`): the
 * machine's weld (`AutoWeld`) is off there, and the piece it plays is drawn over the stream, as the
 * part is in every other mode (`PartInCell`): beads laid along the torch's path would be a second
 * part, in the scene. Once `enabled` goes false, the beads this viewer laid go. Mount once, inside
 * `Livelink`.
 */
export function WeldBeads({ enabled = true }: { enabled?: boolean }) {
  const { instance } = useContext(LivelinkContext);
  const { entity: torch } = useEntity({ euid: TORCH_EUID });
  const isLaying = useWritesWeld() && enabled;
  // Read when a bead lands: one created as Training was left goes at once.
  const enabledRef = useRef(enabled);

  const lastPosition = useRef<[number, number, number] | null>(null);
  const queue = useRef<[number, number, number][]>([]);
  const inFlight = useRef(0);
  /** The beads this viewer laid, oldest first. */
  const laid = useRef<Entity[]>([]);

  // Out of Training, the beads laid there go.
  useEffect(() => {
    enabledRef.current = enabled;
    if (enabled || !instance) return;
    const beads = laid.current.splice(0);
    if (beads.length === 0) return;
    void instance.scene
      .deleteEntities({ entities: beads })
      .catch((err: unknown) => console.error("Cannot remove weld beads", err));
  }, [enabled, instance]);

  // Where the tip has been, as it moves.
  useEffect(() => {
    if (!isLaying || !torch) return;

    const id = setInterval(() => {
      const pos = torch?.global_transform?.position as
        [number, number, number] | undefined;

      if (!pos) return;

      if (!lastPosition.current) {
        lastPosition.current = [...pos];
        return;
      }
      if (distance(pos, lastPosition.current) > MIN_MOVE_DISTANCE) {
        queue.current.push([...pos] as [number, number, number]);
        lastPosition.current = [...pos];
      }
    }, SAMPLE_INTERVAL_MS);
    return () => clearInterval(id);
  }, [isLaying, torch]);

  // A bead on each, a few creations in flight at most.
  useEffect(() => {
    if (!isLaying || !instance) return;

    let active = true;

    const drain = () => {
      if (!active) return;

      while (
        queue.current.length &&
        inFlight.current < MAX_CONCURRENT_CREATES
      ) {
        const pos = queue.current.shift()!;
        inFlight.current++;

        createEntity(instance, pos, beadTemperature)
          .then((bead) => {
            if (!enabledRef.current) {
              void instance.scene
                .deleteEntities({ entities: [bead] })
                .catch((err: unknown) =>
                  console.error("Cannot remove a weld bead", err),
                );
              return;
            }
            laid.current.push(bead);
            const excess = laid.current.length - MAX_BEADS;
            if (excess > 0) {
              const oldest = laid.current.splice(0, excess);
              void instance.scene
                .deleteEntities({ entities: oldest })
                .catch((err: unknown) =>
                  console.error("Cannot remove old weld beads", err),
                );
            }
          })
          .catch((err) => console.error("createEntity failed", err))
          .finally(() => {
            inFlight.current--;
          });
      }
      requestAnimationFrame(drain);
    };

    const frame = requestAnimationFrame(drain);

    return () => {
      active = false;
      cancelAnimationFrame(frame);
    };
  }, [isLaying, instance]);

  // The arc off: the next weld starts from where the tip is then, not from where this one ended.
  useEffect(() => {
    if (!isLaying) {
      queue.current = [];
      lastPosition.current = null;
    }
  }, [isLaying]);

  return null;
}
