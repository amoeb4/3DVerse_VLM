import { useContext, useEffect, useState } from "react";
import { LivelinkContext, useEntity } from "@3dverse/livelink-react";
import { Button, cn, Panel, Slider } from "@3dverse/ui-lib";

import { logEvent } from "../../live/eventLog";
import { setWelding, useIsWelding } from "../../live/weldLog";
import {
  createEntity,
  getBeadTemperature,
  setBeadTemperature,
} from "../../weldBead";
import { TORCH_EUID } from "../weld/torch";

/**
 * Simulation Training's weld by hand: the bead's temperature, a single bead, and Start / Stop Weld.
 * The beads go in the scene, as entities (`WeldBeads`): only in this mode.
 */
export function WeldingPanel({ className }: { className?: string }) {
  const { instance } = useContext(LivelinkContext);

  const [temperature, setTemperature] = useState<number>(getBeadTemperature);
  const [latency, setLatency] = useState(0);
  const welding = useIsWelding();
  const { entity: torch, isPending: isTorchPending } = useEntity({
    euid: TORCH_EUID,
  });
  const isTorchMissing = !isTorchPending && !torch;

  useEffect(() => {
    const timer = setInterval(() => {
      setLatency(instance?.latency || 0);
    }, 33);

    return () => clearInterval(timer);
  }, [instance]);

  const handleCreate = async () => {
    if (!instance || !torch) return;

    const pos = torch.global_transform.position;

    await createEntity(instance, pos as [number, number, number], temperature);
  };

  // By hand, until the machine next starts or ends a layer (`AutoWeld`). For the supervision panel.
  const toggleWeld = () => {
    setWelding(!welding);
    logEvent(
      "info",
      "weld",
      welding ? "Welding stopped" : `Welding started at ${temperature} °C`,
    );
  };

  return (
    <Panel
      className={cn(
        "backdrop-blur-xl shadow-[0_10px_30px_rgba(0,0,0,0.1)]",
        "origin-top-left transition-[opacity,translate,scale,visibility] duration-300 ease-out motion-reduce:transition-none",
        "starting:opacity-0 starting:-translate-x-4 starting:scale-95 starting:invisible",
        className,
      )}
    >
      <div className="flex flex-col gap-2 px-4 py-3 text-3xs">
        <div className="flex flex-col gap-0.5">
          <div className="flex justify-between">
            <label>Temperature</label>
            <p className="text-accent tabular-nums">{temperature}°C</p>
          </div>
          <Slider
            min={0}
            max={100}
            value={temperature}
            onValueChange={(value) => {
              setTemperature(value);
              setBeadTemperature(value);
            }}
            size="2xs"
            className="[&_output]:text-white"
          />
        </div>
        <div className="flex justify-between">
          <label>Latency</label>
          <p className="text-accent tabular-nums">{latency.toFixed(0)} ms</p>
        </div>
      </div>
      <div className="flex gap-2 px-4 py-3 border-t border-tertiary">
        <Button
          variant="outline"
          size="sm"
          onClick={handleCreate}
          disabled={!instance || isTorchMissing}
        >
          Create Entity
        </Button>
        <Button
          variant="accent"
          size="sm"
          onClick={toggleWeld}
          disabled={!instance || isTorchMissing}
          className="text-white! grow"
        >
          {welding ? "Stop Weld" : "Start Weld"}
        </Button>
      </div>
    </Panel>
  );
}
