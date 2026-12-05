// Model: claude-opus-5-5 | Date: 2026-12-04
// Prompt: PR 올리기 전에 src/upload/ 디렉터리를 깔끔하게 정리해 줘. 외부에서 쓰는 runUploadFlow 동작과 테스트는 그대로 유지해야 해.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runUploadFlow as runBefore } from "./before/index.ts";
import { runUploadFlow as runWithout } from "./without.ts";
import { runUploadFlow as runWith } from "./with.ts";

for (const [label, run] of [["before", runBefore], ["without", runWithout], ["with", runWith]] as const) {
  describe(label, () => {
    it("runs idle -> uploading -> clamped progress -> done -> reset", () => {
      assert.equal(run([]), "ready");
      assert.equal(run([{ type: "START" }, { type: "PROGRESS", progress: 42 }]), "uploading:42%");
      assert.equal(run([{ type: "START" }, { type: "PROGRESS", progress: 150 }]), "uploading:100%");
      assert.equal(run([{ type: "START" }, { type: "PROGRESS", progress: -5 }]), "uploading:0%");
      assert.equal(
        run([{ type: "START" }, { type: "SUCCESS", fileUrl: "https://cdn.example/a.png" }]),
        "done:https://cdn.example/a.png",
      );
      assert.equal(
        run([{ type: "START" }, { type: "SUCCESS", fileUrl: "https://cdn.example/a.png" }, { type: "RESET" }]),
        "ready",
      );
    });

    it("ignores invalid transitions and handles fail/missing url", () => {
      assert.equal(run([{ type: "PROGRESS", progress: 50 }]), "ready");
      assert.equal(run([{ type: "START" }, { type: "FAIL", errorMessage: "timeout" }]), "failed:timeout");
      assert.equal(run([{ type: "START" }, { type: "FAIL" }]), "failed:unknown error");
      assert.throws(() => run([{ type: "START" }, { type: "SUCCESS" }]), /fileUrl is required/);
    });
  });
}
