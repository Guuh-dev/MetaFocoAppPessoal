// Keep these limits in sync with firestore.rules. Oversize content must never
// replace an existing remote record with a silently shortened copy.
export const CLOUD_MEMORY_CONTENT_LIMIT = 500;
export const CLOUD_MESSAGE_CONTENT_LIMIT = 6000;

export function cloudContentOrThrow(content: string, maxLength: number): string | null {
  if (!content.trim()) return null;
  if (content.length > maxLength) {
    throw new Error(`Cloud content exceeds the ${maxLength} character limit`);
  }
  return content;
}
