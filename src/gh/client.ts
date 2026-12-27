import { createAppAuth } from "@octokit/auth-app";
import { Octokit } from "@octokit/rest";

import { Utils } from "../utils";
import { GitHubArtifactManager } from "./artifact";
import { GitHubOutputManager } from "./output";
import {
  GitHubPRManager,
  type CheckRunData,
  type GetPrMessageDataArgs,
  type StatusCheckArgs,
  type StatusCheckCreateArgs,
  type StatusCheckGetArgs,
  type StatusCheckUpdateArgs,
} from "./pr";
import { GitHubTagManager } from "./tag";
import { GitHubTeamManager } from "./team";

export class GitHubClient {
  private readonly tagManager: GitHubTagManager;
  private readonly artifactManager: GitHubArtifactManager;
  private readonly outputManager: GitHubOutputManager;
  private readonly prManager: GitHubPRManager;
  private readonly teamManager: GitHubTeamManager;

  private constructor(
    private readonly client: Octokit,
    private readonly isExplicitToken: boolean,
  ) {
    this.tagManager = new GitHubTagManager(this.client, this.isExplicitToken);
    this.artifactManager = new GitHubArtifactManager();
    this.outputManager = new GitHubOutputManager();
    this.prManager = new GitHubPRManager(this.client);
    this.teamManager = new GitHubTeamManager(this.client);
  }

  /**
   * @note `appId` can be `Client ID` or `App ID`. Hover over `appId` for more details.
   */
  static async createWithGithubAppToken({
    appId,
    privateKey,
    installationId,
  }: {
    /**
     * get it from https://github.com/settings/apps/<appName> -> `Client ID` or `App ID`
     */
    appId: string;
    privateKey: string;
    /**
     * get it from github.com/settings/installations/<installationId>
     */
    installationId: string;
  }) {
    return new this(
      new Octokit({
        authStrategy: createAppAuth,
        auth: {
          appId,
          privateKey,
          installationId,
        },
      }),
      true,
    );
  }

  /**
   * Same as `createWithGithubAppToken`, reading the credentials from `_GITHUB_APP_APP_ID`,
   * `_GITHUB_APP_INSTALLATION_ID` and `_GITHUB_APP_PEM_CONTENT`.
   */
  static async createWithGithubAppTokenFromEnv() {
    const {
      _GITHUB_APP_APP_ID: appId,
      _GITHUB_APP_INSTALLATION_ID: installationId,
      _GITHUB_APP_PEM_CONTENT: privateKey,
    } = Utils.requiredEnv([
      "_GITHUB_APP_APP_ID",
      "_GITHUB_APP_INSTALLATION_ID",
      "_GITHUB_APP_PEM_CONTENT",
    ]);

    return this.createWithGithubAppToken({ appId, installationId, privateKey });
  }

  /**
   * __It is highly recommended that you use `createWithGithubAppToken`, unless you need the "dumb"
   * features of this client such as, for example, outputting data to `$GITHUB_ENV`__
   *
   * This is because the default CI token is not eligible for any automation whatsoever. That includes triggering
   * CI based off pushes, merges, or anything else of the like.
   */
  static async createWithDefaultCiToken() {
    const token = process.env.GH_TOKEN;
    if (!token) {
      throw new Error("GH_TOKEN cannot be found in environment");
    }

    return new this(
      new Octokit({
        auth: token,
      }),
      false,
    );
  }

  /**
   * @deprecated use `createWithGithubAppToken`
   */
  static async createWithPatCiToken(pat: string) {
    return new this(
      new Octokit({
        auth: pat,
      }),
      true,
    );
  }

  /**
   * Utilizes the GitHub API to create a new tag version in the given repository.
   *
   * By default, commits the local working-tree changes (after `onPreTagCreate`) on top of the
   * default branch head and tags that commit. Pass `sha` to tag an existing commit instead.
   *
   * @note You **must** pass in a GitHub token because the regular Github bot token
   * cannot trigger actions (due to fear of recursion). You must either provide a GitHub App token or
   * a GitHub PAT.
   *
   * @note you should use `VersioningClient` to generate `nextTag`
   */
  createTag(...args: Parameters<GitHubTagManager["createTag"]>) {
    return this.tagManager.createTag(...args);
  }

  /**
   * Returns the latest stable semver tag in the repository, following every page of tags.
   *
   * With `prefix` (e.g. `"cal/"`), only tags starting with it are considered and the prefix is
   * stripped from the result, so `cal/1.2.3` is returned as `1.2.3`.
   */
  getLatestTag(...args: Parameters<GitHubTagManager["getLatestTag"]>) {
    return this.tagManager.getLatestTag(...args);
  }

  /**
   * Write an output back to Github Actions in order to re-use / pass
   * data between steps, jobs, etc.
   *
   * @see documentation for passing outputs between jobs [here](https://docs.github.com/en/actions/how-tos/write-workflows/choose-what-workflows-do/pass-job-outputs)
   */
  outputToGithubOutput(
    ...args: Parameters<GitHubOutputManager["outputToGithubOutput"]>
  ) {
    return this.outputManager.outputToGithubOutput(...args);
  }

  /**
   *
   * update k8s manifest repo with new tag version.
   *
   * @note `kustomizationFile` must look like this:
   *
   * ```yaml
   * apiVersion: kustomize.config.k8s.io/v1beta1
   * kind: Kustomization
   * resources:
   *   - deployment.yaml
   *   - secrets.yaml
   *   - service.yaml
   *   - monitor.yaml
   * commonLabels:
   *   app: instalock-web
   *   environment: production
   * # This part specifically
   * images:
   *   - name: tahminator/instalock-web
   *     newTag: a70ee0e
   * ```
   */
  updateK8sTagWithPR(
    ...args: Parameters<GitHubPRManager["updateK8sTagWithPR"]>
  ) {
    return this.prManager.updateK8sTagWithPR(...args);
  }

