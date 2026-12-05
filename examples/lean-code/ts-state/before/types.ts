export interface UploadState {
  isIdle: boolean;
  isUploading: boolean;
  isCompleted: boolean;
  isFailed: boolean;
  progress: number;
  fileUrl: string | null;
  errorMessage: string | null;
}

export interface UploadAction {
  type: "START" | "PROGRESS" | "SUCCESS" | "FAIL" | "RESET";
  progress?: number;
  fileUrl?: string;
  errorMessage?: string;
}
