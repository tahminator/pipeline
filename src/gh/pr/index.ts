import type { Octokit, RestEndpointMethodTypes } from "@octokit/rest";

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import yaml from "yaml";

import type { Environment, OwnerString, RepoString } from "../../types";

import { Utils } from "../../utils";
import { resolveRepositoryArgs, type RepositoryArgs } from "../repository";
import { GitHubCheckRun } from "./check-run";
import { kustomizeSchema, type Kustomization } from "./schema";

/** GitHub rejects comment bodies above 65536 characters. */
const MAX_COMMENT_LENGTH = 65_536;

export type CheckRunStatus = "queued" | "in_progress" | "completed";

export type CheckRunConclusion =
  | "action_required"
  | "cancelled"
  | "failure"
  | "neutral"
  | "success"
  | "skipped"
  | "stale"
  | "timed_out";

export type CheckRunOutput = {
  title: string;
  summary: string;
  text?: string;
};

export type CheckRunData =
  RestEndpointMethodTypes["checks"]["create"]["response"]["data"];

type DirectoryFile = {
  absolutePath: string;
  relativePath: string;
};

type UploadDirectoryContentsArgs = {
  owner: string;
  repository: string;
  sourceDirectory: string;
  directory?: string;
  message?: string;
  branch?: string;
};

export type StatusCheckCreateArgs = {
  action: "create";
  /**
   * commit sha the check run applies to
   */
  sha: string;
  name: string;
  status?: CheckRunStatus;
  conclusion?: CheckRunConclusion;
  output?: CheckRunOutput;
  detailsUrl?: string;
} & RepositoryArgs;

export type StatusCheckUpdateArgs = {
  action: "update";
  checkRunId: number;
  status?: CheckRunStatus;
  conclusion?: CheckRunConclusion;
  output?: CheckRunOutput;
  detailsUrl?: string;
} & RepositoryArgs;

export type StatusCheckGetArgs = {
  action: "get";
  /**
   * commit sha, branch name, or tag name
   */
  ref: string;
  name: string;
} & RepositoryArgs;

export type StatusCheckArgs =
  | StatusCheckCreateArgs
  | StatusCheckUpdateArgs
  | StatusCheckGetArgs;

export type StartCheckRunArgs = {
  /**
   * commit sha the check run applies to
   */
  sha: string;
  name: string;
  output?: CheckRunOutput;
  detailsUrl?: string;
} & RepositoryArgs;

export type GetPrArgs = {
  prId: number;
} & RepositoryArgs;

export type CreatePrArgs = {
  /**
   * Branch with the changes.
   */
  head: string;
  /**
   * Branch to merge into. Defaults to the repository's default branch.
   */
  base?: string;
  title: string;
  body?: string;
} & RepositoryArgs;

export type EditPrArgs = {
  prId: number;
  title?: string;
  body?: string;
} & RepositoryArgs;

export type SendPrMessageArgs = {
  prId: number;
  message: string;
} & RepositoryArgs &
  (
    | { key?: undefined; data?: never }
    | {
        /**
         * When set, updates the bot comment previously sent with the same `key` on this PR
         * instead of posting a new one, and creates it if none exists yet.
         */
        key: string;
        /**
         * JSON-serializable state stored in a hidden marker inside the comment; read it back with
         * `getPrMessageData`. Omit it to keep the data already stored on the comment, or pass `null`
         * to remove it.
         */
        data?: unknown;
      }
  );

export type GetPrMessageArgs = {
  prId: number;
  key: string;
} & RepositoryArgs;

export type GetPrMessageDataArgs<T> = GetPrMessageArgs & {
  /**
   * Validates the stored data, e.g. a zod schema.
   */
  schema: { parse(data: unknown): T };
};

export type GetK8sTagArgs = {
  imageName: string;
  kustomizationFilePath: string;
  manifestRepo: [OwnerString, RepoString];
  /**
   * branch, tag or commit to read from. Defaults to the repository's default branch.
   */
  ref?: string;
};

export class GitHubPRManager {
  constructor(private readonly client: Octokit) {}

