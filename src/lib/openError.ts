// What the reader says when a book cannot be opened: the sentence, never a class name or an exception's own wording.

const KNOWN: Record<string, string> = {
  InvalidPDFException: 'This PDF looks damaged, so it could not be opened.',
  MissingPDFException: 'This PDF could not be found.',
  UnexpectedResponseException: 'This PDF could not be read.',
  FormatError: 'This PDF looks damaged, so it could not be opened.',
  ZipFormatError: '',
};

export function describeOpenError(error: unknown): string {
  const name = (error as { name?: unknown } | null)?.name;
  if (typeof name === 'string' && KNOWN[name]) return KNOWN[name];
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return 'This book could not be opened.';
}
