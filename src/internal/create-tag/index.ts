import { GitHubClient } from "../../gh";
import { VersioningClient, VersionUpdatingStrategy } from "../../versioning";

async function main() {
  const ghClient = await GitHubClient.createWithGithubAppTokenFromEnv();

  const versioningClient = new VersioningClient(
    ghClient,
    VersionUpdatingStrategy.JSTS,
  );

  const rootPkgJson: {
    version: string;
  } = await Bun.file("./package.json").json();

  await ghClient.createTag({
    nextTag: await versioningClient.next(rootPkgJson.version),
    onPreTagCreate: async (tag) => {
      const file = Bun.file("./package.json");

      const pkg = await file.json();
      pkg.version = tag;

      await Bun.write("./package.json", JSON.stringify(pkg, null, 2) + "\n");

      console.log(`Successfully updated version in package.json to ${tag}`);
    },
  });
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
