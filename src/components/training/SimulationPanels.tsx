import { useEffect, useMemo, useRef, useState } from "react";
import { Button, cn, Icon } from "@3dverse/ui-lib";

import { ButtonGroup, Panel, Row, SubTitleSection } from "../common";
import { ProgramTimeline } from "./ProgramTimeline";
import { formatClock } from "../../preview/formatClock";
import { usePlaybackTick } from "../../preview/playback";
import { programLabel } from "../../preview/programs";
import { AXIS_COUNT, type ProgramSolution } from "../../preview/robotPreview";
import type { PreviewState, RobotState } from "../../preview/usePreview";

const AXIS_LABELS = ["J1", "J2", "J3", "J4", "J5", "J6", "Tilt", "Turn"];

/**
 * Simulation Training's panels for the piece played on the cell (`usePreview`): the piece and its
 * programs, the robot following them by inverse kinematics, and the timeline. `TrainingChrome`
 * lays them out.
 */

//------------------------------------------------------------------------------
/**
 * The pieces to play: those that ship with the app, then the user's own (`Open…`, their `.mpf`
 * files, one piece). The first is picked at first; a piece picked plays at once. Under it, its
 * programs, the one under way lit, each a click away.
 */
export function PiecePanel({
  preview,
  className,
}: {
  preview: PreviewState;
  className?: string;
}) {
  const { pieces, piece, selectPiece, programIndex, selectProgram, program } =
    preview;
  const fileInput = useRef<HTMLInputElement>(null);
  const ready = program.status === "ready" ? program : null;

  return (
    <Panel
      variant="glass"
      className={cn("flex flex-col gap-2.5 py-2.5", className)}
    >
      <div className="flex items-center justify-between gap-2 px-3">
        <SubTitleSection as="span">Simulation Training</SubTitleSection>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="2xs"
            className="gap-1.5"
            title="Open your own part programs (.mpf): one or more files, one piece"
            onClick={() => fileInput.current?.click()}
          >
            <Icon className="fas fa-folder-open text-[9px]" />
            Open MPF Files
          </Button>
          <input
            ref={fileInput}
            type="file"
            multiple
            accept=".mpf,.MPF,text/plain"
            className="hidden"
            onChange={(event) => {
              preview.openFiles([...(event.target.files ?? [])]);
              event.target.value = "";
            }}
          />
        </div>
      </div>

      <ul className="grid grid-cols-3 gap-1.5 px-3" aria-label="Pieces">
        {pieces.map((candidate) => {
          const isOn = candidate.id === piece?.id;
          const count = candidate.programs.length;
          return (
            <li key={candidate.id} className="min-w-0">
              <button
                type="button"
                aria-pressed={isOn}
                className={cn(
                  "group relative w-full flex flex-col items-center gap-1 px-1.5 pt-1.5 pb-1 rounded-lg border cursor-pointer",
                  "transition-colors",
                  isOn
                    ? "border-accent/60 bg-accent/15"
                    : "border-tertiary/40 hover:bg-tertiary/20",
                )}
                title={`Play ${candidate.name}: ${candidate.programs
                  .map((p) => programLabel(p.name))
                  .join(", then ")}`}
                onClick={() => selectPiece(candidate)}
              >
                {candidate.image ? (
                  <img
                    src={candidate.image}
                    alt=""
                    draggable={false}
                    className="w-full aspect-square object-contain transition-transform group-hover:scale-105"
                  />
                ) : (
                  // The user's own: no picture, their file instead.
                  <span className="w-full aspect-square grid place-items-center text-secondary">
                    <Icon className="fas fa-file-arrow-up text-xl" />
                  </span>
                )}
                <span
                  className={cn(
                    "w-full truncate text-center text-3xs font-bold",
                    isOn && "text-accent-300",
                  )}
                >
                  {candidate.name}
                </span>
                <span className="text-5xs text-secondary">
                  {candidate.kind === "file" && "yours · "}
                  {count} {count === 1 ? "program" : "programs"}
                </span>
                {isOn && (
                  <Icon
                    className="absolute top-1.5 right-1.5 fas fa-play text-[8px] text-accent-300"
                    aria-label="Playing"
                  />
                )}
              </button>
            </li>
          );
        })}
      </ul>

      <div className="px-3 pt-2 border-t border-primary">
        {/* The piece's programs, laid in this order: the one under way lit. */}
        {piece && piece.programs.length > 1 && (
          <ButtonGroup isAttached className="w-full mb-2">
            {piece.programs.map((candidate, index) => {
              const isOn = index === programIndex;
              return (
                <Button
                  key={candidate.name}
                  variant="outline"
                  size="xs"
                  className={cn(
                    "grow min-w-0 text-2xs",
                    isOn && "text-accent-300 bg-accent/15",
                    index < programIndex && "text-secondary",
                  )}
                  aria-pressed={isOn}
                  title={
                    index === 0
                      ? `Play from ${programLabel(candidate.name)}`
                      : `Play from ${programLabel(candidate.name)}, those before it laid`
                  }
                  onClick={() => selectProgram(index)}
                >
                  {programLabel(candidate.name)}
                </Button>
              );
            })}
          </ButtonGroup>
        )}

        {program.status === "loading" && (
          <p className="text-3xs text-secondary">
            <Icon className="fas fa-spinner fa-spin mr-1.5" />
            Reading {program.name}…
          </p>
        )}
        {program.status === "error" && (
          <p className="text-3xs text-negative">
            Could not read {program.name}: {program.message}
          </p>
        )}
        {ready && (
          <div className="flex flex-col gap-1">
            <Row label="Operation" value={ready.program.operation} />
            <Row label="Layers" value={ready.program.layers} />
            <Row label="Beads" value={ready.program.beads.length} />
            <Row
              label="Moves"
              value={ready.program.count.toLocaleString("en")}
            />
            <Row
              label="Length, at its feeds"
              value={formatClock(ready.program.duration)}
            />
          </div>
        )}
      </div>
    </Panel>
  );
}

