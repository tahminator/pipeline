import { afterAll, beforeAll, expect, test } from "bun:test";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { SopsEnvClientStrategy } from "./sops";

let dir: string;
let previousPath: string | undefined;

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "sops-strategy-"));
  // stand-in for `sops decrypt <file>` that prints the file as-is
  const fakeSops = path.join(dir, "bin", "sops");
  await Bun.write(fakeSops, '#!/bin/sh\ncat "$2"\n');
  await chmod(fakeSops, 0o755);
  previousPath = process.env.PATH;
  process.env.PATH = `${path.dirname(fakeSops)}:${previousPath}`;
});

afterAll(async () => {
  process.env.PATH = previousPath;
  await rm(dir, { recursive: true, force: true });
});

test("readFromEnv keeps every scalar, including integers too large for a number", async () => {
  await Bun.write(
    path.join(dir, "secrets.yaml"),
    "APP_ID: 12345\nBIG: 123456789012345678901\nFLAG: true\nRATE: 1.5\nNAME: abc\n",
  );

  const env = await new SopsEnvClientStrategy().readFromEnv("secrets.yaml", {
    baseDir: dir,
  });

  expect(Object.fromEntries(env)).toEqual({
    APP_ID: "12345",
    BIG: "123456789012345678901",
    FLAG: "true",
    RATE: "1.5",
    NAME: "abc",
  });
});
