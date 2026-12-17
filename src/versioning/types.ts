import type { GetLatestTagArgs } from "../gh/tag";

export type NextVersionOpts = GetLatestTagArgs & {
  /**
   * Version returned when no matching tag exists yet and no `baseVersion` is passed. Defaults to `1.0.0`.
   */
  initialVersion?: string;
};

export enum VersionUpdatingStrategy {
  JSTS = 0,
  JAVA_MAVEN = 1,
  RUST_CARGO = 2,
  NONE = 3,
}

export interface IVersionUpdatingClient {
  update(version: string): Promise<void>;
}

export interface IVersioningClient extends IVersionUpdatingClient {
  /**
   * generate next version tag.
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
   */
  next(baseVersion?: string, opts?: NextVersionOpts): Promise<string>;

  /**
   * generate next beta version tag.
   *
   * simply finds latest version from github and generates `{version}-beta.g{sha}` to it.
   *
   * @note you may pass in the first 8 characters of `sha` if you choose.
   *
   * for example, `1.3.2-beta.g58cf28bd`
   */
  nextBeta(sha: string, opts?: GetLatestTagArgs): Promise<string>;
}

export interface IJavascriptPackageJsonVersionUpdatingClient extends IVersionUpdatingClient {}
export interface IJavaMavenVersionUpdatingClient extends IVersionUpdatingClient {}
export interface IRustCargoVersionUpdatingClient extends IVersionUpdatingClient {}
