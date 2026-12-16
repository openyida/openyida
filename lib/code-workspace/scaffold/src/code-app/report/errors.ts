/** Retain typed failures so cards distinguish authorization, absent deployment and ordinary query errors. */
export function reportErrorKind(error: Error): 'forbidden' | 'unavailable' | 'error' {
  const code = String((error as Error & { code?: string }).code || '');
  if (code === '404' || code === 'HTTP_404' || code === 'CODE_APP_CAPABILITY_UNAVAILABLE' || code === 'CODE_APP_REPORT_UNSUPPORTED') return 'unavailable';
  if (code.includes('403') || code.includes('PERMISSION') || code.includes('FORBIDDEN') || code.includes('DENIED')) return 'forbidden';
  return 'error';
}
