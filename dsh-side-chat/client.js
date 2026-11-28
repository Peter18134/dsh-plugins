/**
 * Side Chat — the browser half of `@local/dsh-side-chat`.
 *
 * One job: when a question is a detour, answer it beside the conversation
 * instead of inside it. Everything below follows from that job:
 *
 *  - the Session header gains one entry — `conversation.session.header.utilities`;
 *  - that entry forks the current Session (`ctx.sessions.fork`) and opens the
 *    fork in the right Sidebar as a tab of this package's own type
 *    (`ctx.sidebarRightTabs` + `sidebar.right.pane.tab`);
 *  - the tab body hosts the fork's real Conversation through the shipped
 *    `conversation.content` factory, so the side branch has the full composer,
 *    tool rows, and streaming — not a copy of them.
 *
 * The address is the durable identity of one side branch:
 *
 *     dsh-resource://sidechat/session/<childSessionId>?parent=<parentSessionId>
 *
 * A resource occurrence retains the child Session for exactly as long as its tab
 * lives, which is what keeps the side branch's history open while it is on
 * screen and lets it be dropped again when the tab closes.
 *
 * Bundle format: the client module system executes only the factory below and
 * materializes it lazily. React comes from the platform module table, so this
 * file requires nothing else and declares no `dsh.client.external`.
 *
 * Styling: every color is a `--dsw-*` theme token, so the panel follows the app's
 * light and dark palettes without a second stylesheet per theme.
 *
 * @module @local/dsh-side-chat/client
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-side-chat',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    const NS = 'sideChat'
    /** Stage-one implementation identity; also the stage-two seat key. */
    const TAB_ID = 'side-chat'
    /** Tab type discriminator named by `openResource`'s claim. */
    const KIND = 'side-chat'
    /** Resource protocol this package owns. */
    const PROTOCOL = 'sidechat'
    const PREFIX = 'dsh-resource://' + PROTOCOL + '/session/'
    /** The Session-header entry's id. */
    const ENTRY_ID = 'side-chat.open'

    const STRINGS = {
      zh: {
        entry: '侧边对话',
        entryHint: '分叉出一个支线会话，在旁边聊，主会话不受打扰',
        opening: '正在分叉会话…',
        tabTitle: '侧边对话',
        loading: '正在打开支线会话…',
        failed: '侧边对话没有打开',
        detail: '分叉失败',
        retry: '重试',
        openInMain: '在主栏打开',
        unsupported: '这个版本的 DSH 不允许在侧栏里内嵌会话，只能在主栏打开支线。',
        noSession: '先打开一个会话，再从标题栏分叉。',
      },
      en: {
        entry: 'Side chat',
        entryHint: 'Branch a side conversation and keep it beside the main thread',
        opening: 'Branching the conversation…',
        tabTitle: 'Side chat',
        loading: 'Opening the side branch…',
        failed: 'The side chat did not open',
        detail: 'The branch failed',
        retry: 'Retry',
        openInMain: 'Open in the main column',
        unsupported: 'This DSH build does not allow an embedded Conversation in the right sidebar; the branch can only open in the main column.',
        noSession: 'Open a Session first, then branch from its header.',
      },
    }

    /** Stylesheet this plugin owns; removed with the plugin's effect. */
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
.dsh-side-chat-entry:focus-visible {
  outline: 2px solid var(--dsw-alias-brand-primary);
  outline-offset: 1px;
}
.dsh-side-chat-entry:disabled { cursor: progress; opacity: 0.6; }
.dsh-side-chat-entry[data-error='true'] { color: var(--dsw-alias-state-error-primary); }
.dsh-side-chat-entry svg { display: block; flex: none; }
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

    /** The branch glyph: one trunk splitting into a second thread. */
    function BranchGlyph() {
      return h('svg', {
        viewBox: '0 0 16 16',
        width: 14,
        height: 14,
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

    /** Required browser services: seats, copy, Sessions, the right column, resources, navigation. */
    const inject = ['slots', 'locale', 'sessions', 'sidebarRight', 'sidebarRightTabs', 'resources', 'uiWorkspace']

    /**
     * Contribute the tab type, its conversation body, and the header entry.
     * @param ctx - the browser plugin context with every injected service.
     */
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, STRINGS), 'side-chat: dictionaries')
      const t = ctx.locale.bind(NS)

      ctx.effect(() => {
        const style = document.createElement('style')
        style.setAttribute('data-plugin', '@local/dsh-side-chat')
        style.textContent = STYLES
        document.head.appendChild(style)
        return () => { style.remove() }
      }, 'side-chat: styles')

      /**
       * The fork's Conversation, rendered by the shipped content factory. It is
       * the same body the main column draws, embedded in this pane; the
       * `views` position it fills is the factory's own local slot.
       * @param props - factory-local props supplied by `conversation.content`.
       * @returns the chat transcript and its resident composer.
       */
      function FactoryViews(props) {
        return props.renderSlot('conversation.session', { view: 'chat' })
      }

      /**
       * Resolve the reference held by one resource occurrence, or `undefined`
       * while it is still opening.
       * @param resource - the occurrence read by `useResource`.
       * @returns the retained Session reference.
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
       * The tab body: a Session area around the fork, then the Conversation that
       * belongs to it. Without the shipped embedded areas the pane explains
       * itself and offers the main column instead of drawing nothing.
       * @param props - the tab seats supplied by the right Sidebar.
       * @returns the pane content.
       */
      function SideChatTab(props) {
        const { useResource, useTabInfo, SessionProvider, renderSlot, renderFactorySlot } = props
        const info = typeof useTabInfo === 'function' ? useTabInfo() : undefined
        const tab = info === undefined ? undefined : info.tab
        const resource = typeof useResource === 'function' && tab !== undefined
          ? useResource(tab.contentId)
          : undefined
        const reference = referenceOf(resource)
        const [embedded, setEmbedded] = useState(null)

        useEffect(() => {
          if (embedded !== null) return
          let shipped = false
          try {
            shipped = ctx.slots.entriesOfSlot('sidebar.chat.conversation').length > 0
          } catch (_unavailable) {
            shipped = false
          }
          setEmbedded(shipped ? 'shipped' : 'factory')
        }, [embedded])

        const usable = typeof SessionProvider === 'function'
          && (embedded === 'shipped' ? typeof renderSlot === 'function' : typeof renderFactorySlot === 'function')

        if (!usable) {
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

        const body = embedded === 'shipped'
          ? renderSlot('sidebar.chat.conversation', {})
          : renderFactorySlot('conversation.content', { variant: 'embedded', phase: 'active', hero: false }, {
            slots: { views: FactoryViews },
          })

        return h('div', { className: 'dsh-side-chat-panel' },
          h(SessionProvider, { session: reference }, body))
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
       * Open the side branch of one Session: reveal the existing tab, or branch
       * and then open the branch. A failure surfaces in the entry itself.
       * @param sessionId - the Session to branch from.
       * @returns the address that is now open, and whether it was already open.
       */
      async function openSideChat(sessionId) {
        const existing = findOpenTab(sessionId)
        if (existing !== undefined) {
          ctx.sidebarRight.openResource(existing.contentId)
          return { address: existing.contentId, reused: true }
        }
        const address = composeAddress(await branchOf(sessionId), sessionId)
        ctx.sidebarRight.openResource(address)
        return { address, reused: false }
      }

      /**
       * The Session-header entry: one click branches (or reveals) the side chat.
       * @param props - the Session seats supplied by the header.
       * @returns the utility button.
       */
      function HeaderEntry(props) {
        const sessionId = props.sessionId
        const [busy, setBusy] = useState(false)
        const [failure, setFailure] = useState(null)
        const button = useRef(null)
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
          openSideChat(sessionId).then((result) => {
            if (!mounted.current) return
            setBusy(false)
            // Left on the button for anyone inspecting the DOM: `reuse` means the
            // click revealed the branch that was already open.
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
          onClick: run,
        },
          h(BranchGlyph),
          h('span', null, busy ? t('opening') : t('entry')),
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

      // Stage two: the body under the same key. The declared conversation child is
      // the area this pane is meant to host — declaring a Session-scoped child is
      // also what supplies the `SessionProvider` the body needs to point the
      // rendered Conversation at the fork rather than at the Session on screen.
      ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
        name: 'sidebar.right.pane.tab',
        key: TAB_ID,
        locale: NS,
        children: { 'sidebar.chat.conversation': { kind: 'single', scope: 'session' } },
      }, SideChatTab)), 'side-chat: tab body')

      // The way in: one utility in the Session header.
      ctx.effect(() => ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
        name: 'conversation.session.header.utilities',
        id: ENTRY_ID,
        order: 40,
        locale: NS,
        label: () => t('entry'),
      }, HeaderEntry)), 'side-chat: header entry')
    }

    return { inject, apply }
  },
})