  /**
   * Reads the `newTag` of `imageName` from a kustomization file in the manifest repo, the read
   * counterpart of `updateK8sTagWithPR`. Throws if the image is not listed.
   */
  getK8sTag(...args: Parameters<GitHubPRManager["getK8sTag"]>) {
    return this.prManager.getK8sTag(...args);
  }

  getPr(...args: Parameters<GitHubPRManager["getPr"]>) {
    return this.prManager.getPr(...args);
  }

  /**
   * Opens a PR from `head` into `base`, which defaults to the repository's default branch.
   *
   * `owner` and `repository` default to `GITHUB_REPOSITORY`.
   */
  createPr(...args: Parameters<GitHubPRManager["createPr"]>) {
    return this.prManager.createPr(...args);
  }

  /** Omitted fields are left unchanged. */
  editPr(...args: Parameters<GitHubPRManager["editPr"]>) {
    return this.prManager.editPr(...args);
  }

  /**
   * Posts a comment on a PR and returns it.
   *
   * Pass `key` to upsert instead: the first call creates the comment, and later calls with the
   * same `key` on the same PR edit it in place. Useful for CI reports that re-run on every push.
   * The key is stored as a hidden HTML marker at the top of the comment, and only comments posted
   * by a bot account are matched.
   *
   * With `key`, `data` stores JSON state in a hidden marker at the end of the comment; read it back
   * with `getPrMessageData`. Omitting `data` keeps the stored state, `null` removes it.
   *
   * `owner` and `repository` default to `GITHUB_REPOSITORY`.
   */
  sendPrMessage(...args: Parameters<GitHubPRManager["sendPrMessage"]>) {
    return this.prManager.sendPrMessage(...args);
  }

  /**
   * Returns the comment previously posted by `sendPrMessage` with the same `key` on this PR, or
   * `null` if there is none. The returned `body` still contains the hidden key and data markers.
   */
  getPrMessage(...args: Parameters<GitHubPRManager["getPrMessage"]>) {
    return this.prManager.getPrMessage(...args);
  }

  /**
   * Returns the `data` stored by `sendPrMessage` under `key` on this PR, validated with `schema`
   * (e.g. a zod schema), or `null` if there is no such comment or it holds no data.
   * Throws if the stored data does not match `schema`.
   */
  getPrMessageData<T>(args: GetPrMessageDataArgs<T>) {
    return this.prManager.getPrMessageData(args);
  }

  /**
   * Replaces the body of an existing PR comment, e.g. one returned by `sendPrMessage`.
   *
   * @note GitHub Apps can only edit comments they created unless they have `Issues: write`
   * or `Pull requests: write` on the repository.
   */
  editPrMessage(...args: Parameters<GitHubPRManager["editPrMessage"]>) {
    return this.prManager.editPrMessage(...args);
  }

  /**
   * Uploads files as an artifact of the current workflow run and returns its download URL.
   *
   * @note requires the Actions runtime token, which the `setup` action exposes.
   */
  uploadArtifact(...args: Parameters<GitHubArtifactManager["uploadArtifact"]>) {
    return this.artifactManager.uploadArtifact(...args);
  }

  /**
   * @note if the PR doesn't exist yet, just use `updateK8sTagWithPR` instead, since it
   * creates the PR with the necessary changes and merges it for you in one call.
   */
  mergePr(...args: Parameters<GitHubPRManager["mergePr"]>) {
    return this.prManager.mergePr(...args);
  }

  /**
   * Create, update, or get a check run (the "status checks" shown on a PR/commit), dispatched
   * by `args.action`. `get` returns `null` when no check run with that name exists.
   *
   * `owner` and `repository` default to `GITHUB_REPOSITORY`.
   */
  statusCheck(args: StatusCheckCreateArgs): Promise<CheckRunData>;
  statusCheck(args: StatusCheckUpdateArgs): Promise<CheckRunData>;
  statusCheck(args: StatusCheckGetArgs): Promise<CheckRunData | null>;
  statusCheck(args: StatusCheckArgs): Promise<CheckRunData | null>;
  statusCheck(args: StatusCheckArgs) {
    return this.prManager.statusCheck(args);
  }

  /**
   * Creates an `in_progress` check run and returns a handle to `update` and `complete` it.
   * `complete` never throws, so it can run in a `finally` block.
   *
   * `owner` and `repository` default to `GITHUB_REPOSITORY`.
   */
  startCheckRun(...args: Parameters<GitHubPRManager["startCheckRun"]>) {
    return this.prManager.startCheckRun(...args);
  }

  /**
   * Uploads a local directory into a repository path using the authenticated GitHub API.
   * Existing files under `directory` that are not present locally are deleted.
   *
   * **PLEASE DO NOT USE THIS FUNCTION UNLESS YOU KNOW WHAT YOU ARE DOING.**
   */
  DANGEROUS__uploadDirectoryContents(
    ...args: Parameters<GitHubPRManager["uploadDirectoryContents"]>
  ) {
    return this.prManager.uploadDirectoryContents(...args);
  }

  /**
   * Confirms whether the given user is an active member of a team within an org.
   *
   * @note this only returns `true` for `active` memberships. A user with a `pending`
   * invite (has not accepted yet) will return `false`.
   */
  isTeamMember(...args: Parameters<GitHubTeamManager["isTeamMember"]>) {
    return this.teamManager.isTeamMember(...args);
  }
}
