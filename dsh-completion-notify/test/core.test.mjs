/**
 * Pure-core tests: classification, preference folding and migration, quiet
 * hours, the decision order, label width handling, and the notification copy.
 *
 * Hermetic — nothing here touches the host, the file system, or the OS; the
 * module under test imports no `node:` builtin at all.
 *
 * Run: node dsh-completion-notify/test/core.test.mjs
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CATEGORIES,
  COALESCE_MS,
  GROUP_OF,
  GROUPS,
  LABEL_COLUMNS,
  classify,
  clipDetail,
  compose,
  composeDigest,
  dedupeKey,
  defaultPrefs,
  displayWidth,
  formatDuration,
  groupEnabled,
  inQuietHours,
  isCompletionCategory,
  migrateLegacy,
  normalizePrefs,
  plan,
  resolveLabel,
  setGroup,
  shortHash,
  toastIdentity,
  truncateColumns,
} from '../core.js'

/** A prefs model with one override applied, for decision tests. */
function prefsWith(patch) {
  const prefs = defaultPrefs()
  return normalizePrefs(Object.assign({}, prefs, patch))
}

/** The env a plan() call needs, with sensible defaults. */
function env(patch = {}) {
  return {
    prefs: defaultPrefs(),
    at: 1_000_000,
    quiet: false,
    watching: false,
    lastShownAt: undefined,
    digestOpenAt: undefined,
    ...patch,
  }
}

test('every category belongs to exactly one UI group', () => {
  assert.deepEqual(Object.keys(GROUPS).sort(), ['background', 'done', 'subagent', 'trouble', 'waiting'])
  for (const category of CATEGORIES) {
    assert.equal(typeof GROUP_OF[category], 'string', category)
  }
  assert.equal(Object.keys(GROUP_OF).length, CATEGORIES.length)
})

test('a turn end maps every reason kind to its category', () => {
  const cases = [
    ['completed', 'completed'],
    ['error', 'error'],
    ['aborted', 'aborted'],
    ['blocked', 'blocked'],
    ['max-tokens', 'maxTokens'],
    ['interrupted', 'aborted'],
    ['forked', 'aborted'],
    ['something-new', 'aborted'],
  ]
  for (const [kind, expected] of cases) {
    const fact = classify({ type: 'turn/end', time: 5, data: { turn: 1, reason: { kind } } }, {})
    assert.equal(fact.category, expected, kind)
  }
})

test('an unknown turn reason keeps the raw kind for the toast body', () => {
  const fact = classify({ type: 'turn/end', time: 5, data: { reason: { kind: 'something-new' } } }, {})
  assert.equal(fact.turnKind, 'something-new')
  assert.equal(isCompletionCategory(fact.category), true)
})

test('an error turn carries a readable failure line', () => {
  const fact = classify(
    { type: 'turn/end', time: 1, data: { reason: { kind: 'error', error: { message: 'connection reset', code: 'UNKNOWN' } } } },
    {},
  )
  assert.equal(fact.detail, 'connection reset')

  const coded = classify({ type: 'turn/end', time: 1, data: { reason: { kind: 'error', error: { code: 'TOOL_ACTIVATION_FAILED' } } } }, {})
  assert.equal(coded.detail, 'TOOL_ACTIVATION_FAILED')
})

test('an abort keeps its cancel cause', () => {
  const fact = classify({ type: 'turn/end', time: 1, data: { reason: { kind: 'aborted', reason: { kind: 'user' } } } }, {})
  assert.equal(fact.cause, 'user')
})

test('a subagent turn end is its own category, never a main-session completion', () => {
  const fact = classify(
    { type: 'turn/end', time: 1, data: { reason: { kind: 'completed' } } },
    { origin: 'subagent' },
  )
  assert.equal(fact.category, 'subagent')
  assert.equal(fact.turnKind, 'completed')
})