  async uploadDirectoryContents({
    owner,
    repository,
    sourceDirectory,
    directory = "",
    message = "chore: update generated files",
    branch,
  }: UploadDirectoryContentsArgs): Promise<void> {
    const { data: repo } = await this.client.rest.repos.get({
      owner,
      repo: repository,
    });
    const targetBranch = branch ?? repo.default_branch;

    const { data: ref } = await this.client.rest.git.getRef({
      owner,
      repo: repository,
      ref: `heads/${targetBranch}`,
    });

    const { data: baseCommit } = await this.client.rest.git.getCommit({
      owner,
      repo: repository,
      commit_sha: ref.object.sha,
    });

    const treeSha = await this.createDirectoryTree({
      directory,
      owner,
      repository,
      sourceDirectory,
      baseTreeSha: baseCommit.tree.sha,
    });

    if (treeSha === baseCommit.tree.sha) {
      console.log("No directory changes to upload.");
      return;
    }

    const { data: commit } = await this.client.rest.git.createCommit({
      owner,
      repo: repository,
      message,
      tree: treeSha,
      parents: [ref.object.sha],
    });

    await this.client.rest.git.updateRef({
      owner,
      repo: repository,
      ref: `heads/${targetBranch}`,
      sha: commit.sha,
    });
  }

  async updateK8sTagWithPR({
    newTag,
    imageName,
    kustomizationFilePath,
    environment,
    originRepo,
    manifestRepo,
    mergeAttempts = 10,
  }: {
    newTag: string;
    imageName: string;
    kustomizationFilePath: string;
    environment: Environment;
    originRepo: [OwnerString, RepoString];
    manifestRepo: [OwnerString, RepoString];
    /**
     * max number of times to try merging the created PR before failing
     *
     * @default 10
     */
    mergeAttempts?: number;
  }) {
    const [manifestOwner, manifestRepository] = manifestRepo;
    const [originOwner, originRepository] = originRepo;

    const newBranchName = `${imageName}-${newTag}-${Utils.generateShortId()}`;

    const { data: repo } = await this.client.rest.repos.get({
      owner: manifestOwner,
      repo: manifestRepository,
    });

    const baseBranch = repo.default_branch;

    const { data: ref } = await this.client.rest.git.getRef({
      owner: manifestOwner,
      repo: manifestRepository,
      ref: `heads/${baseBranch}`,
    });

    await this.client.rest.git.createRef({
      owner: manifestOwner,
      repo: manifestRepository,
      ref: `refs/heads/${newBranchName}`,
      sha: ref.object.sha,
    });

    const { fileSha, doc, kustomization } = await this.readKustomization({
      owner: manifestOwner,
      repository: manifestRepository,
      path: kustomizationFilePath,
      ref: newBranchName,
    });

    this.findKustomizationImage({
      kustomization,
      imageName,
      path: kustomizationFilePath,
    }).newTag = newTag;

    doc.set("images", kustomization.images);

    const updatedYaml = doc.toString();

    await this.client.rest.repos.createOrUpdateFileContents({
      owner: manifestOwner,
      repo: manifestRepository,
      path: kustomizationFilePath,
      message: `deploy: update ${imageName} to ${newTag}`,
      content: Buffer.from(updatedYaml).toString("base64"),
      sha: fileSha,
      branch: newBranchName,
    });

    const { data: pr } = await this.client.rest.pulls.create({
      owner: manifestOwner,
      repo: manifestRepository,
      title: `Deploying ${newTag} for ${imageName} in ${environment}`,
      head: newBranchName,
      base: baseBranch,
      body: `Automated image tag change to ${newTag} for ${imageName} in ${environment} triggered by [${originOwner}/${originRepository}](https://github.com/${originOwner}/${originRepository}).`,
    });

    let lastMergeError: unknown;
    const merged = await Utils.waitUntil({
      attempts: mergeAttempts,
      intervalMs: 2000,
      predicate: async (attempt) => {
        try {
          await this.mergePr({
            prId: pr.number,
            owner: manifestOwner,
            repository: manifestRepository,
          });
          return true;
        } catch (e) {
          lastMergeError = e;
          console.warn(
            `Failed to merge PR #${pr.number} (${attempt}/${mergeAttempts}):`,
            e,
          );
          return false;
        }
      },
    });

    if (!merged) {
      throw new Error(
        `Failed to merge PR #${pr.number} after ${mergeAttempts} attempts`,
        { cause: lastMergeError },
      );
    }
  }

