import { useContext, useEffect } from "react";
import { useEntity } from "@3dverse/livelink-react";

import type { RobotKinematics } from "../config";
import {
  getBuildPosition,
  useRunningSimulation,
  type BuildPosition,
} from "../live/processFeed";
import { setWebSimStatus, type WebSimStatus } from "../live/robotSource";
import { PartEntitiesContext } from "../partEntitiesContext";
import { holdArm } from "./armHold";
import { beadPointAt, pointAt, type MpfProgram } from "./mpf";
import { LIVE_PIECE, loadProgram, programLabel } from "./programs";
import {
  AXIS_COUNT,
  RobotPreview,
  type ProgramSolution,
  type RobotPose,
} from "./robotPreview";

/** The arm's entities are sent their axes this often at most, a second (as Preview's). */
const APPLY_HZ = 30;
/**
 * Once someone else moves the arm, it is left to them this long after their last move, in ms: a
 * random length, so two viewers following the build at once do not take it back together forever.
 */
const YIELD_MS = [1500, 3000] as const;

/**
 * The web simulation of the robot: the arm and the positioner follow the simulated build
 * (`processFeed`) by inverse kinematics, the torch on the bead being laid.
 *
 * The part is the tube: layer n of the build is bead n of its programs, PB_1, PB_2 then PH_3
 * (`LIVE_PIECE`; `waamPart.json` was made from them). Their moves are solved into the axes' values as
 * Preview solves them (`RobotPreview`), the program under way first, the others meanwhile:
 * - laying a layer, the torch is where the bead's drawn end is, by length;
 * - in the dwell after it, the arm makes the program's own moves to the next bead (retreat, travel,
 *   approach), on the dwell's clock; between two programs, it goes from one to the other axis by
 *   axis;
 * - on hold, it stays where the stop caught it.
 *
 * Not in Simulation Training, which plays pieces on the arm itself (`usePreview`).
 *
 * While `enabled`, the arm is this viewer's (`holdArm`): the robot feed is not applied. Let go, it
 * goes back where it stood. Its state is in `robotSource` (`WebSimStatus`), for the panel.
 */
export function useBuildFollower({
  enabled,
  kinematics,
}: {
  enabled: boolean;
  kinematics?: RobotKinematics;
}) {
  const { entitiesMap } = useContext(PartEntitiesContext);
  const { entity: workpiece } = useEntity(
    kinematics ? { euid: kinematics.workpiece.euid } : { name: "__none__" },
  );
  // The build runs while the arm may follow it, whatever else shows it.
  useRunningSimulation();

  useEffect(() => {
    if (!kinematics) {
      setWebSimStatus({ status: "none" });
      return;
    }
    if (!enabled) {
      setWebSimStatus({ status: "off" });
      return;
    }
    if (entitiesMap.size === 0 || !workpiece) {
      setWebSimStatus({ status: "waiting" });
      return;
    }
    const axes = Array.from({ length: 8 }, (_, i) =>
      entitiesMap.get(`part_${i + 1}`),
    );
    const release = holdArm();
    const robot = RobotPreview.create(axes, workpiece, kinematics);
    if (typeof robot === "string") {
      release();
      setWebSimStatus({ status: "unavailable", reason: robot });
      return;
    }

    const abort = new AbortController();
    const parts = new BuildParts();
    /** What the panel shows while the program under way is not solved yet. */
    let pending: WebSimStatus = { status: "loading" };
    setWebSimStatus(pending);

    let externalAt = -Infinity;
    let yieldMs = 0;
    const isYielded = () => performance.now() - externalAt < yieldMs;
    const stopWatching = robot.watchExternal(() => {
      externalAt = performance.now();
      yieldMs = YIELD_MS[0] + Math.random() * (YIELD_MS[1] - YIELD_MS[0]);
    });

    const pose: RobotPose = new Array<number>(AXIS_COUNT).fill(0);
    const timer = window.setInterval(() => {
      if (isYielded()) {
        setWebSimStatus({ status: "yielded" });
        return;
      }
      const position = getBuildPosition();
      if (!parts.poseAt(position, pose)) {
        setWebSimStatus(pending);
        return;
      }
      // Only the axes that changed are sent: nothing while on hold.
      robot.apply(pose);
      setWebSimStatus({
        status: "following",
        layer: position.layer,
        phase: position.phase,
        held: position.held,
      });
    }, 1000 / APPLY_HZ);

    (async () => {
      if (!LIVE_PIECE)
        throw new Error("The tube's programs are not in mpf_files/tube.");
      const programs = await Promise.all(LIVE_PIECE.programs.map(loadProgram));
      if (abort.signal.aborted) return;
      parts.setPrograms(programs);
      for (const i of parts.solvingOrder(getBuildPosition().layer)) {
        const program = programLabel(programs[i].name);
        pending = { status: "solving", program, progress: 0 };
        const solution = await robot.solveProgram(
          programs[i],
          (progress) => {
            pending = {
              status: "solving",
              program,
              progress: Math.round(progress * 100) / 100,
            };
          },
          abort.signal,
        );
        parts.setSolution(i, solution);
      }
    })().catch((error: unknown) => {
      if (abort.signal.aborted) return;
      pending = {
        status: "error",
        message: error instanceof Error ? error.message : String(error),
      };
      setWebSimStatus(pending);
    });

    return () => {
      abort.abort();
      window.clearInterval(timer);
      stopWatching();
      // Left where it is if someone else has it.
      if (!isYielded()) robot.restore();
      release();
    };
  }, [enabled, kinematics, entitiesMap, workpiece]);
}

