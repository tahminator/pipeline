import { $, randomUUIDv7 } from "bun";

import type { PostgresInternalState, PostgresState } from "./types";

import { Utils } from "../utils";

type ContainerState = Omit<PostgresInternalState, "port" | "url">;

export class LocalPostgresClient {
  private static readonly MIN_VERSION = 16;

  private constructor(private readonly iState: PostgresInternalState) {}

  /**
   * Spin up a local Postgres instance via Docker.
   *
   * @example
   * ```ts
      async function main() {
        await using pgClient = await LocalPostgresClient.create({
          database: "instalock-server-acceptance",
        });

        // get credentials 
        const { database, host, port, password, user } = pgClient.state;

        $.env({
          ...process.env,
          DB_HOST: host,
          DB_PORT: String(port),
          DB_NAME: database,
          DB_USERNAME: user,
          DB_PASSWORD: password,
        })`just migrate`

        // `pgClient` will be automatically cleaned up at the end of the scope.
      }
   * ```
   */
  static async create(state: PostgresState): Promise<LocalPostgresClient> {
    const container: ContainerState = {
      ...state,
      version: this.resolveVersion(state.version),
      user: "postgres",
      password: "postgres",
      host: "127.0.0.1",
      dockerName: `local-db-${randomUUIDv7()}`,
    };

    const port = await this.launch(container);
    await this.waitUntilReady(container);

    const { user, password, host, database } = container;
    const url = `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:${port}/${encodeURIComponent(database)}?sslmode=disable`;

    return new this({ ...container, port, url });
  }

  private static resolveVersion(version: PostgresState["version"]): string {
    if (version === undefined) {
      return String(this.MIN_VERSION);
    }

    const resolved = String(version);
    const match = resolved.match(/^(\d+)(\.\d+)?$/);
    if (!match || Number(match[1]) < this.MIN_VERSION) {
      throw new Error(
        `Unsupported Postgres version "${resolved}": expected a major or major.minor version of ${this.MIN_VERSION} or newer.`,
      );
    }

    return resolved;
  }

  private static async launch(iState: ContainerState): Promise<number> {
    await $`docker run -d \
        --name ${iState.dockerName} \
        -e POSTGRES_USER=${iState.user} \
        -e POSTGRES_PASSWORD=${iState.password} \
        -e POSTGRES_DB=${iState.database} \
        -p 5432 \
        mirror.gcr.io/library/postgres:${iState.version}-alpine`;

    const raw = (
      await $`docker port ${iState.dockerName} 5432/tcp`.text()
    ).trim();
    const match = raw.match(/:(\d+)/);
    if (!match) {
      throw new Error(`Could not parse host port from: ${raw}`);
    }
    return Number(match[1]);
  }

  private static async waitUntilReady(iState: ContainerState) {
    console.log(`Waiting for ${iState.dockerName} to become ready.`);

    const attempts = 30;
    const ready = await Utils.waitUntil({
      attempts,
      intervalMs: 2000,
      predicate: async (attempt) => {
        const check =
          await $`docker exec ${iState.dockerName} pg_isready -U ${iState.user}`
            .quiet()
            .nothrow();

        if (check.exitCode === 0) {
          return true;
        }

        console.log(
          `Waiting for ${iState.dockerName}... (${attempt}/${attempts})`,
        );
        return false;
      },
    });

    if (!ready) {
      const msg = `${iState.dockerName} failed to launch`;
      console.error(msg);
      throw new Error(msg);
    }

    console.log(`${iState.dockerName} is ready`);
  }

  get state(): PostgresInternalState {
    return this.iState;
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.cleanup();
  }

  async cleanup(): Promise<void> {
    console.log(`Stopping and removing ${this.iState.dockerName} container...`);

    if (Utils.Log.isDebug) {
      console.log(
        Utils.Colors.brightMagenta(`=== ${this.iState.dockerName} LOGS ===`),
      );
      const logs = await $`docker logs ${this.iState.dockerName}`.text();
      logs
        .split("\n")
        .filter((s) => s.length > 0)
        .forEach((line) => console.log(Utils.Colors.brightMagenta(line)));
      console.log(
        Utils.Colors.brightMagenta(
          `=== ${this.iState.dockerName} LOGS END ===`,
        ),
      );
    }

    await $`docker stop ${this.iState.dockerName}`.quiet().nothrow();
    await $`docker rm ${this.iState.dockerName}`.quiet().nothrow();
  }
}
