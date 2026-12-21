/** Report failed work without hiding failures in a settled batch. */
export async function reportCloudSyncFailures(
  operations: Promise<unknown>[],
  onFailure: () => void,
): Promise<void> {
  const results = await Promise.allSettled(operations);
  if (results.some((result) => result.status === 'rejected')) onFailure();
}
