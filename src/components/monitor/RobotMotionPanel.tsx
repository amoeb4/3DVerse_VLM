import { Button, cn, Icon } from "@3dverse/ui-lib";

import {
  ButtonGroup,
  Panel,
  PanelTitle,
  SectionHeader,
  SourceBadge,
} from "../common";
import { LIVE_FEED_URL } from "../../config";
import { useActorName } from "../../hooks/useActorName";
import type { DataSource } from "../../live/dataSource";
import { logEvent } from "../../live/eventLog";
import { reconnectLiveLink } from "../../live/liveLink";
import {
  holdSimulation,
  resumeSimulation,
  useProcessFeed,
} from "../../live/processFeed";
import {
  pickRobotSource,
  sendFeedCommand,
  useRobotSource,
  type RobotSource,
  type RobotSourceSnapshot,
} from "../../live/robotSource";

const SOURCES: {
  id: RobotSource;
  label: string;
  icon: string;
  title: string;
}[] = [
  {
    id: "web",
    label: "Web sim",
    icon: "fa-globe",
    title:
      "The web simulation: the arm follows the simulated build, in this browser",
  },
  {
    id: "feed",
    label: "Feed",
    icon: "fa-tower-broadcast",
    title: `The robot feed (${LIVE_FEED_URL}): make python, or the machine`,
  },
];

/**
 * What moves the robot, and Play / Stop (`robotSource.ts`):
 * - the web simulation: the arm follows the simulated build by inverse kinematics. Stop holds the
 *   build and the arm where they are; Play resumes them;
 * - `make python`: its simulated motion, stopped and played from here;
 * - the machine (directly, or relayed from OPC UA): watched only. It runs from its controller.
 */
export function RobotMotionPanel({ className }: { className?: string }) {
  const robot = useRobotSource();
  const process = useProcessFeed(500);
  const actor = useActorName();
  const { source, feed } = robot;

  const pick = (next: RobotSource) => {
    pickRobotSource(next);
    // The feed given up on: tried again, now that it is asked for.
    if (next === "feed" && !feed.connected) reconnectLiveLink();
  };

  // --- Play / Stop: what it does, if anything, for this source --------------------------------
  let control: { playing: boolean; toggle: () => void } | null = null;
  if (source === "web" && process.source === "sim") {
    const playing = process.cn.state !== "hold";
    control = {
      playing,
      toggle: () => {
        logEvent(
          "info",
          "action",
          `${actor} ${playing ? "stopped" : "played"} the web simulation`,
        );
        if (playing) holdSimulation();
        else resumeSimulation();
      },
    };
  } else if (source === "feed" && feed.controls.length > 0) {
    const playing = feed.playing !== false;
    control = {
      playing,
      toggle: () => {
        if (sendFeedCommand(playing ? "stop" : "play")) {
          logEvent(
            "info",
            "action",
            `${actor} ${playing ? "stopped" : "played"} the Python simulation`,
          );
        }
      },
    };
  }

  return (
    <Panel
      variant="glass"
      className={cn("flex flex-col gap-2 px-3 py-2", className)}
    >
      <SectionHeader aside={<Badge robot={robot} />} className="p-0 mb-1">
        <PanelTitle>Robot motion</PanelTitle>
      </SectionHeader>

      <div className="flex gap-2">
        <ButtonGroup isAttached className="grow min-w-0">
          {SOURCES.map(({ id, label, icon, title }) => (
            <Button
              key={id}
              variant="outline"
              size="xs"
              className={cn(
                "grow min-w-0 gap-1.5 text-2xs",
                source === id && "text-accent-300 bg-accent/15",
              )}
              aria-pressed={source === id}
              title={title}
              onClick={() => pick(id)}
            >
              <Icon className={cn("fas text-3xs", icon)} />
              {label}
            </Button>
          ))}
        </ButtonGroup>

        {control && (
          <Button
            variant="outline"
            size="xs"
            className={cn(
              "shrink-0 gap-1.5 text-2xs w-20",
              control.playing ? "text-negative" : "text-positive",
            )}
            title={control.playing ? "Stop the robot where it is" : "Play"}
            onClick={control.toggle}
          >
            <Icon
              className={cn(
                "fas text-3xs",
                control.playing ? "fa-stop" : "fa-play",
              )}
            />
            {control.playing ? "Stop" : "Play"}
          </Button>
        )}
      </div>

      <p className="text-4xs text-tertiary leading-tight">
        <Status robot={robot} layers={process.job.layers} />
      </p>
    </Panel>
  );
}

function Badge({ robot }: { robot: RobotSourceSnapshot }) {
  const { source, feed } = robot;
  let badge: { source: DataSource; label?: string };
  if (source === "web") badge = { source: "sim" };
  else if (!feed.connected) badge = { source: "none", label: "No feed" };
  else if (feed.kind === "python-sim")
    badge = { source: "sim", label: "SIM · Python" };
  else if (feed.kind === "machine") badge = { source: "live" };
  else badge = { source: "live", label: "Relay" };
  return <SourceBadge {...badge} />;
}

/** One line: what the robot is doing, or why it is not. */
function Status({
  robot,
  layers,
}: {
  robot: RobotSourceSnapshot;
  layers: number;
}) {
  const { source, feed, web } = robot;

  if (source === "feed") {
    if (!feed.connected) {
      return (
        <>
          No robot feed on {LIVE_FEED_URL}. Run <code>make python</code>, or the
          OPC UA bridge.{" "}
          <Button
            variant="link"
            size="xs"
            className="px-0 h-auto text-4xs"
            onClick={reconnectLiveLink}
          >
            Retry
          </Button>
        </>
      );
    }
    switch (feed.kind) {
      case "python-sim":
        return (
          <>
            <code>make python</code>:{" "}
            {feed.playing === false ? "stopped" : "moving"}.
          </>
        );
      case "machine":
        return (
          <>
            The real robot, watched only: it runs from its controller (NC Start,
            NC Stop).
          </>
        );
      default:
        return (
          <>
            A relay (OPC UA, gRPC), watched only: what it sends moves the arm.
          </>
        );
    }
  }

  switch (web.status) {
    case "following": {
      const what = web.held
        ? "stopped"
        : web.phase === "arc"
          ? "laying it"
          : "on to the next";
      return (
        <>
          Following the build by inverse kinematics: layer {web.layer}/{layers},{" "}
          {what}.
        </>
      );
    }
    case "solving":
      return (
        <>
          Solving {web.program}'s moves: {Math.round(web.progress * 100)} %
        </>
      );
    case "loading":
      return <>Loading the part programs…</>;
    case "waiting":
      return <>Waiting for the robot in the scene…</>;
    case "yielded":
      return <>Someone else is moving the arm: left to them.</>;
    case "none":
      return (
        <>This machine has no kinematics: the arm cannot follow the part.</>
      );
    case "unavailable":
      return <>{web.reason}</>;
    case "error":
      return <>The simulation failed: {web.message}</>;
    default:
      return <>The web simulation moves the arm in Monitor and Part.</>;
  }
}