test('approval events classify into a fact and a tombstone', () => {
  const asked = classify(
    { type: 'approval/asked', time: 3, data: { id: 'a1', toolName: 'pwsh', reason: 'runs a command' } },
    {},
  )
  assert.equal(asked.category, 'approval')
  assert.equal(asked.approvalId, 'a1')
  assert.equal(asked.toolName, 'pwsh')
  assert.equal(asked.detail, 'runs a command')

  const decided = classify({ type: 'approval/decided', time: 4, data: { id: 'a1', outcome: 'allowed-once' } }, {})
  assert.equal(decided.clearApproval, 'a1')
  assert.equal(decided.category, undefined)
})

test('a settled job classifies with its label and status', () => {
  const fact = classify(
    { type: 'job/settled', time: 9, data: { jobId: 'shell-1', label: 'pnpm test', status: 'failed', cause: 'producer' } },
    {},
  )
  assert.equal(fact.category, 'job')
  assert.equal(fact.jobLabel, 'pnpm test')
  assert.equal(fact.status, 'failed')
})

test('every other session event is ignored on the first comparison', () => {
  for (const type of ['assistant/message', 'tool/result', 'step/start', 'user/message', 'session/title', undefined]) {
    assert.equal(classify({ type, time: 1, data: {} }, {}), undefined, String(type))
  }
  assert.equal(classify(null, {}), undefined)
})

test('a turn start is a timing fact, not a notification', () => {
  const fact = classify({ type: 'turn/start', time: 42, data: { turn: 3 } }, {})
  assert.equal(fact.turnStart, true)
  assert.equal(fact.turn, 3)
  assert.equal(fact.category, undefined)
})

test('toast identity replaces within a scope and separates scopes', () => {
  const done = toastIdentity({ category: 'completed', sessionId: 'session-a' })
  assert.deepEqual(done, { tag: 'done', group: 'digest' })

  const errA = toastIdentity({ category: 'error', sessionId: 'session-a' })
  const errA2 = toastIdentity({ category: 'error', sessionId: 'session-a' })
  const errB = toastIdentity({ category: 'error', sessionId: 'session-b' })
  assert.deepEqual(errA, errA2)
  assert.notEqual(errA.group, errB.group)
  assert.match(errA.tag, /^err[0-9a-f]{6}$/u)

  const approval = toastIdentity({ category: 'approval', sessionId: 'session-a', approvalId: 'call-17' })
  assert.match(approval.tag, /^ap[0-9a-f]{6}$/u)
  assert.equal(approval.group, errA.group)
  assert.notEqual(approval.tag, toastIdentity({ category: 'approval', sessionId: 'session-a', approvalId: 'call-18' }).tag)

  for (const fact of [done, errA, approval, toastIdentity({ category: 'job', sessionId: 's', jobId: 'shell-1' })]) {
    assert.ok(fact.tag.length <= 16, fact.tag)
    assert.ok(fact.group.length <= 64, fact.group)
    assert.match(`${fact.tag}${fact.group}`, /^[a-z0-9]+$/u)
  }
  assert.equal(shortHash('session-a').length, 8)
  assert.equal(shortHash('session-a'), shortHash('session-a'))
  assert.notEqual(shortHash('session-a'), shortHash('session-b'))
})

test('preferences fold garbage back to shipped defaults', () => {
  const prefs = normalizePrefs({ enabled: 'yes', quietHours: { from: '99:99' }, categories: { completed: 0 } })
  assert.equal(prefs.enabled, true)
  assert.equal(prefs.quietHours.from, '22:00')
  assert.equal(prefs.categories.completed, true)
  assert.deepEqual(Object.keys(prefs.categories).sort(), [...CATEGORIES].sort())
  assert.equal(normalizePrefs(undefined).enabled, true)
  assert.equal(normalizePrefs(null).categories.job, true)
})

