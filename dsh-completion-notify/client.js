/**
 * Completion Notify — the browser half.
 *
 * Detection and delivery live in the host half: it watches the Session log and
 * drives the OS notifier, so a finished turn still reaches the user while this
 * page is covered, minimized, or closed.
 *
 * This half does two things and nothing else:
 *  - draws the preference row in Settings → General (one switch, an expandable
 *    panel with the category switches, quiet hours, delivery health, and the
 *    last few notifications);
 *  - reports window focus and the visible Session, so the host can tell "the
 *    user is reading that answer" apart from "the user is in another app".
 *
 * Built artifact format: the Client module system executes only the factory
 * below and materializes it lazily. React comes from the platform module table.
 *
 * @module @local/dsh-completion-notify/client
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-completion-notify',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    const NS = 'completionNotify'
    const ROUTE = '/completion-notify'
    const PREF_KEY = 'dsh.completion-notify.v1'
    const NOTICE_MS = 5000
    const HEARTBEAT_MS = 60000
    const RECENT_SHOWN = 5

    const zh = {
      'row.title': '任务完成与等待确认通知',
      'row.description':
        '会话跑完任务、出错，或卡在等你授权 / 回答时，由 DSH 主进程弹出系统通知，标题写明是哪个会话。页面关掉也会提醒；你正看着这个会话时不打扰。',
      'state.loading': '正在读取设置…',
      'state.unavailable': '通知设置不可用：DSH 主进程没有响应。',
      'state.on': '已开启：这些事件会发送系统通知。',
      'state.off': '已关闭：不再发送系统通知。',
      'state.persistFailed': '设置已生效，但没能写入磁盘；重启后会回到默认值。',
      'state.saveFailed': '保存失败：{reason}',
      'action.test': '发送测试通知',
      'action.testing': '正在发送…',
      'action.testOk': '已发送（{ms} ms）。',
      'action.testFailed': '发送失败：{reason}',
      'action.more': '更多设置',
      'action.less': '收起设置',
      'section.categories': '提醒哪些事件',
      'group.done': '任务完成',
      'group.trouble': '出错与中断',
      'group.waiting': '等你处理',
      'group.background': '后台任务',
      'group.subagent': '子智能体',
      'quiet.title': '静音时段',
      'quiet.description': '这段时间里只保留等你处理的提醒，并且不发声。',
      'quiet.from': '从',
      'quiet.to': '到',
      'health.mode.warm': '常驻就绪',
      'health.mode.idle': '按需启动',
      'health.mode.unavailable': '不可用',
      'health.os.enabled': '系统通知已开启',
      'health.os.disabled': 'Windows 里关闭了 DSH 的通知',
      'health.os.unknown': '系统通知状态未知',
      'health.last': '最近一次 {ms} ms',
      'health.error': '最近错误：{error}',
      'recent.title': '最近通知',
      'recent.empty': '还没有发过通知。',
      'recent.suppressed': '未发送（{reason}）',
      'recent.delivered': '已发送',
      'test.label': '示例会话',
      'test.category': '测试',
      'category.completed': '完成',
      'category.error': '出错',
      'category.aborted': '取消',
      'category.blocked': '拦截',
      'category.maxTokens': '上限',
      'category.approval': '授权',
      'category.question': '提问',
      'category.job': '后台',
      'category.subagent': '子智能体',
      'category.test': '测试',
      'reason.watching': '你正在看这个会话',
      'reason.quiet-hours': '静音时段',
      'reason.disabled': '开关已关',
      'reason.category-off': '该类别已关',
      'reason.duplicate': '与刚发过的重复',
      'reason.os-disabled': '系统通知被关闭',
      'reason.coalesced': '合并进突发摘要',
      'reason.reminder': '授权提醒',
    }

    const en = {
      'row.title': 'Notify on completion and approval requests',
      'row.description':
        'Send a system notification when a Session finishes, errors, or waits for your approval or answer. The title names the Session; it still arrives with the page closed, and stays quiet while you are reading that Session.',
      'state.loading': 'Reading settings…',
      'state.unavailable': 'Notification settings are unavailable: the DSH host did not answer.',
      'state.on': 'On: these events send a system notification.',
      'state.off': 'Off: no notifications are sent.',
      'state.persistFailed': 'Applied, but not written to disk; defaults return after a restart.',
      'state.saveFailed': 'Could not save: {reason}',
      'action.test': 'Send a test notification',
      'action.testing': 'Sending…',
      'action.testOk': 'Sent in {ms} ms.',
      'action.testFailed': 'Could not send: {reason}',
      'action.more': 'More settings',
      'action.less': 'Hide settings',
      'section.categories': 'What to notify about',
      'group.done': 'Task finished',
      'group.trouble': 'Errors and stops',
      'group.waiting': 'Waiting for you',
      'group.background': 'Background work',
      'group.subagent': 'Subagents',
      'quiet.title': 'Quiet hours',
      'quiet.description': 'Only "waiting for you" gets through, and it stays silent.',
      'quiet.from': 'From',
      'quiet.to': 'To',
      'health.mode.warm': 'Ready',
      'health.mode.idle': 'Starts on demand',
      'health.mode.unavailable': 'Unavailable',
      'health.os.enabled': 'System notifications are on',
      'health.os.disabled': 'DSH notifications are off in Windows',
      'health.os.unknown': 'System notification state unknown',
      'health.last': 'Last delivery {ms} ms',
      'health.error': 'Last error: {error}',
      'recent.title': 'Recent notifications',
      'recent.empty': 'Nothing sent yet.',
      'recent.suppressed': 'Not sent ({reason})',
      'recent.delivered': 'Sent',
      'test.label': 'Example session',
      'test.category': 'Test',
      'category.completed': 'finished',
      'category.error': 'failed',
      'category.aborted': 'cancelled',
      'category.blocked': 'blocked',
      'category.maxTokens': 'limit',
      'category.approval': 'approval',
      'category.question': 'question',
      'category.job': 'background',
      'category.subagent': 'subagent',
      'category.test': 'test',
      'reason.watching': 'you were reading that Session',
      'reason.quiet-hours': 'quiet hours',
      'reason.disabled': 'switched off',
      'reason.category-off': 'category off',
      'reason.duplicate': 'duplicate of a recent toast',
      'reason.os-disabled': 'notifications disabled in the OS',
      'reason.coalesced': 'folded into a burst summary',
      'reason.reminder': 'approval reminder',
    }

    /** A locale seat that cannot fail: a missing `t` degrades to the key itself. */
    function translateOf(props) {
      return typeof props?.t === 'function' ? props.t : (key) => key
    }

    /** Stand-in for a standard Hook this seat does not supply, keeping call order fixed. */
    function useAbsentSnapshot() {
      return undefined
    }

    /** The Session whose conversation is on screen, from the list's retention. */
    function mainSessionIdOf(byId) {
      if (byId === undefined || byId === null || typeof byId !== 'object') return undefined
      for (const id of Object.keys(byId)) {
        if ((byId[id]?.retainedBy?.mainView ?? 0) > 0) return id
      }
      return undefined
    }

    // ── host channel ──────────────────────────────────────────────────────

    async function request(body) {
      const response = await fetch(ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const payload = await response.json().catch(() => undefined)
      if (!response.ok) throw new Error(payload?.error?.message ?? `HTTP ${response.status}`)
      return payload
    }

    async function read() {
      const response = await fetch(ROUTE, { headers: { accept: 'application/json' } })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      return response.json()
    }

    /** Adopt a 1.0 browser preference once, then drop the old key. */
    let migrationAttempted = false
    async function migrateOnce(snapshot) {
      if (migrationAttempted || snapshot?.prefsExists !== false) return snapshot
      migrationAttempted = true
      try {
        const raw = window.localStorage.getItem(PREF_KEY)
        if (raw === null) return snapshot
        const result = await request({ op: 'migrate', prefs: JSON.parse(raw) })
        if (result?.applied === true) window.localStorage.removeItem(PREF_KEY)
        return snapshot === undefined || result?.prefs === undefined
          ? snapshot
          : { ...snapshot, prefs: result.prefs, prefsExists: true }
      } catch {
        return snapshot
      }
    }

    /** Load the snapshot; `undefined` while loading, `null` after a failure. */
    function useSnapshot() {
      const [snapshot, setSnapshot] = useState(undefined)
      const [failed, setFailed] = useState(false)
      useEffect(() => {
        let alive = true
        const load = async () => {
          try {
            const value = await migrateOnce(await read())
            if (!alive) return
            setSnapshot(value)
            setFailed(false)
          } catch {
            if (alive) setFailed(true)
          }
        }
        void load()
        const onFocus = () => {
          void load()
        }
        window.addEventListener('focus', onFocus)
        return () => {
          alive = false
          window.removeEventListener('focus', onFocus)
        }
      }, [])
      return { snapshot, failed, setSnapshot }
    }

    // ── small building blocks ─────────────────────────────────────────────

    /** The host's switch shape; round thumb, token colours only. */
    function Switch(props) {
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          'aria-checked': props.checked,
          'aria-label': props.label,
          className: 'cn-switch',
          disabled: props.disabled,
          onClick: props.onChange,
        },
        h('span', { className: 'cn-switch-thumb' }),
      )
    }

    function Field(props) {
      return h(
        'div',
        { className: 'cn-field' },
        h(
          'div',
          { className: 'cn-field-text' },
          h('div', { className: 'cn-field-label' }, props.label),
          props.hint === undefined ? null : h('div', { className: 'cn-field-hint' }, props.hint),
        ),
        props.children,
      )
    }

    function formatTime(at) {
      try {
        return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      } catch {
        return ''
      }
    }

    // ── the Settings → General row ────────────────────────────────────────

    /**
     * One preference row: master switch, a test button, and an expandable panel
     * that holds the category switches, quiet hours, delivery health, and the
     * last few notifications.
     *
     * @param props - slot props; `t` is the bound `completionNotify` dictionary.
     */
    function NotificationRow(props) {
      const t = translateOf(props)
      const { snapshot, failed, setSnapshot } = useSnapshot()
      const [open, setOpen] = useState(false)
      const [notice, setNotice] = useState(null)
      const [testing, setTesting] = useState(false)

      useEffect(() => {
        if (notice === null) return undefined
        const timer = window.setTimeout(() => setNotice(null), NOTICE_MS)
        return () => window.clearTimeout(timer)
      }, [notice])

      if (failed && snapshot === undefined) {
        return h('div', { className: 'cn-row' }, h('div', { className: 'cn-row-title' }, t('row.title')), h('div', { className: 'cn-row-description' }, t('state.unavailable')))
      }
      if (snapshot === undefined) {
        return h('div', { className: 'cn-row' }, h('div', { className: 'cn-row-title' }, t('row.title')), h('div', { className: 'cn-row-description' }, t('state.loading')))
      }

      const prefs = snapshot.prefs
      const health = snapshot.health ?? {}
      const enabled = prefs.enabled === true
      const quiet = prefs.quietHours ?? { enabled: false, from: '22:00', to: '08:00' }
      const categories = prefs.categories ?? {}
      const groups = [
        { key: 'done', categories: ['completed'] },
        { key: 'trouble', categories: ['error', 'aborted', 'blocked', 'maxTokens'] },
        { key: 'waiting', categories: ['approval', 'question'] },
        { key: 'background', categories: ['job'] },
        { key: 'subagent', categories: ['subagent'] },
      ]

      const save = async (next) => {
        try {
          const result = await request({ op: 'prefs.set', prefs: next })
          setSnapshot({ ...snapshot, prefs: result.prefs, prefsExists: true, persisted: result.persisted !== false })
          if (result.persisted === false) setNotice(t('state.persistFailed'))
          return true
        } catch (error) {
          setNotice(t('state.saveFailed', { reason: String(error?.message ?? error) }))
          return false
        }
      }

      const toggleMaster = () => {
        void save({ ...prefs, enabled: !enabled }).then((ok) => {
          if (ok) setNotice(!enabled ? t('state.on') : t('state.off'))
        })
      }

      const toggleGroup = (group) => {
        const next = { ...prefs, categories: { ...categories } }
        const on = !group.categories.every((category) => categories[category] === true)
        for (const category of group.categories) next.categories[category] = on
        void save(next)
      }

      const toggleQuiet = () => {
        void save({ ...prefs, quietHours: { ...quiet, enabled: quiet.enabled !== true } })
      }

      const setClock = (key, value) => {
        if (typeof value !== 'string' || value === '') return
        void save({ ...prefs, quietHours: { ...quiet, [key]: value } })
      }

      const test = () => {
        setTesting(true)
        void request({ op: 'test' })
          .then((result) => setNotice(result.ok === true ? t('action.testOk', { ms: result.ms ?? 0 }) : t('action.testFailed', { reason: result.reason ?? 'unknown' })))
          .catch((error) => setNotice(t('action.testFailed', { reason: String(error?.message ?? error) })))
          .finally(() => setTesting(false))
      }

      const groupOn = (group) => group.categories.every((category) => categories[category] === true)

      const mode = health.mode ?? 'idle'
      const modeText = t(`health.mode.${mode === 'warm' || mode === 'unavailable' ? mode : 'idle'}`)
      const os = health.os ?? 'unknown'
      const statusTone = mode === 'unavailable' ? 'bad' : os === 'disabled' ? 'warn' : 'ok'

      return h(
        'div',
        { className: 'cn-row cn-root' },
        h(
          'div',
          { className: 'cn-head' },
          h(
            'div',
            { className: 'cn-row-text' },
            h('div', { className: 'cn-row-title' }, t('row.title')),
            h('div', { className: 'cn-row-description' }, t('row.description')),
            notice === null ? null : h('div', { className: 'cn-row-notice', role: 'status', 'aria-live': 'polite' }, notice),
          ),
          h(Switch, { checked: enabled, label: t('row.title'), onChange: toggleMaster }),
        ),
        enabled
          ? h(
              'div',
              { className: 'cn-actions' },
              h('button', { type: 'button', className: 'cn-button', onClick: test, disabled: testing }, testing ? t('action.testing') : t('action.test')),
              h(
                'button',
                { type: 'button', className: 'cn-button cn-button-quiet', 'aria-expanded': open, onClick: () => setOpen(!open) },
                open ? t('action.less') : t('action.more'),
              ),
            )
          : null,
        open && enabled
          ? h(
              'div',
              { className: 'cn-panel' },
              h('div', { className: 'cn-panel-label' }, t('section.categories')),
              h(
                'div',
                { className: 'cn-grid' },
                groups.map((group) =>
                  h(
                    'div',
                    { className: 'cn-cell', key: group.key },
                    h('span', { className: 'cn-cell-label' }, t(`group.${group.key}`)),
                    h(Switch, { checked: groupOn(group), label: t(`group.${group.key}`), onChange: () => toggleGroup(group) }),
                  ),
                ),
              ),
              h(Field, { label: t('quiet.title'), hint: t('quiet.description') },
                h(
                  'div',
                  { className: 'cn-clocks' },
                  h(Switch, { checked: quiet.enabled === true, label: t('quiet.title'), onChange: toggleQuiet }),
                  h('input', {
                    type: 'time',
                    className: 'cn-time',
                    value: quiet.from,
                    'aria-label': `${t('quiet.title')} ${t('quiet.from')}`,
                    disabled: quiet.enabled !== true,
                    onChange: (event) => setClock('from', event.target.value),
                  }),
                  h('span', { className: 'cn-dash' }, '–'),
                  h('input', {
                    type: 'time',
                    className: 'cn-time',
                    value: quiet.to,
                    'aria-label': `${t('quiet.title')} ${t('quiet.to')}`,
                    disabled: quiet.enabled !== true,
                    onChange: (event) => setClock('to', event.target.value),
                  }),
                ),
              ),
              h(Field, { label: modeText, hint: t(`health.os.${os}`) },
                h('span', { className: `cn-dot cn-dot-${statusTone}`, 'aria-hidden': 'true' }),
              ),
              health.lastMs === undefined ? null : h('div', { className: 'cn-panel-note' }, t('health.last', { ms: health.lastMs })),
              health.lastError === undefined ? null : h('div', { className: 'cn-panel-note cn-panel-note-bad' }, t('health.error', { error: health.lastError })),
              h('div', { className: 'cn-panel-label cn-panel-label-spaced' }, t('recent.title')),
              (snapshot.recent ?? []).length === 0
                ? h('div', { className: 'cn-panel-note' }, t('recent.empty'))
                : h(
                    'ul',
                    { className: 'cn-recent' },
                    (snapshot.recent ?? []).slice(0, RECENT_SHOWN).map((entry, index) =>
                      h(
                        'li',
                        { className: 'cn-recent-item', key: `${entry.at}-${index}` },
                        h('span', { className: 'cn-recent-time' }, formatTime(entry.at)),
                        h('span', { className: 'cn-recent-category' }, t(`category.${entry.category ?? 'completed'}`)),
                        h('span', { className: 'cn-recent-label' }, entry.label ?? ''),
                        h(
                          'span',
                          { className: `cn-recent-state ${entry.delivered === true ? 'cn-recent-ok' : ''}` },
                          entry.delivered === true
                            ? t('recent.delivered')
                            : t('recent.suppressed', { reason: t(`reason.${entry.reason ?? 'disabled'}`) }),
                        ),
                      ),
                    ),
                  ),
            )
          : null,
      )
    }

    // ── focus reporter ────────────────────────────────────────────────────

    function makeClientId() {
      try {
        if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID()
      } catch {
        /* fall through */
      }
      return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
    }

    /**
     * Reports window activation and the visible Session, plus a once-a-minute
     * heartbeat so a stale report expires while the window sits in the
     * background. `pagehide` says goodbye so a closed tab stops counting at once.
     *
     * @param props - standard `useSessions`.
     */
    function FocusReporter(props) {
      const useList = typeof props?.useSessions === 'function' ? props.useSessions : useAbsentSnapshot
      const mainId = useList((snapshot) => mainSessionIdOf(snapshot?.byId))
      const latest = useRef(mainId)
      const reporter = useRef(null)
      latest.current = mainId

      useEffect(() => {
        const clientId = makeClientId()
        let lang = 'zh'
        try {
          lang = String(navigator.language ?? '').toLowerCase().startsWith('zh') ? 'zh' : 'en'
        } catch {
          lang = 'zh'
        }
        let focused = true
        try {
          focused = typeof document.hasFocus === 'function' ? document.hasFocus() : true
        } catch {
          focused = true
        }
        const report = () => {
          try {
            void fetch(ROUTE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                op: 'client.state',
                clientId,
                visible: document.visibilityState === 'visible',
                focused,
                sessionId: latest.current ?? null,
                lang,
              }),
            }).catch(() => {})
          } catch {
            /* the host keeps its last known state */
          }
        }
        const onFocus = () => {
          focused = true
          report()
        }
        const onBlur = () => {
          focused = false
          report()
        }
        const onVisibility = () => {
          if (document.visibilityState === 'visible') {
            try {
              focused = typeof document.hasFocus === 'function' ? document.hasFocus() : focused
            } catch {
              /* keep the last known value */
            }
          }
          report()
        }
        const onHide = () => {
          try {
            navigator.sendBeacon?.(ROUTE, JSON.stringify({ op: 'client.bye', clientId }))
          } catch {
            /* the heartbeat TTL covers it */
          }
        }
        window.addEventListener('focus', onFocus)
        window.addEventListener('blur', onBlur)
        document.addEventListener('visibilitychange', onVisibility)
        window.addEventListener('pagehide', onHide)
        reporter.current = report
        report()
        const heartbeat = window.setInterval(report, HEARTBEAT_MS)
        return () => {
          reporter.current = null
          window.clearInterval(heartbeat)
          window.removeEventListener('focus', onFocus)
          window.removeEventListener('blur', onBlur)
          document.removeEventListener('visibilitychange', onVisibility)
          window.removeEventListener('pagehide', onHide)
        }
      }, [])

      // Report as soon as the visible Session changes, not on the next heartbeat.
      useEffect(() => {
        reporter.current?.()
      }, [mainId])

      return null
    }

    // ── styles ────────────────────────────────────────────────────────────

    /**
     * The row matches the shipped General preference rows; the panel is flat,
     * hairline-separated, and uses `--dsw-*` tokens only.
     */
    const STYLES = `
.cn-root{border-bottom:.5px solid var(--dsw-alias-border-l2)}
.cn-row{display:flex;flex-direction:column;padding:16px 0}
.cn-head{display:flex;align-items:flex-start;justify-content:space-between;gap:24px}
.cn-row-text{min-width:0}
.cn-row-title{font-size:14px;line-height:20px}
.cn-row-description{margin-top:4px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}
.cn-row-notice{margin-top:6px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary)}
.cn-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.cn-button{height:26px;padding:0 10px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;cursor:pointer}
.cn-button:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.cn-button:disabled{cursor:default;opacity:.6}
.cn-button-quiet{border-color:transparent}
.cn-button:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.cn-panel{margin-top:4px;padding:2px 0 4px}
.cn-panel-label{margin-top:10px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);text-transform:none}
.cn-panel-label-spaced{margin-top:16px}
.cn-panel-note{margin-top:6px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.cn-panel-note-bad{color:var(--dsw-alias-state-error-primary,var(--dsw-alias-label-secondary))}
.cn-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:2px 24px;margin-top:2px}
.cn-cell{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:6px 0}
.cn-cell-label{font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary)}
.cn-field{display:flex;align-items:center;justify-content:space-between;gap:24px;padding:12px 0;margin-top:4px;border-top:.5px solid var(--dsw-alias-border-l2)}
.cn-field-text{min-width:0}
.cn-field-label{font-size:12px;line-height:18px;color:var(--dsw-alias-label-primary)}
.cn-field-hint{margin-top:2px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary)}
.cn-clocks{display:flex;align-items:center;gap:8px;flex:0 0 auto}
.cn-time{height:26px;padding:0 6px;border:.5px solid var(--dsw-alias-border-l3);border-radius:4px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;font-variant-numeric:tabular-nums}
.cn-time:disabled{opacity:.5}
.cn-time:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px}
.cn-dash{font-size:12px;color:var(--dsw-alias-label-tertiary)}
.cn-dot{display:inline-block;width:5px;height:5px;border-radius:50%;flex:0 0 auto}
.cn-dot-ok{background:var(--dsw-alias-state-success-primary,var(--dsw-alias-state-business-primary))}
.cn-dot-warn{background:var(--dsw-alias-state-warning-primary,var(--dsw-alias-label-secondary))}
.cn-dot-bad{background:var(--dsw-alias-state-error-primary,var(--dsw-alias-label-secondary))}
.cn-recent{list-style:none;margin:4px 0 0;padding:0}
.cn-recent-item{display:flex;align-items:baseline;gap:8px;padding:5px 0;font-size:11px;line-height:16px;border-top:.5px solid var(--dsw-alias-border-l2)}
.cn-recent-item:first-child{border-top:0}
.cn-recent-time{flex:0 0 auto;color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}
.cn-recent-category{flex:0 0 auto;color:var(--dsw-alias-label-secondary)}
.cn-recent-label{min-width:0;flex:1 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary)}
.cn-recent-state{flex:0 0 auto;color:var(--dsw-alias-label-tertiary)}
.cn-recent-ok{color:var(--dsw-alias-label-tertiary)}
.cn-switch{box-sizing:border-box;position:relative;flex:0 0 auto;width:36px;height:20px;padding:2px;border:0;border-radius:999px;background:var(--dsw-alias-border-l3);cursor:pointer}
.cn-switch[aria-checked=true]{background:var(--dsw-alias-brand-primary)}
.cn-switch:disabled{opacity:.5;cursor:default}
.cn-switch:focus-visible{outline:2px solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}
/* deslop-ignore-next-line 19 — a switch thumb stays a circle; it has no halo. */
.cn-switch-thumb{display:block;width:16px;height:16px;border-radius:50%;background:var(--dsw-alias-switch-thumb);transition:transform .12s ease}
.cn-switch[aria-checked=true] .cn-switch-thumb{background:var(--dsw-alias-label-primary-foreground);transform:translate(16px)}
@media (prefers-reduced-motion:reduce){.cn-switch-thumb{transition:none}}
`

    // ── plugin ────────────────────────────────────────────────────────────

    /** Services this browser plugin needs before it activates. */
    const inject = ['slots', 'locale']

    /**
     * Contribute the preference row, the focus reporter, and the stylesheet.
     * @param ctx - the browser plugin context.
     */
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'completion-notify: dictionaries')
      const t = ctx.locale.bind(NS)

      ctx.effect(() => {
        const style = document.createElement('style')
        style.dataset.dshPlugin = 'completion-notify'
        style.textContent = STYLES
        document.head.appendChild(style)
        return () => {
          style.remove()
        }
      }, 'completion-notify: styles')

      ctx.effect(
        () =>
          ctx.slots.inject('settings.general.item', () =>
            ctx.slots.register(
              { name: 'settings.general.item', id: 'completion-notify', order: 95, locale: NS, label: () => t('row.title') },
              NotificationRow,
            ),
          ),
        'completion-notify: settings row',
      )

      ctx.effect(
        () =>
          ctx.slots.inject('shell.overlay', () =>
            ctx.slots.register({ name: 'shell.overlay', id: 'completion-notify.focus', order: 30, locale: NS }, FocusReporter),
          ),
        'completion-notify: focus reporter',
      )
    }

    return { inject, apply }
  },
})
