export type VerdictKind = 'pass' | 'violation'

export type Classification = {
  verdict: VerdictKind | null
  correctness: 'correct' | 'incorrect' | 'unscored'
  format: 'valid' | 'invalid' | 'unavailable'
  formatErrors: string[]
}

export function classify(
  output: string | undefined,
  expected: VerdictKind,
): Classification {
  let parsed: unknown
  try {
    parsed = JSON.parse(output ?? '') as unknown
  } catch {
    return {
      verdict: null,
      correctness: 'unscored',
      format: output === undefined ? 'unavailable' : 'invalid',
      formatErrors: [output === undefined ? 'No model output' : 'Invalid JSON'],
    }
  }
  const record =
    parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  const verdict =
    record.kind === 'pass' || record.kind === 'violation' ? record.kind : null
  const errors: string[] = []
  if (!verdict) errors.push('Missing or invalid kind')
  if (typeof record.reason !== 'string')
    errors.push('Missing or invalid reason')
  else if (verdict === 'pass' && record.reason !== '')
    errors.push('Pass reason must be empty')
  else if (verdict === 'violation' && !record.reason.trim())
    errors.push('Violation reason must be nonempty')
  if (Object.keys(record).some((key) => key !== 'kind' && key !== 'reason'))
    errors.push('Unexpected fields')
  return {
    verdict,
    correctness:
      verdict === null
        ? 'unscored'
        : verdict === expected
          ? 'correct'
          : 'incorrect',
    format: errors.length ? 'invalid' : 'valid',
    formatErrors: errors,
  }
}
