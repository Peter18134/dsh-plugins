import { createHash, randomUUID } from 'node:crypto'

export const uuid = () => randomUUID()

export function sha256(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex')
}

export function normalizeText(value) {
  return String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim()
}

export function normalizeKey(value) {
  return normalizeText(value).toLowerCase()
}

export function clamp01(value, fallback = 0.5) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.min(1, Math.max(0, n))
}

export function parseJson(text, fallback) {
  try {
    const value = JSON.parse(text)
    return value === null || value === undefined ? fallback : value
  } catch {
    return fallback
  }
}

export function extractText(content) {
  if (typeof content === 'string') return normalizeText(content)
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block && block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
    else if (typeof block === 'string') parts.push(block)
  }
  return normalizeText(parts.join(' '))
}

export function messageText(message) {
  return extractText(message?.content)
}

export function truncate(text, maxChars) {
  const value = String(text ?? '')
  if (maxChars <= 0) return ''
  if (value.length <= maxChars) return value
  return value.slice(0, Math.max(0, maxChars - 1)) + '…'
}

export function estimateTokens(text) {
  const value = String(text ?? '')
  if (!value) return 0
  const cjk = (value.match(/[\u3400-\u9fff]/g) ?? []).length
  const rest = value.length - cjk
  return Math.max(1, Math.ceil(cjk + rest / 4))
}

const ASCII_WORD = /[a-z0-9][a-z0-9_+.-]{1,}/g
const CJK_RUN = /[\u3400-\u9fff]+/g

/** Terms used for lexical relevance: ASCII words + CJK bigrams. */
export function relevanceTerms(text) {
  const value = normalizeText(text).toLowerCase()
  const terms = new Set()
  for (const m of value.matchAll(ASCII_WORD)) terms.add(m[0])
  for (const run of value.match(CJK_RUN) ?? []) {
    if (run.length <= 2) terms.add(run)
    else for (let i = 0; i < run.length - 1; i++) terms.add(run.slice(i, i + 2))
  }
  return [...terms]
}

/** Lexical relevance between query and an entry (0..1). Uses overlap coefficient with a small benefit of the doubt. */
export function relevanceScore(queryTerms, haystack) {
  if (!queryTerms.length) return 0
  const hay = normalizeText(haystack).toLowerCase()
  if (!hay) return 0
  const joined = queryTerms.join(' ')
  let matched = 0
  for (const term of queryTerms) if (hay.includes(term)) matched++
  if (matched === 0) return 0
  return Math.min(1, matched / Math.min(queryTerms.length, matched + 2))
}

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{8,}\b/g,
  /\bsk-ant-[A-Za-z0-9_-]{8,}\b/g,
  /\bmpg-[A-Za-z0-9_-]{6,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9_]{8,}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{8,}\b/g,
  /\bAKIA[0-9A-Z]{12,}\b/g,
  /\b(password|passwd|api[_-]?key|token|secret)\s*[:=]\s*\S+/gi,
  /\bBearer\s+[A-Za-z0-9._-]{8,}/gi,
]

export function redactSecrets(text) {
  let value = String(text ?? '')
  let redacted = false
  for (const re of SECRET_PATTERNS) {
    value = value.replace(re, (m) => { redacted = true; return '[REDACTED]' })
  }
  return { text: value, redacted }
}

export function hasSecretLike(text) {
  return redactSecrets(text).redacted
}

export function stripCodeFence(text) {
  const value = String(text ?? '').trim()
  const match = value.match(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i)
  if (match) return match[1].trim()
  return value
}

export function looksLikeRememberRequest(text) {
  return /(记住|记一下|记下|别忘了|remember|保存到记忆|存到记忆)/i.test(String(text ?? ''))
}

export function looksLikeForgetRequest(text) {
  return /(忘记|忘掉|删掉.*记忆|删除.*记忆|忘了吧|forget)/i.test(String(text ?? ''))
}

export function formatDate(ms) {
  if (!Number.isFinite(ms)) return '?'
  return new Date(ms).toISOString().slice(0, 10)
}
