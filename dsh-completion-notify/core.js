/**
 * Completion Notify — the pure decision core.
 *
 * Everything here is a plain function over plain data: no `node:` imports, no
 * timers, no services. The host half owns the mutable state (turn start times,
 * dedupe table, digest window, client roster) and asks this module what to do.
 * That split keeps the rules that actually matter — which turn reason counts as
 * which category, when quiet hours silence a toast, when two completions
 * collapse into one, how a session label is derived — testable in isolation.
 *
 * @module @local/dsh-completion-notify/core
 */

/** Every fact category: one switch and one dedupe window each. */
export const CATEGORIES = Object.freeze([
  'completed',
  'error',
  'aborted',
  'blocked',
  'maxTokens',
  'approval',
  'question',
  'job',
  'subagent',
])

/**
 * The five switches the settings row shows. Toggling a group writes every
 * category in it, so the stored model stays fine-grained while the UI stays
 * short.
 */
export const GROUPS = Object.freeze({
  done: Object.freeze(['completed']),
  trouble: Object.freeze(['error', 'aborted', 'blocked', 'maxTokens']),
  waiting: Object.freeze(['approval', 'question']),
  background: Object.freeze(['job']),
  subagent: Object.freeze(['subagent']),
})

/** Category to group, derived once so the UI never disagrees with the model. */
export const GROUP_OF = Object.freeze(
  Object.entries(GROUPS).reduce((map, [group, categories]) => {
    for (const category of categories) map[category] = group
    return map
  }, {}),
)

/** Categories that mean "the turn you started has ended". */
const COMPLETION_CATEGORIES = new Set(['completed', 'error', 'aborted', 'blocked', 'maxTokens'])

/** Where `TurnEndReason.kind` lands. Unknown kinds fall back to `aborted`. */
const TURN_CATEGORY = Object.freeze({
  completed: 'completed',
  error: 'error',
  aborted: 'aborted',
  blocked: 'blocked',
  'max-tokens': 'maxTokens',
})

/** Same shape as the stored model; every field is always present after normalize. */
const DEFAULT_PREFS = Object.freeze({
  version: 1,
  revision: 0,
  enabled: true,
  categories: Object.freeze({
    completed: true,
    error: true,
    aborted: true,
    blocked: true,
    maxTokens: true,
    approval: true,
    question: true,
    job: true,
    subagent: false,
  }),
  quietHours: Object.freeze({ enabled: false, from: '22:00', to: '08:00' }),
  approvalReminder: Object.freeze({ enabled: true, minutes: 3 }),
  coalesce: true,
  focusSuppression: true,
})

/** Same (session, category) twice inside this window is one notification. */
const DEDUPE_MS = Object.freeze({
  completed: 15_000,
  error: 15_000,
  aborted: 15_000,
  blocked: 15_000,
  maxTokens: 15_000,
  approval: 30_000,
  question: 30_000,
  job: 5_000,
  subagent: 5_000,
})

/** Completions inside this window collapse into one "N sessions finished". */
export const COALESCE_MS = 4_000

/** Display columns a session label may occupy; CJK counts as two. */
export const LABEL_COLUMNS = 20

/** Characters a detail line may carry before ellipsis. */
const DETAIL_CHARS = 90

// ── preferences ───────────────────────────────────────────────────────────

/** A fresh, mutable copy of the shipped defaults. */
export function defaultPrefs() {
  return {
    version: DEFAULT_PREFS.version,
    revision: 0,
    enabled: true,
    categories: { ...DEFAULT_PREFS.categories },
    quietHours: { ...DEFAULT_PREFS.quietHours },
    approvalReminder: { ...DEFAULT_PREFS.approvalReminder },
    coalesce: DEFAULT_PREFS.coalesce,
    focusSuppression: DEFAULT_PREFS.focusSuppression,
  }
}

function isObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function bool(value, fallback) {
  return typeof value === 'boolean' ? value : fallback
}

/** `'HH:MM'` in 24h form, or undefined when the text is not a clock time. */
function parseClock(value) {
  if (typeof value !== 'string') return undefined
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (match === null) return undefined
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) return undefined
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

