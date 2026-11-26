import { useState } from "react";
import type { Entity } from "@3dverse/livelink";
import { cn } from "@3dverse/ui-lib";

import { ModeSheet, type ModeSheetTab } from "../components/common";
import { HandTools } from "../components/training/HandTools";
import {
  PiecePanel,
  RobotPanel,
  TimelinePanel,
} from "../components/training/SimulationPanels";
import { usePlayPauseShortcut } from "../components/training/usePlayPauseShortcut";
import { useMediaQuery } from "../hooks/useMediaQuery";
import type { PreviewState } from "../preview/usePreview";

type SheetTab = "piece";

const TABS: ModeSheetTab<SheetTab>[] = [
  { id: "piece", label: "Piece", icon: "fa-cube" },
];

/**
 * Simulation Training (the `training` mode): nothing in it is the machine. Its parts are in
 * `components/training`.
 * - A piece played on the cell (`usePreview`): on the left, the piece (the first one at first, one
 *   that ships with the app or the user's own) and the robot following it by inverse kinematics;
 *   at the bottom, the camera's toolbar over the program's timeline. It plays as soon as it is
 *   picked.
 * - The tools by hand, behind a small button at the top right (`HandTools`).
 *
 * Below `lg`, the piece and the robot are in a sheet (`ModeSheet`), its button beside the toolbar.
 */
export function TrainingChrome({
  preview,
  machineName,
  hoveredEntity,
  pickedEntity,
  toolbar,
}: {
  preview: PreviewState;
  machineName: string;
  hoveredEntity: Entity | null;
  pickedEntity: Entity | null;
  /** The camera's toolbar, over the timeline. */
  toolbar?: React.ReactNode;
}) {
  const isLargeScreen = useMediaQuery("(min-width: 1024px)");
  const [tab, setTab] = useState<SheetTab>("piece");
  usePlayPauseShortcut(preview);

  return (
    <>
      {/* The piece and the robot following it. */}
      {isLargeScreen && (
        <div
          className={cn(
            "fixed z-40 top-17 left-4 w-96 flex flex-col gap-2",
            "max-h-[calc(100dvh-var(--spacing-navbar)-15rem)] overflow-y-auto",
            "starting:opacity-0 starting:-translate-y-2 transition-all duration-500",
          )}
        >
          <PiecePanel preview={preview} />
          <RobotPanel preview={preview} machineName={machineName} />
        </div>
      )}

      <HandTools hoveredEntity={hoveredEntity} pickedEntity={pickedEntity} />

      {/* The bottom stack, at the centre, over the modes: the toolbar, then the timeline. */}
      <div className="fixed z-40 inset-x-4 bottom-navbar flex flex-col items-center gap-2 pointer-events-none *:pointer-events-auto">
        <div className="w-full flex items-center justify-between lg:justify-center gap-2 pointer-events-none! *:pointer-events-auto">
          {!isLargeScreen && (
            <ModeSheet
              label="Simulation Training"
              icon="fa-graduation-cap"
              tabs={TABS}
              tab={tab}
              onTabChange={setTab}
              inFlow
            >
              <PiecePanel preview={preview} />
              <RobotPanel preview={preview} machineName={machineName} />
            </ModeSheet>
          )}
          {toolbar}
        </div>
        <TimelinePanel preview={preview} />
      </div>
    </>
  );
}