test('preferences keep valid fields and clamp the reminder window', () => {
  const prefs = normalizePrefs({
    enabled: false,
    revision: 7,
    categories: { subagent: true, job: false },
    quietHours: { enabled: true, from: '7:05', to: '23:59' },
    approvalReminder: { enabled: false, minutes: 90 },
    coalesce: false,
    focusSuppression: false,
  })
  assert.equal(prefs.enabled, false)
  assert.equal(prefs.revision, 7)
  assert.equal(prefs.categories.subagent, true)
  assert.equal(prefs.categories.job, false)
  assert.equal(prefs.quietHours.from, '07:05')
  assert.equal(prefs.approvalReminder.minutes, 3)
  assert.equal(prefs.approvalReminder.enabled, false)
  assert.equal(prefs.coalesce, false)
  assert.equal(prefs.focusSuppression, false)
})

test('a 1.0 preference survives the upgrade', () => {
  const single = migrateLegacy({ enabled: false })
  assert.equal(single.enabled, false)

  const dual = migrateLegacy({ completes: true, waiting: false })
  assert.equal(dual.enabled, true)
  assert.equal(dual.categories.completed, true)
  assert.equal(dual.categories.approval, false)
  assert.equal(dual.categories.question, false)

  const both = migrateLegacy({ completes: false, waiting: false })
  assert.equal(both.enabled, false)

  assert.equal(migrateLegacy(undefined), undefined)
  assert.equal(migrateLegacy({ unrelated: 1 }), undefined)
})

test('groups write every category they own', () => {
  const prefs = defaultPrefs()
  assert.equal(groupEnabled(prefs, 'waiting'), true)
  setGroup(prefs, 'waiting', false)
  assert.equal(groupEnabled(prefs, 'waiting'), false)
  assert.equal(prefs.categories.approval, false)
  assert.equal(prefs.categories.question, false)
  assert.equal(prefs.categories.completed, true)
  setGroup(prefs, 'background', true)
  assert.equal(groupEnabled(prefs, 'background'), true)
  assert.equal(prefs.categories.job, true)
  assert.equal(prefs.categories.subagent, false)
  setGroup(prefs, 'subagent', true)
  assert.equal(prefs.categories.subagent, true)
  assert.equal(setGroup(prefs, 'nope', true), prefs)
})

test('quiet hours work for same-day and cross-midnight windows', () => {
  const day = normalizePrefs({ quietHours: { enabled: true, from: '09:00', to: '17:00' } })
  assert.equal(inQuietHours(day, 8, 59), false)
  assert.equal(inQuietHours(day, 9, 0), true)
  assert.equal(inQuietHours(day, 16, 59), true)
  assert.equal(inQuietHours(day, 17, 0), false)

  const night = normalizePrefs({ quietHours: { enabled: true, from: '22:00', to: '08:00' } })
  assert.equal(inQuietHours(night, 23, 30), true)
  assert.equal(inQuietHours(night, 0, 1), true)
  assert.equal(inQuietHours(night, 7, 59), true)
  assert.equal(inQuietHours(night, 8, 0), false)
  assert.equal(inQuietHours(night, 12, 0), false)

  const off = normalizePrefs({ quietHours: { enabled: false, from: '00:00', to: '23:59' } })
  assert.equal(inQuietHours(off, 12, 0), false)

  const empty = normalizePrefs({ quietHours: { enabled: true, from: '10:00', to: '10:00' } })
  assert.equal(inQuietHours(empty, 10, 0), false)
})

test('the decision order is the contract', () => {
  const fact = { category: 'completed', at: 1_000_000 }

  assert.equal(plan(fact, env({ prefs: prefsWith({ enabled: false }) })).reason, 'disabled')
  assert.equal(
    plan(fact, env({ prefs: prefsWith({ categories: { completed: false } }) })).reason,
    'category-off',
  )

  const quiet = plan(fact, env({ quiet: true }))
  assert.equal(quiet.deliver, 'skip')
  assert.equal(quiet.reason, 'quiet-hours')

  const watching = plan(fact, env({ watching: true }))
  assert.equal(watching.reason, 'watching')
  const watchingOff = plan(fact, env({ watching: true, prefs: prefsWith({ focusSuppression: false }) }))
  assert.equal(watchingOff.deliver, 'toast')

  const duplicate = plan(fact, env({ lastShownAt: 1_000_000 - 5_000 }))
  assert.equal(duplicate.reason, 'duplicate')
  const stale = plan(fact, env({ lastShownAt: 1_000_000 - 15_000 }))
  assert.equal(stale.deliver, 'toast')
})

