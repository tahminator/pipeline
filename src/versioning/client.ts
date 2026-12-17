import semver from "semver";

import type { GitHubClient } from "../gh";
import type { GetLatestTagArgs } from "../gh/tag";

import {
  VersionUpdatingStrategy,
  type IVersioningClient,
  type IVersionUpdatingClient,
  type NextVersionOpts,
} from "./types";
import { JavaMavenVersioningClient } from "./updating/java/maven";
import { JavascriptPackageJsonVersioningClient } from "./updating/jsts";
import { NoneVersioningClient } from "./updating/none";
import { RustCargoVersioningClient } from "./updating/rust/cargo";

export class VersioningClient implements IVersioningClient {
  private static readonly INITIAL_VERSION = "1.0.0";

  private readonly delegate: IVersionUpdatingClient;

  constructor(
    private readonly githubClient: GitHubClient,
    strategy: VersionUpdatingStrategy,
  ) {
    this.delegate = this.getDelegate(strategy);
  }

  private getDelegate(strategy: VersionUpdatingStrategy) {
    switch (strategy) {
      case VersionUpdatingStrategy.JSTS:
        return new JavascriptPackageJsonVersioningClient();
      case VersionUpdatingStrategy.JAVA_MAVEN:
        return new JavaMavenVersioningClient();
      case VersionUpdatingStrategy.RUST_CARGO:
        return new RustCargoVersioningClient();
      case VersionUpdatingStrategy.NONE:
        return new NoneVersioningClient();
    }
  }

  private parseOrThrow(label: string, v: string) {
    const s = semver.parse(v);
    if (!s) {
      throw new Error(`${label} is not valid semver`);
    }
    return s;
  }

  async update(version: string): Promise<void> {
    await this.delegate.update(version);
  }

  /**
   * generate next version.
   *
   * If `baseVersion` is not passed in:
   * - if the repository has no tags yet, it will return `opts.initialVersion` (default `1.0.0`)
   * - otherwise, it will bump the latest tag's patch number
   *
   * if `baseVersion` is passed in, it will consult the github client and do the following:
   *
   * - if the github client reports a latest tag with the same `MAJOR` and `MINOR` version as `baseVersion`, it will just bump `PATCH` number
   * - if the github client reports a latest tag with a lower `MAJOR` and `MINOR` version than `baseVersion`, it will match `baseVersion`'s `MAJOR` & `MINOR`. __It will NOT bump `PATCH` number.__
   * - if the github client reports a latest tag with a higher `MAJOR` or `MINOR` version than `baseVersion`, it will throw.
   *
   * `baseVersion` must set patch number to `0`. (e.g. `1.0.0`, `1.5.0`, `2.0.0`, etc.)
   *
   * @note the returned version never includes `opts.prefix`; prepend it yourself when creating the tag.
   */
  async next(
    baseVersion?: string,
    { initialVersion, ...latestTagArgs }: NextVersionOpts = {},
  ): Promise<string> {
    if (baseVersion && initialVersion) {
      throw new Error("Pass either baseVersion or initialVersion, not both.");
    }

    const latestTag = await this.githubClient.getLatestTag(latestTagArgs);

    if (!baseVersion) {
      if (!latestTag) {
        return initialVersion
          ? this.parseOrThrow("initialVersion", initialVersion).toString()
          : VersioningClient.INITIAL_VERSION;
      } else {
        const latestSemver = this.parseOrThrow(
          "latest tag from github",
          latestTag,
        );
        return latestSemver.inc("patch").toString();
      }
    }

    const baseVersionSemver = this.parseOrThrow("baseVersion", baseVersion);
    if (baseVersionSemver.patch !== 0) {
      throw new Error("baseVersion has a non-zero patch number.");
    }

    if (!latestTag) {
      return baseVersionSemver.toString();
    }

    const latestSemver = this.parseOrThrow("latest tag from github", latestTag);

    if (
      latestSemver.major === baseVersionSemver.major &&
      latestSemver.minor === baseVersionSemver.minor
    ) {
      return latestSemver.inc("patch").toString();
    }

    if (semver.gt(latestSemver, baseVersionSemver)) {
      throw new Error(
        `latest tag ${latestTag} is newer than baseVersion ${baseVersion}; raise baseVersion to at least ${latestSemver.major}.${latestSemver.minor}.0.`,
      );
    }

    return baseVersionSemver.toString();
  }

  /**
   * generate next beta version tag using a `sha`.
   *
   * simply finds latest version from github and generates `{version}-beta.g{sha}` to it.
   *
   * for example, `1.3.2-beta.g58cf28bd`
   */
  async nextBeta(sha: string, opts?: GetLatestTagArgs): Promise<string> {
    const latestTag = await this.githubClient.getLatestTag(opts);

    if (!latestTag) {
      console.warn(
        `No latest tag yet. You should upload a tag atleast once before generating a beta tag. Defaulting to 1.0.0-beta.g${sha}`,
      );
      return `1.0.0-beta.g${sha}`;
    }

    const latest = this.parseOrThrow("latest tag from github", latestTag);

    return `${latest.toString()}-beta.g${sha}`;
  }
}