/**
 * Fold untrusted input (a prefs file, a request body, an old localStorage value)
 * into a complete model. Never throws: every bad field falls back to its
 * default, so a corrupted file degrades to "shipped defaults" instead of
 * disabling notifications.
 *
 * @param raw - any value that claims to be preferences.
 * @returns the normalized model.
 */
export function normalizePrefs(raw) {
  const prefs = defaultPrefs()
  if (!isObject(raw)) return prefs
  prefs.enabled = bool(raw.enabled, prefs.enabled)
  prefs.coalesce = bool(raw.coalesce, prefs.coalesce)
  prefs.focusSuppression = bool(raw.focusSuppression, prefs.focusSuppression)
  const revision = Number(raw.revision)
  if (Number.isSafeInteger(revision) && revision >= 0) prefs.revision = revision
  if (isObject(raw.categories)) {
    for (const category of CATEGORIES) {
      prefs.categories[category] = bool(raw.categories[category], prefs.categories[category])
    }
  }
  if (isObject(raw.quietHours)) {
    prefs.quietHours.enabled = bool(raw.quietHours.enabled, prefs.quietHours.enabled)
    prefs.quietHours.from = parseClock(raw.quietHours.from) ?? prefs.quietHours.from
    prefs.quietHours.to = parseClock(raw.quietHours.to) ?? prefs.quietHours.to
  }
  if (isObject(raw.approvalReminder)) {
    prefs.approvalReminder.enabled = bool(raw.approvalReminder.enabled, prefs.approvalReminder.enabled)
    const minutes = Number(raw.approvalReminder.minutes)
    if (Number.isFinite(minutes) && minutes >= 1 && minutes <= 60) {
      prefs.approvalReminder.minutes = Math.round(minutes)
    }
  }
  return prefs
}

/**
 * Translate the 1.0 browser preference into the 2.0 model.
 *
 * 1.0 stored the switch in `localStorage` under one key, first as
 * `{ completes, waiting }` and later as `{ enabled }`. Reading it once keeps a
 * user's existing choice across the upgrade instead of silently re-enabling
 * notifications they turned off.
 *
 * @param raw - the parsed old value, or anything else.
 * @returns a prefs candidate for {@link normalizePrefs}, or undefined.
 */
export function migrateLegacy(raw) {
  if (!isObject(raw)) return undefined
  const prefs = defaultPrefs()
  let touched = false
  if (typeof raw.enabled === 'boolean') {
    prefs.enabled = raw.enabled
    touched = true
  } else if (typeof raw.completes === 'boolean' || typeof raw.waiting === 'boolean') {
    // The two-switch shape: off only when both halves were off.
    prefs.enabled = !(raw.completes === false && raw.waiting === false)
    prefs.categories.completed = bool(raw.completes, prefs.categories.completed)
    prefs.categories.approval = bool(raw.waiting, prefs.categories.approval)
    prefs.categories.question = bool(raw.waiting, prefs.categories.approval)
    touched = true
  }
  return touched ? prefs : undefined
}

/** Turn one UI group on or off, writing every category it owns. */
export function setGroup(prefs, group, enabled) {
  const categories = GROUPS[group]
  if (categories === undefined) return prefs
  for (const category of categories) prefs.categories[category] = enabled === true
  return prefs
}

/** Whether the whole group reads as on (all of its categories are on). */
export function groupEnabled(prefs, group) {
  const categories = GROUPS[group]
  if (categories === undefined) return false
  return categories.every((category) => prefs.categories[category] === true)
}

// ── quiet hours ───────────────────────────────────────────────────────────

function clockMinutes(clock) {
  const [hour, minute] = clock.split(':').map(Number)
  return hour * 60 + minute
}

/**
 * Whether the local wall clock sits inside the configured window.
 *
 * The window may cross midnight (`22:00`–`08:00`): comparing raw minute counts
 * would invert it, so a `from > to` window is "at or after from, or before to".
 *
 * @param prefs - normalized preferences.
 * @param hour - local hour 0–23.
 * @param minute - local minute 0–59.
 */
