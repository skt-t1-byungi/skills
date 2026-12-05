export type UploadAction =
  | { type: "START" | "RESET" }
  | { type: "PROGRESS"; progress?: number }
  | { type: "SUCCESS"; fileUrl?: string }
  | { type: "FAIL"; errorMessage?: string };

type UploadState =
  | { status: "idle" }
  | { status: "uploading"; progress: number }
  | { status: "done"; fileUrl: string }
  | { status: "failed"; errorMessage: string };

const idle: UploadState = { status: "idle" };

function reduce(state: UploadState, action: UploadAction): UploadState {
  if (action.type === "RESET") return idle;
  // Outside an upload only START does anything.
  if (state.status !== "uploading") {
    return action.type === "START" ? { status: "uploading", progress: 0 } : state;
  }
  switch (action.type) {
    case "PROGRESS": {
      const raw = typeof action.progress === "number" ? action.progress : state.progress;
      return { status: "uploading", progress: Math.min(100, Math.max(0, raw)) };
    }
    case "SUCCESS":
      if (!action.fileUrl) throw new Error("fileUrl is required on SUCCESS");
      return { status: "done", fileUrl: action.fileUrl };
    case "FAIL":
      return { status: "failed", errorMessage: action.errorMessage ?? "unknown error" };
    default:
      return state; // START while already uploading is a no-op
  }
}

function format(state: UploadState): string {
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
  return format(actions.reduce(reduce, idle));
}
