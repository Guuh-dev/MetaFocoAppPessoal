interface CloudMessageFields {
  userId: string;
  chatId: string;
  role: string;
  content: string;
  mode: string;
}

/** Firestore permits creation but rejects writes to a message that already exists. */
export async function createImmutableCloudMessage(
  fields: CloudMessageFields,
  create: () => Promise<void>,
  readFromServer: () => Promise<Record<string, unknown> | undefined>,
): Promise<void> {
  try {
    await create();
  } catch (error) {
    if (!(error instanceof Error) || !('code' in error) || error.code !== 'permission-denied') throw error;

    // A denied replay counts as delivered only if the server confirms the exact payload.
    const existing = await readFromServer().catch(() => undefined);
    if (!existing || !Object.entries(fields).every(([name, value]) => existing[name] === value)) {
      throw error;
    }
  }
}