//------------------------------------------------------------------------------
/** The robot following the piece: whether it can, then its axes. */
export function RobotPanel({
  preview,
  machineName,
  className,
}: {
  preview: PreviewState;
  machineName: string;
  className?: string;
}) {
  const { robot } = preview;
  return (
    <Panel
      variant="glass"
      className={cn("flex flex-col gap-2 overflow-hidden", className)}
    >
      <header className="flex flex-col gap-1 px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <SubTitleSection as="span">Robot</SubTitleSection>
          <span className="text-3xs text-secondary truncate">
            {machineName}
          </span>
        </div>

        <RobotStatus robot={robot} />
        {robot.status === "ready" && (
          <ContestedNotice contestedAt={preview.contestedAt} />
        )}
      </header>
      {robot.status === "ready" && <RobotAxes preview={preview} />}
    </Panel>
  );
}

/** The program under way, along its length: play, pause, scrub. */
export function TimelinePanel({ preview }: { preview: PreviewState }) {
  const { program, playback, robot } = preview;
  if (program.status !== "ready") return null;
  return (
    <Panel variant="glass" className="w-full lg:w-184 max-w-full p-2">
      <ProgramTimeline
        program={program.program}
        playback={playback}
        solution={robot.status === "ready" ? robot.solution : null}
      />
    </Panel>
  );
}

/** Seconds after someone else last moved the arm that the notice stays. */
const CONTESTED_NOTICE_S = 5;

/**
 * Someone else moves the arm too: another viewer of this session (another tab, another device)
 * applying the live feed, or another app. Each time, the playback takes it back, but the arm
 * flickers between the two.
 */
function ContestedNotice({ contestedAt }: { contestedAt: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (contestedAt === null) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [contestedAt]);
  if (contestedAt === null || now - contestedAt > CONTESTED_NOTICE_S * 1000) {
    return null;
  }
  return (
    <p className="text-3xs text-warning">
      <Icon className="fas fa-people-arrows mr-1.5" />
      Someone else is moving the arm too: another viewer of this session (a tab
      or a device following the live feed) or another app. Close it, or stop its
      feed, for the arm to follow the piece alone.
    </p>
  );
}

