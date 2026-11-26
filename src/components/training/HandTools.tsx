import { useState } from "react";
import type { Entity } from "@3dverse/livelink";
import { Button, cn, Icon } from "@3dverse/ui-lib";

import { EntityStatusPanel } from "./EntityPicking";
import TrainingPanel from "./TrainingPanel";
import { WeldingPanel } from "./WeldingPanel";

/**
 * Simulation Training's tools by hand, out of the way until asked for: a small button at the top
 * right, under the header, opening them beneath it — the axes and the speed (`TrainingPanel`), the
 * weld and its beads (`WeldingPanel`), the entity under the pointer. A piece playing moves the arm
 * as it goes: pause it to move the axes by hand.
 *
 * Closed, they stay mounted, hidden: the sliders keep their values.
 */
export function HandTools({
  hoveredEntity,
  pickedEntity,
}: {
  hoveredEntity: Entity | null;
  pickedEntity: Entity | null;
}) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div className="fixed z-40 top-17 right-4 w-[calc(100vw-2rem)] max-w-md flex flex-col items-end gap-1.5 pointer-events-none">
      <Button
        variant="overlay-outline"
        size="xs"
        aria-expanded={isOpen}
        aria-controls="hand-tools"
        className={cn(
          "pointer-events-auto gap-1.5",
          isOpen && "text-accent-300 border-accent/60",
        )}
        title={
          isOpen
            ? "Hide the tools by hand"
            : "The tools by hand: the axes, the weld, the entity under the pointer"
        }
        onClick={() => setIsOpen((open) => !open)}
      >
        Hand tools
        <Icon
          className={cn(
            "fas fa-chevron-down text-[8px] transition-transform",
            isOpen && "rotate-180",
          )}
        />
      </Button>

      <div
        id="hand-tools"
        className={cn(
          "pointer-events-auto w-full flex flex-col gap-1 overflow-y-auto",
          "max-h-[calc(100dvh-var(--spacing-navbar)-9rem)]",
          "starting:opacity-0 starting:-translate-y-1 transition-all duration-300",
          !isOpen && "hidden",
        )}
      >
        <TrainingPanel />
        <WeldingPanel />
        <EntityStatusPanel
          hoveredEntity={hoveredEntity}
          pickedEntity={pickedEntity}
        />
      </div>
    </div>
  );
}