export function inQuietHours(prefs, hour, minute) {
  const quiet = prefs?.quietHours
  if (quiet?.enabled !== true) return false
  const from = clockMinutes(quiet.from)
  const to = clockMinutes(quiet.to)
  if (from === to) return false
  const now = (Number(hour) || 0) * 60 + (Number(minute) || 0)
  return from < to ? now >= from && now < to : now >= from || now < to
}

// ── classification ────────────────────────────────────────────────────────

/** A readable one-liner from a structured failure, without trusting its shape. */
function failureText(reason) {
  const error = reason?.error
  if (typeof error?.message === 'string' && error.message !== '') return error.message
  if (typeof error?.code === 'string' && error.code !== '') return error.code
  if (typeof reason?.message === 'string' && reason.message !== '') return reason.message
  return ''
}

/** Collapse whitespace and cut a detail line to a readable length. */
export function clipDetail(value, max = DETAIL_CHARS) {
  if (typeof value !== 'string') return ''
  const text = value.replace(/\s+/g, ' ').trim()
  if (text.length <= max) return text
  return `${truncateColumns(text, max)}`
}

/**
 * Map one session event to a fact.
 *
 * Only the event types that can produce a notification are recognized; every
 * other event returns `undefined` on the first comparison, which is what keeps
 * the per-event cost of the subscription at a single string switch.
 *
 * @param event - a `SessionEvent`.
 * @param header - the session header (only `origin` and `cwd` are read).
 * @returns a fact, an approval tombstone (`clearApproval`), or undefined.
 */
export function classify(event, header) {
  if (event === null || typeof event !== 'object') return undefined
  const data = event.data
  switch (event.type) {
    case 'turn/start':
      return { turnStart: true, at: event.time, turn: data?.turn }
    case 'turn/end': {
      const reason = data?.reason
      const kind = typeof reason?.kind === 'string' ? reason.kind : 'unknown'
      if (header?.origin === 'subagent') {
        return { category: 'subagent', at: event.time, turn: data?.turn, turnKind: kind, detail: kind }
      }
      const category = TURN_CATEGORY[kind] ?? 'aborted'
      return {
        category,
        at: event.time,
        turn: data?.turn,
        turnKind: kind,
        cause: typeof reason?.reason?.kind === 'string' ? reason.reason.kind : undefined,
        detail: category === 'error' ? failureText(reason) : '',
        interrupted: kind === 'interrupted',
      }
    }
    case 'approval/asked': {
      if (typeof data?.id !== 'string') return undefined
      return {
        category: 'approval',
        at: event.time,
        approvalId: data.id,
        detail: clipDetail(data.reason, 60),
        toolName: typeof data.toolName === 'string' ? data.toolName : '',
      }
    }
    case 'approval/decided': {
      if (typeof data?.id !== 'string') return undefined
      return { clearApproval: data.id, at: event.time }
    }
    case 'job/settled': {
      if (typeof data?.jobId !== 'string') return undefined
      return {
        category: 'job',
        at: event.time,
        jobId: data.jobId,
        jobLabel: clipDetail(data.label, 60),
        status: typeof data.status === 'string' ? data.status : 'completed',
      }
    }
    default:
      return undefined
  }
}

// ── decision ──────────────────────────────────────────────────────────────

/**
 * Decide what one fact should produce.
 *
 * Order matters and is the contract: a disabled switch beats quiet hours, quiet
 * hours beat none of the "you must act" categories, a user watching that very
 * session beats a completion but never an approval request, and a duplicate
 * beats everything that would have been delivered.
 *
 * @param fact - a classified fact with `category`.
 * @param env - `{ prefs, at, quiet, watching, lastShownAt, digestOpenAt }`.
 * @returns `{ deliver: 'toast' | 'digest' | 'skip', reason, silent }`.
 */
