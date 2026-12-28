import { $ } from "bun";

import { Utils } from "../utils";

export class DockerClient {
  private constructor(private readonly username: string) {}

  /**
   * @note This class must be cleaned up manually by calling `cleanup()`.
   * You can also do this manually by utilizing the [`usage`](https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-2.html#using-declarations-and-explicit-resource-management) keyword.
   *
   * @example
   * ```ts
   * export async function main() {
   *    await using client = await DockerClient.create(username, pat);
   *
   *    client.promoteDockerImage({});
   *
   *    // client will automatically be cleaned up at the end of the scope.
   * }
   * ```
   */
  static async create(username: string, pat: string): Promise<DockerClient> {
    const client = new DockerClient(username);
    await $`echo ${pat} | docker login -u ${username} --password-stdin`;
    return client;
  }

  /**
   * Checks whether `namespace/repository:tag` exists on Docker Hub. Does not need `create()`,
   * but only sees public repositories.
   *
   * Returns `false` only when Docker Hub answers 404; other failures (rate limits, outages) throw.
   */
  static async imageTagExists({
    namespace,
    repository,
    tag,
  }: {
    namespace: string;
    repository: string;
    tag: string;
  }): Promise<boolean> {
    const res = await fetch(
      `https://hub.docker.com/v2/namespaces/${encodeURIComponent(namespace)}/repositories/${encodeURIComponent(repository)}/tags/${encodeURIComponent(tag)}`,
    );
    await res.body?.cancel();

    if (res.status === 404) {
      return false;
    }
    if (!res.ok) {
      throw new Error(
        `Docker Hub lookup of ${namespace}/${repository}:${tag} failed: ${res.status} ${res.statusText}`,
      );
    }
    return true;
  }

  /**
   * Polls Docker Hub until `namespace/repository:tag` exists, retrying through lookup failures.
   * Throws once `attempts` run out. Does not need `create()`, but only sees public repositories.
   */
  static async waitForImageTag({
    namespace,
    repository,
    tag,
    attempts = 30,
    intervalMs = 10_000,
  }: {
    namespace: string;
    repository: string;
    tag: string;
    /**
     * @default 30
     */
    attempts?: number;
    /**
     * @default 10_000
     */
    intervalMs?: number;
  }): Promise<void> {
    const image = `${namespace}/${repository}:${tag}`;
    let lastError: unknown;

    const found = await Utils.waitUntil({
      attempts,
      intervalMs,
      predicate: async (attempt) => {
        try {
          if (await this.imageTagExists({ namespace, repository, tag })) {
            return true;
          }
          console.log(`Waiting for ${image}... (${attempt}/${attempts})`);
        } catch (e) {
          lastError = e;
          console.warn(
            `Failed to look up ${image} (${attempt}/${attempts}):`,
            e,
          );
        }
        return false;
      },
    });

    if (!found) {
      throw new Error(
        `${image} was not found on Docker Hub after ${attempts} attempts`,
        { cause: lastError },
      );
    }
  }

  /**
   * Will lookup the Docker Hub image of `originalTag` & add `newGithubTags` to it.
   */
  async promoteDockerImage({
    originalTag,
    newGithubTags,
    repository,
  }: {
    originalTag: string;
    newGithubTags: string[];
    repository: string;
  }): Promise<void> {
    const fullRepo = `${this.username}/${repository}`;
    const oldImage = `${fullRepo}:${originalTag}`;

    await $`docker pull ${oldImage}`;

    for (const tag of newGithubTags) {
      const newImage = `${fullRepo}:${tag}`;
      console.log(`Promoting to ${newImage}...`);

      await $`docker tag ${oldImage} ${newImage}`;
      await $`docker push ${newImage}`;
    }

    console.log(`Promoted ${originalTag} to: ${newGithubTags.join(", ")}`);
  }

  async buildImage(args: {
    dockerFileLocation: string;
    /**
     * @example ["staging-latest", `staging-${sha}`, `staging-%{timestamp.toString()}`]
     */
    tags: string[];
    dockerRepository: string;
    shouldUpload?: boolean;
    platforms?: string[];
    buildArgs?: Record<string, string | number | boolean>;
    /**
     * BuildKit secrets keyed by id, readable in the Dockerfile via `RUN --mount=type=secret,id=<id>`.
     * Values are handed to `docker buildx build` through environment variables, so they never reach argv or disk.
     */
    secrets?: Record<string, string>;
    /**
     * GitHub Actions cache scope for BuildKit layers. Builds sharing a scope overwrite each other's
     * cache, so give each image and platform its own.
     *
     * @default `${dockerRepository}-${platforms.join("-")}`
     */
    cacheScope?: string;
  }): Promise<void> {
    const {
      dockerFileLocation,
      tags,
      dockerRepository,
      shouldUpload = true,
      platforms = ["linux/amd64"],
      buildArgs = {},
      secrets = {},
      cacheScope = `${dockerRepository}-${platforms.join("-")}`.replace(
        /[^\w.-]+/g,
        "-",
      ),
    } = args;

    if (!tags.length) {
      throw new Error("You must provide atleast one tag.");
    }

    console.log("Building image with following tags:");
    tags.forEach((tag) => console.log(Utils.Colors.cyan(tag)));

    try {
      await $`docker buildx create --use --name ${dockerRepository}-builder \
                --driver docker-container \
                --driver-opt network=host \
                --buildkitd-flags ${"--allow-insecure-entitlement network.host"}`;
    } catch {
      await $`docker buildx use ${dockerRepository}-builder`;
    }

    const buildModeFlag = shouldUpload ? "--push" : "--load";
    const tagFlags = tags.flatMap((tag) => [
      "--tag",
      `${this.username}/${dockerRepository}:${tag}`,
    ]);
    const buildArgFlags = Object.entries(buildArgs).flatMap(([k, v]) => [
      "--build-arg",
      `${k}=${v.toString()}`,
    ]);

    const secretEnv: Record<string, string> = {};
    const secretFlags = Object.entries(secrets).flatMap(([id, value], i) => {
      const envName = `PIPELINE_DOCKER_BUILD_SECRET_${i}`;
      secretEnv[envName] = value;
      return ["--secret", `id=${id},env=${envName}`];
    });

    await $`docker buildx build ${buildModeFlag} \
              --platform ${platforms.join(",")} \
              --file ${dockerFileLocation} \
              --cache-from=type=gha,scope=${cacheScope} \
              --cache-to=type=gha,mode=max,scope=${cacheScope} \
              ${buildArgFlags} \
              ${secretFlags} \
              --network host \
              --allow network.host \
              ${tagFlags} \
              .`.env({ ...process.env, ...secretEnv });

    console.log(
      shouldUpload
        ? `Image build & successfully uploaded to ${this.username}/${dockerRepository}`
        : "Image has been built (upload skipped.)",
    );
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.cleanup();
  }

  async cleanup(): Promise<void> {
    await $`docker logout`;
  }
}
