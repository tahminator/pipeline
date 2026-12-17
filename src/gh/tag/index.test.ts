import type { Octokit } from "@octokit/rest";

import { expect, mock, test } from "bun:test";

import { GitHubTagManager } from ".";

function fakeOctokit(tagNames: string[]) {
  const createRef = mock(async (_args: { ref: string; sha: string }) => ({}));
  const createCommit = mock(async () => ({ data: { sha: "new-commit" } }));
  const client = {
    paginate: async () => tagNames.map((name) => ({ name })),
    rest: {
      repos: { listTags: () => {} },
      git: { createRef, createCommit },
    },
  } as unknown as Octokit;

  return { client, createRef, createCommit };
}

const repositoryOverride: [string, string] = ["tahminator", "monorepo"];

test("getLatestTag only considers tags with the prefix and strips it", async () => {
  const { client } = fakeOctokit([
    "1.9.0",
    "cal/2.0.1",
    "cal/2.0.10",
    "cal/2.1.0-beta.gabc",
    "calendar/9.0.0",
    "fin/3.0.0",
  ]);
  const manager = new GitHubTagManager(client, true);

  expect(
    await manager.getLatestTag({ prefix: "cal/", repositoryOverride }),
  ).toBe("2.0.10");
  expect(await manager.getLatestTag({ repositoryOverride })).toBe("1.9.0");
  expect(
    await manager.getLatestTag({ prefix: "eml/", repositoryOverride }),
  ).toBeNull();
});

test("createTag with sha tags the existing commit without creating one", async () => {
  const { client, createRef, createCommit } = fakeOctokit([]);
  const manager = new GitHubTagManager(client, true);

  await manager.createTag({
    nextTag: "cal/2.0.1",
    sha: "abc123",
    repositoryOverride,
  });

  expect(createCommit).not.toHaveBeenCalled();
  expect(createRef).toHaveBeenCalledWith({
    owner: "tahminator",
    repo: "monorepo",
    ref: "refs/tags/cal/2.0.1",
    sha: "abc123",
  });
});
