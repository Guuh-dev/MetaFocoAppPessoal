/** Select only the explicitly requested account; an absent selection means primary. */
export function selectGoogleAccount<T extends { email: string }>(
  requestedEmail: string | undefined,
  primaryEmail: string | null,
  primary: T | null,
  extras: readonly T[],
): T | null {
  if (!requestedEmail) return primary;
  const selected = requestedEmail.trim().toLowerCase();
  if (!selected) return null;
  const extra = extras.find((account) => account.email.trim().toLowerCase() === selected);
  if (extra) return extra;
  return primaryEmail?.trim().toLowerCase() === selected ? primary : null;
}