export function plan(fact, env) {
  const prefs = env.prefs
  const category = fact.category
  const silent = env.quiet === true && (category === 'approval' || category === 'question')
  const decide = (deliver, reason) => ({ deliver, reason, silent })

  if (prefs.enabled !== true) return decide('skip', 'disabled')
  if (prefs.categories[category] !== true) return decide('skip', 'category-off')
  const needsUser = category === 'approval' || category === 'question'
  if (env.quiet === true && !needsUser) return decide('skip', 'quiet-hours')
  if (prefs.focusSuppression !== false && env.watching === true && COMPLETION_CATEGORIES.has(category)) {
    return decide('skip', 'watching')
  }

  const last = Number(env.lastShownAt)
  const window = DEDUPE_MS[category] ?? 15_000
  if (Number.isFinite(last) && env.at - last < window) return decide('skip', 'duplicate')

  if (prefs.coalesce === true && category === 'completed') {
    const opened = Number(env.digestOpenAt)
    if (Number.isFinite(opened) && env.at - opened < COALESCE_MS) return decide('digest', 'coalesced')
  }
  return decide('toast', 'ok')
}

/** The dedupe key: per session and per category, never per title. */
export function dedupeKey(sessionId, category) {
  return `${sessionId}\u0000${category}`
}

// ── toast identity ────────────────────────────────────────────────────────

/** FNV-1a, 32 bit — enough to keep toast tags apart without a dependency. */
export function shortHash(text, length = 8) {
  let hash = 0x811c9dc5
  const value = String(text)
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0').slice(0, length)
}

/** Category → base tag. Short because Windows caps a toast tag at 16 chars. */
const TAG_OF = Object.freeze({
  completed: 'done',
  error: 'err',
  aborted: 'abo',
  blocked: 'blk',
  maxTokens: 'mx',
  approval: 'ap',
  question: 'qu',
  job: 'jb',
  subagent: 'sb',
})

/**
 * The `Tag`/`Group` pair that decides whether a new toast replaces an old one.
 *
 * Windows replaces a notification when both the tag and the group match. Two
 * rules follow from that: completion toasts share one identity (so a burst
 * collapses into the digest instead of stacking), and everything that is tied
 * to a specific session or request gets its own identity (so a repeated error
 * updates that session's toast, and an approval reminder replaces the original
 * request instead of adding a second one).
 *
 * @param fact - a classified fact plus the ids the caller resolved.
 * @returns `{ tag, group }`, both ASCII and within Windows' length limits.
 */
export function toastIdentity(fact) {
  const category = fact.category
  const group = `s${shortHash(fact.sessionId ?? '', 8)}`
  if (category === 'completed') return { tag: 'done', group: 'digest' }
  const base = TAG_OF[category] ?? 'evt'
  const scoped = category === 'approval'
    ? fact.approvalId
    : category === 'job'
      ? fact.jobId
      : category === 'question'
        ? fact.questionId ?? fact.sessionId
        : fact.sessionId
  return { tag: `${base}${shortHash(scoped ?? '', 6)}`, group }
}

// ── labels ────────────────────────────────────────────────────────────────

/** East Asian wide characters occupy two terminal columns. */
function isWide(codePoint) {
  return (
    (codePoint >= 0x1100 && codePoint <= 0x115f) ||
    (codePoint >= 0x2e80 && codePoint <= 0x303e) ||
    (codePoint >= 0x3041 && codePoint <= 0x33ff) ||
    (codePoint >= 0x3400 && codePoint <= 0x4dbf) ||
    (codePoint >= 0x4e00 && codePoint <= 0x9fff) ||
    (codePoint >= 0xa000 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7a3) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe30 && codePoint <= 0xfe6f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1f300 && codePoint <= 0x1f64f) ||
    (codePoint >= 0x1f900 && codePoint <= 0x1f9ff) ||
    (codePoint >= 0x20000 && codePoint <= 0x3fffd)
  )
}

/** Display width of a string in terminal columns. */
export function displayWidth(text) {
  let width = 0
  for (const char of String(text)) width += isWide(char.codePointAt(0)) ? 2 : 1
  return width
}

/**
 * Cut text to at most `columns` display columns, appending `…`.
 *
 * Counting UTF-16 code units (what `String#slice` does) renders "…" mid-toast
 * for CJK titles: nine Chinese characters are already 18 columns.
 */
export function truncateColumns(text, columns = LABEL_COLUMNS) {
  const value = String(text)
  if (displayWidth(value) <= columns) return value
  let width = 0
  let output = ''
  const budget = Math.max(1, columns - 1)
  for (const char of value) {
    const size = isWide(char.codePointAt(0)) ? 2 : 1
    if (width + size > budget) break
    width += size
    output += char
  }
  return `${output}…`
}