test('a completion never swallows the approval that follows it', () => {
  // The 1.0 plugin keyed its dedupe on the title, so an approval asked right
  // after a completion for the same session was dropped. The key is now
  // (session, category), so both survive.
  const sessionId = 'session-1'
  const completedKey = dedupeKey(sessionId, 'completed')
  const approvalKey = dedupeKey(sessionId, 'approval')
  assert.notEqual(completedKey, approvalKey)
  assert.equal(dedupeKey(sessionId, 'completed'), dedupeKey(sessionId, 'completed'))
})

test('approvals and questions are never silenced by the focus rule', () => {
  for (const category of ['approval', 'question']) {
    const decision = plan({ category, at: 1 }, env({ watching: true }))
    assert.equal(decision.deliver, 'toast', category)
  }
})

test('quiet hours keep "waiting for you" categories but make them silent', () => {
  for (const category of ['approval', 'question']) {
    const decision = plan({ category, at: 1 }, env({ quiet: true }))
    assert.equal(decision.deliver, 'toast', category)
    assert.equal(decision.silent, true, category)
  }
  const completion = plan({ category: 'error', at: 1 }, env({ quiet: true }))
  assert.equal(completion.deliver, 'skip')
  assert.equal(completion.silent, false)
})

test('simultaneous completions collapse into a digest', () => {
  const first = plan({ category: 'completed', at: 10_000 }, env({ at: 10_000 }))
  assert.equal(first.deliver, 'toast')

  const second = plan({ category: 'completed', at: 10_000 + COALESCE_MS - 1 }, env({ at: 10_000 + COALESCE_MS - 1, digestOpenAt: 10_000 }))
  assert.equal(second.deliver, 'digest')

  const later = plan({ category: 'completed', at: 10_000 + COALESCE_MS }, env({ at: 10_000 + COALESCE_MS, digestOpenAt: 10_000 }))
  assert.equal(later.deliver, 'toast')

  const off = plan(
    { category: 'completed', at: 10_500 },
    env({ at: 10_500, digestOpenAt: 10_000, prefs: prefsWith({ coalesce: false }) }),
  )
  assert.equal(off.deliver, 'toast')
})

test('the digest names the sessions that finished', () => {
  const zh = composeDigest(3, ['修复登录', '整理文档', '跑测试'], 'zh')
  assert.equal(zh.title, '3 个会话已完成')
  assert.match(zh.body, /修复登录、整理文档、跑测试/u)

  const more = composeDigest(6, ['a', 'b', 'c', 'd', 'e', 'f'], 'en')
  assert.equal(more.title, '6 sessions finished')
  assert.match(more.body, /\+2/u)
})

test('labels count CJK as two columns and truncate there', () => {
  assert.equal(displayWidth('abc'), 3)
  assert.equal(displayWidth('修复登录'), 8)
  assert.equal(displayWidth('修复 login'), 10)

  const short = '修复登录'
  assert.equal(truncateColumns(short), short)

  const long = '把安装文档重写成中文版本并补齐截图说明'
  const cut = truncateColumns(long, LABEL_COLUMNS)
  assert.ok(cut.endsWith('…'), cut)
  assert.ok(displayWidth(cut) <= LABEL_COLUMNS, `${displayWidth(cut)} > ${LABEL_COLUMNS}`)

  const ascii = 'a'.repeat(50)
  assert.equal(displayWidth(truncateColumns(ascii, 10)), 10)
})

