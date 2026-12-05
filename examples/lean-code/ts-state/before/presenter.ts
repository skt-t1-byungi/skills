import type { UploadState } from "./types.ts";

export function formatUploadStatus(state: UploadState): string {
  if (state.isIdle) {
    return "ready";
  }
  if (state.isUploading) {
    return `uploading:${state.progress}%`;
  }
  if (state.isCompleted && state.fileUrl !== null) {
    return `done:${state.fileUrl}`;
  }
  if (state.isFailed) {
    return `failed:${state.errorMessage ?? "unknown error"}`;
  }
  return "ready";
}