/** Last path segment of a working directory, else `''`. */
function directoryName(cwd) {
  if (typeof cwd !== 'string') return ''
  const parts = cwd.split(/[\\/]+/).filter((part) => part !== '')
  return parts.length === 0 ? '' : parts[parts.length - 1]
}

/**
 * The label a notification title shows.
 *
 * The durable session title wins; a session without one falls back to its
 * working-directory name and then to the last six id characters, so a toast is
 * never titled with an empty string.
 *
 * @param session - `{ title, cwd, id }` as the host resolved it.
 * @param taken - labels already used by pending notifications.
 */
export function resolveLabel(session, taken) {
  const title = typeof session?.title === 'string' ? session.title.trim() : ''
  const id = typeof session?.id === 'string' ? session.id : ''
  const base = truncateColumns(title !== '' ? title : directoryName(session?.cwd) || id.slice(-6) || '未命名会话')
  if (taken === undefined || taken === null) return base
  if (!taken.has(base)) return base
  for (let index = 2; index < 10; index += 1) {
    const suffix = ` ${index}`
    const stem = truncateColumns(base, Math.max(1, LABEL_COLUMNS - suffix.length))
    const candidate = `${stem}${suffix}`
    if (!taken.has(candidate)) return candidate
  }
  return base
}

// ── formatting ────────────────────────────────────────────────────────────

const CAUSE_ZH = { user: '你', parent: '上级会话', hook: '钩子', disposed: 'DSH 退出', legacy: '旧版本中断' }
const CAUSE_EN = { user: 'you', parent: 'the parent session', hook: 'a hook', disposed: 'DSH exit', legacy: 'a legacy interrupt' }
const STATUS_ZH = { completed: '完成', failed: '失败', killed: '已终止' }
const STATUS_EN = { completed: 'finished', failed: 'failed', killed: 'stopped' }
const STOP_ZH = { completed: '已结束', aborted: '已取消', error: '出错', 'max-tokens': '触及上限', refusal: '被拒绝' }
const STOP_EN = { completed: 'finished', aborted: 'cancelled', error: 'failed', 'max-tokens': 'hit a limit', refusal: 'refused' }

