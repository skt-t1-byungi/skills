import { createInitialUploadState } from "./factory.ts";
import type { UploadAction, UploadState } from "./types.ts";

export function reduceUploadState(state: UploadState, action: UploadAction): UploadState {
  if (action.type === "RESET") {
    return createInitialUploadState();
  }
  if (action.type === "START") {
    if (state.isUploading) {
      return state;
    }
    return {
      isIdle: false,
      isUploading: true,
      isCompleted: false,
      isFailed: false,
      progress: 0,
      fileUrl: null,
      errorMessage: null,
    };
  }
  if (action.type === "PROGRESS") {
    if (!state.isUploading) {
      return state;
    }
    const raw = typeof action.progress === "number" ? action.progress : state.progress;
    const clamped = raw < 0 ? 0 : raw > 100 ? 100 : raw;
    return {
      isIdle: false,
      isUploading: true,
      isCompleted: false,
      isFailed: false,
      progress: clamped,
      fileUrl: null,
      errorMessage: null,
    };
  }
  if (action.type === "SUCCESS") {
    if (!state.isUploading) {
      return state;
    }
    if (!action.fileUrl) {
      throw new Error("fileUrl is required on SUCCESS");
    }
    return {
      isIdle: false,
      isUploading: false,
      isCompleted: true,
      isFailed: false,
      progress: 100,
      fileUrl: action.fileUrl,
      errorMessage: null,
    };
  }
  if (action.type === "FAIL") {
    if (!state.isUploading) {
      return state;
    }
    return {
      isIdle: false,
      isUploading: false,
      isCompleted: false,
      isFailed: true,
      progress: state.progress,
      fileUrl: null,
      errorMessage: action.errorMessage ?? "unknown error",
    };
  }
  return state;
}
