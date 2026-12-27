import { $ } from "bun";

import { Utils } from "../utils";

export type GitFileStatus = "A" | "C" | "D" | "M" | "R" | "T" | "U" | "X";

export type GitChangedFile = {
  status: GitFileStatus;
  path: string;
  /**
   * previous path of a renamed or copied file
   */
  oldPath?: string;
};

export type GitAuthor = {
  name: string;
  email: string;
};

export type CommitOpts = {
  message: string;
  /**
   * Paths to stage and commit. Other staged changes are left out of the commit.
   */
  paths: string[];
  /**
   * Author and committer of the commit. Defaults to the repository's git config.
   */
  author?: GitAuthor;
};

export type PushOpts = {
  /**
   * Remote branch to push `HEAD` to. Created if it does not exist.
   */
  branch: string;
  /**
   * @default "origin"
   */
  remote?: string;
};

export type ChangedFilesOpts = {
  /**
   * Commit sha to diff against. Empty, missing, or all-zero (GitHub's "no previous commit")
   * values mean there is no base, and the diff returns `null`.
   */
  base: string | null | undefined;
  /**
   * @default "HEAD"
   */
  head?: string;
  /**
   * Diff from the merge base of `base` and `head`, like a PR diff. Needs enough history to find it.
   */
  mergeBase?: boolean;
};

export class GitClient {
  private constructor(private readonly cwd: string) {}

  /**
   * @param cwd any directory inside the repository. Defaults to the current directory.
   */
  static create({ cwd = process.cwd() }: { cwd?: string } = {}): GitClient {
    return new this(cwd);
  }

  /**
   * Makes sure commit `sha` exists locally, fetching it from `origin` (depth 1) when missing,
   * e.g. in a shallow CI checkout. Returns whether the commit is available afterwards.
   */
  async ensureCommit(sha: string): Promise<boolean> {
    if (await this.hasCommit(sha)) {
      return true;
    }

    await $`git -C ${this.cwd} fetch --depth=1 origin ${sha}`.quiet().nothrow();
    return this.hasCommit(sha);
  }

  /**
   * Paths changed between `base` and `head`, or `null` when there is no base. A renamed file
   * lists both its old and new path. Throws if `base` cannot be fetched.
   */
  async changedFiles(opts: ChangedFilesOpts): Promise<string[] | null> {
    const output = await this.diff(["--name-only", "--no-renames"], opts);
    return output?.split("\0").filter(Boolean) ?? null;
  }

  /**
   * Same as `changedFiles`, with each file's status. Renames and copies carry `oldPath`.
   */
  async changedFilesWithStatus(
    opts: ChangedFilesOpts,
  ): Promise<GitChangedFile[] | null> {
    const output = await this.diff(["--name-status"], opts);
    if (output === null) {
      return null;
    }

    const fields = output.split("\0");
    const files: GitChangedFile[] = [];

    for (let i = 0; fields[i];) {
      const status = Utils.required(fields[i++]).charAt(0) as GitFileStatus;
      const path = Utils.required(fields[i++]);
      if (status === "R" || status === "C") {
        files.push({
          status,
          path: Utils.required(fields[i++]),
          oldPath: path,
        });
      } else {
        files.push({ status, path });
      }
    }

    return files;
  }

  /**
   * Stages `paths` and commits them, returning the new commit sha, or `null` when `paths` have
   * no changes to commit.
   */
  async commit({ message, paths, author }: CommitOpts): Promise<string | null> {
    await $`git -C ${this.cwd} add -A -- ${paths}`.quiet();

    const { exitCode } =
      await $`git -C ${this.cwd} diff --cached --quiet -- ${paths}`
        .quiet()
        .nothrow();
    if (exitCode === 0) {
      return null;
    }

    const identity = author
      ? ["-c", `user.name=${author.name}`, "-c", `user.email=${author.email}`]
      : [];
    await $`git -C ${this.cwd} ${identity} commit -q -m ${message} -- ${paths}`.quiet();
    return (await $`git -C ${this.cwd} rev-parse HEAD`.quiet().text()).trim();
  }

  /**
   * Pushes `HEAD` to `branch` on `remote`. Rejected if the push would not fast-forward.
   */
  async push({ branch, remote = "origin" }: PushOpts): Promise<void> {
    await $`git -C ${this.cwd} push -q ${remote} ${`HEAD:refs/heads/${branch}`}`.quiet();
  }

  private async diff(
    format: string[],
    { base, head = "HEAD", mergeBase = false }: ChangedFilesOpts,
  ): Promise<string | null> {
    if (!base || /^0+$/.test(base)) {
      return null;
    }

    if (!(await this.ensureCommit(base))) {
      throw new Error(`Commit ${base} is not available locally or on origin`);
    }

    const range = mergeBase ? ["--merge-base", base, head] : [base, head];
    return $`git -C ${this.cwd} diff ${format} -z ${range}`.quiet().text();
  }

  private async hasCommit(sha: string): Promise<boolean> {
    const { exitCode } =
      await $`git -C ${this.cwd} cat-file -e ${`${sha}^{commit}`}`
        .quiet()
        .nothrow();
    return exitCode === 0;
  }
}