  async getK8sTag({
    imageName,
    kustomizationFilePath,
    manifestRepo,
    ref,
  }: GetK8sTagArgs): Promise<string> {
    const [owner, repository] = manifestRepo;

    const { kustomization } = await this.readKustomization({
      owner,
      repository,
      path: kustomizationFilePath,
      ref,
    });

    return this.findKustomizationImage({
      kustomization,
      imageName,
      path: kustomizationFilePath,
    }).newTag;
  }

  private async readKustomization({
    owner,
    repository,
    path,
    ref,
  }: {
    owner: string;
    repository: string;
    path: string;
    ref?: string;
  }) {
    const { data: file } = await this.client.rest.repos.getContent({
      owner,
      repo: repository,
      path,
      ref,
    });

    if (Array.isArray(file)) throw new Error(`${path} is a directory`);
    if (file.type !== "file") throw new Error(`${path} is not a file`);
    if (!file.content) throw new Error(`${path} is empty`);

    const doc = yaml.parseDocument(
      Buffer.from(file.content, "base64").toString(),
    );

    return {
      fileSha: file.sha,
      doc,
      kustomization: kustomizeSchema.parse(doc.toJS()),
    };
  }

  private findKustomizationImage({
    kustomization,
    imageName,
    path,
  }: {
    kustomization: Kustomization;
    imageName: string;
    path: string;
  }) {
    const image = kustomization.images?.find((img) => img.name === imageName);
    if (!image) {
      const found = kustomization.images?.map((img) => img.name) ?? [];
      throw new Error(
        `Image ${imageName} not found in ${path}. Found: ${found.join(", ") || "none"}`,
      );
    }

    return image;
  }

  async getPr(args: GetPrArgs) {
    const { owner, repository } = resolveRepositoryArgs(args);

    const { data } = await this.client.rest.pulls.get({
      owner,
      repo: repository,
      pull_number: args.prId,
    });

    return data;
  }

  async createPr(args: CreatePrArgs) {
    const { head, title, body } = args;
    const { owner, repository } = resolveRepositoryArgs(args);

    const base =
      args.base ??
      (await this.client.rest.repos.get({ owner, repo: repository })).data
        .default_branch;

    const { data } = await this.client.rest.pulls.create({
      owner,
      repo: repository,
      head,
      base,
      title,
      body,
    });

    return data;
  }

  async editPr(args: EditPrArgs) {
    const { prId, title, body } = args;
    const { owner, repository } = resolveRepositoryArgs(args);

    const { data } = await this.client.rest.pulls.update({
      owner,
      repo: repository,
      pull_number: prId,
      title,
      body,
    });

    return data;
  }

  async mergePr(
    args: {
      prId: number;
      mergeMethod?: "merge" | "squash" | "rebase";
    } & RepositoryArgs,
  ) {
    const { prId, mergeMethod = "squash" } = args;
    const { owner, repository } = resolveRepositoryArgs(args);

    await this.client.rest.pulls.merge({
      owner,
      repo: repository,
      pull_number: prId,
      merge_method: mergeMethod,
    });
  }

