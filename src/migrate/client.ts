import { $ } from "bun";

import { Utils } from "../utils";

export type MigrateVersion = {
  /**
   * `null` when no migration has been applied yet.
   */
  version: number | null;
  dirty: boolean;
};

/**
 * Wraps the [golang-migrate](https://github.com/golang-migrate/migrate) CLI
 * (`INSTALL_MIGRATE: true` in the setup action).
 */
export class MigrateClient {
  private constructor(
    private readonly path: string,
    private readonly databaseUrl: string,
  ) {}

  /**
   * @param path directory holding the migration files
   * @param databaseUrl e.g. `LocalPostgresClient.state.url`
   */
  static async create({
    path,
    databaseUrl,
  }: {
    path: string;
    databaseUrl: string;
  }): Promise<MigrateClient> {
    if (!(await Utils.isCmdAvailable("migrate"))) {
      throw new Error(
        "migrate CLI not found. Set INSTALL_MIGRATE: true in the setup action.",
      );
    }

    return new this(path, databaseUrl);
  }

  async version(): Promise<MigrateVersion> {
    const result =
      await $`migrate -path ${this.path} -database ${this.databaseUrl} version`
        .quiet()
        .nothrow();
    const output =
      `${result.stderr.toString()}${result.stdout.toString()}`.trim();

    if (result.exitCode !== 0) {
      if (output.endsWith("no migration")) {
        return { version: null, dirty: false };
      }
      throw new Error(
        `migrate version failed with exit code ${result.exitCode}: ${output}`,
      );
    }

    const match = output.match(/^(\d+)( \(dirty\))?$/m);
    if (!match) {
      throw new Error(`Could not parse migrate version output: ${output}`);
    }

    return { version: Number(match[1]), dirty: match[2] !== undefined };
  }

  /**
   * Migrates up or down to `version`, e.g. to roll back.
   */
  async goto(version: number): Promise<void> {
    await $`migrate -path ${this.path} -database ${this.databaseUrl} goto ${version}`;
  }
}