/** "3 分 12 秒" from milliseconds; empty when the duration is unknown. */
export function formatDuration(ms, lang) {
  if (!Number.isFinite(ms) || ms < 1000) return ''
  const total = Math.round(ms / 1000)
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  if (lang === 'en') {
    if (minutes === 0) return `${seconds}s`
    return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`
  }
  if (minutes === 0) return `${seconds} 秒`
  return seconds === 0 ? `${minutes} 分钟` : `${minutes} 分 ${seconds} 秒`
}

/**
 * Build the notification a fact produces.
 *
 * The copy lives here — not in the client — because the host process is what
 * speaks to the operating system, and the page may be closed. `lang` follows
 * the last locale the page reported; `zh` is the fallback.
 *
 * @param fact - the classified fact.
 * @param label - the resolved session label.
 * @param options - `{ lang, durationMs, titles, count }`.
 * @returns `{ title, body }`.
 */
export function compose(fact, label, options = {}) {
  const lang = options.lang === 'en' ? 'en' : 'zh'
  const cause = (lang === 'en' ? CAUSE_EN : CAUSE_ZH)[fact.cause] ?? ''
  const duration = formatDuration(options.durationMs, lang)
  switch (fact.category) {
    case 'completed':
      return {
        title: lang === 'en' ? `“${label}” finished` : `「${label}」任务完成`,
        body: lang === 'en'
          ? duration === '' ? 'The reply is complete. Back to DSH.' : `Took ${duration}. Back to DSH.`
          : duration === '' ? '回复结束，回到 DSH 查看。' : `用时 ${duration}，回到 DSH 查看。`,
      }
    case 'error':
      return {
        title: lang === 'en' ? `“${label}” failed` : `「${label}」任务出错`,
        body: clipDetail(fact.detail, 120) || (lang === 'en' ? 'This turn failed. Back to DSH.' : '本轮执行出错，回到 DSH 查看。'),
      }
    case 'aborted':
      return {
        title: lang === 'en' ? `“${label}” cancelled` : `「${label}」已取消`,
        body: lang === 'en'
          ? cause === '' ? 'This turn ended before finishing.' : `Cancelled by ${cause}.`
          : cause === '' ? '本轮未完成就结束了。' : `由${cause}取消了本轮执行。`,
      }
    case 'blocked':
      return {
        title: lang === 'en' ? `“${label}” blocked` : `「${label}」本轮被拦截`,
        body: lang === 'en' ? 'A policy blocked this turn. Back to DSH.' : '有策略拦截了本轮执行，回到 DSH 查看。',
      }
    case 'maxTokens':
      return {
        title: lang === 'en' ? `“${label}” hit the token ceiling` : `「${label}」触及输出上限`,
        body: lang === 'en' ? 'This turn stopped at the output limit.' : '本轮到输出上限结束。',
      }
    case 'approval': {
      const tool = typeof fact.toolName === 'string' && fact.toolName !== '' ? fact.toolName : ''
      const detail = clipDetail(fact.detail, 80)
      if (lang === 'en') {
        return {
          title: options.reminder === true ? `“${label}” still waits for your approval` : `“${label}” waits for your approval`,
          body: tool === '' ? 'A tool needs permission. Back to DSH.' : detail === '' ? `${tool} needs permission. Back to DSH.` : `${tool}: ${detail}`,
        }
      }
      return {
        title: options.reminder === true ? `「${label}」仍在等你授权` : `「${label}」等你授权`,
        body: tool === '' ? '有工具请求权限，回到 DSH 处理。' : detail === '' ? `${tool} 请求权限，回到 DSH 处理。` : `${tool}：${detail}`,
      }
    }
    case 'question': {
      const question = clipDetail(fact.detail, 80)
      if (lang === 'en') {
        return {
          title: `“${label}” waits for your answer`,
          body: question === '' ? 'A question waits for you. Back to DSH.' : question,
        }
      }
      return {
        title: `「${label}」等你回答`,
        body: question === '' ? '有提问等你回答，回到 DSH 处理。' : question,
      }
    }
    case 'job': {
      const word = (lang === 'en' ? STATUS_EN : STATUS_ZH)[fact.status] ?? fact.status
      const name = clipDetail(fact.jobLabel, 60)
      if (lang === 'en') {
        return {
          title: `“${label}” background job ${word}`,
          body: name === '' ? `The job ${word}. Back to DSH.` : `${name} — ${word}`,
        }
      }
      return {
        title: `「${label}」后台任务${word}`,
        body: name === '' ? `后台任务${word}，回到 DSH 查看。` : `${name} · ${word}`,
      }
    }
    case 'subagent': {
      const word = (lang === 'en' ? STOP_EN : STOP_ZH)[fact.turnKind] ?? fact.turnKind
      return {
        title: lang === 'en' ? `“${label}” subagent ${word}` : `「${label}」子智能体${word}`,
        body: lang === 'en' ? `A subagent run ended (${word}).` : `子任务已结束（${word}）。`,
      }
    }
    default:
      return {
        title: lang === 'en' ? `“${label}” finished` : `「${label}」任务完成`,
        body: lang === 'en' ? 'Back to DSH.' : '回到 DSH 查看。',
      }
  }
}

/**
 * The replacement toast for a burst of completions.
 *
 * @param count - how many sessions finished inside the window.
 * @param labels - their labels, newest first.
 * @param lang - `zh` or `en`.
 */
export function composeDigest(count, labels, lang) {
  const listed = labels.slice(0, 4).join(lang === 'en' ? ', ' : '、')
  const more = labels.length > 4 ? (lang === 'en' ? ` +${labels.length - 4}` : ` 等 ${labels.length} 个`) : ''
  return lang === 'en'
    ? { title: `${count} sessions finished`, body: `${listed}${more} — back to DSH.` }
    : { title: `${count} 个会话已完成`, body: `${listed}${more}，回到 DSH 查看。` }
}

/** Whether a category belongs to the "the turn ended" family. */
export function isCompletionCategory(category) {
  return COMPLETION_CATEGORIES.has(category)
}