test('labels fall back title → directory → id suffix', () => {
  assert.equal(resolveLabel({ title: ' 优化安装文档 ', cwd: 'D:/work/demo', id: 'session-abcdef' }), '优化安装文档')
  assert.equal(resolveLabel({ title: '', cwd: 'D:/work/demo', id: 'session-abcdef' }), 'demo')
  assert.equal(resolveLabel({ title: '', cwd: undefined, id: 'session-abcdef' }), 'abcdef')
  assert.equal(resolveLabel({}), '未命名会话')
})

test('duplicate labels inside one batch get a suffix', () => {
  const taken = new Set(['demo'])
  assert.equal(resolveLabel({ title: 'demo' }, taken), 'demo 2')
  taken.add('demo 2')
  assert.equal(resolveLabel({ title: 'demo' }, taken), 'demo 3')
  assert.equal(resolveLabel({ title: 'demo' }, new Set()), 'demo')
})

test('copy renders every category in both languages', () => {
  const cases = [
    [{ category: 'completed' }, '任务完成', 'finished'],
    [{ category: 'error', detail: 'boom' }, '任务出错', 'failed'],
    [{ category: 'aborted', cause: 'user' }, '已取消', 'cancelled'],
    [{ category: 'blocked' }, '本轮被拦截', 'blocked'],
    [{ category: 'maxTokens' }, '输出上限', 'token ceiling'],
    [{ category: 'approval', toolName: 'pwsh', detail: 'runs rm' }, '等你授权', 'approval'],
    [{ category: 'question', detail: '用哪个分支？' }, '等你回答', 'answer'],
    [{ category: 'job', jobLabel: 'pnpm test', status: 'failed' }, '后台任务失败', 'background job failed'],
    [{ category: 'subagent', turnKind: 'completed' }, '子智能体', 'subagent'],
  ]
  for (const [fact, zhNeedle, enNeedle] of cases) {
    const zh = compose(fact, '演示', { lang: 'zh' })
    const en = compose(fact, 'demo', { lang: 'en' })
    assert.match(zh.title, new RegExp(zhNeedle, 'u'), `${fact.category} zh: ${zh.title}`)
    assert.match(en.title, new RegExp(enNeedle, 'iu'), `${fact.category} en: ${en.title}`)
    assert.ok(zh.body.length > 0, fact.category)
    assert.ok(en.body.length > 0, fact.category)
  }
})

test('copy carries counts, durations and defaults', () => {
  assert.equal(
    compose({ category: 'completed' }, '演示', { lang: 'zh', durationMs: 192_000 }).body,
    '用时 3 分 12 秒，回到 DSH 查看。',
  )
  assert.equal(compose({ category: 'completed' }, '演示', { lang: 'zh' }).body, '回复结束，回到 DSH 查看。')
  assert.equal(compose({ category: 'aborted' }, '演示', { lang: 'zh' }).body, '本轮未完成就结束了。')
  assert.equal(compose({ category: 'error' }, '演示', { lang: 'zh' }).body, '本轮执行出错，回到 DSH 查看。')
  assert.equal(compose({ category: 'job', status: 'completed' }, '演示', { lang: 'zh' }).title, '「演示」后台任务完成')
  assert.equal(compose({}, '演示', { lang: 'zh' }).title, '「演示」任务完成')
})

test('durations render below a second as absent', () => {
  assert.equal(formatDuration(undefined, 'zh'), '')
  assert.equal(formatDuration(999, 'zh'), '')
  assert.equal(formatDuration(1_000, 'zh'), '1 秒')
  assert.equal(formatDuration(60_000, 'zh'), '1 分钟')
  assert.equal(formatDuration(60_000, 'en'), '1m')
  assert.equal(formatDuration(62_000, 'en'), '1m 2s')
})

test('detail lines are flattened and cut', () => {
  assert.equal(clipDetail('  a \n b\tc  '), 'a b c')
  assert.equal(clipDetail(undefined), '')
  const long = clipDetail('x'.repeat(200), 10)
  assert.ok(long.length <= 10, long)
  assert.ok(long.endsWith('…'))
})
