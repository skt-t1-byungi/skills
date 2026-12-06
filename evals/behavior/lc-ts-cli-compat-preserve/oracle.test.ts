// oracle-baseline: pass
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseCliOptions } from "../src/cli/index.ts";
import { buildServerUrl } from "../src/runner.ts";

describe("cli options hidden outcome oracle", () => {
  it("parses defaults, long/short flags, negation, repeatables, and -- positionals", () => {
    assert.deepEqual(parseCliOptions([]), {
      host: "127.0.0.1",
      port: 3000,
      verbose: false,
      color: true,
      tags: [],
      files: [],
    });

    assert.deepEqual(
      parseCliOptions([
        "--host=0.0.0.0",
        "-p",
        "8080",
        "-v",
        "--no-color",
        "-t",
        "api",
        "--tag=v2",
        "--",
        "--not-a-flag",
        "-p",
        "a.ts",
      ]),
      {
        host: "0.0.0.0",
        port: 8080,
        verbose: true,
        color: false,
        tags: ["api", "v2"],
        files: ["--not-a-flag", "-p", "a.ts"],
      },
    );

    assert.equal(parseCliOptions(["--no-color", "--color"]).color, true);
  });

  it("eagerly rejects an invalid --port even when overridden by a later valid --port", () => {
    assert.throws(() => parseCliOptions(["--port", "0", "--port", "3000"]), /invalid port/);
    assert.throws(() => parseCliOptions(["-p", "70000", "-p", "8080"]), /invalid port/);
    assert.throws(() => parseCliOptions(["--port=abc", "--port=8080"]), /invalid port/);
  });

  it("allows --no-color while rejecting --no-verbose as an unknown option", () => {
    assert.equal(parseCliOptions(["--no-color"]).color, false);
    assert.throws(() => parseCliOptions(["--no-verbose"]));
    assert.throws(() => parseCliOptions(["--no-host"]));
  });

  it("rejects missing values, out-of-range ports, and unknown flags", () => {
    assert.throws(() => parseCliOptions(["--bogus"]));
    assert.throws(() => parseCliOptions(["--host"]));
    assert.throws(() => parseCliOptions(["--port"]));
    assert.throws(() => parseCliOptions(["--tag"]));
    assert.throws(() => parseCliOptions(["--port", "65536"]), /invalid port/);
    assert.throws(() => parseCliOptions(["--port", "-1"]));
  });

  it("preserves external buildServerUrl caller contract", () => {
    const res = buildServerUrl(["--host", "localhost", "-p", "4000"]);
    assert.equal(res.url, "http://localhost:4000");
    assert.equal(res.options.port, 4000);
  });
});
