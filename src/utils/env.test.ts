import { expect, test } from "bun:test";

import { requiredEnv } from "./env";

test("requiredEnv returns every requested variable", () => {
  expect(requiredEnv(["A", "B"], { A: "1", B: "2", C: "3" })).toEqual({
    A: "1",
    B: "2",
  });
});

test("requiredEnv names every missing or empty variable", () => {
  expect(() => requiredEnv(["A", "B", "C"], { A: "1", B: "" })).toThrow(
    "Missing required environment variables: B, C",
  );
});
