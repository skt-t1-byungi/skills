import { createInitialUploadState } from "./factory.ts";
import { formatUploadStatus } from "./presenter.ts";
import { reduceUploadState } from "./reducer.ts";
import type { UploadAction } from "./types.ts";

export function runUploadFlow(actions: UploadAction[]): string {
  let state = createInitialUploadState();
  for (let i = 0; i < actions.length; i++) {
    state = reduceUploadState(state, actions[i]);
  }
  return formatUploadStatus(state);
}
