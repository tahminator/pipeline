import yargs from "yargs";
import { hideBin } from "yargs/helpers";

import { GitHubClient } from "../../gh";

const { sha, prId } = await yargs(hideBin(process.argv))
  .option("sha", {
    type: "string",
    demandOption: true,
  })
  .option("prId", {
    type: "number",
    demandOption: true,
  })
  .strict()
  .parse();

async function main() {
  const ghClient = await GitHubClient.createWithGithubAppTokenFromEnv();

  await ghClient.sendPrMessage({
    prId,
    owner: "tahminator",
    repository: "pipeline",
    message: `
## Test Actions From This PR

Actions in this repository can be tested from this PR by referencing commit \`${sha}\` instead of a released version tag.

\`\`\`yaml
- uses: tahminator/pipeline/actions/setup@${sha}
\`\`\`
`,
  });

  console.log(`Sent action testing instructions for ${sha} to PR #${prId}.`);
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
