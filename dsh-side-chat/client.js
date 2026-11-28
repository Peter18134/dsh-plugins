/**
 * Side Chat — the browser half of `@local/dsh-side-chat`.
 *
 * The job: a long answer is worth reading, and a question about one sentence of
 * it is not worth burying that answer under another wall of text — nor worth
 * starting a whole agent for.
 *
 * So the side panel is not an agent. It is one model call:
 *
 *  - the reader highlights the passage that stopped making sense;
 *  - a small chip appears under it, labelled 在侧边提问;
 *  - pressing it opens this package's right-Sidebar tab, which posts the
 *    question, the passage, and the answer being read to the Host half
 *    (`POST /dsh-side-chat/ask`) and streams the reply back.
 *
 * No fork, no tools, no session: the side panel cannot disturb the conversation
 * it is helping with, and an answer costs one call instead of a whole turn.
 * Follow-up questions reuse the same panel, so the thread of clarifications
 * stays together while the main answer stays exactly where it was.
 *
 * The chip is this plugin's own overlay rather than DSH's selection bar: that
 * bar has a single owner, and another plugin may hold it. Being independent
 * means the chip works with any selection plugin installed, or none.
 *
 * Bundle format: the client module system executes only the factory below and
 * materializes it lazily. React comes from the platform module table.
 *
 * @module @local/dsh-side-chat/client
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-side-chat',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState, useSyncExternalStore } = React

    const NS = 'sideChat'
    /** Tab type identity; also the stage-two seat key. */
    const TAB_ID = 'side-chat'
    /** Tab type discriminator. */
    const KIND = 'side-chat'
    /** Host route that performs the model call. */
    const ROUTE = '/dsh-side-chat/ask'
    /** The Session-header utility's id. */
    const ENTRY_ID = 'side-chat.open'
    /** The action row's id under one finalized answer. */
    const ASK_ID = 'side-chat.ask'
    /** The selection chip's overlay id. */
    const CHIP_ID = 'side-chat.selection'
    /** Longest passage carried into the panel. */
    const MAX_QUOTE = 8000
    /** Longest surrounding answer carried into the panel. */
    const MAX_CONTEXT = 20000
    /** Threads and entries kept per Session. */
    const MAX_ENTRIES = 40
    /** Marks the injected stylesheet, so the plugin's effect can remove it. */
    const STYLE_ATTR = 'data-plugin'

    const STRINGS = {
      zh: {
        entry: '侧边提问',
        entryHint: '就主对话里的这一处，在侧栏问一个短问题',
        ask: '侧边提问',
        askHint: '就这一段在侧栏追问，主对话保持原样',
        chip: '在侧边提问',
        chipHint: '把这段拿到侧栏去问，主对话保持原样',
        tabTitle: '侧边提问',
        placeholder: '想问这一段的什么？Enter 发送，Shift+Enter 换行',
        send: '发送',
        thinking: '正在回答…',
        stop: '停止',
        clear: '清空这轮问答',
        emptyTitle: '还没有问题',
        emptyBody: '在主对话里选中一段，点「在侧边提问」；或者直接在这里提问。',
        quotedLabel: '引用',
        failed: '没有回答成功',
        noModel: '当前没有可用模型。',
        quoting: '已带入选中片段，补上你的问题即可。',
        modeMinimal: '极简',
        modeMinimalHint: '默认：只给结论，最短作答（60 字内）',
        modeExplain: '展开',
        modeExplainHint: '结论 + 必要解释，稍微长一点（200 字内）',
      },
      en: {
        entry: 'Side question',
        entryHint: 'Ask a short question about this part, in the sidebar',
        ask: 'Ask aside',
        askHint: 'Ask about this passage in the sidebar; the main thread keeps its answer',
        chip: 'Ask aside',
        chipHint: 'Take this passage to the sidebar; the main thread keeps its answer',
        tabTitle: 'Side question',
        placeholder: 'What about this passage? Enter to send, Shift+Enter for a new line',
        send: 'Send',
        thinking: 'Answering…',
        stop: 'Stop',
        clear: 'Clear this thread',
        emptyTitle: 'No questions yet',
        emptyBody: 'Select a passage in the conversation and press 在侧边提问, or just ask here.',
        quotedLabel: 'Quoted',
        failed: 'The answer failed',
        noModel: 'No model is available right now.',
        quoting: 'The passage is quoted here; add your question.',
        modeMinimal: 'Brief',
        modeMinimalHint: 'Default: the conclusion only, in as few words as it takes (under 60 words)',
        modeExplain: 'Explain',
        modeExplainHint: 'Conclusion plus the reasoning that backs it (under 120 words)',
      },
    }

    /** Stylesheet this plugin owns. */
    const STYLES = `
.dsh-side-chat-entry {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 9px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}
.dsh-side-chat-entry:hover:not(:disabled) {
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
}
.dsh-side-chat-entry:focus-visible,
.dsh-side-chat-ask:focus-visible,
.dsh-side-chat-chip button:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.dsh-side-chat-entry:disabled { cursor: progress; opacity: 0.6; }
.dsh-side-chat-entry svg, .dsh-side-chat-ask svg, .dsh-side-chat-chip svg { display: block; flex: none; }
.dsh-side-chat-ask {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}
.dsh-side-chat-ask:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.dsh-side-chat-chip {
  position: fixed;
  z-index: 40;
  display: flex;
}
.dsh-side-chat-chip button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-bg-overlay);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  box-shadow: 0 4px 14px rgb(0 0 0 / 18%);
  cursor: pointer;
}
.dsh-side-chat-chip button:hover { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-brand-primary); }
.dsh-side-chat-panel {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: var(--dsw-specific-sidebar-fill);
}
.dsh-side-chat-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid var(--dsw-alias-border-l1);
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
}
.dsh-side-chat-head button {
  height: 24px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.dsh-side-chat-head button:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }
.dsh-side-chat-head .dsh-side-chat-mode {
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 999px;
  padding: 0 10px;
}
.dsh-side-chat-head .dsh-side-chat-mode[data-active='true'] {
  border-color: transparent;
  background: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-bg-base);
}
.dsh-side-chat-head .dsh-side-chat-mode[data-active='true']:hover {
  background: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-bg-base);
  opacity: 0.9;
}
.dsh-side-chat-thread {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.dsh-side-chat-empty {
  margin: auto;
  max-width: 32ch;
  text-align: center;
  color: var(--dsw-alias-label-secondary);
  font-size: 12px;
  line-height: 1.6;
}
.dsh-side-chat-empty strong { display: block; margin-bottom: 4px; color: var(--dsw-alias-label-primary); font-size: 13px; }
.dsh-side-chat-q {
  align-self: flex-end;
  max-width: 90%;
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.55;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dsh-side-chat-a {
  align-self: stretch;
  color: var(--dsw-alias-label-primary);
  font-size: 13px;
  line-height: 1.65;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.dsh-side-chat-a[data-pending='true'] { color: var(--dsw-alias-label-secondary); }
.dsh-side-chat-a[data-failed='true'] { color: var(--dsw-alias-state-error-primary); }
.dsh-side-chat-composer {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 10px 12px 12px;
  border-top: 1px solid var(--dsw-alias-border-l1);
}
.dsh-side-chat-composer textarea {
  width: 100%;
  min-height: 56px;
  max-height: 180px;
  resize: none;
  padding: 8px 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 10px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  line-height: 1.5;
}
.dsh-side-chat-composer textarea:focus { outline: none; border-color: var(--dsw-alias-brand-primary); }
.dsh-side-chat-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; }
.dsh-side-chat-actions button {
  height: 28px;
  padding: 0 12px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.dsh-side-chat-actions button[data-primary='true'] {
  border-color: transparent;
  background: var(--dsw-alias-brand-primary);
  color: var(--dsw-alias-bg-base);
}
.dsh-side-chat-actions button:disabled { opacity: 0.55; cursor: not-allowed; }
`

    /**
     * Cut text to a bound.
     * @param value - candidate text.
     * @param max - maximum length.
     * @returns the bounded text.
     */
    function clip(value, max) {
      if (typeof value !== 'string') return ''
      return value.length <= max ? value : value.slice(0, max)
    }

    /**
     * Read the passage the reader highlighted, with where it sits on screen. A
     * highlight inside this plugin's own panel, or inside a text field, is not a
     * passage under discussion.
     * @returns the text, its bounding box, and the element it lives in.
     */
    function readSelectionRange() {
      try {
        const selection = window.getSelection()
        if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) return undefined
        const text = String(selection.toString() ?? '')
        if (text.trim() === '') return undefined
        const anchor = selection.anchorNode
        const element = anchor === null ? null : anchor.nodeType === 1 ? anchor : anchor.parentElement
        if (element === null || typeof element.closest !== 'function') return undefined
        if (element.closest('.dsh-side-chat-panel') !== null) return undefined
        if (element.closest('[contenteditable="true"], textarea, input') !== null) return undefined
        if (element.closest('[data-chat-turn]') === null) return undefined
        const rect = selection.getRangeAt(0).getBoundingClientRect()
        if (rect.width === 0 && rect.height === 0) return undefined
        return { text, rect, element }
      } catch (_unavailable) {
        return undefined
      }
    }

    /**
     * Read the conversation text around one element: the Turn it belongs to, or
     * the last Turn on screen. This is the context the model answers from.
     * @param element - element inside the conversation.
     * @returns the bounded text, or `''`.
     */
    function contextOf(element) {
      try {
        let turn = element === undefined || element === null ? null : element.closest?.('[data-chat-turn]')
        if (turn === null || turn === undefined) {
          const turns = document.querySelectorAll('[data-chat-turn]')
          turn = turns.length === 0 ? null : turns[turns.length - 1]
        }
        if (turn === null) return ''
        const text = String(turn.innerText ?? turn.textContent ?? '').trim()
        return clip(text, MAX_CONTEXT)
      } catch (_unavailable) {
        return ''
      }
    }

    /**
     * Tiny observable holding the selection chip's placement; the chip is an
     * overlay entry, so its position travels through a store rather than props.
     * @returns the observable snapshot source and its verbs.
     */
    function createChipStore() {
      const hidden = { visible: false, left: 0, top: 0, text: '', context: '' }
      let state = hidden
      const listeners = new Set()
      const publish = () => { for (const listener of listeners) listener() }
      return {
        getSnapshot: () => state,
        subscribe: (listener) => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        hide: () => {
          if (!state.visible) return
          state = hidden
          publish()
        },
        show: (next) => {
          if (state.visible && state.left === next.left && state.top === next.top
            && state.text === next.text && state.context === next.context) return
          state = { visible: true, ...next }
          publish()
        },
      }
    }

    /**
     * Load one Session's side-panel thread.
     * @param sessionId - owning Session.
     * @returns the stored entries.
     */
    function loadThread(sessionId) {
      try {
        const raw = window.localStorage.getItem(threadKey(sessionId))
        if (raw === null) return []
        const parsed = JSON.parse(raw)
        if (!Array.isArray(parsed)) return []
        return parsed
          .filter((entry) => entry !== null && typeof entry === 'object' && typeof entry.q === 'string')
          .slice(-MAX_ENTRIES)
          .map((entry) => ({ q: entry.q, a: typeof entry.a === 'string' ? entry.a : '', error: entry.error === true }))
      } catch (_unavailable) {
        return []
      }
    }

    /**
     * Persist one Session's side-panel thread.
     * @param sessionId - owning Session.
     * @param entries - thread to store.
     */
    function saveThread(sessionId, entries) {
      try {
        window.localStorage.setItem(threadKey(sessionId), JSON.stringify(entries.slice(-MAX_ENTRIES)))
      } catch (_unavailable) {
        // A blocked storage keeps the thread in memory for this page only.
      }
    }

    /**
     * Storage key of one Session's thread.
     * @param sessionId - owning Session.
     * @returns the key.
     */
    function threadKey(sessionId) {
      return 'dsh.side-chat.thread.v1:' + String(sessionId ?? 'unknown')
    }

    /**
     * Load the answering mode. Brief is the default: this panel exists to clear
     * one doubt fast, so the longer answer is the exception the reader opts into.
     * @returns `minimal` or `explain`.
     */
    function loadMode() {
      try {
        return window.localStorage.getItem('dsh.side-chat.mode.v1') === 'explain' ? 'explain' : 'minimal'
      } catch (_unavailable) {
        return 'minimal'
      }
    }

    /**
     * Persist the answering mode.
     * @param mode - `minimal` or `explain`.
     */
    function saveMode(mode) {
      try {
        window.localStorage.setItem('dsh.side-chat.mode.v1', mode)
      } catch (_unavailable) {
        // A blocked storage keeps the choice for this page only.
      }
    }

    /**
     * Read one SSE frame list from a buffered response chunk.
     * @param buffer - unparsed text so far.
     * @returns the parsed payloads and the remaining buffer.
     */
    function drainFrames(buffer) {
      const payloads = []
      let rest = buffer
      for (;;) {
        const boundary = rest.indexOf('\n\n')
        if (boundary < 0) break
        const frame = rest.slice(0, boundary)
        rest = rest.slice(boundary + 2)
        const line = frame.split('\n').find((candidate) => candidate.startsWith('data: '))
        if (line === undefined) continue
        try {
          payloads.push(JSON.parse(line.slice(6)))
        } catch (_invalidFrame) {
          // A frame this side cannot read is skipped rather than failing the answer.
        }
      }
      return { payloads, rest }
    }

    /** The branch glyph: one trunk splitting into a second thread. */
    function BranchGlyph(props) {
      const size = props.size === undefined ? 14 : props.size
      return h('svg', {
        viewBox: '0 0 16 16',
        width: size,
        height: size,
        'aria-hidden': true,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.5,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      },
        h('path', { d: 'M4.5 2.5v5.2c0 1.2.9 2.1 2.1 2.1h2.6c1.2 0 2.1.9 2.1 2.1v1.6' }),
        h('circle', { cx: 4.5, cy: 2.6, r: 1.5 }),
        h('circle', { cx: 11.3, cy: 13.4, r: 1.5 }),
      )
    }

    /** Required browser services: seats, copy, the right column, and the locale. */
    const inject = ['slots', 'locale', 'sidebarRight', 'sidebarRightTabs']

    /**
     * Contribute the tab type and body, the header utility, the per-answer
     * action, and the selection chip.
     * @param ctx - the browser plugin context.
     */
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, STRINGS), 'side-chat: dictionaries')
      const t = ctx.locale.bind(NS)

      ctx.effect(() => {
        const style = document.createElement('style')
        style.setAttribute(STYLE_ATTR, '@local/dsh-side-chat')
        style.textContent = STYLES
        document.head.appendChild(style)
        return () => { style.remove() }
      }, 'side-chat: styles')

      /** Placement of the selection chip. */
      const chip = createChipStore()

      /**
       * Open (or reveal) the side panel and hand it one passage to ask about.
       * @param entry - the passage and the answer around it.
       */
      function openSideChat(entry) {
        const params = {
          quoted: clip(entry?.quoted ?? '', MAX_QUOTE),
          context: clip(entry?.context ?? '', MAX_CONTEXT),
          at: Date.now(),
        }
        try {
          ctx.sidebarRight.openTab(KIND, { params })
        } catch (error) {
          console.warn('[side-chat] could not open the side panel:', error)
        }
      }

      /**
       * The chip under the highlight: this package's own affordance, so it works
       * with any selection plugin installed, or none.
       * @returns the chip, or nothing while no passage is highlighted.
       */
      function SelectionChip() {
        const state = useSyncExternalStore(chip.subscribe, chip.getSnapshot, chip.getSnapshot)
        if (!state.visible) return null
        const open = () => {
          const entry = { quoted: state.text, context: state.context }
          chip.hide()
          openSideChat(entry)
        }
        return h('div', { className: 'dsh-side-chat-chip', style: { left: state.left + 'px', top: state.top + 'px' } },
          h('button', {
            type: 'button',
            title: t('chipHint'),
            'aria-label': t('chip'),
            // Hold the highlight: the press must not collapse the passage it acts on.
            onMouseDown: (event) => { event.preventDefault() },
            onClick: open,
          }, h(BranchGlyph), h('span', null, t('chip'))),
        )
      }

      // Follow the reader's highlight: one frame after every selection change the
      // chip is either repositioned under the passage or gone. Scrolling, resizing
      // and Escape retire it, so it never floats over text it no longer belongs to.
      ctx.effect(() => {
        let frame = 0
        const update = () => {
          frame = 0
          const range = readSelectionRange()
          if (range === undefined) { chip.hide(); return }
          const top = Math.min(Math.max(8, range.rect.bottom + 10), window.innerHeight - 44)
          const left = Math.max(8, Math.min(range.rect.left, window.innerWidth - 190))
          chip.show({ left, top, text: range.text, context: contextOf(range.element) })
        }
        const schedule = () => {
          if (frame !== 0) return
          frame = window.requestAnimationFrame(update)
        }
        const onKey = (event) => { if (event.key === 'Escape') chip.hide() }
        const retire = () => { chip.hide() }
        document.addEventListener('selectionchange', schedule)
        document.addEventListener('mouseup', schedule, true)
        document.addEventListener('keyup', schedule, true)
        document.addEventListener('keydown', onKey, true)
        window.addEventListener('scroll', retire, true)
        window.addEventListener('resize', retire)
        return () => {
          if (frame !== 0) window.cancelAnimationFrame(frame)
          document.removeEventListener('selectionchange', schedule)
          document.removeEventListener('mouseup', schedule, true)
          document.removeEventListener('keyup', schedule, true)
          document.removeEventListener('keydown', onKey, true)
          window.removeEventListener('scroll', retire, true)
          window.removeEventListener('resize', retire)
        }
      }, 'side-chat: selection tracking')

      /**
       * The panel: one question, one streamed answer, and the thread of earlier
       * ones. It talks to the Host half's route and to nothing else.
       * @param props - the tab seats supplied by the right Sidebar.
       * @returns the panel.
       */
      function SideChatPanel(props) {
        const { useTabInfo, sessionId } = props
        const info = typeof useTabInfo === 'function' ? useTabInfo() : undefined
        const navigation = info === undefined || info.tab === undefined ? undefined : info.tab.navigation
        const params = navigation === undefined ? undefined : navigation.params
        const [thread, setThread] = useState(() => loadThread(sessionId))
        const [draft, setDraft] = useState('')
        const [busy, setBusy] = useState(false)
        const [mode, setMode] = useState(loadMode)
        const context = useRef({ quoted: '', context: '' })
        const handledAt = useRef(-1)
        const scrollRef = useRef(null)
        const abortRef = useRef(null)

        // A new passage arriving from the chip, the answer action, or the header
        // utility: quote it and focus the composer, keeping any earlier questions.
        useEffect(() => {
          if (params === undefined || params === null) return
          const at = typeof params.at === 'number' ? params.at : 0
          if (at === handledAt.current) return
          handledAt.current = at
          context.current = {
            quoted: typeof params.quoted === 'string' ? params.quoted : '',
            context: typeof params.context === 'string' ? params.context : '',
          }
          if (context.current.quoted !== '') {
            const quoted = '「' + context.current.quoted.trim() + '」\n\n'
            setDraft((previous) => (previous.trim() === '' ? quoted : previous + '\n\n' + quoted))
          }
        }, [params])

        useEffect(() => {
          saveThread(sessionId, thread)
        }, [sessionId, thread])

        useEffect(() => {
          const node = scrollRef.current
          if (node !== null) node.scrollTop = node.scrollHeight
        }, [thread])

        useEffect(() => () => {
          if (abortRef.current !== null) abortRef.current.abort()
        }, [])

        const patchLast = useCallback((patch) => {
          setThread((previous) => {
            if (previous.length === 0) return previous
            const next = previous.slice()
            next[next.length - 1] = { ...next[next.length - 1], ...patch }
            return next
          })
        }, [])

        const ask = useCallback(async () => {
          const question = draft.trim()
          if (question === '' || busy) return
          const history = thread.slice(-8).map((entry) => ({ q: entry.q, a: entry.a }))
          setThread((previous) => [...previous, { q: question, a: '', error: false }])
          setDraft('')
          setBusy(true)

          const controller = new AbortController()
          abortRef.current = controller
          let answer = ''
          try {
            const response = await fetch(ROUTE, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              credentials: 'same-origin',
              signal: controller.signal,
              body: JSON.stringify({
                question,
                quoted: context.current.quoted,
                context: context.current.context,
                history,
                // Routing identity for providers that require one (the side
                // question belongs to the conversation it came from).
                sessionId: typeof sessionId === 'string' ? sessionId : undefined,
                mode,
                locale: String(typeof navigator === 'undefined' ? '' : navigator.language).toLowerCase().startsWith('zh') ? 'zh' : 'en',
              }),
            })
            if (response.ok !== true || response.body === null) throw new Error('HTTP ' + response.status)
            const reader = response.body.getReader()
            const decoder = new TextDecoder()
            let buffer = ''
            let failure = ''
            for (;;) {
              const chunk = await reader.read()
              if (chunk.done === true) break
              buffer += decoder.decode(chunk.value, { stream: true })
              const drained = drainFrames(buffer)
              buffer = drained.rest
              for (const payload of drained.payloads) {
                if (typeof payload.delta === 'string') {
                  answer += payload.delta
                  patchLast({ a: answer })
                } else if (typeof payload.error === 'string') {
                  failure = payload.error
                }
              }
            }
            if (failure !== '') throw new Error(failure)
            if (answer === '') {
              patchLast({ a: t('failed'), error: true })
            }
          } catch (error) {
            if (controller.signal.aborted === true) {
              patchLast({ a: answer === '' ? t('stop') : answer })
            } else {
              const message = error instanceof Error ? error.message : String(error)
              console.warn('[side-chat] the side answer failed:', error)
              patchLast({ a: answer === '' ? t('failed') + '：' + message : answer, error: true })
            }
          } finally {
            abortRef.current = null
            setBusy(false)
          }
        }, [busy, draft, mode, patchLast, thread])

        const stop = () => {
          if (abortRef.current !== null) abortRef.current.abort()
        }

        const onKeyDown = (event) => {
          if (event.key !== 'Enter' || event.shiftKey) return
          event.preventDefault()
          void ask()
        }

        const list = thread.length === 0
          ? h('div', { className: 'dsh-side-chat-empty' },
            h('strong', null, t('emptyTitle')),
            h('span', null, t('emptyBody')))
          : thread.map((entry, index) => h(React.Fragment, { key: index },
            h('div', { className: 'dsh-side-chat-q' }, entry.q),
            h('div', {
              className: 'dsh-side-chat-a',
              'data-pending': entry.a === '' && busy && index === thread.length - 1 ? 'true' : 'false',
              'data-failed': entry.error === true ? 'true' : 'false',
            }, entry.a === ''
              ? (busy && index === thread.length - 1 ? t('thinking') : '')
              : entry.a)))

        return h('div', { className: 'dsh-side-chat-panel' },
          h('div', { className: 'dsh-side-chat-head' },
            h('span', null, t('tabTitle')),
            h('span', { style: { display: 'flex', alignItems: 'center', gap: '6px' } },
              h('button', {
                type: 'button',
                className: 'dsh-side-chat-mode',
                'data-active': mode === 'minimal' ? 'true' : 'false',
                'data-mode': mode,
                'aria-pressed': mode === 'minimal' ? 'true' : 'false',
                title: mode === 'minimal' ? t('modeMinimalHint') : t('modeExplainHint'),
                onClick: () => {
                  const next = mode === 'minimal' ? 'explain' : 'minimal'
                  setMode(next)
                  saveMode(next)
                },
              }, mode === 'minimal' ? t('modeMinimal') : t('modeExplain')),
              h('button', {
                type: 'button',
                title: t('clear'),
                onClick: () => { setThread([]); context.current = { quoted: '', context: '' } },
              }, t('clear')))),
          h('div', { className: 'dsh-side-chat-thread', ref: scrollRef }, list),
          h('div', { className: 'dsh-side-chat-composer' },
            h('textarea', {
              value: draft,
              placeholder: t('placeholder'),
              'aria-label': t('placeholder'),
              onChange: (event) => { setDraft(event.target.value) },
              onKeyDown,
            }),
            h('div', { className: 'dsh-side-chat-actions' },
              busy ? h('button', { type: 'button', onClick: stop }, t('stop')) : null,
              h('button', {
                type: 'button',
                'data-primary': 'true',
                disabled: busy || draft.trim() === '',
                onClick: () => { void ask() },
              }, t('send')))))
      }

      /**
       * The Session-header utility: open the panel, quoting a live selection.
       * @param props - the Session seats supplied by the header.
       * @returns the utility button.
       */
      function HeaderEntry() {
        const selected = useRef({ quoted: '', context: '' })
        return h('button', {
          type: 'button',
          className: 'dsh-side-chat-entry',
          title: t('entryHint'),
          'aria-label': t('entry'),
          onMouseDown: (event) => {
            const range = readSelectionRange()
            selected.current = {
              quoted: range === undefined ? '' : range.text,
              context: contextOf(range === undefined ? null : range.element),
            }
            event.preventDefault()
          },
          onClick: () => { openSideChat(selected.current) },
        },
          h(BranchGlyph),
          h('span', null, t('entry')),
        )
      }

      /**
       * The action under one finalized answer: the place a reader actually is
       * when a passage stops making sense.
       * @returns the action button.
       */
      function AskFromAnswer() {
        const selected = useRef({ quoted: '', context: '' })
        return h('button', {
          type: 'button',
          className: 'dsh-side-chat-ask',
          title: t('askHint'),
          'aria-label': t('ask'),
          onMouseDown: (event) => {
            const range = readSelectionRange()
            selected.current = {
              quoted: range === undefined ? '' : range.text,
              context: contextOf(range === undefined ? null : range.element),
            }
            event.preventDefault()
          },
          onClick: () => { openSideChat(selected.current) },
        },
          h(BranchGlyph, { size: 12 }),
          h('span', null, t('ask')),
        )
      }

      // Stage one: a page type — opened by name, with no resource of its own.
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: TAB_ID,
        kind: KIND,
        priority: 'extension',
        keepMounted: true,
        title: () => t('tabTitle'),
      }), 'side-chat: tab type')

      // Stage two: the panel under the same key.
      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: TAB_ID,
        locale: NS,
      }, SideChatPanel)), 'side-chat: tab body')

      // Three ways in: the header, the answer's action row, and the chip.
      ctx.effect(() => ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
        name: 'conversation.session.header.utilities',
        id: ENTRY_ID,
        order: 40,
        locale: NS,
        label: () => t('entry'),
      }, HeaderEntry)), 'side-chat: header entry')

      ctx.effect(() => ctx.slots.inject('conversation.chat.assistant-actions', () => ctx.slots.register({
        name: 'conversation.chat.assistant-actions',
        id: ASK_ID,
        order: 20,
        locale: NS,
        label: () => t('ask'),
      }, AskFromAnswer)), 'side-chat: answer action')

      ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: CHIP_ID,
        order: 200,
        locale: NS,
      }, SelectionChip)), 'side-chat: selection chip')
    }

    return { inject, apply }
  },
})
