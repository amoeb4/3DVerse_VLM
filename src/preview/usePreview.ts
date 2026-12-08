import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useEntity } from "@3dverse/livelink-react";
import * as THREE from "three";

import type { RobotKinematics } from "../config";
import { PartEntitiesContext } from "../partEntitiesContext";
import { holdArm } from "./armHold";
import { pointAt, type MpfProgram } from "./mpf";
import { Playback } from "./playback";
import { previewGeometry, PreviewRecord } from "./previewPart";
import {
  BUNDLED_PIECES,
  loadProgram,
  pieceFromFiles,
  programLabel,
  type Piece,
} from "./programs";
import {
  RobotPreview,
  type ProgramSolution,
  type RobotPose,
} from "./robotPreview";

/** The arm's entities are sent their axes this often at most, a second. */
const APPLY_HZ = 30;

export type ProgramState =
  | { status: "idle" }
  | { status: "loading"; name: string }
  | { status: "error"; name: string; message: string }
  | {
      status: "ready";
      /** The program played, and before it those of its piece shown laid already. */
      programs: MpfProgram[];
      program: MpfProgram;
      /** Which program of which piece (`keyOf`). */
      key: string;
    };

export type RobotState =
  /** The machine has no kinematics: the path only. */
  | { status: "none" }
  | { status: "unavailable"; reason: string }
  | { status: "waiting" }
  | { status: "solving"; progress: number }
  | { status: "ready"; solution: ProgramSolution; program: MpfProgram }
  | { status: "error"; message: string };

/** A program of a piece: its `index`-th. */
const keyOf = (piece: Piece, index: number) => `${piece.id}#${index}`;

/**
 * Simulation Training's state: the piece picked (one that ships with the app, the first by
 * default, or one of the user's own), the program of it under way, loaded, its part, the clock
 * playing it back, and the robot moving with it by inverse kinematics.
 *
 * A piece plays as soon as it is picked, and when the mode opens: its programs one after the other,
 * those before the one under way shown laid already, then from its first again. Loads and drives
 * the arm only while `active`; once not, the arm goes back where it stood and the live feed, or
 * the web simulation, has it again.
 */
