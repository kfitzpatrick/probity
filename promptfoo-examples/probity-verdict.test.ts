import { describe, expect, it } from 'vitest'
import { classify } from './probity-verdict.js'

describe('classification', () => {
  it('scores the kind independently of an invalid pass reason', () => {
    expect(
      classify('{"kind":"pass","reason":"explanation"}', 'pass'),
    ).toMatchObject({
      verdict: 'pass',
      correctness: 'correct',
      format: 'invalid',
    })
  })
  it('leaves malformed JSON unscored and scores a wrong kind as incorrect', () => {
    expect(classify('not JSON', 'pass')).toMatchObject({
      verdict: null,
      correctness: 'unscored',
      format: 'invalid',
    })
    expect(
      classify('{"kind":"violation","reason":"missing test"}', 'pass'),
    ).toMatchObject({
      verdict: 'violation',
      correctness: 'incorrect',
      format: 'valid',
    })
  })
})
