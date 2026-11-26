import { useEffect } from "react";

import { isTypingInField } from "../../shortcuts/isTypingInField";
import { SHORTCUTS } from "../../shortcuts/shortcuts";
import type { PreviewState } from "../../preview/usePreview";

/** Space: play or pause. Captured, so the scene's own space binding (keyBindings.tsx) does not
 * move the camera meanwhile. */
export function usePlayPauseShortcut(preview: PreviewState) {
  const { playback, program } = preview;
  const isReady = program.status === "ready";
  useEffect(() => {
    if (!isReady) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key !== SHORTCUTS.playBuild ||
        event.repeat ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        isTypingInField(event.target)
      ) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      playback.toggle();
    };
    window.addEventListener("keydown", onKey, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKey, { capture: true });
  }, [isReady, playback]);
}
