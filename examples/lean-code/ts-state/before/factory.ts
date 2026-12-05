import type { UploadState } from "./types.ts";

export function createInitialUploadState(): UploadState {
  return {
    isIdle: true,
    isUploading: false,
    isCompleted: false,
    isFailed: false,
    progress: 0,
    fileUrl: null,
    errorMessage: null,
  };
}
