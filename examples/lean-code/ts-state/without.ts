export interface UploadAction {
  type: "START" | "PROGRESS" | "SUCCESS" | "FAIL" | "RESET";
  progress?: number;
  fileUrl?: string;
  errorMessage?: string;
}

type UploadState =
  | { status: "idle" }
  | { status: "uploading"; progress: number }
  | { status: "done"; fileUrl: string }
  | { status: "failed"; errorMessage: string };

const IDLE: UploadState = { status: "idle" };

function reduceUploadState(state: UploadState, action: UploadAction): UploadState {
  if (action.type === "RESET") {
    return IDLE;
  }
  if (action.type === "START") {
    return state.status === "uploading" ? state : { status: "uploading", progress: 0 };
  }
  if (state.status !== "uploading") {
    return state;
  }
  switch (action.type) {
    case "PROGRESS": {
      const progress = action.progress ?? state.progress;
      return { status: "uploading", progress: Math.min(100, Math.max(0, progress)) };
    }
    case "SUCCESS":
      if (!action.fileUrl) {
        throw new Error("fileUrl is required on SUCCESS");
      }
      return { status: "done", fileUrl: action.fileUrl };
    case "FAIL":
      return { status: "failed", errorMessage: action.errorMessage ?? "unknown error" };
  }
  return state;
}

function formatUploadStatus(state: UploadState): string {
  switch (state.status) {
    case "idle":
      return "ready";
    case "uploading":
      return `uploading:${state.progress}%`;
    case "done":
      return `done:${state.fileUrl}`;
    case "failed":
      return `failed:${state.errorMessage}`;
  }
}

export function runUploadFlow(actions: UploadAction[]): string {
  return formatUploadStatus(actions.reduce(reduceUploadState, IDLE));
}
