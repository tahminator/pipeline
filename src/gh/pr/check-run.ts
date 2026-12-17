import type {
  CheckRunConclusion,
  CheckRunOutput,
  CheckRunStatus,
  GitHubPRManager,
} from ".";

/**
 * A check run created by `GitHubClient.startCheckRun`.
 */
export class GitHubCheckRun {
  constructor(
    private readonly manager: GitHubPRManager,
    private readonly repo: { owner: string; repository: string },
    readonly id: number,
    readonly name: string,
  ) {}

  async update({
    status,
    output,
    detailsUrl,
  }: {
    status?: Exclude<CheckRunStatus, "completed">;
    output?: CheckRunOutput;
    detailsUrl?: string;
  }): Promise<void> {
    await this.manager.statusCheck({
      action: "update",
      ...this.repo,
      checkRunId: this.id,
      status,
      output,
      detailsUrl,
    });
  }

  /**
   * Marks the check run as completed. Never throws, so it is safe to call from a `finally`
   * block without masking the original error: a failure is reported as a GitHub Actions
   * warning and `false` is returned instead.
   */
  async complete({
    conclusion,
    output,
    detailsUrl,
  }: {
    conclusion: CheckRunConclusion;
    output?: CheckRunOutput;
    detailsUrl?: string;
  }): Promise<boolean> {
    try {
      await this.manager.statusCheck({
        action: "update",
        ...this.repo,
        checkRunId: this.id,
        status: "completed",
        conclusion,
        output,
        detailsUrl,
      });
      return true;
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      console.log(
        `::warning::Failed to complete check run "${this.name}" (${this.id}): ${reason}`,
      );
      return false;
    }
  }
}
