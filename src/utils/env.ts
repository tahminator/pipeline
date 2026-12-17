/**
 * Reads every variable in `names` from `env` and throws one error listing all that are missing or empty.
 */
export function requiredEnv<const K extends string>(
  names: readonly K[],
  env: Record<string, string | undefined> = process.env,
): Record<K, string> {
  const missing = names.filter((name) => !env[name]);
  if (missing.length) {
    throw new Error(
      `Missing required environment variables: ${missing.join(", ")}`,
    );
  }

  return Object.fromEntries(names.map((name) => [name, env[name]])) as Record<
    K,
    string
  >;
}