function RobotStatus({ robot }: { robot: RobotState }) {
  switch (robot.status) {
    case "none":
      return (
        <p className="text-3xs text-secondary">
          This robot&apos;s axes are not described yet: the program&apos;s path
          is shown, the robot does not move.
        </p>
      );
    case "waiting":
      return (
        <p className="text-3xs text-secondary shimmer">
          Waiting for the robot in the scene…
        </p>
      );
    case "unavailable":
    case "error":
      return (
        <p className="text-3xs text-warning">
          The robot cannot follow the program:{" "}
          {robot.status === "error" ? robot.message : robot.reason}
        </p>
      );
    case "solving":
      return (
        <div className="flex flex-col gap-1">
          <p className="text-3xs text-secondary">
            Solving the axes for every move…{" "}
            <span className="tabular-nums">
              {Math.floor(robot.progress * 100)} %
            </span>
          </p>
          <div className="h-1 rounded-full bg-tertiary/30 overflow-hidden">
            <div
              className="h-full bg-accent-300 transition-[width]"
              style={{ width: `${robot.progress * 100}%` }}
            />
          </div>
        </div>
      );
    case "ready": {
      const { unreachable, worstMm, worstDeg } = robot.solution;
      return unreachable === 0 ? (
        <p className="flex items-baseline gap-1.5 text-4xs text-secondary text-balance">
          <Icon className="fas fa-circle-check text-positive" />
          Every move within reach.
        </p>
      ) : (
        <p className="text-3xs text-warning">
          <Icon className="fas fa-triangle-exclamation mr-1.5" />
          {unreachable.toLocaleString("en")} moves out of reach (up to{" "}
          {worstMm.toFixed(1)} mm, {worstDeg.toFixed(1)}°), marked on the
          timeline.
        </p>
      );
    }
  }
}

/** Each axis's travel over a program: its least and greatest value, degrees. */
function axisRanges(solution: ProgramSolution): [number, number][] {
  const ranges = Array.from(
    { length: AXIS_COUNT },
    () => [Infinity, -Infinity] as [number, number],
  );
  const { poses } = solution;
  for (let i = 0; i < poses.length; i += AXIS_COUNT) {
    for (let j = 0; j < AXIS_COUNT; j += 1) {
      const value = poses[i + j];
      if (value < ranges[j][0]) ranges[j][0] = value;
      if (value > ranges[j][1]) ranges[j][1] = value;
    }
  }
  return ranges;
}

/** An axis that turns less than this over the program is shown still. */
const STILL_DEG = 0.1;

/**
 * The axes as they stand, from the scene's pose: the arm's six, the positioner's two. Under each, how
 * far it is along its travel over the program: empty at its least value, full at its greatest.
 */
function RobotAxes({ preview }: { preview: PreviewState }) {
  usePlaybackTick(preview.playback);
  const solution =
    preview.robot.status === "ready" ? preview.robot.solution : null;
  const ranges = useMemo(
    () => (solution ? axisRanges(solution) : null),
    [solution],
  );
  const pose = preview.poseNow();
  if (!pose || !ranges) return null;
  return (
    <div className="grid grid-cols-3 border-t border-primary divide-y divide-x divide-primary">
      {AXIS_LABELS.map((label, i) => {
        const [min, max] = ranges[i];
        const isStill = max - min < STILL_DEG;
        const fraction = isStill
          ? 1
          : Math.min(1, Math.max(0, (pose[i] - min) / (max - min)));
        const travel = isStill
          ? `${label} does not turn over this program`
          : `${label} over this program: ${min.toFixed(1)}° to ${max.toFixed(1)}°`;
        return (
          <div
            key={label}
            className="relative flex flex-col gap-1 py-1 px-4 text-4xs"
            title={travel}
          >
            <div
              role="progressbar"
              aria-label={travel}
              aria-valuemin={min}
              aria-valuemax={max}
              aria-valuenow={pose[i]}
              className="absolute top-0 left-0 h-full w-full overflow-hidden -z-1"
            >
              <span
                className={cn(
                  "block h-full bg-accent-500/15",
                  isStill && "opacity-30",
                )}
                style={{ width: `${fraction * 100}%` }}
              />
            </div>
            <div className="flex justify-between">
              <span className="text-secondary">{label}</span>
              <span className="font-medium tabular-nums">
                {pose[i].toFixed(1)}°
              </span>
            </div>
            
          </div>
        );
      })}
    </div>
  );
}
