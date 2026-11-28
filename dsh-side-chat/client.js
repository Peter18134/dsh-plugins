/**
 * Side Chat — the browser half of `@local/dsh-side-chat`.
 *
 * The job: a long answer is worth reading, and a question about one sentence of
 * it is not worth burying that answer under another wall of text. So a side
 * question leaves the conversation and comes back only when it is settled.
 *
 * Three ways in, one panel:
 *
 *  - the Session header's 「侧边对话」 utility — open (or reveal) the branch;
 *  - the action row under a finalized answer — 「侧边追问」 opens the branch and
 *    quotes whatever the reader had selected into the side composer, so the
 *    question can be asked against exactly that passage;
 *  - the branch itself is a right-Sidebar tab of this package's own type, whose
 *    body hosts the branch Session's real Conversation through the shipped
 *    `conversation.content` factory — full composer, streaming, and tool rows.
 *
 * A branch is a real Session: `ctx.sessions.fork` cuts the current conversation
 * at its latest completed Turn, so the side thread already knows what the main
 * thread was about without repeating it. The address is its durable identity:
 *
 *     dsh-resource://sidechat/session/<childSessionId>?parent=<parentSessionId>
 *
 * and one resource occurrence retains the child for exactly as long as its tab
 * lives. Reopening reveals the same branch instead of forking a second time.
 *
 * Bundle format: the client module system executes only the factory below and
 * materializes it lazily. React comes from the platform module table, so this
 * file requires nothing else and declares no `dsh.client.external`.
 *
 * @module @local/dsh-side-chat/client
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-side-chat',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState, useSyncExternalStore } = React

    const NS = 'sideChat'
    /** Stage-one implementation identity; also the stage-two seat key. */
    const TAB_ID = 'side-chat'
    /** Tab type discriminator named by an open's claim. */
    const KIND = 'side-chat'
    /** Resource protocol this package owns. */
    const PROTOCOL = 'sidechat'
    const PREFIX = 'dsh-resource://' + PROTOCOL + '/session/'
    /** The Session-header utility's id. */
    const ENTRY_ID = 'side-chat.open'
    /** The action row's id under one finalized answer. */
    const ASK_ID = 'side-chat.ask'
    /** The selection chip's overlay id. */
    const CHIP_ID = 'side-chat.selection'
    /** Longest selection carried into the side composer as a quote. */
    const MAX_QUOTE = 4000
    /** Marks the injected stylesheet, so the plugin's effect can remove it. */
    const STYLE_ATTR = 'data-plugin'

    const STRINGS = {
      zh: {
        entry: '侧边对话',
        entryHint: '在右侧栏分叉一条支线，主对话不受打扰',
        ask: '侧边追问',
        askHint: '就选中的这一段去侧边问，主对话保持原样',
        chipHint: '在侧边对话里追问这一段',
        quoteOpen: '「',
        quoteClose: '」',
        opening: '正在分叉会话…',
        tabTitle: '侧边对话',
        loading: '正在打开支线会话…',
        detail: '分叉失败',
        openInMain: '在主栏打开',
        unsupported: '这个版本的 DSH 不允许在侧栏里内嵌会话，只能在主栏打开支线。',
        noSession: '先打开一个会话，再从标题栏分叉。',
      },
      en: {
        entry: 'Side chat',
        entryHint: 'Branch a side conversation so the main thread stays as it is',
        ask: 'Ask aside',
        askHint: 'Ask about the selected passage in the side chat; the main thread keeps its answer',
        chipHint: 'Ask about this passage in the side chat',
        quoteOpen: '“',
        quoteClose: '”',
        opening: 'Branching the conversation…',
        tabTitle: 'Side chat',
        loading: 'Opening the side branch…',
        detail: 'The branch failed',
        openInMain: 'Open in the main column',
        unsupported: 'This DSH build does not allow an embedded Conversation in the right sidebar; the branch can only open in the main column.',
        noSession: 'Open a Session first, then branch from its header.',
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
.dsh-side-chat-ask:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
}
.dsh-side-chat-entry:disabled { cursor: progress; opacity: 0.6; }
.dsh-side-chat-entry[data-error='true'] { color: var(--dsw-alias-state-error-primary); }
.dsh-side-chat-entry svg { display: block; flex: none; }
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
.dsh-side-chat-ask:hover:not(:disabled) {
  background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-primary);
}
.dsh-side-chat-ask:disabled { cursor: progress; opacity: 0.6; }
.dsh-side-chat-ask svg { display: block; flex: none; }
.dsh-side-chat-chip {
  position: fixed;
  z-index: 40;
  display: flex;
}
.dsh-side-chat-chip button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-bg-overlay);
  color: var(--dsw-alias-label-primary);
  box-shadow: 0 4px 14px rgb(0 0 0 / 18%);
  cursor: pointer;
}
.dsh-side-chat-chip button:hover {
  background: var(--dsw-alias-bg-layer-2);
  border-color: var(--dsw-alias-brand-primary);
}
.dsh-side-chat-chip button:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
}
.dsh-side-chat-chip svg { display: block; }
.dsh-side-chat-panel {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: var(--dsw-specific-sidebar-fill);
}
.dsh-side-chat-panel > * { min-height: 0; }
.dsh-side-chat-status {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  padding: 18px 16px;
  color: var(--dsw-alias-label-secondary);
  font-size: 13px;
  line-height: 1.5;
}
.dsh-side-chat-status strong {
  color: var(--dsw-alias-label-primary);
  font-weight: 600;
}
.dsh-side-chat-status button {
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.dsh-side-chat-status button:hover { background: var(--dsw-alias-bg-layer-2); }
`

    /**
     * Compose the durable address of one side branch.
     * @param childId - forked Session shown in the panel.
     * @param parentId - Session it was branched from.
     * @returns the canonical resource address.
     */
    function composeAddress(childId, parentId) {
      return PREFIX + encodeURIComponent(childId) + '?parent=' + encodeURIComponent(parentId)
    }

    /**
     * Parse one side-branch address.
     * @param value - possible address.
     * @returns both Session ids, or `undefined` for another or malformed address.
     */
    function parseAddress(value) {
      if (typeof value !== 'string' || value === '') return undefined
      let url
      try {
        url = new URL(value)
      } catch (_invalidUrl) {
        return undefined
      }
      if (url.protocol !== 'dsh-resource:' || url.hostname.toLowerCase() !== PROTOCOL) return undefined
      const parts = url.pathname.split('/').filter((part) => part !== '')
      if (parts.length !== 2 || parts[0] !== 'session') return undefined
      const parentId = url.searchParams.get('parent')
      if (parentId === null || parentId === '') return undefined
      try {
        return { childId: decodeURIComponent(parts[1]), parentId }
      } catch (_invalidEncoding) {
        return undefined
      }
    }

    /**
     * Resolve once the resource occurrence is released.
     * @param signal - occurrence lifetime.
     * @returns a promise that never rejects.
     */
    function waitForAbort(signal) {
      if (signal.aborted) return Promise.resolve()
      return new Promise((resolve) => {
        signal.addEventListener('abort', () => { resolve() }, { once: true })
      })
    }

    /**
     * Turn reader-selected text into the opening of a composer draft: the passage
     * in this language's quotation marks, then a blank line for the question.
     * @param text - raw selection text.
     * @param open - opening mark.
     * @param close - closing mark.
     * @returns the draft prefix, or `''` when nothing usable was selected.
     */
    function quoteDraft(text, open, close) {
      if (typeof text !== 'string') return ''
      const trimmed = text.replace(/\r\n/g, '\n').trim()
      if (trimmed === '') return ''
      const clipped = trimmed.length > MAX_QUOTE
        ? trimmed.slice(0, MAX_QUOTE).trimEnd() + '…'
        : trimmed
      return open + clipped + close + '\n\n'
    }

    /**
     * Read the passage the reader highlighted in the conversation, with where it
     * sits on screen. A highlight inside this plugin's own panel, or inside any
     * text field, is not a passage under discussion, so it is ignored.
     * @returns the text and its bounding box, or `undefined`.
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
        return { text, rect }
      } catch (_unavailable) {
        return undefined
      }
    }

    /**
     * Read the text the reader highlighted in the conversation.
     * @returns the selected text, or `''`.
     */
    function readSelection() {
      const range = readSelectionRange()
      return range === undefined ? '' : range.text
    }

    /**
     * Tiny observable holding the selection chip's placement. The chip is an
     * overlay entry, so its position has to travel through a store rather than
     * props.
     * @returns the observable snapshot source and its two verbs.
     */
    function createChipStore() {
      const hidden = { visible: false, left: 0, top: 0, text: '', sessionId: '' }
      let state = hidden
      const listeners = new Set()
      return {
        getSnapshot: () => state,
        subscribe: (listener) => {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        hide: () => {
          if (!state.visible) return
          state = hidden
          for (const listener of listeners) listener()
        },
        show: (next) => {
          if (state.visible && state.left === next.left && state.top === next.top
            && state.text === next.text && state.sessionId === next.sessionId) return
          state = { visible: true, ...next }
          for (const listener of listeners) listener()
        },
      }
    }

    /**
     * Capture the highlight on press: a click moves focus and collapses the
     * selection before `click` fires, so the press is the last moment it exists.
     * @param element - the pressed button, when it needs focus held.
     * @param set - receives the captured text.
     * @returns the press handler.
     */
    function captureSelectionOnPress(set) {
      return (event) => {
        set(readSelection())
        // Keep the highlight and the reader's place in the transcript.
        event.preventDefault()
      }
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

    /** Required browser services: seats, copy, Sessions, the right column, resources, the composer. */
    const inject = [
      'slots', 'locale', 'sessions', 'sidebarRight', 'sidebarRightTabs', 'resources', 'conversation', 'uiWorkspace',
    ]

    /**
     * Contribute the tab type, its conversation body, the header utility, and the
     * per-answer action.
     * @param ctx - the browser plugin context with every injected service.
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

      /** Placement of the selection chip; see `createChipStore`. */
      const chip = createChipStore()

      /**
       * The chip itself: one icon under the highlight, outside DSH's own
       * selection bar. It belongs to this package alone, so it appears the same
       * whether or not any other selection plugin is installed.
       * @returns the chip, or nothing while no passage is highlighted.
       */
      function SelectionChip() {
        const state = useSyncExternalStore(chip.subscribe, chip.getSnapshot, chip.getSnapshot)
        if (!state.visible) return null
        const open = () => {
          const text = state.text
          const sessionId = state.sessionId
          chip.hide()
          openSideChat(sessionId, text).catch((error) => {
            console.warn('[side-chat] could not open the side branch:', error)
          })
        }
        return h('div', { className: 'dsh-side-chat-chip', style: { left: state.left + 'px', top: state.top + 'px' } },
          h('button', {
            type: 'button',
            title: t('chipHint'),
            'aria-label': t('ask'),
            // Hold the highlight: the press must not collapse the passage it acts on.
            onMouseDown: (event) => { event.preventDefault() },
            onClick: open,
          }, h(BranchGlyph)),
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
          const sessionId = ctx.sidebarRight.mounted.getSnapshot()
          if (typeof sessionId !== 'string' || sessionId === '') { chip.hide(); return }
          const top = Math.min(Math.max(8, range.rect.bottom + 10), window.innerHeight - 44)
          const left = Math.max(8, Math.min(range.rect.left, window.innerWidth - 44))
          chip.show({ left, top, text: range.text, sessionId })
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
       * The branch's Conversation, rendered by the shipped content factory: the
       * same body the main column draws, so the side chat keeps every tool row,
       * the streaming transcript, and the composer.
       *
       * This is a slot entry of its own (`side-chat.host`) rather than inline in
       * the tab body because the factory reads the Session it belongs to from the
       * render scope: as an entry rendered *inside* the tab body's
       * `SessionProvider`, its scope is the branch, and the factory pointed at it
       * belongs to the branch.
       * @param props - the entry seats plus the factory renderer.
       * @returns the chat transcript and its resident composer.
       */
      function SideChatHost(props) {
        const { renderFactorySlot } = props
        if (typeof renderFactorySlot !== 'function') return h(Status, { title: t('unsupported') })
        return renderFactorySlot('conversation.content', { variant: 'embedded', phase: 'active', hero: false }, {
          slots: { views: FactoryViews },
        })
      }

      /** The factory's caller-selectable View position: the Chat transcript. */
      function FactoryViews(props) {
        return props.renderSlot('conversation.session', { view: 'chat' })
      }

      /**
       * Resolve the reference held by one resource occurrence.
       * @param resource - the occurrence read by `useResource`.
       * @returns the retained Session reference, or `undefined` while opening.
       */
      function referenceOf(resource) {
        const value = resource === undefined || resource === null ? undefined : resource.value
        if (value === undefined || value === null) return undefined
        return value.reference
      }

      /** One empty-state row with an optional action. */
      function Status(props) {
        return h('div', { className: 'dsh-side-chat-status' },
          h('strong', null, props.title),
          props.detail === undefined ? null : h('span', null, props.detail),
          props.children,
        )
      }

      /**
       * The tab body: a Session area around the branch, then the host entry that
       * draws the branch's Conversation inside it.
       * @param props - the tab seats supplied by the right Sidebar.
       * @returns the pane content.
       */
      function SideChatTab(props) {
        const { useResource, useTabInfo, SessionProvider, renderSlot } = props
        const info = typeof useTabInfo === 'function' ? useTabInfo() : undefined
        const tab = info === undefined ? undefined : info.tab
        const resource = typeof useResource === 'function' && tab !== undefined
          ? useResource(tab.contentId)
          : undefined
        const reference = referenceOf(resource)

        if (typeof SessionProvider !== 'function' || typeof renderSlot !== 'function') {
          const parsed = tab === undefined ? undefined : parseAddress(tab.contentId)
          return h('div', { className: 'dsh-side-chat-panel' },
            h(Status, { title: t('unsupported') },
              parsed === undefined ? null : h('button', {
                type: 'button',
                onClick: () => { ctx.uiWorkspace.openSession(parsed.childId) },
              }, t('openInMain')),
            ),
          )
        }

        if (reference === undefined) {
          return h('div', { className: 'dsh-side-chat-panel' },
            h(Status, { title: t('loading') }))
        }

        return h('div', { className: 'dsh-side-chat-panel' },
          h(SessionProvider, { session: reference }, renderSlot('side-chat.host', {})))
      }

      /**
       * Find a side-branch tab already open for one Session.
       * @param sessionId - the Session it was branched from.
       * @returns the tab record, when one is still open.
       */
      function findOpenTab(sessionId) {
        let records = []
        try {
          records = ctx.sidebarRight.tabsIn(sessionId)
        } catch (_notAdopted) {
          return undefined
        }
        return records.find((record) => {
          if (record === undefined || record.kind !== KIND) return false
          const parsed = parseAddress(record.contentId)
          return parsed !== undefined && parsed.parentId === sessionId
        })
      }

      /**
       * Branch off one Session. A conversation with history forks at its latest
       * completed Turn; one with nothing to inherit yet (a blank Session, or a
       * Turn still being written) gets a fresh Session in the same directory
       * instead of an error, because the panel is still useful there.
       * @param sessionId - the Session to branch from.
       * @returns the branched or created Session id.
       */
      async function branchOf(sessionId) {
        try {
          return await ctx.sessions.fork({ sessionId, increaseTitle: false })
        } catch (forkError) {
          const listed = ctx.sessions.list.getSnapshot().byId
          const cwd = listed === undefined ? undefined : listed[sessionId]?.cwd
          console.warn('[side-chat] fork unavailable, starting a fresh side conversation:', forkError)
          return await ctx.sessions.create(cwd === undefined ? {} : { cwd })
        }
      }

      /**
       * Put a quoted passage into the side branch's own composer, without
       * stealing the main composer. The initialization needs the exact retained
       * Session generation, so this retains its own short reference around the
       * call and releases it again.
       * @param childId - the branch Session.
       * @param quote - selected text to quote.
       */
      function prefill(childId, quote) {
        const draft = quoteDraft(quote, t('quoteOpen'), t('quoteClose'))
        if (draft === '') return
        const controller = new AbortController()
        let reference
        try {
          reference = ctx.sessions.retain(childId, { source: 'sideChat', signal: controller.signal })
          const binding = reference.binding
          if (binding === undefined) return
          const result = ctx.conversation.input.requestDraftInitialization(binding, {
            prompt: draft,
            whenDraftExists: 'append',
          })
          if (result === 'blocked') console.warn('[side-chat] the side composer was busy; the passage was not quoted')
        } catch (error) {
          console.warn('[side-chat] could not quote the passage into the side composer:', error)
        } finally {
          if (reference !== undefined) reference.release()
        }
      }

      /**
       * Open the side branch of one Session: reveal the existing tab, or branch
       * and then open it, quoting the reader's selection either way.
       * @param sessionId - the Session to branch from.
       * @param quote - selected text, when the gesture carried one.
       * @returns the branch that is now open, and whether it was already open.
       */
      async function openSideChat(sessionId, quote) {
        const existing = findOpenTab(sessionId)
        if (existing !== undefined) {
          const parsed = parseAddress(existing.contentId)
          ctx.sidebarRight.openResource(existing.contentId)
          if (parsed !== undefined) prefill(parsed.childId, quote)
          return { address: existing.contentId, reused: true }
        }
        const childId = await branchOf(sessionId)
        const address = composeAddress(childId, sessionId)
        ctx.sidebarRight.openResource(address)
        prefill(childId, quote)
        return { address, reused: false }
      }

      /**
       * The Session-header utility: one press branches (or reveals) the side
       * chat, quoting a live selection when there is one.
       * @param props - the Session seats supplied by the header.
       * @returns the utility button.
       */
      function HeaderEntry(props) {
        const sessionId = props.sessionId
        const [busy, setBusy] = useState(false)
        const [failure, setFailure] = useState(null)
        const button = useRef(null)
        const selected = useRef('')
        const mounted = useRef(true)
        useEffect(() => () => { mounted.current = false }, [])

        const run = () => {
          if (busy) return
          if (typeof sessionId !== 'string' || sessionId === '') {
            setFailure(t('noSession'))
            return
          }
          setBusy(true)
          setFailure(null)
          openSideChat(sessionId, selected.current).then((result) => {
            if (!mounted.current) return
            setBusy(false)
            // Left on the button for anyone inspecting the DOM: `reuse` means the
            // press revealed the branch that was already open.
            if (button.current !== null) button.current.dataset.sideChatResult = result.reused ? 'reuse' : 'branch'
          }, (error) => {
            if (!mounted.current) return
            setBusy(false)
            setFailure(error instanceof Error ? error.message : String(error))
            if (button.current !== null) button.current.dataset.sideChatResult = 'failed'
            console.warn('[side-chat] could not open the side branch:', error)
          })
        }

        return h('button', {
          ref: button,
          type: 'button',
          className: 'dsh-side-chat-entry',
          'data-error': failure === null ? 'false' : 'true',
          disabled: busy,
          title: failure === null ? t('entryHint') : t('detail') + ': ' + failure,
          'aria-label': t('entry'),
          onMouseDown: captureSelectionOnPress((text) => { selected.current = text }),
          onClick: run,
        },
          h(BranchGlyph),
          h('span', null, busy ? t('opening') : t('entry')),
        )
      }

      /**
       * The action under one finalized answer: the place a reader actually is
       * when a passage stops making sense.
       * @param props - the message id and the Session seats of the action row.
       * @returns the action button.
       */
      function AskFromAnswer(props) {
        const sessionId = props.sessionId
        const [busy, setBusy] = useState(false)
        const selected = useRef('')
        const mounted = useRef(true)
        useEffect(() => () => { mounted.current = false }, [])

        const run = () => {
          if (busy || typeof sessionId !== 'string' || sessionId === '') return
          setBusy(true)
          openSideChat(sessionId, selected.current).then(() => {
            if (mounted.current) setBusy(false)
          }, (error) => {
            if (!mounted.current) return
            setBusy(false)
            console.warn('[side-chat] could not open the side branch:', error)
          })
        }

        return h('button', {
          type: 'button',
          className: 'dsh-side-chat-ask',
          disabled: busy,
          title: t('askHint'),
          'aria-label': t('ask'),
          onMouseDown: captureSelectionOnPress((text) => { selected.current = text }),
          onClick: run,
        },
          h(BranchGlyph, { size: 12 }),
          h('span', null, t('ask')),
        )
      }

      // The branch's resource occurrence: retain the fork for exactly as long as
      // its tab lives, and hand the body the reference that keeps it open.
      ctx.effect(() => ctx.resources.register({
        protocol: PROTOCOL,
        async *open(address, { signal }) {
          const parsed = parseAddress(address)
          if (parsed === undefined) throw new Error('side-chat: invalid address "' + address + '"')
          if (signal.aborted) return
          const reference = ctx.sessions.retain(parsed.childId, { source: 'sideChat', signal })
          try {
            yield { ok: true, value: { address: parsed, reference } }
            await waitForAbort(signal)
          } finally {
            reference.release()
          }
        },
      }), 'side-chat: branch resources')

      // Stage one: what the tab type is, and which addresses it claims.
      ctx.effect(() => ctx.sidebarRightTabs.register({
        id: TAB_ID,
        kind: KIND,
        patterns: [PREFIX + '**'],
        priority: 'extension',
        canOpen: (address) => parseAddress(address) !== undefined,
        title: (address) => {
          const parsed = parseAddress(address)
          if (parsed === undefined) return t('tabTitle')
          const listed = ctx.sessions.list.getSnapshot().byId
          const title = listed === undefined ? undefined : listed[parsed.childId]?.displayTitle
          return typeof title === 'string' && title !== '' ? title : t('tabTitle')
        },
      }), 'side-chat: tab type')

      // Stage two: the body under the same key, plus its own Session-scoped child
      // seat. The child declaration is what supplies the `SessionProvider` the
      // body wraps the host entry in — and because the key belongs to this
      // package, it never collides with the seat another plugin may declare for a
      // tab type of its own.
      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: TAB_ID,
        locale: NS,
        children: { 'side-chat.host': { kind: 'single', scope: 'session' } },
      }, SideChatTab)), 'side-chat: tab body')

      // The branch's Conversation host, rendered inside the tab body's Session
      // area so the shipped content factory draws the branch, not the Session on
      // screen.
      ctx.effect(() => ctx.slots.inject('side-chat.host', () => ctx.slots.register({
        name: 'side-chat.host',
        locale: NS,
      }, SideChatHost)), 'side-chat: conversation host')

      // Two ways in: the Session header, and the action row of the answer the
      // reader is looking at.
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

      // The chip lives in the frame-wide overlay, above every column, and is
      // positioned by the selection tracker rather than by a layout slot.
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
