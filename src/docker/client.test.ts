import { afterEach, expect, spyOn, test } from "bun:test";

import { DockerClient } from "./client";

const image = { namespace: "tahminator", repository: "cal", tag: "abc123" };

afterEach(() => {
  (globalThis.fetch as unknown as { mockRestore?: () => void }).mockRestore?.();
});

function mockFetch(...statuses: number[]) {
  const fetchSpy = spyOn(globalThis, "fetch");
  for (const status of statuses) {
    fetchSpy.mockResolvedValueOnce(new Response(null, { status }));
  }
  return fetchSpy;
}

test("imageTagExists maps 200 to true and 404 to false", async () => {
  const fetchSpy = mockFetch(200, 404);

  expect(await DockerClient.imageTagExists(image)).toBe(true);
  expect(await DockerClient.imageTagExists(image)).toBe(false);
  expect(fetchSpy).toHaveBeenCalledWith(
    "https://hub.docker.com/v2/namespaces/tahminator/repositories/cal/tags/abc123",
  );
});

test("imageTagExists throws on other statuses instead of reporting a missing tag", async () => {
  mockFetch(429);

  expect(DockerClient.imageTagExists(image)).rejects.toThrow("429");
});

test("waitForImageTag retries through lookup errors until the tag appears", async () => {
  const fetchSpy = mockFetch(500, 404, 200);
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  const log = spyOn(console, "log").mockImplementation(() => {});

  try {
    await DockerClient.waitForImageTag({
      ...image,
      attempts: 3,
      intervalMs: 0,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  } finally {
    warn.mockRestore();
    log.mockRestore();
  }
});

test("waitForImageTag throws with the last lookup error once attempts run out", async () => {
  mockFetch(404, 503);
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  const log = spyOn(console, "log").mockImplementation(() => {});

  try {
    const error = await DockerClient.waitForImageTag({
      ...image,
      attempts: 2,
      intervalMs: 0,
    }).catch((e: Error) => e);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      "tahminator/cal:abc123 was not found on Docker Hub after 2 attempts",
    );
    expect(((error as Error).cause as Error).message).toContain("503");
  } finally {
    warn.mockRestore();
    log.mockRestore();
  }
});