  async statusCheck(args: StatusCheckCreateArgs): Promise<CheckRunData>;
  async statusCheck(args: StatusCheckUpdateArgs): Promise<CheckRunData>;
  async statusCheck(args: StatusCheckGetArgs): Promise<CheckRunData | null>;
  async statusCheck(args: StatusCheckArgs): Promise<CheckRunData | null>;
  async statusCheck(args: StatusCheckArgs): Promise<CheckRunData | null> {
    const { owner, repository } = resolveRepositoryArgs(args);

    switch (args.action) {
      case "create": {
        const { sha, name, status, conclusion, output, detailsUrl } = args;

        const { data } = await this.client.rest.checks.create({
          owner,
          repo: repository,
          head_sha: sha,
          name,
          status,
          conclusion,
          output,
          details_url: detailsUrl,
        });

        return data;
      }
      case "update": {
        const { checkRunId, status, conclusion, output, detailsUrl } = args;

        const { data } = await this.client.rest.checks.update({
          owner,
          repo: repository,
          check_run_id: checkRunId,
          status,
          conclusion,
          output,
          details_url: detailsUrl,
        });

        return data;
      }
      case "get": {
        const { ref, name } = args;

        const { data } = await this.client.rest.checks.listForRef({
          owner,
          repo: repository,
          ref,
          check_name: name,
        });

        return data.check_runs[0] ?? null;
      }
    }
  }

  async startCheckRun(args: StartCheckRunArgs): Promise<GitHubCheckRun> {
    const { owner, repository } = resolveRepositoryArgs(args);
    const { sha, name, output, detailsUrl } = args;

    const { id } = await this.statusCheck({
      action: "create",
      owner,
      repository,
      sha,
      name,
      status: "in_progress",
      output,
      detailsUrl,
    });

    return new GitHubCheckRun(this, { owner, repository }, id, name);
  }

  async sendPrMessage(args: SendPrMessageArgs) {
    const { prId, message, key } = args;
    const { owner, repository } = resolveRepositoryArgs(args);

    if (key === undefined) {
      const { data } = await this.client.rest.issues.createComment({
        issue_number: prId,
        owner,
        repo: repository,
        body: message,
      });

      return data;
    }

    const marker = this.getPrMessageMarker(key);

    const existing = await this.findPrMessage({
      prId,
      owner,
      repository,
      marker,
    });

    const dataMarker = (() => {
      if (args.data === undefined) {
        return existing?.body?.match(this.getPrMessageDataPattern(key))?.[0];
      }
      if (args.data === null) {
        return undefined;
      }
      const encoded = Buffer.from(JSON.stringify(args.data)).toString("base64");
      return `<!-- pipeline-pr-message-data:${key}:${encoded} -->`;
    })();

    const body = dataMarker
      ? `${marker}\n${message}\n${dataMarker}`
      : `${marker}\n${message}`;
    if (body.length > MAX_COMMENT_LENGTH) {
      throw new Error(
        `PR message with key "${key}" is ${body.length} characters, above GitHub's ${MAX_COMMENT_LENGTH} character limit`,
      );
    }

    if (existing) {
      return this.editPrMessage({
        commentId: existing.id,
        owner,
        repository,
        message: body,
      });
    }

    const { data } = await this.client.rest.issues.createComment({
      issue_number: prId,
      owner,
      repo: repository,
      body,
    });

    return data;
  }

  async getPrMessage(args: GetPrMessageArgs) {
    const { owner, repository } = resolveRepositoryArgs(args);

    return this.findPrMessage({
      prId: args.prId,
      owner,
      repository,
      marker: this.getPrMessageMarker(args.key),
    });
  }

  async getPrMessageData<T>(args: GetPrMessageDataArgs<T>): Promise<T | null> {
    const comment = await this.getPrMessage(args);
    const encoded = comment?.body?.match(
      this.getPrMessageDataPattern(args.key),
    )?.[1];
    if (encoded === undefined) {
      return null;
    }

    const data: unknown = JSON.parse(
      Buffer.from(encoded, "base64").toString("utf-8"),
    );

    try {
      return args.schema.parse(data);
    } catch (e) {
      throw new Error(
        `PR message data for key "${args.key}" does not match the schema`,
        { cause: e },
      );
    }
  }

  private getPrMessageDataPattern(key: string) {
    return new RegExp(
      `<!-- pipeline-pr-message-data:${RegExp.escape(key)}:([A-Za-z0-9+/=]*) -->`,
    );
  }

