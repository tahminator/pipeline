import type { Octokit } from "@octokit/rest";

import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import z from "zod";

import { GitHubPRManager } from ".";

type Comment = { id: number; body: string; user: { type: string } };

function fakeOctokit() {
  const comments: Comment[] = [];
  let nextId = 1;

  const createComment = mock(
    async ({ body }: { owner: string; repo: string; body: string }) => {
      const comment = { id: nextId++, body, user: { type: "Bot" } };
      comments.push(comment);
      return { data: comment };
    },
  );
  const checksCreate = mock(async (_args: unknown) => ({ data: { id: 7 } }));
  const checksUpdate = mock(async (): Promise<unknown> => ({ data: {} }));

  const client = {
    paginate: {
      iterator: async function* () {
        yield { data: comments };
      },
    },
    rest: {
      issues: {
        listComments: () => {},
        createComment,
        updateComment: async ({
          comment_id,
          body,
        }: {
          comment_id: number;
          body: string;
        }) => {
          const comment = comments.find(({ id }) => id === comment_id);
          if (!comment) {
            throw new Error(`comment ${comment_id} not found`);
          }
          comment.body = body;
          return { data: comment };
        },
      },
      checks: { create: checksCreate, update: checksUpdate },
    },
  } as unknown as Octokit;

  return { client, comments, createComment, checksCreate, checksUpdate };
}

const stateSchema = z.object({
  previousTag: z.string(),
  apps: z.array(z.string()),
});

let previousRepository: string | undefined;

beforeEach(() => {
  previousRepository = process.env.GITHUB_REPOSITORY;
  process.env.GITHUB_REPOSITORY = "tahminator/monorepo";
});

afterEach(() => {
  if (previousRepository === undefined) {
    delete process.env.GITHUB_REPOSITORY;
  } else {
    process.env.GITHUB_REPOSITORY = previousRepository;
  }
});

test("data stored with sendPrMessage round-trips through getPrMessageData", async () => {
  const { client, createComment } = fakeOctokit();
  const manager = new GitHubPRManager(client);
  const state = { previousTag: "a1b2c3 --> <!-- x -->", apps: ["cal"] };

  await manager.sendPrMessage({
    prId: 1,
    key: "app-try-state",
    message: "Deployed",
    data: state,
  });

  expect(createComment.mock.calls[0]?.[0]).toMatchObject({
    owner: "tahminator",
    repo: "monorepo",
  });
  expect(
    await manager.getPrMessageData({
      prId: 1,
      key: "app-try-state",
      schema: stateSchema,
    }),
  ).toEqual(state);
});

test("sendPrMessage keeps stored data when data is omitted and removes it on null", async () => {
  const { client, comments } = fakeOctokit();
  const manager = new GitHubPRManager(client);
  const read = () =>
    manager.getPrMessageData({ prId: 1, key: "try", schema: stateSchema });

  await manager.sendPrMessage({
    prId: 1,
    key: "try",
    message: "Deploying",
    data: { previousTag: "abc", apps: [] },
  });
  await manager.sendPrMessage({ prId: 1, key: "try", message: "Deployed" });

  expect(comments).toHaveLength(1);
  expect(comments[0]?.body).toContain("Deployed");
  expect(await read()).toEqual({ previousTag: "abc", apps: [] });

  await manager.sendPrMessage({
    prId: 1,
    key: "try",
    message: "Reverted",
    data: null,
  });

  expect(await read()).toBeNull();
});

test("getPrMessageData does not confuse keys that share a prefix", async () => {
  const { client } = fakeOctokit();
  const manager = new GitHubPRManager(client);

  await manager.sendPrMessage({
    prId: 1,
    key: "try:cal",
    message: "cal",
    data: { previousTag: "cal", apps: [] },
  });

  expect(
    await manager.getPrMessageData({
      prId: 1,
      key: "try",
      schema: stateSchema,
    }),
  ).toBeNull();
});

test("getPrMessageData throws when stored data does not match the schema", async () => {
  const { client } = fakeOctokit();
  const manager = new GitHubPRManager(client);

  await manager.sendPrMessage({
    prId: 1,
    key: "try",
    message: "Deploying",
    data: { previousTag: 1 },
  });

  expect(
    manager.getPrMessageData({ prId: 1, key: "try", schema: stateSchema }),
  ).rejects.toThrow('PR message data for key "try" does not match the schema');
});

test("check run complete reports failures as a warning instead of throwing", async () => {
  const { client, checksCreate, checksUpdate } = fakeOctokit();
  const manager = new GitHubPRManager(client);
  const log = spyOn(console, "log").mockImplementation(() => {});

  try {
    const run = await manager.startCheckRun({ sha: "abc", name: "deploy" });
    expect(checksCreate.mock.calls[0]).toEqual([
      expect.objectContaining({
        owner: "tahminator",
        repo: "monorepo",
        head_sha: "abc",
        status: "in_progress",
      }),
    ]);

    checksUpdate.mockImplementationOnce(async () => {
      throw new Error("boom");
    });

    expect(await run.complete({ conclusion: "failure" })).toBe(false);
    expect(log).toHaveBeenCalledWith(
      '::warning::Failed to complete check run "deploy" (7): boom',
    );
    expect(await run.complete({ conclusion: "success" })).toBe(true);
  } finally {
    log.mockRestore();
  }
});

test("createPr targets the default branch unless a base is given", async () => {
  const create = mock(async (args: unknown) => ({ data: args }));
  const get = mock(async () => ({ data: { default_branch: "trunk" } }));
  const manager = new GitHubPRManager({
    rest: { pulls: { create }, repos: { get } },
  } as unknown as Octokit);

  await manager.createPr({ head: "feature", title: "t" });
  await manager.createPr({ head: "feature", base: "release", title: "t" });

  expect(create.mock.calls.map(([args]) => args)).toEqual([
    {
      owner: "tahminator",
      repo: "monorepo",
      head: "feature",
      base: "trunk",
      title: "t",
      body: undefined,
    },
    {
      owner: "tahminator",
      repo: "monorepo",
      head: "feature",
      base: "release",
      title: "t",
      body: undefined,
    },
  ]);
  expect(get).toHaveBeenCalledTimes(1);
});