/**
 * The bundled programs as one part, bead after bead, and their solved axes: the arm's pose for a
 * position of the build.
 */
class BuildParts {
  #programs: MpfProgram[] = [];
  #solutions: (ProgramSolution | null)[] = [];
  /** The part's bead each program starts at. */
  #firstBead: number[] = [];
  #beads = 0;
  readonly #next: RobotPose = new Array<number>(AXIS_COUNT).fill(0);

  setPrograms(programs: MpfProgram[]) {
    this.#programs = programs;
    this.#solutions = programs.map(() => null);
    this.#firstBead = [];
    this.#beads = 0;
    for (const program of programs) {
      this.#firstBead.push(this.#beads);
      this.#beads += program.beads.length;
    }
  }

  setSolution(index: number, solution: ProgramSolution) {
    this.#solutions[index] = solution;
  }

  /** The program holding the build's `layer` first, then those after it, then those before. */
  solvingOrder(layer: number): number[] {
    const count = this.#programs.length;
    if (count === 0 || this.#beads === 0) return [];
    const first = this.#locate(layer - 1).program;
    return Array.from({ length: count }, (_, k) => (first + k) % count);
  }

  /** The part's bead `bead` (0-based, wrapping round) as a program's own. */
  #locate(bead: number): { program: number; bead: number } {
    const at = ((bead % this.#beads) + this.#beads) % this.#beads;
    let program = this.#firstBead.length - 1;
    while (program > 0 && this.#firstBead[program] > at) program -= 1;
    return { program, bead: at - this.#firstBead[program] };
  }

  /** The arm's axes at `position`, in `target`; `false` while that program is not solved. */
  poseAt(position: BuildPosition, target: RobotPose): boolean {
    if (this.#beads === 0) return false;
    const here = this.#locate(position.layer - 1);
    const program = this.#programs[here.program];
    const solution = this.#solutions[here.program];
    if (!solution) return false;
    const bead = program.beads[here.bead];

    if (position.phase === "arc") {
      const { index, fraction } = beadPointAt(
        program,
        here.bead,
        position.fraction,
      );
      RobotPreview.poseAt(solution, index, fraction, target);
      return true;
    }

    // The dwell: the program's own moves to its next bead, on the dwell's clock.
    const nextBead = program.beads[here.bead + 1];
    if (nextBead) {
      const from = program.time[bead.end];
      const to = program.time[nextBead.start];
      const { index, fraction } = pointAt(
        program,
        from + (to - from) * position.fraction,
      );
      RobotPreview.poseAt(solution, index, fraction, target);
      return true;
    }

    // The program's last bead: on to the next program's first, axis by axis, eased.
    RobotPreview.poseAt(solution, bead.end, 0, target);
    const there = this.#locate(position.layer);
    const nextSolution = this.#solutions[there.program];
    if (!nextSolution) return true;
    const start = this.#programs[there.program].beads[there.bead].start;
    RobotPreview.poseAt(nextSolution, start, 0, this.#next);
    const t = position.fraction;
    const k = t * t * (3 - 2 * t);
    for (let j = 0; j < AXIS_COUNT; j += 1) {
      target[j] += (this.#next[j] - target[j]) * k;
    }
    return true;
  }
}
