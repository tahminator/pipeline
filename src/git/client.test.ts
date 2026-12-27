import { $ } from "bun";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { Utils } from "../utils";
import { GitClient } from "./client";

let dir: string;
let git: GitClient;
let baseSha: string;
let featureSha: string;

async function commit(message: string) {
  await $`git -C ${dir} add -A`.quiet();
  await $`git -C ${dir} commit -q -m ${message}`.quiet();
  return (await $`git -C ${dir} rev-parse HEAD`.text()).trim();
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "git-client-"));
  await $`git -C ${dir} init -q -b main`.quiet();
  await $`git -C ${dir} config user.email ci@example.com`.quiet();
  await $`git -C ${dir} config user.name ci`.quiet();

  await Bun.write(path.join(dir, "apps/cal/main.go"), "package main\n");
  await Bun.write(
    path.join(dir, "apps/fin/old name.go"),
    "package fin\n// keep\n",
  );
  await Bun.write(path.join(dir, "README.md"), "readme\n");
  baseSha = await commit("base");

  await $`git -C ${dir} checkout -q -b feature`.quiet();
  await $`git -C ${dir} mv ${"apps/fin/old name.go"} ${"apps/fin/new name.go"}`.quiet();
  await Bun.write(
    path.join(dir, "apps/cal/main.go"),
    "package main\n// edit\n",
  );
  await rm(path.join(dir, "README.md"));
  featureSha = await commit("feature");

  await $`git -C ${dir} checkout -q main`.quiet();
  await Bun.write(path.join(dir, "main-only.txt"), "main\n");
  await commit("main moves on");
  await $`git -C ${dir} checkout -q feature`.quiet();

  git = GitClient.create({ cwd: dir });
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

test("changedFilesWithStatus reports renames with their old path", async () => {
  expect((await git.changedFilesWithStatus({ base: baseSha })) ?? []).toEqual(
    expect.arrayContaining([
      { status: "M", path: "apps/cal/main.go" },
      { status: "D", path: "README.md" },
      {
        status: "R",
        path: "apps/fin/new name.go",
        oldPath: "apps/fin/old name.go",
      },
    ]),
  );
});

test("changedFiles with mergeBase ignores commits only on the base branch", async () => {
  const main = (await $`git -C ${dir} rev-parse main`.text()).trim();

  expect((await git.changedFiles({ base: main }))?.sort()).toContain(
    "main-only.txt",
  );
  expect(
    (await git.changedFiles({ base: main, mergeBase: true }))?.sort(),
  ).toEqual([
    "README.md",
    "apps/cal/main.go",
    "apps/fin/new name.go",
    "apps/fin/old name.go",
  ]);
});

test("changedFiles returns null when there is no base", async () => {
  for (const base of [
    undefined,
    null,
    "",
    "0000000000000000000000000000000000000000",
  ]) {
    expect(await git.changedFiles({ base })).toBeNull();
  }
});

test("ensureCommit reports commits that are neither local nor fetchable", async () => {
  expect(await git.ensureCommit(featureSha)).toBe(true);
  expect(
    await git.ensureCommit("1234567890123456789012345678901234567890"),
  ).toBe(false);
  expect(
    git.changedFiles({ base: "1234567890123456789012345678901234567890" }),
  ).rejects.toThrow("is not available locally or on origin");
});

async function createRepo() {
  const repo = await mkdtemp(path.join(tmpdir(), "git-client-commit-"));
  await $`git -C ${repo} init -q -b main`.quiet();
  await $`git -C ${repo} config user.email ci@example.com`.quiet();
  await $`git -C ${repo} config user.name ci`.quiet();
  await Bun.write(path.join(repo, "a.txt"), "a\n");
  await $`git -C ${repo} add -A`.quiet();
  await $`git -C ${repo} commit -q -m init`.quiet();
  return repo;
}

test("commit only commits the given paths and leaves other staged changes staged", async () => {
  const repo = await createRepo();
  try {
    await Bun.write(path.join(repo, "a.txt"), "a2\n");
    await Bun.write(path.join(repo, "b.txt"), "b\n");
    await $`git -C ${repo} add b.txt`.quiet();

    const sha = await GitClient.create({ cwd: repo }).commit({
      message: "update a",
      paths: ["a.txt"],
      author: { name: "bot", email: "bot@example.com" },
    });

    expect(sha).toBe((await $`git -C ${repo} rev-parse HEAD`.text()).trim());
    expect(
      (await $`git -C ${repo} show --name-only --format=%an%n%ce HEAD`.text())
        .trim()
        .split("\n"),
    ).toEqual(["bot", "bot@example.com", "", "a.txt"]);
    expect(
      (await $`git -C ${repo} diff --cached --name-only`.text()).trim(),
    ).toBe("b.txt");
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("commit returns null when the paths have no changes", async () => {
  const repo = await createRepo();
  try {
    const head = (await $`git -C ${repo} rev-parse HEAD`.text()).trim();

    expect(
      await GitClient.create({ cwd: repo }).commit({
        message: "noop",
        paths: ["a.txt"],
      }),
    ).toBeNull();
    expect((await $`git -C ${repo} rev-parse HEAD`.text()).trim()).toBe(head);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("push creates the remote branch and rejects non-fast-forward updates", async () => {
  const repo = await createRepo();
  const remote = await mkdtemp(path.join(tmpdir(), "git-client-remote-"));
  try {
    await $`git init -q --bare ${remote}`.quiet();
    await $`git -C ${repo} remote add origin ${remote}`.quiet();
    const client = GitClient.create({ cwd: repo });

    await Bun.write(path.join(repo, "a.txt"), "pushed\n");
    const sha = await client.commit({ message: "push me", paths: ["a.txt"] });
    await client.push({ branch: "feature/x" });

    expect(
      (await $`git -C ${remote} rev-parse refs/heads/feature/x`.text()).trim(),
    ).toBe(Utils.required(sha));

    await $`git -C ${repo} reset -q --hard HEAD~1`.quiet();
    await Bun.write(path.join(repo, "a.txt"), "diverged\n");
    await client.commit({ message: "diverge", paths: ["a.txt"] });

    await expect(client.push({ branch: "feature/x" })).rejects.toThrow();
  } finally {
    await rm(repo, { recursive: true, force: true });
    await rm(remote, { recursive: true, force: true });
  }
});
