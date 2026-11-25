import { useSyncExternalStore } from "react";

/**
 * What moves the robot in this viewer, and what can be done about it (the Monitor's Robot motion
 * panel):
 * - `web`: the web simulation. The arm follows the simulated build by inverse kinematics, the torch
 *   on the bead being laid (`useBuildFollower`). Played and stopped here.
 * - `feed`: the robot feed on `LIVE_FEED_URL` (`WebSocketProvider`). Which one it is, it says when
 *   it connects (its hello):
 *   - `python-sim`: `make python` (`tester_python/ws_bridge.py`). Played and stopped from here
 *     (`sendFeedCommand`).
 *   - `machine`: the real robot, through `ws_bridge.py --source robot`. Watch only.
 *   - `relay`: `src/server.js`, which relays OPC UA or gRPC (the machine, or `grpc_sim.ts`).
 *     Watch only.
 *   A feed that says nothing is taken as a relay: watch only.
 *
 * The app never commands the machine: it runs from its controller (NC Start, NC Stop), as
 * `RemoteActions` says.
 *
 * The source is this viewer's pick, else the feed while one is connected, else the web simulation.
 * Module state, as `liveLink` is: written by the feed's provider and the follower, read by the UI.
 */
export type RobotSource = "web" | "feed";
export type FeedKind = "python-sim" | "machine" | "relay";
export type FeedCommand = "play" | "stop";

export type WebSimStatus =
  /** Not the source, or not in a mode where the robot follows the build. */
  | { status: "off" }
  /** The machine has no kinematics (`Machine.kinematics`): the arm cannot follow the part. */
  | { status: "none" }
  | { status: "waiting" }
  | { status: "unavailable"; reason: string }
  | { status: "loading" }
  | { status: "solving"; program: string; progress: number }
  | {
      status: "following";
      layer: number;
      phase: "arc" | "dwell";
      held: boolean;
    }
  /** Someone else is moving the arm (another viewer, a feed applied elsewhere): left to them. */
  | { status: "yielded" }
  | { status: "error"; message: string };

export type FeedState = {
  connected: boolean;
  kind: FeedKind | null;
  /** What the feed accepts from the app: nothing for the machine. */
  controls: readonly FeedCommand[];
  /** Whether it moves the arm, when it says. */
  playing: boolean | null;
};

export type RobotSourceSnapshot = {
  source: RobotSource;
  /** Whether `source` is this viewer's pick rather than the default. */
  picked: boolean;
  feed: FeedState;
  web: WebSimStatus;
};

const NO_FEED: FeedState = {
  connected: false,
  kind: null,
  controls: [],
  playing: null,
};

let pick: RobotSource | null = null;
let feed: FeedState = NO_FEED;
let web: WebSimStatus = { status: "off" };
let sender: ((text: string) => void) | null = null;
let snapshot = compute();
const listeners = new Set<() => void>();

function compute(): RobotSourceSnapshot {
  return {
    source: pick ?? (feed.connected ? "feed" : "web"),
    picked: pick !== null,
    feed,
    web,
  };
}

function changed() {
  snapshot = compute();
  for (const listener of listeners) listener();
}

const FEED_KINDS: Record<string, FeedKind> = {
  simulated: "python-sim",
  robot: "machine",
  relay: "relay",
};

//------------------------------------------------------------------------------
// Written by the feed's provider (`WebSocketProvider`).
//------------------------------------------------------------------------------
export const robotFeed = {
  /** The socket is open; `send` writes on it. Until its hello, a relay: watch only. */
  opened(send: (text: string) => void) {
    sender = send;
    feed = { ...NO_FEED, connected: true, kind: "relay" };
    changed();
  },

  closed() {
    sender = null;
    feed = NO_FEED;
    changed();
  },

  /** The feed's hello: `{ type: "hello", source, controls?, playing? }`. */
  hello(message: Record<string, unknown>) {
    const kind = FEED_KINDS[String(message.source)] ?? "relay";
    const controls = Array.isArray(message.controls)
      ? message.controls.filter(
          (c): c is FeedCommand => c === "play" || c === "stop",
        )
      : [];
    feed = {
      connected: true,
      kind,
      // The machine is watched only, whatever it offers.
      controls: kind === "machine" ? [] : controls,
      playing: typeof message.playing === "boolean" ? message.playing : null,
    };
    changed();
  },

  /** `{ type: "status", playing }`: the feed started or stopped. */
  status(message: Record<string, unknown>) {
    if (typeof message.playing !== "boolean") return;
    feed = { ...feed, playing: message.playing };
    changed();
  },
};

/** The web simulation's state, from `useBuildFollower`. Only a change is passed on. */
export function setWebSimStatus(next: WebSimStatus) {
  if (JSON.stringify(next) === JSON.stringify(web)) return;
  web = next;
  changed();
}

//------------------------------------------------------------------------------
// Read and acted on by the UI.
//------------------------------------------------------------------------------
export function pickRobotSource(source: RobotSource) {
  if (pick === source) return;
  pick = source;
  changed();
}

/** Asks the feed to play or stop, if it takes that command. Returns whether it was sent. */
export function sendFeedCommand(command: FeedCommand): boolean {
  if (!sender || !feed.controls.includes(command)) return false;
  sender(JSON.stringify({ type: "command", command }));
  return true;
}

export function getRobotSource(): RobotSourceSnapshot {
  return snapshot;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** What moves the robot, refreshed on every change. */
export function useRobotSource(): RobotSourceSnapshot {
  return useSyncExternalStore(subscribe, getRobotSource);
}

/** Only the source: refreshed when it changes, not on every status update. */
export function useRobotSourceChoice(): RobotSource {
  return useSyncExternalStore(subscribe, () => snapshot.source);
}