export function usePreview({
  active,
  kinematics,
}: {
  active: boolean;
  kinematics?: RobotKinematics;
}) {
  const playback = useMemo(() => new Playback(), []);
  // Out of the mode, the program stops where it was.
  useEffect(() => {
    if (!active) playback.pause();
  }, [active, playback]);
  useEffect(() => () => playback.pause(), [playback]);

  // --- The piece ----------------------------------------------------------------------------
  const [uploads, setUploads] = useState<Piece[]>([]);
  const pieces = useMemo(() => [...BUNDLED_PIECES, ...uploads], [uploads]);
  const [piece, setPiece] = useState<Piece | null>(BUNDLED_PIECES[0] ?? null);
  const [programIndex, setProgramIndex] = useState(0);
  const [program, setProgram] = useState<ProgramState>({ status: "idle" });
  // The program to start as soon as it can — loaded, its robot solved (or none to solve) — by key:
  // not the one still current while the next loads.
  const [startPending, setStartPending] = useState<string | null>(null);

  // Opening the mode plays the piece, from where it was.
  useEffect(() => {
    if (active && piece) setStartPending(keyOf(piece, programIndex));
    // Only as the mode opens: a change of program says so itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  /** Plays `next` from its first program. */
  const selectPiece = useCallback(
    (next: Piece) => {
      playback.pause();
      setPiece(next);
      setProgramIndex(0);
      setStartPending(keyOf(next, 0));
    },
    [playback],
  );

  /** Plays the piece from its `index`-th program, those before it laid. */
  const selectProgram = useCallback(
    (index: number) => {
      if (!piece) return;
      playback.pause();
      setProgramIndex(index);
      setStartPending(keyOf(piece, index));
    },
    [piece, playback],
  );

  /** The user's own `.mpf` files, as a piece of theirs for the session: picked, and played. */
  const openFiles = useCallback(
    (files: readonly File[]) => {
      if (files.length === 0) return;
      const added = pieceFromFiles(files);
      setUploads((previous) => [...previous, added]);
      selectPiece(added);
    },
    [selectPiece],
  );

  // --- The program --------------------------------------------------------------------------
  useEffect(() => {
    if (!active || !piece) return;
    const sources = piece.programs.slice(0, programIndex + 1);
    const source = sources[sources.length - 1];
    if (!source) return;
    const key = keyOf(piece, programIndex);
    let cancelled = false;
    // The one before stays until this one is read: no gap in the part between two programs.
    setProgram((previous) =>
      previous.status === "ready"
        ? previous
        : { status: "loading", name: programLabel(source.name) },
    );
    Promise.all(sources.map(loadProgram))
      .then((programs) => {
        if (cancelled) return;
        setProgram((previous) =>
          previous.status === "ready" && previous.key === key
            ? previous
            : {
                status: "ready",
                programs,
                program: programs[programs.length - 1],
                key,
              },
        );
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setProgram({
          status: "error",
          name: programLabel(source.name),
          message: error instanceof Error ? error.message : String(error),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [active, piece, programIndex]);

  const ready = program.status === "ready" ? program : null;
  const current = ready?.program ?? null;

  // The clock, on the program's length.
  useEffect(() => {
    playback.reset(current?.duration ?? 0);
  }, [playback, current]);

  // The part it lays, as Part mode draws one.
  const geometry = useMemo(
    () =>
      ready
        ? previewGeometry(
            ready.programs,
            ready.programs.map((p) => programLabel(p.name)).join(" + "),
          )
        : null,
    [ready],
  );
  const record = useMemo(
    () =>
      ready
        ? new PreviewRecord(ready.programs, ready.programs.length - 1)
        : null,
    [ready],
  );

  // --- The robot ----------------------------------------------------------------------------
  const { entitiesMap } = useContext(PartEntitiesContext);
  const { entity: workpiece } = useEntity(
    kinematics ? { euid: kinematics.workpiece.euid } : { name: "__none__" },
  );
  const [robot, setRobot] = useState<RobotState>(
    kinematics ? { status: "waiting" } : { status: "none" },
  );
  const [driver, setDriver] = useState<RobotPreview | null>(null);
  // When someone else last moved the arm while it played (`RobotPreview.watchExternal`).
  const [contestedAt, setContestedAt] = useState<number | null>(null);
  // Each program's axes once solved: a piece's programs come round again, and are not solved
  // again. The axes are the scene's (`Machine.kinematics`), whichever pose the arm is measured in.
  const solved = useRef(new WeakMap<MpfProgram, ProgramSolution>());
  useEffect(() => {
    solved.current = new WeakMap();
  }, [kinematics]);

  useEffect(() => {
    if (!kinematics) {
      setRobot({ status: "none" });
      return;
    }
    if (!active || !current) return;
    if (entitiesMap.size === 0 || !workpiece) {
      setRobot({ status: "waiting" });
      return;
    }
    const axes = Array.from({ length: 8 }, (_, i) =>
      entitiesMap.get(`part_${i + 1}`),
    );
    // From now on, the arm is this viewer's, not the live feed's.
    const release = holdArm();
    const created = RobotPreview.create(axes, workpiece, kinematics);
    if (typeof created === "string") {
      release();
      setRobot({ status: "unavailable", reason: created });
      return;
    }
    const abort = new AbortController();
    const known = solved.current.get(current);
    if (!known) setRobot({ status: "solving", progress: 0 });
    let stopDriving: (() => void) | null = null;

    (known
      ? Promise.resolve(known)
      : created.solveProgram(
          current,
          (progress) => {
            if (!abort.signal.aborted) {
              setRobot({ status: "solving", progress });
            }
          },
          abort.signal,
        )
    )
      .then((solution) => {
        if (abort.signal.aborted) return;
        solved.current.set(current, solution);
        setRobot({ status: "ready", solution, program: current });
        setDriver(created);
        let reportedAt = 0;
        stopDriving = drive(playback, current, solution, created, () => {
          // Said once a second at most: a live feed elsewhere sends many a second.
          const now = Date.now();
          if (now - reportedAt > 1000) {
            reportedAt = now;
            setContestedAt(now);
          }
        });
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) return;
        setRobot({
          status: "error",
          message: error instanceof Error ? error.message : String(error),
        });
      });

    return () => {
      abort.abort();
      stopDriving?.();
      setDriver(null);
      setContestedAt(null);
      created.restore();
      release();
    };

  }, [active, current, kinematics, entitiesMap, workpiece, playback]);

  /** The robot's axes at the playback's time; `null` until solved. */
  const poseNow = useCallback((): RobotPose | null => {
    if (robot.status !== "ready" || robot.program !== current || !current) {
      return null;
    }
    const { index, fraction } = pointAt(current, playback.time);
    return RobotPreview.poseAt(robot.solution, index, fraction);
  }, [robot, current, playback]);

  // --- Autoplay -----------------------------------------------------------------------------
  // At a program's end, the piece's next; after its last, its first again: the piece built again
  // and again.
  useEffect(() => {
    if (!piece) return;
    return playback.onEnded(() => {
      const next = (programIndex + 1) % piece.programs.length;
      setProgramIndex(next);
      setStartPending(keyOf(piece, next));
    });
  }, [piece, programIndex, playback]);

  // Started once that program and its robot are ready.
  const isSolvedFor =
    robot.status === "ready"
      ? robot.program === current
      : robot.status !== "solving" && robot.status !== "waiting";
  const loadedKey = ready?.key ?? null;
  useEffect(() => {
    if (
      !startPending ||
      !active ||
      loadedKey !== startPending ||
      !isSolvedFor
    ) {
      return;
    }
    setStartPending(null);
    if (playback.time >= playback.duration) playback.seek(0);
    playback.play();
  }, [startPending, active, loadedKey, isSolvedFor, playback]);

  // --- The arc -------------------------------------------------------------------------------
  /**
   * Where the arc burns: the program's point at the playback's time, on the part as it is drawn —
   * the part's frame on its plate (`PartInCell`'s `origin`), wherever the positioner carries it.
   * Not the torch's tip: the part is what the program describes. `null` without a frame.
   */
  const arcPosition = useCallback((): [number, number, number] | null => {
    const matrix = workpiece?.ls_to_ws as unknown as number[] | undefined;
    if (!current || !kinematics || !matrix) return null;
    const { index, fraction } = pointAt(current, playback.time);
    const next = Math.min(index + 1, current.count - 1);
    const p = current.position;
    const at = (k: number) =>
      p[index * 3 + k] + (p[next * 3 + k] - p[index * 3 + k]) * fraction;
    const world = new THREE.Matrix4().fromArray(matrix);
    const perMm =
      0.001 / new THREE.Vector3().setFromMatrixColumn(world, 0).length();
    const [ox, oy, oz] = kinematics.workpiece.origin;
    return new THREE.Vector3(
      ox + at(0) * perMm,
      oy + at(1) * perMm,
      oz + at(2) * perMm,
    )
      .applyMatrix4(world)
      .toArray() as [number, number, number];
  }, [current, kinematics, workpiece, playback]);

  /** Whether the arc burns: playing, on a move that lays metal. */
  const isArcOn = useCallback((): boolean => {
    if (!current || !playback.playing) return false;
    const { index } = pointAt(current, playback.time);
    return current.arc[Math.min(index + 1, current.count - 1)] === 1;
  }, [current, playback]);

  return {
    playback,
    /** The pieces to pick from: those that ship with the app, then the user's. */
    pieces,
    piece,
    selectPiece,
    /** The piece's program under way, from 0. */
    programIndex,
    selectProgram,
    openFiles,
    /** Whether a program is waiting to start: loading, or its robot solving. */
    isStarting: startPending !== null,
    program,
    geometry,
    record,
    robot,
    /** The robot playing, once solved. */
    driver,
    /** When someone else last moved the arm during the playback (`Date.now()`); `null`, never. */
    contestedAt,
    poseNow,
    hasKinematics: Boolean(kinematics),
    arcPosition,
    isArcOn,
  };
}

export type PreviewState = ReturnType<typeof usePreview>;

/**
 * The robot following the playback: its axes sent `APPLY_HZ` times a second at most. When someone
 * else moves the arm meanwhile, `onContested`, and the playback's pose is sent again at once.
 */
function drive(
  playback: Playback,
  program: MpfProgram,
  solution: ProgramSolution,
  robot: RobotPreview,
  onContested: () => void,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastApplied = 0;
  const pose: RobotPose = [];
  const apply = () => {
    timer = null;
    lastApplied = performance.now();
    const { index, fraction } = pointAt(program, playback.time);
    robot.apply(RobotPreview.poseAt(solution, index, fraction, pose));
  };
  const schedule = () => {
    if (timer) return;
    const wait = Math.max(
      0,
      1000 / APPLY_HZ - (performance.now() - lastApplied),
    );
    timer = setTimeout(apply, wait);
  };
  apply();
  const stop = playback.onFrame(schedule);
  const stopWatching = robot.watchExternal(() => {
    onContested();
    schedule();
  });
  return () => {
    stop();
    stopWatching();
    if (timer) clearTimeout(timer);
  };
}
