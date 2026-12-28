<h1>
  <a href="https://www.npmjs.com/package/@tahminator/pipeline">
    <code>@tahminator/pipeline</code>
  </a>
</h1>

A collection of APIs built around Bun Shell that can be re-used in various CICD pipelines.

## Examples

- [`tahminator/instalock-web/.github/workflows`](https://github.com/tahminator/instalock-web/blob/main/.github), a monorepo with over 30k tracked users & 650 active in production.
- [`tahminator/sapling/.github/workflows`](https://github.com/tahminator/sapling/blob/main/.github), an Express library that makes backend development easier & less painful (used in `instalock-web`)
- [`tahminator/pipeline/src/internal`](https://github.com/tahminator/pipeline/blob/main/src/internal), which is used to help build, package & test this library

## Setup

To install dependencies:

```bash
bun install
```

To run:

```bash
# note not all dependencies may run directly in a local environment
bun run src/index.ts
```

> [!WARNING]
> This repository is iterating quickly & as such may have rough edges. I will always be happy to respond to & fix any issues anyone may have :)

The setup action's `INSTALL_BREW`, `INSTALL_PROTOC`, `INSTALL_MIGRATE`, and
`INSTALL_PROTO_DEPENDENCIES` options use Homebrew preinstalled at
`/home/linuxbrew/.linuxbrew` on GitHub-hosted Ubuntu runners. Setup adds it to
the job's `PATH` and disables automatic updates, using the runner image's
Homebrew version rather than fetching the latest release. Runners without
Homebrew at that location are not supported by these options.

## CI script checks

Enable `LINT_CI` to typecheck, lint, and check formatting without a `test` script:

```yaml
- uses: tahminator/pipeline/actions/setup@<published-commit-sha>
  with:
    GITHUB_SCRIPTS_DIR: ./.github/scripts
    LINT_CI: true
```

The setup action installs the CI package's dependencies with
`bun install --frozen-lockfile`, then runs these internal Bun scripts from
`GITHUB_SCRIPTS_DIR`:

1. `src/internal/tsc.ts`: runs the package's TypeScript compiler with
   `--noEmit`, using TypeScript's normal config discovery.
2. `src/internal/lintfmt.ts`: runs the package's Oxlint, then `oxfmt --check`.
   Both run even if Oxlint reports errors.

The scripts do not require specific config filenames or pass config paths.
Each tool handles its own supported formats, discovery, defaults, and config errors.
For example, Oxlint supports
[JSON, JSONC, and TypeScript configs](https://oxc.rs/docs/guide/usage/linter/config.html),
and TypeScript searches for `tsconfig.json` in the current directory and its ancestors.

All three tools resolve from the CI scripts package, not from the action's dependencies.
Add them as devDependencies in that package and commit the updated `package.json`
and `bun.lock`:

```sh
bun add --cwd .github/scripts -d typescript oxlint oxfmt
```

An optional Oxlint configuration could look like this:

```ts
// .github/scripts/oxlint.config.ts
export default {
  ignorePatterns: ["node_modules/**"],
  rules: {
    "no-debugger": "error",
    "no-unused-vars": "error",
  },
};
```

Oxfmt uses its native configuration discovery, or its defaults when no formatter
config exists. To create a formatter config, run `bun run oxfmt --init` from the CI
scripts package directory.

Missing tools or launchers produce actionable errors. Config, type, lint, or
formatting errors fail the step; a failed typecheck stops before linting
and formatting. No tools are downloaded by these scripts, no files are emitted or
autofixed, and no tests run. `LINT_CI` remains disabled by default.

Lint and formatting failures print the relevant local fix command. Run these from
your CI scripts package directory, then review the changes:

```sh
bun run oxlint --fix
bun run oxfmt --write
```

Oxlint can only autofix supported rules; other lint issues and TypeScript errors
require manual fixes.

Previously, `LINT_CI` invoked the consumer's `test` script. It now runs only these
internal scripts; a `test` script is neither required nor invoked.

## Slash commands action

Use [`actions/commands`](./actions/commands/README.md) to run your repository's workflows from PR comments such as `/merge` or `/ai`.

Before using it:

- Add the GitHub App ID and private key as repository secrets.
- If you use `DYNAMIC_COMMANDS_BUN_SCRIPT`, put the loader inside your scripts package so it can resolve its dependencies.
- Replace `<published-commit-sha>` with the reviewed pipeline commit you want to use.

Choose one command source: a hardcoded list or a Bun script.

|              | Hardcoded                              | Dynamic                                          |
| ------------ | -------------------------------------- | ------------------------------------------------ |
| Input        | `COMMANDS`                             | `DYNAMIC_COMMANDS_BUN_SCRIPT`                    |
| Command list | Written directly in the workflow.      | Printed to stdout by a Bun script.               |
| Source       | Default-branch workflow configuration. | Script from the authorized PR head.              |
| Best for     | A fixed list of commands.              | Computing the list from repository code or data. |

Both use the same permission checks and dispatch to repository-owned command workflows. Set `ALLOWED_TEAMS` to also require membership in one of the listed organization teams; see [access control](./actions/commands/README.md#access-control).

### Examples

Create these two files to add a `/hello` command that replies to the PR.

**`.github/workflows/slash.yml`**

```yaml
name: Slash Command Dispatch

on:
  issue_comment:
    types: [created]

permissions:
  contents: read

jobs:
  dispatch:
    if: >-
      github.event.issue.pull_request &&
      startsWith(github.event.comment.body, '/')
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          # please set these to keep this workflow secure
          ref: ${{ github.event.repository.default_branch }}
          persist-credentials: false

      - uses: tahminator/pipeline/actions/setup@<published-commit-sha>
        with:
          LINT_CI: false

      - uses: tahminator/pipeline/actions/commands@<published-commit-sha>
        with:
          APP_ID: ${{ secrets._GITHUB_APP_APP_ID }}
          PRIVATE_KEY: ${{ secrets._GITHUB_APP_PEM_CONTENT }}
          COMMANDS: |
            hello
            merge
```

**`.github/workflows/hello-command.yml`**

```yaml
name: Hello command

on:
  workflow_dispatch:
    inputs:
      repository:
        description: Repository where the command was posted
        required: true
        type: string
      comment-id:
        description: ID of the slash-command comment
        required: true
        type: string
      prId:
        description: Pull request number
        required: true
        type: string
      author:
        description: Username that posted the command
        required: true
        type: string

permissions:
  pull-requests: write

jobs:
  hello:
    runs-on: ubuntu-latest
    steps:
      - name: Reply to the PR
        uses: actions/github-script@ed597411d8f924073f98dfc5c65a23a2325f34cd # v8
        with:
          script: |
            const { prId, author } = context.payload.inputs;
            await github.rest.issues.createComment({
              ...context.repo,
              issue_number: Number(prId),
              body: `Hello @${author}! This command ran from \`${context.ref}\`.`,
            });
```

Once both files are on the default branch, a user with write access can comment `/hello` on an open, same-repository PR. The dispatcher runs `hello-command.yml` from the PR branch, and the handler replies with that branch's name. Replace the reply step with your command's work.

### Commands from a Bun script

Keep the same trigger, trusted checkout, and setup steps. Replace the final action step with:

```yaml
- uses: tahminator/pipeline/actions/commands@<published-commit-sha>
  with:
    APP_ID: ${{ secrets._GITHUB_APP_APP_ID }}
    PRIVATE_KEY: ${{ secrets._GITHUB_APP_PEM_CONTENT }}
    DYNAMIC_COMMANDS_BUN_SCRIPT: .github/scripts/src/load-slash-commands/index.ts
```

Create that file and print the available command names:

```ts
const commands = ["merge", "ai", "copy"];
console.log(commands.join("\n"));
```

Print only command names to stdout, separated by newlines or commas. Use `console.error` for logs. Empty or invalid output, or a nonzero exit, fails the action.

The action checks write access and rejects forks before loading this script from the PR head. Run `setup` first to provide Bun and dependencies; this action installs nothing.

> [!IMPORTANT]
> Do not check out the PR head and install its dependencies before calling this action. The gate cannot protect earlier workflow steps. Keep pre-authorization setup on trusted code, as in the example.

See the [action documentation](./actions/commands/README.md) for GitHub App permissions and the full dispatch contract.

## Available Clients

```ts
import {
  DockerClient,
  FluxClient,
  EnvClient,
  GitClient,
  GitHubClient,
  MigrateClient,
  NPMClient,
  ProtobufCompilerBackend,
  ProtobufCompilerClient,
  ProtobufSourceLanguage,
  ProtobufTargetLanguage,
  PulumiClient,
  SonarScannerClient,
  Utils,
  VersioningClient,
  LocalPostgresClient,
  LocalRedisClient,
  NotionClient,
} from "@tahminator/pipeline";
```

Jump to client documentation

<!-- toc -->

- [`GitHubClient`](#githubclient)
- [`DockerClient`](#dockerclient)
- [`FluxClient`](#fluxclient)
- [`ProtobufCompilerClient`](#protobufcompilerclient)
  - [Setup action versions](#setup-action-versions)
- [`NPMClient`](#npmclient)
- [`SonarScannerClient`](#sonarscannerclient)
- [`Utils`](#utils)
- [`EnvClient`](#envclient)
- [`PulumiClient`](#pulumiclient)
- [`VersioningClient`](#versioningclient)
- [`GitClient`](#gitclient)
- [`LocalPostgresClient`](#localpostgresclient)
- [`MigrateClient`](#migrateclient)
- [`LocalRedisClient`](#localredisclient)
- [`NotionClient`](#notionclient)

<!-- tocstop -->

<!-- if toc does not update automatically, `markdown-toc -i README.md` -->

> [!NOTE]
> While there is documentation below, each API should be relatively well commented and be more up to date than what is seen below.

### `GitHubClient`

Interface with GitHub / GitHub Actions API

This client has two auth strategies: `createWithGithubAppToken()` and `createWithDefaultCiToken()`

**NOTE: If you want to automate pull requests, tags, or anything else that may trigger GitHub Actions, you must use `createWithGithubAppToken()`; there is no exception**

It is strongly recommended that you basically always use `createWithGithubAppToken()`

```ts
const client = await GitHubClient.createWithGithubAppToken({
  appId: process.env.GH_APP_ID!,
  privateKey: await Utils.decodeBase64EncodedString(
    process.env.GH_PRIVATE_KEY_B64!,
  ),
  installationId: process.env.GH_INSTALLATION_ID!,
});

// same as above, reading _GITHUB_APP_APP_ID, _GITHUB_APP_INSTALLATION_ID and _GITHUB_APP_PEM_CONTENT
const envClient = await GitHubClient.createWithGithubAppTokenFromEnv();

// output to env.GITHUB_OUTPUT to re-use outputs across steps, jobs, outputs, etc.
// Hover over type in IDE to see more details
await client.outputToGithubOutput({
  ctx: {
    imageTag: "1.2.3",
    deploy: { env: "production", healthy: true },
  },
});

// updates kubernetes manifest repo. Hover over type of function and each key in argument in IDE to see more details
await client.updateK8sTagWithPR({
  newTag: "1.2.3",
  imageName: "tahminator/my-service",
  kustomizationFilePath: "apps/prod/kustomization.yaml",
  environment: "production",
  originRepo: ["tahminator", "pipeline"],
  manifestRepo: ["tahminator", "infra"],
  // optional: max PR merge attempts (2s apart) before throwing; defaults to 10
  mergeAttempts: 10,
});

// reads the current tag of an image from the manifest repo; throws if the image is not listed
const currentTag = await client.getK8sTag({
  imageName: "tahminator/my-service",
  kustomizationFilePath: "apps/prod/kustomization.yaml",
  manifestRepo: ["tahminator", "infra"],
  ref: "main", // optional; defaults to the default branch
});

// posts a new comment and returns it; keep `id` to edit it later
const comment = await client.sendPrMessage({
  owner: "tahminator",
  repository: "pipeline",
  prId: 123,
  message: "Deploying...",
});

// replaces the body of an existing PR comment
await client.editPrMessage({
  owner: "tahminator",
  repository: "pipeline",
  commentId: comment.id,
  message: "Deployed and healthy.",
});

// with `key`, the first run creates the comment and later runs on the same PR update it in place
// instead of posting a new one each time
await client.sendPrMessage({
  owner: "tahminator",
  repository: "pipeline",
  prId: 123,
  key: "deploy-status",
  message: "Deployed and healthy.",
});

// returns the comment previously sent with `key` on this PR, or null if there is none
const existing = await client.getPrMessage({
  owner: "tahminator",
  repository: "pipeline",
  prId: 123,
  key: "deploy-status",
});

// `owner` and `repository` can be omitted on PR comment and check run methods; they default to GITHUB_REPOSITORY.
// with `key`, `data` stores JSON state in a hidden marker inside the comment.
// later sends without `data` keep the stored state; `data: null` removes it
await client.sendPrMessage({
  prId: 123,
  key: "try-state",
  message: "Deployed to staging.",
  data: { previousTag: "a70ee0e" },
});

// reads `data` back, validated with any schema exposing `parse` (e.g. zod); null if nothing is stored
const state = await client.getPrMessageData({
  prId: 123,
  key: "try-state",
  schema: z.object({ previousTag: z.string() }),
});

// check runs: `complete` never throws, so it is safe in `finally`
const run = await client.startCheckRun({ sha: headSha, name: "deploy" });
try {
  await run.update({ output: { title: "Deploying", summary: "..." } });
  // ...
  await run.complete({ conclusion: "success" });
} catch (e) {
  await run.complete({ conclusion: "failure" });
  throw e;
}

// lower-level: `create`/`update` return the check run, `get` returns it or null
const check = await client.statusCheck({
  action: "get",
  ref: headSha,
  name: "deploy",
});

// uploads files as an artifact of the current workflow run; returns { id, url }
// requires the Actions runtime token, which the setup action exposes
await client.uploadArtifact({
  name: "report",
  files: ["/tmp/report/report.md"],
  rootDirectory: "/tmp/report",
});

// use VersioningClient to compute your next semver tag.
// look for `VersioningClient` section for how to configure / use
const versioning = new VersioningClient(client, VersionUpdatingStrategy.JSTS);

const nextTag =
  // requires gh app
  await client.createTag({
    nextTag: await versioning.next("1.5.0", {
      repositoryOverride: ["tahminator", "my-service"],
    }),
    repositoryOverride: ["tahminator", "my-service"],
    onPreTagCreate: async (tag) => {
      // update versions across your repo before tagging (strategy dependent)
      await versioning.update(tag);
      // you can write you own logic here if you would like
    },
  });

// tag an existing commit, e.g. per app in a monorepo with `cal/1.2.3` style tags
const version = await versioning.next(undefined, {
  prefix: "cal/",
  initialVersion: "2.0.0",
});
await client.createTag({
  nextTag: `cal/${version}`,
  sha: process.env.GITHUB_SHA!,
});
```

Read or edit the PR itself. Omitted fields are left unchanged.

```ts
// base defaults to the repository's default branch
const { number } = await client.createPr({
  head: "update-config",
  title: "Update config",
});

const pr = await client.getPr({ prId: 123 });

await client.editPr({
  prId: 123,
  body: `${pr.body}\n\nDeployed to staging`,
});
```

```ts
// client cannot do most automations without getting skipped by CICD, but it can do many read operations and all CI operations just fine
// uses GH_TOKEN from env
const client = await GitHubClient.createWithDefaultCiToken();

await client.outputToGithubOutput({
  ctx: { imageTag: "1.2.3" },
});
```

### `FluxClient`

Work with a repository of [Flux](https://fluxcd.io) manifests. Currently renders every Flux `Kustomization` the way kustomize-controller does and diffs the output between two commits, so a PR shows what would actually change in the cluster.

Requires `git`, `diff` and `kustomize` on `PATH` (`INSTALL_KUSTOMIZE: true` in the setup action).

```ts
const gh = await GitHubClient.createWithGithubAppToken({ ... });

const flux = new FluxClient(gh, {
  // optional; globs scanned for Flux Kustomizations. by default, it will check all yaml files
  include: ["clusters/**/*.yaml"],
  // optional; which sourceRefs are this repository. default: every GitRepository
  isLocalSource: (ref) => ref.kind === "GitRepository" && ref.name === "flux-system",
});

// renders every Flux Kustomization at baseRef and in the working tree, then posts the
// changed ones as a new PR comment. If comment would exceed GitHub's comment size limit, the full
// comment is uploaded as a workflow run artifact and the PR comment links to it instead.
await flux.diff({
  baseRef: process.env.BASE_SHA!,
  owner: "tahminator",
  repository: "infra",
  prId: 123,
  title: "Rendered manifest diff", // optional
  description: "Secrets are shown SOPS-encrypted.", // optional
});
```

Each Kustomization is rendered as `kustomize build` of `spec.path` with `targetNamespace`, `namePrefix`, `nameSuffix`, `components`, `images`, `patches` and `commonMetadata` applied on top, followed by `postBuild.substitute`. Paths without a `kustomization.yaml` get one generated, as Flux does. Values from `postBuild.substituteFrom` live in the cluster, so those variables are left as-is and listed in the diff's notes. A build failure is shown in the comment instead of being skipped. `HelmRelease` objects are diffed as manifests; charts are not templated.

The diff is split per Kubernetes object (matched by API group, kind, namespace and name), and each object is labelled with the file that defines it, taken from kustomize's `originAnnotations`. Generated ConfigMaps and Secrets point at the `kustomization.yaml` whose generator creates them, and are matched without their content-hash suffix, so editing a generator's data shows as a line diff of the same object rather than a removal and an addition. Files that only patch an object are not recorded, so a change made by a patch is attributed to the object's original file. Any other renamed object shows as one removal and one addition.

### `DockerClient`

Interface with Docker to build & deploy images

`buildImage` runs BuildKit on the runner's network with `--network host`, so every `RUN` instruction can reach whatever the runner can, including hosts on the Headscale or Tailscale VPN connected by the setup action. Dockerfiles don't need `RUN --network=host`.

Layers are cached in the GitHub Actions cache (`mode=max`, so intermediate stages are cached too). Builds sharing a cache scope overwrite each other's cache, so the scope defaults to the repository and platforms, e.g. `my-service-linux-arm64`. Set `cacheScope` to share or separate caches differently.

```ts
// https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-2.html#using-declarations-and-explicit-resource-management
await using client = await DockerClient.create(
  process.env.DOCKER_USERNAME!,
  process.env.DOCKER_PAT!,
);

// `buildImage` will build AND deploy
await client.buildImage({
  dockerFileLocation: "./Dockerfile",
  dockerRepository: "my-service",
  tags: ["latest", "sha-abc123"], // define as many as you would like
  platforms: ["linux/amd64", "linux/arm64"], // build for multiple platforms
  buildArgs: { NODE_ENV: "production" }, // pass in build args
  // read in the Dockerfile with `RUN --mount=type=secret,id=NPM_TOKEN`
  secrets: { NPM_TOKEN: process.env.NPM_TOKEN! },
});

await client.buildImage({
  dockerFileLocation: "./Dockerfile",
  dockerRepository: "my-service",
  tags: ["local-dev"],
  shouldUpload: false, // dry run, do not actually upload
});

// find tag by given name,
await client.promoteDockerImage({
  repository: "my-service",
  originalTag: "sha-abc123",
  newGithubTags: ["staging", "1.2.3"],
});
```

Docker Hub lookups are static and need no login, so they only see public repositories:

```ts
// false on 404; rate limits and other failures throw
const exists = await DockerClient.imageTagExists({
  namespace: "tahminator",
  repository: "my-service",
  tag: "sha-abc123",
});

// polls until the tag exists, retrying through lookup errors; throws after `attempts`
await DockerClient.waitForImageTag({
  namespace: "tahminator",
  repository: "my-service",
  tag: "sha-abc123",
  attempts: 30, // default
  intervalMs: 10_000, // default
});
```

### `ProtobufCompilerClient`

Generate protobuf messages and gRPC client/server stubs with the [Buf CLI](https://buf.build/docs/installation/) and local protoc plugins. Java, Rust, and Go targets can be published to Artifact Keeper with Maven/Gradle, Cargo, or Go module uploads. The client checks for required local tools and throws when one is missing.

```ts
const protobuf = new ProtobufCompilerClient();

await protobuf.compile({
  backend: {
    type: ProtobufCompilerBackend.ARTIFACT_KEEPER,
    token: process.env.ARTIFACT_KEEPER_TOKEN!,
    url: process.env.ARTIFACT_KEEPER_URL!,
    username: process.env.ARTIFACT_KEEPER_USERNAME!,
    // skip languages whose version is already published, so CI re-runs succeed
    skipExisting: true,
  },
  sourceLanguage: ProtobufSourceLanguage.RUST,
  bufToken: process.env.BUF_TOKEN,
  targetLanguages: {
    [ProtobufTargetLanguage.JAVA]: {
      artifactId: "hello-world-grpc-service",
      groupId: "org.my-org",
      version: "1.0.0",
    },
  },
  protoFilesLocation: "./proto",
});
```

Configure generated-code packages in each `.proto` file, not in `targetLanguages`. The client does not enable Buf managed mode; Buf's generators read these file options directly:

```proto
option go_package = "example.com/proto/helloworld;helloworld";
option java_package = "org.myorg.helloworld.v1";
option java_multiple_files = true;
```

Registries reject a version that already exists, so re-running a publish fails. With `skipExisting: true`, each target language is looked up first (the Maven POM, the Cargo sparse index entry, the Go module's `.mod`) and skipped if that version is already there; the rest are still published. Lookup errors other than 404 throw.

In CI, enable the setup action's protobuf dependency installer so that you don't have to worry about packages:

```yaml
- uses: tahminator/pipeline/actions/setup@<version>
  with:
    INSTALL_PROTO_DEPENDENCIES: "true"
```

#### Setup action versions

View the [action file](./actions/setup/action.yaml) for all available inputs.

```yaml
- uses: tahminator/pipeline/actions/setup@<version>
  with:
    SECRETS: ${{ toJSON(secrets) }} # will inject all secrets to env without having to explicitly trigger each one
    INSTALL_SOPS: "true"
    SOPS_VERSION: "3.9.4"
    INSTALL_PROTO_DEPENDENCIES: "true"
    RUST_TOOLS: cargo-tarpaulin@0.37.2, cargo-nextest # prebuilt binaries, installed in seconds
    CARGO_PACKAGES: | # one `cargo install` per line; flags after the crate apply to that line only
      sqlx-cli@0.9.0 --no-default-features --features postgres,rustls
```

`RUST_TOOLS` downloads prebuilt binaries with [taiki-e/install-action](https://github.com/taiki-e/install-action), falling back to `cargo-binstall`. `CARGO_PACKAGES` compiles with `cargo install` and caches the result, so a cache miss (for example after a week without runs) costs minutes; keep it for crates that need custom features.

Language toolchains are installed and cached by the setup action, so jobs don't need separate `setup-go` / `setup-java` / `rust-toolchain` steps:

```yaml
- uses: tahminator/pipeline/actions/setup@<version>
  with:
    INSTALL_GO: "true" # version read from GO_VERSION_FILE (default go.mod) unless GO_VERSION is set
    INSTALL_JAVA: "true" # JAVA_VERSION "21", JAVA_DISTRIBUTION "temurin", JAVA_CACHE "maven" by default
    INSTALL_RUST: "true" # also caches the Cargo registry and target dir
    RUST_TOOLCHAIN: "1.93.0"
    RUST_COMPONENTS: "clippy, rustfmt"
```

Go modules and the build cache are cached by setup-go under one key per Go version and `go.sum`, so every job shares one entry and only the first job to save it wins. Jobs that build differently, such as `-race` tests, can set `GO_CACHE_KEY` to save their own `GOMODCACHE` and `GOCACHE` entry with `actions/cache`. Setting it disables setup-go's built-in caching. `GO_CACHE_RESTORE_KEYS` optionally supplies newline-separated fallback prefixes.

```yaml
- uses: tahminator/pipeline/actions/setup@<version>
  with:
    INSTALL_GO: "true"
    GO_CACHE_KEY: ${{ runner.os }}-${{ runner.arch }}-go-test-${{ hashFiles('**/go.sum') }}
    GO_CACHE_RESTORE_KEYS: |
      ${{ runner.os }}-${{ runner.arch }}-go-test-
```

Java version and distribution are configurable with `JAVA_VERSION` and `JAVA_DISTRIBUTION`. For built-in dependency caching, `JAVA_CACHE` selects `maven` (default), `gradle`, or `sbt`; set it to `""` to disable built-in caching. `JAVA_CACHE_DEPENDENCY_PATH` accepts newline-separated dependency files/globs for the generated key, and `JAVA_CACHE_PATH` overrides the cached directories. Empty paths keep setup-java's defaults.

For an explicit cache key, set both `JAVA_CACHE_KEY` and `JAVA_CACHE_PATH`. This uses `actions/cache` and disables setup-java's built-in caching to avoid duplicate restore/save operations. `JAVA_CACHE_RESTORE_KEYS` optionally supplies newline-separated fallback prefixes. `JAVA_CACHE_DEPENDENCY_PATH` is ignored in this mode; compute dependency hashes in `JAVA_CACHE_KEY` yourself. Both cache modes require `INSTALL_JAVA: "true"`.

With `INSTALL_PNPM: "true"`, set `PNPM_CACHE: "true"` to cache the pnpm store. `PNPM_CACHE_DEPENDENCY_PATH` accepts newline-separated lockfiles (default `pnpm-lock.yaml`), and `PNPM_PACKAGE_JSON_FILE` selects the package manifest (default `package.json`). Project dependencies must still be installed separately.

`INSTALL_MIGRATE: "true"` installs the [golang-migrate](https://github.com/golang-migrate/migrate) CLI with `brew install golang-migrate` and turns on the Homebrew setup. The version is whatever the runner's Homebrew formula provides. The formula ships golang-migrate's default drivers: every source driver and most databases (postgres, pgx/pgx5, mysql, sqlserver, mongodb, cassandra, clickhouse, cockroachdb, yugabytedb, redshift, spanner, firebird, neo4j, rqlite), but not `sqlite`, `sqlite3`, `sqlcipher`, `snowflake`, or `ql`.

```yaml
- uses: tahminator/pipeline/actions/setup@<version>
  with:
    INSTALL_MIGRATE: "true"
```

`INSTALL_GOLANGCI_LINT: "true"` installs the [golangci-lint](https://golangci-lint.run) linux-amd64 release binary to `/usr/local/bin`. Pin the version with `GOLANGCI_LINT_VERSION` (default `2.15.0`, without the `v` prefix). Set the optional `GOLANGCI_LINT_CACHE_KEY` to cache golangci-lint's analysis cache directory with `actions/cache`; `GOLANGCI_LINT_CACHE_RESTORE_KEYS` optionally supplies newline-separated fallback prefixes. Package loading still uses the Go build cache, so lint jobs can also set `GO_CACHE_KEY`.

```yaml
- uses: tahminator/pipeline/actions/setup@<version>
  with:
    INSTALL_GOLANGCI_LINT: "true"
    GOLANGCI_LINT_VERSION: "2.15.0"
    GOLANGCI_LINT_CACHE_KEY: ${{ runner.os }}-${{ runner.arch }}-golangci-lint-2.15.0-${{ github.sha }}
    GOLANGCI_LINT_CACHE_RESTORE_KEYS: |
      ${{ runner.os }}-${{ runner.arch }}-golangci-lint-2.15.0-
```

The setup action can join the runner to a Headscale or Tailscale network. The two are mutually exclusive; setup fails if inputs for both are passed. Both connect with `--accept-routes` so subnet routes advertised on the network are reachable.

```yaml
- uses: tahminator/pipeline/actions/setup@<version>
  with:
    HEADSCALE_ADDRESS: headscale.example.com
    HEADSCALE_USER: github-actions
    HEADSCALE_PREAUTHKEY: ${{ secrets.HEADSCALE_PREAUTHKEY }}
```

Tailscale uses the official [tailscale/github-action](https://github.com/tailscale/github-action) and is enabled by any of `TAILSCALE_AUTHKEY`, `TAILSCALE_OAUTH_CLIENT_ID`, `TAILSCALE_OAUTH_SECRET`, or `TAILSCALE_AUDIENCE`. An [OAuth client](https://tailscale.com/kb/1215/oauth-clients) with the `auth_keys` scope is recommended; the node joins as an ephemeral device with `TAILSCALE_TAGS`. For workload identity federation, pass `TAILSCALE_OAUTH_CLIENT_ID` and `TAILSCALE_AUDIENCE` and grant the job `id-token: write`. `TAILSCALE_VERSION` defaults to `latest`.

```yaml
- uses: tahminator/pipeline/actions/setup@<version>
  with:
    TAILSCALE_OAUTH_CLIENT_ID: ${{ secrets.TS_OAUTH_CLIENT_ID }}
    TAILSCALE_OAUTH_SECRET: ${{ secrets.TS_OAUTH_SECRET }}
    TAILSCALE_TAGS: tag:ci
```

### `NPMClient`

Interface with NPM registry in order to publish packages to `npmjs.com`

```ts
// uses trusted publishing, token based uploads are not supported
const npm = await NPMClient.create();

await npm.publish();

// dry run
await npm.publish(true);

// publish to the beta dist-tag instead of latest
// validate versions with `Utils.SemVer.validate(...)`
// and update versions with `VersioningClient.update(...)` if desired
await npm.publish(false, true);
```

### `SonarScannerClient`

Interface with SonarQube and upload test coverage for basically any language / framework that is supported by Sonar Scanner.

```ts
import { $ } from "bun";

const backendClient = new SonarScannerClient({
  auth: {
    token: process.env.SONAR_TOKEN!,
  },
  run: {
    runTestsCmd: $`./mvnw clean verify -Dspring.profiles.active=ci`,
  },
  scan: {
    projectKey: "my-org_my-java-service",
    organization: "my-org",
    sourceCodeDir: "src/main/java",
    additionalArgs: {
      // all args are automatically wrapped in `-Dsonar.${key}=${value}`
      "java.binaries": "target/classes",
      "coverage.jacoco.xmlReportPaths": "target/site/jacoco/jacoco.xml",
    },
  },
});

await backendClient.runTests();
await backendClient.uploadTestCoverage();

const frontendClient = new SonarScannerClient({
  auth: {
    token: process.env.SONAR_TOKEN!,
  },
  run: {
    runTestsCmd: $`pnpm run --dir=js test`,
  },
  scan: {
    projectKey: "my-org_my-ts-service",
    organization: "my-org",
    sourceCodeDir: "js/src",
    additionalArgs: {
      "javascript.lcov.reportPaths": "js/coverage/lcov.info",
    },
  },
});

await frontendClient.runTests();
await frontendClient.uploadTestCoverage();
```

### `Utils`

Assorted helper class used by clients and useful as an exported class to pipelines.

```ts
// ----- strings -----
const githubPrivateKey = await Utils.decodeBase64EncodedString(
  process.env.GH_PRIVATE_KEY_B64!,
);

const shortId = Utils.generateShortId();

if (await Utils.isCmdAvailable("gh")) {
  console.log(Utils.Colors.green(`gh is installed (${shortId})`));
}

// ----- required -----
const token = Utils.required(process.env.GITHUB_TOKEN); // will throw if null or undefined

// throws once, naming every missing or empty variable
const { DOCKER_USERNAME, DOCKER_PAT } = Utils.requiredEnv([
  "DOCKER_USERNAME",
  "DOCKER_PAT",
]);

// ----- wait / polling -----
const reachable = await Utils.waitUntil({
  predicate: async () => await Utils.isCmdAvailable("docker"),
  attempts: 10,
  intervalMs: 500,
});

if (!reachable) throw new Error("docker unavailable");

// ----- debug -----
if (Utils.Log.isDebug) {
  console.log(Utils.Colors.dim("debug logging enabled"));
}
```

Available Utils APIs:

- `Utils.decodeBase64EncodedString(s: string): string`
- `Utils.generateShortId(len = 7): string`
- `Utils.isCmdAvailable(cmd: string): Promise<boolean>`
- `Utils.waitUntil({ predicate, attempts?, intervalMs? }): Promise<boolean>`
- `Utils.required<T>(value: T | null | undefined): T`
- `Utils.requiredEnv(names: readonly K[], env = process.env): Record<K, string>`
- `Utils.SemVer.validate(version: string | semver.SemVer): boolean`
- `Utils.Log.isDebug: boolean` (`true` when `DEBUG=true`)
- `Utils.Colors.<formatter>(s: string): string`

`Utils.Colors` formatters:

- `black`, `red`, `green`, `yellow`, `blue`, `magenta`, `cyan`, `white`, `gray`
- `brightRed`, `brightGreen`, `brightYellow`, `brightBlue`, `brightMagenta`, `brightCyan`, `brightWhite`
- `pink`, `orange`
- `bold`, `dim`, `italic`, `underline`

### `EnvClient`

Load environment variables from encrypted files and automatically mask them in GitHub Actions logs.

Supports:

- `EnvClientStrategy.SOPS` (YAML files decrypted via `sops`)
- `EnvClientStrategy.GIT_CRYPT` (`.env` style files via `git-crypt unlock`)

```ts
const envClient = EnvClient.create(EnvClientStrategy.SOPS);

// YAML only
const env = await envClient.readFromEnv("production.yaml", {
  baseDir: "apps/backend",
});

// `env` is a Record<string, string>
console.log(env.DATABASE_URL);
```

```ts
// will automatically decrypt files via `git-crypt unlock`
const envClient = EnvClient.create(EnvClientStrategy.GIT_CRYPT);
const env = await envClient.readFromEnv(".env.ci");
```

### `PulumiClient`

Interface with Pulumi Automation API (local workspace strategy).

```ts
const client = await PulumiClient.create({
  strategy: PulumiClientStrategy.AZURE,
  stackName: "production",
  workDir: "./infra",
  envs: {
    PULUMI_BACKEND_URL: process.env.PULUMI_BACKEND_URL!,
    ARM_CLIENT_ID: process.env.ARM_CLIENT_ID,
    ARM_CLIENT_SECRET: process.env.ARM_CLIENT_SECRET,
    ARM_TENANT_ID: process.env.ARM_TENANT_ID,
    ARM_SUBSCRIPTION_ID: process.env.ARM_SUBSCRIPTION_ID,
  },
});

const preview = await client.preview({
  diff: true,
  rewriteStdoutToDiffFriendly: true,
});

console.log(preview.stdout);
console.log(PulumiClient.parseChangeSumaryToPrettyTable(preview.changeSummary));
```

### `VersioningClient`

Utilities to compute the next semver tag from GitHub and update versions in codebases.

```ts
const gh = await GitHubClient.createWithDefaultCiToken();

// available strategies: JSTS, JAVA_MAVEN, RUST_CARGO, NONE
const versioning = new VersioningClient(gh, VersionUpdatingStrategy.JSTS);

// if your repo has no tags yet, this will return `1.0.0`
// if `baseVersion` is provided, its patch number must be `0` (e.g. `1.5.0`)
// throws if the latest tag already has a higher major/minor than `baseVersion`
const next = await versioning.next("1.5.0");

// only consider `cal/x.y.z` tags; returns the version without the prefix.
// `initialVersion` is used when no such tag exists yet (instead of `1.0.0`)
const nextCal = await versioning.next(undefined, {
  prefix: "cal/",
  initialVersion: "2.0.0",
});

// update versions across your repo (strategy dependent)
await versioning.update(next);
```

```ts
// beta tags
const gh = await GitHubClient.createWithDefaultCiToken();
const versioning = new VersioningClient(gh, VersionUpdatingStrategy.JSTS);

const sha = process.env.GITHUB_SHA!;
const shortSha = sha.slice(0, 8);

const beta = await versioning.nextBeta(shortSha);
if (!Utils.SemVer.validate(beta)) throw new Error("invalid beta version");

await versioning.update(beta);
```

### `GitClient`

Change detection in CI checkouts, including shallow ones.

```ts
const git = GitClient.create(); // or GitClient.create({ cwd: "path/in/repo" })

// fetches the commit from origin (depth 1) if it is missing; returns whether it is available
await git.ensureCommit(process.env.BASE_SHA!);

// null when base is empty, missing, or all zeros (e.g. the first push of a branch).
// fetches `base` if needed and throws if it cannot.
// renamed files list both their old and new path
const files = await git.changedFiles({
  base: process.env.BASE_SHA,
  head: "HEAD", // default
  mergeBase: true, // optional; diff from the merge base, like a PR
});

// [{ status: "M", path }, { status: "R", path, oldPath }, ...]
const withStatus = await git.changedFilesWithStatus({
  base: process.env.BASE_SHA,
});

// stages and commits only `paths`; null when they have no changes.
// author defaults to the repository's git config
const sha = await git.commit({
  message: "Update config",
  paths: ["config.yaml"],
  author: { name: "bot", email: "bot@example.com" },
});

// pushes HEAD to the branch, creating it if needed; fails on non-fast-forward
await git.push({ branch: "update-config" });
```

### `LocalPostgresClient`

Spin up a disposable local Postgres instance via Docker. Useful for running migrations or acceptance tests against a real database in CI / local dev.

Each call to `create()` gets a unique container name and a Docker-assigned host port, so multiple instances can coexist without conflict.

The container runs `postgres:16-alpine` by default. Pass `version` to choose another image, either a major (`18`) or a major.minor (`"18.1"`); versions below 16 are rejected.

```ts
import { $ } from "bun";

async function main() {
  await using pgClient = await LocalPostgresClient.create({
    database: "instalock-server-acceptance",
    version: 18,
  });

  // get credentials
  const { database, host, port, password, user, url } = pgClient.state;
  // `url` is `postgresql://postgres:postgres@127.0.0.1:<port>/<database>?sslmode=disable`

  await $.env({
    ...process.env,
    DB_HOST: host,
    DB_PORT: String(port),
    DB_NAME: database,
    DB_USERNAME: user,
    DB_PASSWORD: password,
  })`just migrate`;

  // `pgClient` will automatically be cleaned up when `main` returns.
  // Set DEBUG=true in the env to dump container logs on cleanup.
}

await main();
```

### `MigrateClient`

Wraps the [golang-migrate](https://github.com/golang-migrate/migrate) CLI (`INSTALL_MIGRATE: "true"` in the setup action).

```ts
await using pgClient = await LocalPostgresClient.create({ database: "app" });

const migrate = await MigrateClient.create({
  path: "./migrations",
  databaseUrl: pgClient.state.url,
});

// { version: null, dirty: false } before any migration has run
const { version, dirty } = await migrate.version();

// migrate up or down to a version, e.g. to roll back
await migrate.goto(3);
```

### `LocalRedisClient`

Spin up a disposable local Redis instance via Docker.

Each call to `create()` gets a unique container name and a Docker-assigned host port, so multiple instances can coexist without conflict.

```ts
import { $ } from "bun";

async function main() {
  await using redisClient = await LocalRedisClient.create();

  // get credentials
  const { port, password, host } = redisClient.state;

  await $.env({
    ...process.env,
    REDIS_HOST: host,
    REDIS_PORT: String(port),
    REDIS_PASSWORD: password,
  })`./gradlew bootRun`;

  // `redisClient` will automatically be cleaned up when `main` returns.
  // Set DEBUG=true in the env to dump container logs on cleanup.
}

await main();
```

### `NotionClient`

Look up a page in a Notion database by its `ID` (`unique_id`) field and update its fields.

The integration must be connected to the database (`...` -> `Connections`). The database must have exactly one data source with an `ID` property, since `ID` values are only unique per data source.

```ts
const notion = new NotionClient({
  auth: {
    token: process.env.NOTION_TOKEN!,
  },
  // database ID or URL
  databaseId: process.env.NOTION_DATABASE_ID!,
});

// for an ID displayed as `TASK-123`, pass `123`; returns `null` if no page matches
const page = await notion.getPageByUniqueId(123);

// link that works without a Notion login; `null` if the page is not published to the web
console.log(page?.publicUrl);

if (page?.hasField("Status")) {
  await page.saveField("Status", { status: { name: "Done" } });
}
```
