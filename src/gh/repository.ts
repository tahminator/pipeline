import type { OwnerString, RepoString } from "../types";

/**
 * Pass both `owner` and `repository`, or neither to use `GITHUB_REPOSITORY` from the environment.
 */
export type RepositoryArgs =
  | { owner: OwnerString; repository: RepoString }
  | { owner?: never; repository?: never };

export function resolveRepository(
  override?: readonly [OwnerString, RepoString],
): [OwnerString, RepoString] {
  if (override) {
    return [override[0], override[1]];
  }

  const repositoryEnv = process.env.GITHUB_REPOSITORY;
  if (!repositoryEnv) {
    throw new Error(
      "GITHUB_REPOSITORY not found in environment and no explicit github repository override defined",
    );
  }

  const [owner, repo] = repositoryEnv.split("/");
  if (!owner || !repo) {
    throw new Error(
      `GITHUB_REPOSITORY must look like "owner/repo", received "${repositoryEnv}"`,
    );
  }

  return [owner, repo];
}

export function resolveRepositoryArgs(args: RepositoryArgs) {
  const [owner, repository] = resolveRepository(
    args.owner === undefined ? undefined : [args.owner, args.repository],
  );
  return { owner, repository };
}
