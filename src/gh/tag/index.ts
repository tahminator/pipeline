import { Octokit } from "@octokit/rest";
import { $ } from "bun";
import semver from "semver";

import type { OwnerString, RepoString } from "../../types";

import { resolveRepository } from "../repository";

export type GetLatestTagArgs = {
  /**
   * Only consider tags that start with this prefix, e.g. `"cal/"` for `cal/1.2.3`.
   * The prefix is stripped from the returned version.
   */
  prefix?: string;
  repositoryOverride?: [OwnerString, RepoString];
};

export type CreateTagArgs = {
  nextTag: string;
  repositoryOverride?: [OwnerString, RepoString];
} & (
  | {
      /**
       * Tag this existing commit instead of committing the working tree.
       */
      sha: string;
      onPreTagCreate?: never;
    }
  | {
      sha?: never;
      onPreTagCreate?: (tag: string) => Promise<void>;
    }
);

export class GitHubTagManager {
  constructor(
    private readonly client: Octokit,
    private readonly isExplicitToken: boolean,
  ) {}

  private checkToken(): void {
    if (!this.isExplicitToken) {
      throw new Error(
        "You must pass in an explicit GitHub token for this operation. You may either use a PAT or a GitHub App Token",
      );
    }
  }

  async getLatestTag({
    prefix = "",
    repositoryOverride,
  }: GetLatestTagArgs = {}): Promise<string | null> {
    const [owner, repo] = resolveRepository(repositoryOverride);

    const tags = await this.client.paginate(this.client.rest.repos.listTags, {
      owner,
      repo,
      per_page: 100,
    });

    return (
      tags
        .flatMap(({ name }) => {
          if (!name.startsWith(prefix)) {
            return [];
          }

          const version = name.slice(prefix.length);
          const parsed = semver.parse(version);
          return parsed && parsed.prerelease.length === 0 ? [version] : [];
        })
        .sort(semver.rcompare)[0] ?? null
    );
  }

  async createTag({
    nextTag,
    repositoryOverride,
    sha,
    onPreTagCreate,
  }: CreateTagArgs): Promise<void> {
    this.checkToken();

    const [owner, repo] = resolveRepository(repositoryOverride);

    await this.client.rest.git.createRef({
      owner,
      repo,
      ref: `refs/tags/${nextTag}`,
      sha:
        sha ??
        (await this.commitWorkingTree({
          owner,
          repo,
          nextTag,
          onPreTagCreate,
        })),
    });
  }

  /**
   * Commits the local working-tree changes on top of the default branch head and returns the new commit sha.
   */
  private async commitWorkingTree({
    owner,
    repo,
    nextTag,
    onPreTagCreate,
  }: {
    owner: string;
    repo: string;
    nextTag: string;
    onPreTagCreate?: (tag: string) => Promise<void>;
  }): Promise<string> {
    const { data: repository } = await this.client.rest.repos.get({
      owner,
      repo,
    });

    const { data: branch } = await this.client.rest.repos.getBranch({
      owner,
      repo,
      branch: repository.default_branch,
    });

    if (onPreTagCreate) {
      await onPreTagCreate(nextTag);
    }

    const { stdout } = await $`git status --porcelain`.quiet();
    const changedFiles = stdout
      .toString()
      .split("\n")
      .map((line) => line.slice(3).trim())
      .filter(Boolean);

    const tree = await this.createTree({
      owner,
      repo,
      changedFiles,
      baseSha: branch.commit.commit.tree.sha,
    });

    const { data: commit } = await this.client.rest.git.createCommit({
      owner,
      repo,
      message: `${nextTag}`,
      tree,
      parents: [branch.commit.sha],
    });

    return commit.sha;
  }

  private async createTree({
    owner,
    repo,
    baseSha,
    changedFiles,
  }: {
    owner: string;
    repo: string;
    baseSha: string;
    changedFiles: string[];
  }): Promise<string> {
    if (!changedFiles.length) {
      return baseSha;
    }

    const treeEntries = await Promise.all(
      changedFiles.map(async (filePath) => {
        const content = await Bun.file(filePath).text();
        const { data: blob } = await this.client.rest.git.createBlob({
          owner,
          repo,
          content,
          encoding: "utf-8",
        });
        return {
          path: filePath,
          mode: "100644" as const,
          type: "blob" as const,
          sha: blob.sha,
        };
      }),
    );

    const { data: newTree } = await this.client.rest.git.createTree({
      owner,
      repo,
      base_tree: baseSha,
      tree: treeEntries,
    });

    return newTree.sha;
  }
}
