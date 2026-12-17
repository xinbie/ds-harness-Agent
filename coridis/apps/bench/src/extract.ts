/**
 * Cheap relevance extraction for fetched pages. Full pages are re-sent on
 * every later step, so keeping only sentences that match the caller's focus
 * (plus numbers/dates) cuts input tokens substantially.
 *
 * @module @coridis/bench/extract
 */

const DEFAULT_MAX_CHARS = 1_200

/** Extract the most relevant sentences, capped by characters. */
export function extractRelevant(
  text: string,
  focus: string | undefined,
  maxChars = DEFAULT_MAX_CHARS,
): string {
  const normalized = text
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim()
  if (normalized === '' || maxChars <= 0) return ''

  const focusText = focus?.trim() ?? ''
  if (focusText === '') return cap(normalized, maxChars)

  const sentences = splitSentences(normalized)
  const terms = tokenize(focusText)
  const scored = sentences.map((sentence, index) => ({
    sentence,
    index,
    score: scoreSentence(sentence, terms),
  }))
  const chosen = scored
    .filter(item => item.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, 20)
    .sort((left, right) => left.index - right.index)

  let output = ''
  for (const item of chosen) {
    if (output.length + item.sentence.length + 1 > maxChars) continue
    output += `${output === '' ? '' : ' '}${item.sentence}`
  }
  return output.trim() === '' ? cap(normalized, maxChars) : output.trim()
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[。！？.!?])\s*|\n+/)
    .map(sentence => sentence.trim())
    .filter(sentence => sentence !== '')
}

function tokenize(focus: string): string[] {
  const parts = focus
    .toLowerCase()
    .split(/[\s,，、;；:：()（）[\]【】"'“”‘’/\\|+-]+/)
    .filter(term => term.length >= 2)
  const full = focus.toLowerCase().trim()
  if (full.length >= 2) parts.push(full)
  return [...new Set(parts)]
}

function scoreSentence(sentence: string, terms: readonly string[]): number {
  const lower = sentence.toLowerCase()
  let score = 0
  for (const term of terms) {
    if (lower.includes(term)) score += 2
  }
  if (/\d/.test(sentence)) score += 1
  if (/^(#|\d+[.)、]|[-*]\s)/.test(sentence)) score += 1
  return score
}

function cap(text: string, maxChars: number): string {
  return text.length <= maxChars ? text : `${text.slice(0, maxChars)}…`
}