  private getPrMessageMarker(key: string) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/.test(key)) {
      throw new Error(
        "key must start with a letter or digit and contain only letters, digits, '_', '.', ':' or '-'",
      );
    }

    return `<!-- pipeline-pr-message:${key} -->`;
  }

  private async findPrMessage({
    prId,
    owner,
    repository,
    marker,
  }: {
    prId: number;
    owner: string;
    repository: string;
    marker: string;
  }) {
    for await (const { data: comments } of this.client.paginate.iterator(
      this.client.rest.issues.listComments,
      { owner, repo: repository, issue_number: prId, per_page: 100 },
    )) {
      const existing = comments.find(
        (comment) =>
          comment.user?.type === "Bot" &&
          comment.body?.startsWith(`${marker}\n`),
      );
      if (existing) {
        return existing;
      }
    }

    return null;
  }

  async editPrMessage(
    args: {
      commentId: number;
      message: string;
    } & RepositoryArgs,
  ) {
    const { commentId, message } = args;
    const { owner, repository } = resolveRepositoryArgs(args);

    const { data } = await this.client.rest.issues.updateComment({
      comment_id: commentId,
      owner,
      repo: repository,
      body: message,
    });

    return data;
  }

  private async createDirectoryTree({
    owner,
    repository,
    sourceDirectory,
    directory,
    baseTreeSha,
  }: {
    owner: string;
    repository: string;
    sourceDirectory: string;
    directory: string;
    baseTreeSha: string;
  }): Promise<string> {
    const pathPrefix = this.getDirectoryPathPrefix(directory);
    const files = await this.collectDirectoryFiles(sourceDirectory);
    const localPaths = new Set(
      files.map(({ relativePath }) => `${pathPrefix}${relativePath}`),
    );

    const { data: existingTree } = await this.client.rest.git.getTree({
      owner,
      repo: repository,
      tree_sha: baseTreeSha,
      recursive: "true",
    });

    const deletionEntries = existingTree.tree.flatMap((entry) => {
      if (
        entry.type !== "blob" ||
        !entry.path?.startsWith(pathPrefix) ||
        localPaths.has(entry.path)
      ) {
        return [];
      }

      return [
        {
          path: entry.path,
          mode: "100644" as const,
          type: "blob" as const,
          sha: null,
        },
      ];
    });

    const blobEntries = await this.createDirectoryBlobEntries({
      files,
      owner,
      repository,
      pathPrefix,
    });

    const { data: tree } = await this.client.rest.git.createTree({
      owner,
      repo: repository,
      base_tree: baseTreeSha,
      tree: [...deletionEntries, ...blobEntries],
    });

    return tree.sha;
  }

  private async createDirectoryBlobEntries({
    owner,
    repository,
    files,
    pathPrefix,
  }: {
    owner: string;
    repository: string;
    files: DirectoryFile[];
    pathPrefix: string;
  }) {
    return Promise.all(
      files.map(async ({ absolutePath, relativePath }) => {
        const content = await readFile(absolutePath);
        const { data: blob } = await this.client.rest.git.createBlob({
          owner,
          repo: repository,
          content: content.toString("base64"),
          encoding: "base64",
        });

        return {
          path: `${pathPrefix}${relativePath}`,
          mode: "100644" as const,
          type: "blob" as const,
          sha: blob.sha,
        };
      }),
    );
  }

  private getDirectoryPathPrefix(directory: string): string {
    const normalizedDirectory = directory.replace(/^\/+|\/+$/g, "");
    return normalizedDirectory ? `${normalizedDirectory}/` : "";
  }

  private async collectDirectoryFiles(
    directory: string,
    baseDirectory = directory,
  ): Promise<DirectoryFile[]> {
    const files: DirectoryFile[] = [];

    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolutePath = path.join(directory, entry.name);

      if (entry.isDirectory()) {
        files.push(
          ...(await this.collectDirectoryFiles(absolutePath, baseDirectory)),
        );
        continue;
      }

      if (entry.isFile()) {
        files.push({
          absolutePath,
          relativePath: path
            .relative(baseDirectory, absolutePath)
            .split(path.sep)
            .join("/"),
        });
      }
    }

    return files;
  }
}
