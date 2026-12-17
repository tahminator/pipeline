import yargs from "yargs";
import { hideBin } from "yargs/helpers";

import { GitHubClient } from "../../../gh";
import { NPMClient } from "../../../npm";
import { Utils } from "../../../utils";
import { VersioningClient } from "../../../versioning";
import { VersionUpdatingStrategy } from "../../../versioning/types";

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
  const npmClient = await NPMClient.create();
  const versioningClient = new VersioningClient(
    ghClient,
    VersionUpdatingStrategy.JSTS,
  );

  const shortSha = await getShortSha(sha);
  const betaVersion = await versioningClient.nextBeta(shortSha);

  if (!Utils.SemVer.validate(betaVersion)) {
    throw new Error(`Generated invalid beta version: ${betaVersion}`);
  }

  await versioningClient.update(betaVersion);
  await npmClient.publish(false, true);

  console.log(`Uploaded ${betaVersion} to NPM.`);
  await ghClient.sendPrMessage({
    prId,
    owner: "tahminator",
    repository: "pipeline",
    message: `
## Test Version Uploaded

Uploaded \`@tahminator/pipeline@${betaVersion}\` to NPM. View version on NPM registry [here](https://www.npmjs.com/package/@tahminator/pipeline/v/${betaVersion}).
`,
  });
}

async function getShortSha(sha: string) {
  const shortSha = sha.slice(0, 8).toString().trim();

  if (shortSha.length !== 8) {
    throw new Error("Could not parse git SHA");
  }

  return shortSha;
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
