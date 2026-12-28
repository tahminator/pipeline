import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { ProtobufCompilerBackend, ProtobufTargetLanguage } from "../types";
import { ArtifactKeeperProtobufCompilerBackend } from "./artifact-keeper";
import { ArtifactKeeperJavaPublisher } from "./publisher/java";
import { ArtifactKeeperRustPublisher } from "./publisher/rust";

const config = {
  type: ProtobufCompilerBackend.ARTIFACT_KEEPER,
  url: "https://packages.example.com",
  username: "test",
  token: "test",
} as const;
const javaPublisher = new ArtifactKeeperJavaPublisher(config);
const rustPublisher = new ArtifactKeeperRustPublisher(config);
const java = { groupId: "com.example", artifactId: "test", version: "1.0.0" };

test("Maven declares dependencies needed by public service signatures", () => {
  const pom = javaPublisher.createMavenPom(java);
  for (const artifact of [
    "protobuf-java",
    "grpc-protobuf",
    "grpc-stub",
    "javax.annotation-api",
  ]) {
    expect(pom).toContain(`<artifactId>${artifact}</artifactId>`);
  }
  expect(pom).toContain("<version>1.75.0</version>");
});

test("Gradle exposes SDK dependencies to consumers at compile time", () => {
  const build = javaPublisher.createGradleBuild(java);
  expect(build).toContain('id "java-library"');
  expect(build).toContain('api "com.google.protobuf:protobuf-java:4.32.1"');
  expect(build).toContain('api "io.grpc:grpc-protobuf:1.75.0"');
  expect(build).toContain('api "io.grpc:grpc-stub:1.75.0"');
  expect(build).toContain(
    'compileOnly "javax.annotation:javax.annotation-api:1.3.2"',
  );
});

test("uses the protobuf-java version required by generated code", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "protobuf-java-test-"));
  try {
    const sourceDirectory = path.join(directory, "src", "main", "java");
    await mkdir(sourceDirectory, { recursive: true });
    await writeFile(
      path.join(sourceDirectory, "Generated.java"),
      "// Protobuf Java Version: 4.36.0\n",
    );

    const resolved = await javaPublisher["resolveProtobufJavaVersion"]({
      generatedDirectory: directory,
      options: java,
    });

    expect(resolved.protobufJavaVersion).toBe("4.36.0");
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
});

test("Cargo includes well-known types and the Tonic Prost codec", () => {
  const manifest = rustPublisher.createCargoToml({
    crateName: "test",
    version: "1.0.0",
  });
  for (const dependency of ["prost", "prost-types", "tonic", "tonic-prost"]) {
    expect(manifest).toContain(`${dependency} = "0.14.1"`);
  }
});

function mockFetch(...responses: Response[]) {
  const fetchSpy = spyOn(globalThis, "fetch");
  for (const response of responses) {
    fetchSpy.mockResolvedValueOnce(response);
  }
  return fetchSpy;
}

afterEach(() => {
  mock.restore();
});

test("Cargo lookups read the crate's sparse index file and match the exact version", async () => {
  const index = [
    '{"name":"members","vers":"1.0.0"}',
    '{"name":"members","vers":"1.0.1-beta.gabc"}',
    "",
  ].join("\n");
  const fetchSpy = mockFetch(
    new Response(index),
    new Response(index),
    new Response(null, { status: 404 }),
  );

  expect(
    await rustPublisher.isPublished({
      generatedDirectory: "",
      options: { crateName: "Members", version: "1.0.1-beta.gabc" },
    }),
  ).toBe(true);
  expect(
    await rustPublisher.isPublished({
      generatedDirectory: "",
      options: { crateName: "abc", version: "1.0.1" },
    }),
  ).toBe(false);
  expect(
    await rustPublisher.isPublished({
      generatedDirectory: "",
      options: { crateName: "ab", version: "1.0.0" },
    }),
  ).toBe(false);

  expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([
    "https://packages.example.com/cargo/cargo/me/mb/members",
    "https://packages.example.com/cargo/cargo/3/a/abc",
    "https://packages.example.com/cargo/cargo/2/ab",
  ]);
});

test("Maven lookups check the version's POM and throw on registry errors", async () => {
  const fetchSpy = mockFetch(
    new Response("<project/>"),
    new Response(null, { status: 404 }),
    new Response(null, { status: 503 }),
  );

  expect(
    await javaPublisher.isPublished({ generatedDirectory: "", options: java }),
  ).toBe(true);
  expect(
    await javaPublisher.isPublished({ generatedDirectory: "", options: java }),
  ).toBe(false);
  await expect(
    javaPublisher.isPublished({ generatedDirectory: "", options: java }),
  ).rejects.toThrow("503");
  expect(fetchSpy.mock.calls[0]?.[0]).toBe(
    "https://packages.example.com/maven/maven/com/example/test/1.0.0/test-1.0.0.pom",
  );
});

test("skipExisting skips only versions that are already published", async () => {
  const isPublished = spyOn(
    ArtifactKeeperJavaPublisher.prototype,
    "isPublished",
  )
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(false);
  const publish = spyOn(
    ArtifactKeeperJavaPublisher.prototype,
    "publish",
  ).mockResolvedValue();
  spyOn(console, "log").mockImplementation(() => {});
  const args = {
    generatedDirectory: "",
    targetLanguage: ProtobufTargetLanguage.JAVA,
    options: java,
  };

  await new ArtifactKeeperProtobufCompilerBackend({
    ...config,
    skipExisting: true,
  }).publish(args);
  expect(publish).not.toHaveBeenCalled();

  await new ArtifactKeeperProtobufCompilerBackend({
    ...config,
    skipExisting: true,
  }).publish(args);
  await new ArtifactKeeperProtobufCompilerBackend(config).publish(args);
  expect(publish).toHaveBeenCalledTimes(2);
  expect(isPublished).toHaveBeenCalledTimes(2);
});
