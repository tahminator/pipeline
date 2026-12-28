import type { ProtobufArtifactKeeperBackend } from "../../types";

export function basicAuthorization(
  config: ProtobufArtifactKeeperBackend,
): string {
  return `Basic ${Buffer.from(`${config.username}:${config.token}`).toString("base64")}`;
}

/**
 * Read a file from an Artifact Keeper repository.
 *
 * Returns `undefined` only when the registry answers 404.
 * Other failures throw, so an outage is not mistaken for a missing version.
 */
export async function fetchRegistryFile(
  url: string,
  authorization: string,
): Promise<Response | undefined> {
  const response = await fetch(url, {
    headers: { Authorization: authorization },
    redirect: "error",
  });

  if (response.status === 404) {
    await response.body?.cancel();
    return undefined;
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(
      `Registry lookup of ${url} failed: HTTP ${response.status}`,
    );
  }
  return response;
}

export async function registryFileExists(
  url: string,
  authorization: string,
): Promise<boolean> {
  const response = await fetchRegistryFile(url, authorization);
  await response?.body?.cancel();
  return response !== undefined;
}
