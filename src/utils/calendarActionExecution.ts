/** A partially completed Calendar batch must never be replayed automatically. */
export async function executeCalendarActionOnce<T>(execute: () => Promise<T>): Promise<T> {
  try {
    return await execute();
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'Erro no Google Calendar.';
    throw new Error(`${reason} Confira as alterações já realizadas antes de tentar novamente.`);
  }
}
