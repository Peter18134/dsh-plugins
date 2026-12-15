/**
 * Sticky Wall — the browser half of `@local/dsh-sticky-wall`.
 *
 * A sticky wall has four jobs, and nothing else belongs in it:
 *
 *   1. catch   — a thought is captured before it evaporates;
 *   2. keep    — it survives a reload, a restart, and a second window;
 *   3. find    — it can be found again among everything else on the wall;
 *   4. finish  — a handled note leaves the wall without being destroyed.
 *
 * Every surface below is one of those four jobs:
 *
 *  - `shell.overlay` — the one editor. It opens empty for capture (one
 *    shortcut, from anywhere) and pre-filled when a card asks to be edited,
 *    so editing never yanks the reader to another part of the page.
 *  - `sidebar.panellist` + `main` — the wall: capture, search, pin, color,
 *    open/done, delete with undo.
 *
 * The plugin owns plain text and paper colors only. It reads no Session, no
 * Workspace, and no chat selection; it registers no text-interaction surface,
 * so the host's own quote pill is left exactly as shipped.
 *
 * Layout is CSS multi-column, so the plugin never measures the DOM: no
 * `getBoundingClientRect`, no `getComputedStyle`, no ResizeObserver, and no
 * idle timers. Notes live in this browser's local storage under one stable
 * key; every mutation re-reads that key and merges by id, so two windows
 * cannot silently overwrite each other.
 *
 * Bundle format: the client module system executes only the factory below and
 * materializes it lazily. React comes from the platform module table, so this
 * file requires nothing else and declares no `dsh.client.external`.
 *
 * Styling: every color is a `--dsw-*` theme token or a `color-mix()` of a note
 * hue with one. Dark mode is the palette behind `body[data-ds-dark-theme]`.
 *
 * @module @local/dsh-sticky-wall/client
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-sticky-wall',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } = React

    const NS = 'stickyWall'
    const PANEL_ID = 'sticky-wall'
    /** One list of notes, one small preference record. */
    const NOTES_KEY = 'dsh.sticky-wall.notes.v1'
    const PREFS_KEY = 'dsh.sticky-wall.prefs.v1'
    /** Application command id; also the key it is listed under in Settings. */
    const CAPTURE_ID = 'sticky-wall.capture'
    const MAX_TEXT = 4000
    const MAX_NOTES = 500
    const TOAST_MS = 6000

    /** Paper hues, used only inside `color-mix()`; they are not UI colors. */
    const COLORS = ['yellow', 'pink', 'blue', 'green', 'purple', 'orange']
    const PAPER = {
      yellow: '#F2C14E',
      pink: '#EF9BAF',
      blue: '#7FB2F0',
      green: '#7FC49A',
      purple: '#B29AF0',
      orange: '#F0A469',
    }
    /**
     * Dark paper, derived in OKLCH and then frozen as hex so every browser can
     * render it. Yellow and orange get extra hue / luminance separation: dark
     * yellow is a natural olive, so a merely tinted orange reads as the same
     * brown; gold (#685400) against rust (#602C1C) stays two different notes.
     */
    const PAPER_DARK = {
      yellow: '#685400',
      pink: '#643843',
      blue: '#2E496A',
      green: '#2C513B',
      purple: '#4C3E6C',
      orange: '#602C1C',
    }

    const STRINGS = {
      zh: {
        panel: '便签墙',
        title: '便签墙',
        search: '搜索便签',
        clearSearch: '清空搜索',
        composerPlaceholder: '记下此刻的灵感…',
        editPlaceholder: '修改这条便签…',
        composerHint: '⌘/Ctrl + Enter 保存',
        save: '保存',
        saveEdit: '保存修改',
        cancel: '取消',
        close: '关闭',
        capture: '记录便签',
        editorTitleCreate: '记录便签',
        editorTitleEdit: '编辑便签',
        captureHint: 'Enter 保存 · Shift + Enter 换行 · Esc 关闭',
        editHint: '⌘/Ctrl + Enter 保存 · Esc 取消',
        captureKeyHintLabel: '随时记录',
        pin: '置顶',
        unpin: '取消置顶',
        done: '完成',
        restore: '恢复',
        copy: '复制',
        delete: '删除便签',
        edit: '编辑便签',
        colorLabel: '便签颜色',
        viewOpen: '未完成',
        viewDone: '已完成',
        doneHint: '完成的便签留在这里，不再占着墙面。',
        emptyOpenTitle: '墙上还没有便签',
        emptyOpenBody: '写下第一条想法吧。便签只保存在本机，关掉页面也不会丢。',
        emptyOpenBodyShortcut: '按 {keys} 随时记一条，或者在上面的输入框里写下第一条。便签只保存在本机，关掉页面也不会丢。',
        emptyOpenFilteredTitle: '没有匹配的便签',
        emptyOpenFilteredBody: '换个关键词，或者清空搜索。',
        emptyOpenAllDoneTitle: '墙上的便签都完成了',
        emptyOpenAllDoneBody: '它们收在「已完成」里，随时可以恢复；也可以在上面继续写下一条。',
        emptyDoneTitle: '还没有完成的便签',
        emptyDoneBody: '处理完一条便签后，点卡片右上角的勾把它收进这里，随时可以恢复。',
        emptyDoneFilteredTitle: '没有匹配的便签',
        emptyDoneFilteredBody: '换个关键词，或者清空搜索。',
        otherViewHint: '{view}中还有 {n} 条匹配',
        otherViewAction: '查看{view}',
        justNow: '刚刚',
        minutesAgo: '{n} 分钟前',
        todayAt: '今天 {time}',
        yesterdayAt: '昨天 {time}',
        createdAt: '创建于 {time}',
        editedAt: '编辑于 {time}',
        doneAtLabel: '完成于 {time}',
        noteDone: '已完成',
        noteRestored: '已恢复',
        notesDeleted: '{n} 条便签已删除',
        undo: '撤销',
        copied: '已复制',
        copyFailed: '浏览器不允许访问剪贴板',
        storageBlocked: '本机存储不可写，这次的改动只在当前页面有效。',
        hueYellow: '黄色',
        huePink: '粉色',
        hueBlue: '蓝色',
        hueGreen: '绿色',
        huePurple: '紫色',
        hueOrange: '橙色',
      },
      en: {
        panel: 'Sticky wall',
        title: 'Sticky wall',
        search: 'Search notes',
        clearSearch: 'Clear search',
        composerPlaceholder: 'Write down what just came to mind…',
        editPlaceholder: 'Edit this note…',
        composerHint: '⌘/Ctrl + Enter to save',
        save: 'Save',
        saveEdit: 'Save changes',
        cancel: 'Cancel',
        close: 'Close',
        capture: 'Capture a note',
        editorTitleCreate: 'Capture a note',
        editorTitleEdit: 'Edit note',
        captureHint: 'Enter to save · Shift + Enter for a new line · Esc to close',
        editHint: '⌘/Ctrl + Enter to save · Esc to cancel',
        captureKeyHintLabel: 'to capture',
        pin: 'Pin',
        unpin: 'Unpin',
        done: 'Done',
        restore: 'Restore',
        copy: 'Copy',
        delete: 'Delete note',
        edit: 'Edit note',
        colorLabel: 'Note color',
        viewOpen: 'Open',
        viewDone: 'Done',
        doneHint: 'Done notes stay here instead of taking up the wall.',
        emptyOpenTitle: 'The wall is empty',
        emptyOpenBody: 'Write the first thought here. Notes stay on this machine, so closing the page does not lose them.',
        emptyOpenBodyShortcut: 'Press {keys} anywhere to capture a note, or write the first one above. Notes stay on this machine, so closing the page does not lose them.',
        emptyOpenFilteredTitle: 'No matching notes',
        emptyOpenFilteredBody: 'Try another keyword, or clear the search.',
        emptyOpenAllDoneTitle: 'Everything on the wall is done',
        emptyOpenAllDoneBody: 'Finished notes wait on the Done shelf and can be restored; write the next one above.',
        emptyDoneTitle: 'Nothing done yet',
        emptyDoneBody: 'When a note is handled, press the check on its card. It moves here and can be restored any time.',
        emptyDoneFilteredTitle: 'No matching notes',
        emptyDoneFilteredBody: 'Try another keyword, or clear the search.',
        otherViewHint: '{n} match(es) in {view}',
        otherViewAction: 'View {view}',
        justNow: 'just now',
        minutesAgo: '{n} min ago',
        todayAt: 'today {time}',
        yesterdayAt: 'yesterday {time}',
        createdAt: 'Created {time}',
        editedAt: 'Edited {time}',
        doneAtLabel: 'Done {time}',
        noteDone: 'Done',
        noteRestored: 'Restored',
        notesDeleted: '{n} note(s) deleted',
        undo: 'Undo',
        copied: 'Copied',
        copyFailed: 'The browser blocked clipboard access',
        storageBlocked: 'This browser cannot write local storage, so changes only last on this page.',
        hueYellow: 'Yellow',
        huePink: 'Pink',
        hueBlue: 'Blue',
        hueGreen: 'Green',
        huePurple: 'Purple',
        hueOrange: 'Orange',
      },
    }

    // ── storage ────────────────────────────────────────────────────────────

    /**
     * Read one JSON value. `ok` separates "the key holds null" (a trusted
     * empty state) from "this browser cannot read storage" (fall back to the
     * in-memory copy rather than pretending the wall was cleared).
     */
    function readJson(key) {
      try {
        const raw = window.localStorage.getItem(key)
        if (raw === null) return { ok: true, value: null }
        return { ok: true, value: JSON.parse(raw) }
      } catch (_error) {
        return { ok: false, value: null }
      }
    }

    /** Write one JSON value; `false` means this change did not reach the disk. */
    function writeJson(key, value) {
      try {
        window.localStorage.setItem(key, JSON.stringify(value))
        return true
      } catch (_error) {
        return false
      }
    }

    function newId(prefix) {
      return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7)
    }

    const isColor = (value) => COLORS.includes(value)
    const isView = (value) => value === 'open' || value === 'done'

    /** Coerce one stored note into the current shape, dropping entries without text. */
    function normalizeNote(value) {
      if (value === null || typeof value !== 'object') return null
      const text = typeof value.text === 'string' ? value.text.trim() : ''
      if (text === '') return null
      const createdAt = Number.isFinite(value.createdAt) ? value.createdAt : Date.now()
      const updatedAt = Number.isFinite(value.updatedAt) ? value.updatedAt : createdAt
      const done = value.done === true
      return {
        id: typeof value.id === 'string' && value.id !== '' ? value.id : newId('n-'),
        text: text.slice(0, MAX_TEXT),
        color: isColor(value.color) ? value.color : 'yellow',
        pinned: value.pinned === true && !done,
        done,
        createdAt,
        updatedAt,
        ...(done ? { doneAt: Number.isFinite(value.doneAt) ? value.doneAt : updatedAt } : {}),
      }
    }

    /**
     * Read the list, keeping `fallback` when storage is unreadable or corrupt.
     * A missing key is a real empty list: another window may have cleared it.
     */
    function readNotes(fallback) {
      const stored = readJson(NOTES_KEY)
      if (!stored.ok) return fallback
      if (stored.value === null) return []
      if (!Array.isArray(stored.value)) return fallback
      return stored.value.map(normalizeNote).filter((note) => note !== null)
    }

    function readPrefs() {
      const stored = readJson(PREFS_KEY)
      const input = stored.ok && stored.value !== null && typeof stored.value === 'object' ? stored.value : {}
      return {
        color: isColor(input.color) ? input.color : 'yellow',
        view: isView(input.view) ? input.view : 'open',
      }
    }

    /** Keep the wall bounded; a finished note is the first thing to go. */
    function trimNotes(notes) {
      if (notes.length <= MAX_NOTES) return notes
      const next = notes.slice()
      while (next.length > MAX_NOTES) {
        let victim = null
        for (const note of next) {
          if (note.done && (victim === null || note.createdAt < victim.createdAt)) victim = note
        }
        if (victim === null) {
          for (const note of next) {
            if (!note.pinned && (victim === null || note.createdAt < victim.createdAt)) victim = note
          }
        }
        if (victim === null) {
          for (const note of next) {
            if (victim === null || note.createdAt < victim.createdAt) victim = note
          }
        }
        next.splice(next.indexOf(victim), 1)
      }
      return next
    }

    /**
     * One list of notes and two preferences shared by the page and the editor.
     * Every mutation re-reads storage first and merges by id, so a second
     * window's newer note is never dropped by this window's stale copy.
     * A draft never reaches storage.
     */
    function createStore() {
      const prefs = readPrefs()
      let state = {
        notes: readNotes([]),
        color: prefs.color,
        view: prefs.view,
        writable: true,
      }
      /** True while the in-memory list holds changes that did not reach storage. */
      let dirty = false
      const listeners = new Set()
      const emit = () => {
        for (const listener of listeners) listener()
      }

      /**
       * Apply one mutation to the freshest list and persist the result. While
       * the last write is still failing, keep building on the in-memory list
       * so a temporarily full storage never silently drops a note.
       */
      function commit(mutate) {
        const base = dirty ? state.notes : readNotes(state.notes)
        const next = trimNotes(mutate(base))
        const writable = writeJson(NOTES_KEY, next)
        dirty = !writable
        state = { ...state, notes: next, writable }
        emit()
        return next
      }

      function setPrefs(patch) {
        state = { ...state, ...patch }
        writeJson(PREFS_KEY, { color: state.color, view: state.view })
        emit()
      }

      return {
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
        getSnapshot() {
          return state
        },
        /** Re-read what another window wrote; the open view and draft stay local. */
        reload() {
          const prefs = readPrefs()
          state = {
            ...state,
            notes: dirty ? state.notes : readNotes(state.notes),
            color: prefs.color,
          }
          emit()
        },
        addNote(text, color) {
          const body = text.trim().slice(0, MAX_TEXT)
          if (body === '') return
          const now = Date.now()
          commit((notes) => [{
            id: newId('n-'),
            text: body,
            color: isColor(color) ? color : 'yellow',
            pinned: false,
            done: false,
            createdAt: now,
            updatedAt: now,
          }, ...notes])
        },
        /**
         * Edit by id. If another window removed the note meanwhile, the edit
         * re-creates it (keeping its original creation time) instead of
         * losing what the reader just wrote.
         */
        editNote(id, text, color, createdAtFallback) {
          const body = text.trim().slice(0, MAX_TEXT)
          if (body === '') return
          const now = Date.now()
          commit((notes) => {
            let found = false
            const next = notes.map((note) => {
              if (note.id !== id) return note
              found = true
              return {
                ...note,
                text: body,
                color: isColor(color) ? color : note.color,
                updatedAt: now,
              }
            })
            if (found) return next
            return [{
              id,
              text: body,
              color: isColor(color) ? color : 'yellow',
              pinned: false,
              done: false,
              createdAt: Number.isFinite(createdAtFallback) ? createdAtFallback : now,
              updatedAt: now,
            }, ...next]
          })
        },
        toggleDone(id) {
          const now = Date.now()
          commit((notes) => notes.map((note) => {
            if (note.id !== id) return note
            if (note.done) {
              const { doneAt: _doneAt, ...rest } = note
              return { ...rest, done: false }
            }
            // Finishing is not an edit: `updatedAt` stays the last content change.
            return { ...note, done: true, doneAt: now, pinned: false }
          }))
        },
        togglePin(id) {
          commit((notes) => notes.map((note) => (note.id === id && !note.done
            ? { ...note, pinned: !note.pinned }
            : note)))
        },
        removeNote(id) {
          commit((notes) => notes.filter((note) => note.id !== id))
        },
        restoreNote(note) {
          commit((notes) => (notes.some((item) => item.id === note.id) ? notes : [note, ...notes]))
        },
        setColor(color) {
          if (!isColor(color) || color === state.color) return
          setPrefs({ color })
        },
        setView(view) {
          if (!isView(view) || view === state.view) return
          setPrefs({ view })
        },
      }
    }

    /** Tiny observable used for "the editor is open" and "the shortcut keys". */
    function createSignal(initial) {
      let value = initial
      const listeners = new Set()
      const signal = {
        get: () => value,
        set(next) {
          if (Object.is(value, next)) return
          value = next
          for (const listener of listeners) listener()
        },
        subscribe(listener) {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      }
      signal.openCreate = () => signal.set({ type: 'create' })
      signal.openEdit = (note) => signal.set({ type: 'edit', id: note.id })
      signal.close = () => signal.set(null)
      return signal
    }

    // ── time ───────────────────────────────────────────────────────────────

    const TIME_FORMAT = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })
    const DAY_FORMAT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
    const YEAR_FORMAT = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })

    function formatTime(ms) {
      try {
        return TIME_FORMAT.format(new Date(ms))
      } catch (_error) {
        return ''
      }
    }

    function fullTime(ms) {
      try {
        return new Date(ms).toLocaleString()
      } catch (_error) {
        return ''
      }
    }

    function sameDay(left, right) {
      return left.getFullYear() === right.getFullYear()
        && left.getMonth() === right.getMonth()
        && left.getDate() === right.getDate()
    }

    /**
     * Scan the wall by when it matters: a just-written note says "just now",
     * today's notes say the clock time, and older ones fall back to the date.
     */
    function formatWhen(ms, t) {
      const now = Date.now()
      const diff = now - ms
      if (diff >= 0 && diff < 60000) return t('justNow')
      if (diff >= 0 && diff < 3600000) return t('minutesAgo', { n: Math.max(1, Math.floor(diff / 60000)) })
      const date = new Date(ms)
      const today = new Date(now)
      if (sameDay(date, today)) return t('todayAt', { time: formatTime(ms) })
      const yesterday = new Date(today)
      yesterday.setDate(today.getDate() - 1)
      if (sameDay(date, yesterday)) return t('yesterdayAt', { time: formatTime(ms) })
      try {
        return date.getFullYear() === today.getFullYear() ? DAY_FORMAT.format(date) : YEAR_FORMAT.format(date)
      } catch (_error) {
        return ''
      }
    }

    // ── glyphs ─────────────────────────────────────────────────────────────

    /** Outline glyphs on a 16px grid; strokes take `currentColor`. */
    const GLYPHS = {
      pin: ['M8 1.9c1.9 0 3.5 1.5 3.5 3.4 0 1.3-.7 2.4-1.7 3l.7 3H5.5l.7-3a3.5 3.5 0 0 1-1.7-3C4.5 3.4 6.1 1.9 8 1.9Z', 'M8 11.3v2.6'],
      check: ['M3.4 8.3 6.4 11.3 12.7 4.9'],
      checkCircle: ['M8 1.9a6.1 6.1 0 1 1 0 12.2A6.1 6.1 0 0 1 8 1.9Z', 'M5.2 8.2 7.1 10.1 10.9 6.2'],
      restore: ['M3.1 8a4.9 4.9 0 1 0 1.5-3.5', 'M3.1 3.1v2.8h2.8'],
      trash: ['M2.9 4.4h10.2', 'M6.1 4.4V3c0-.5.4-.9.9-.9h2c.5 0 .9.4.9.9v1.4', 'M4.5 4.4 5.1 13c0 .5.4.9.9.9h4c.5 0 .9-.4.9-.9l.6-8.6', 'M6.7 7v4', 'M9.3 7v4'],
      copy: ['M5.6 2.5h7c.6 0 1 .5 1 1v7c0 .6-.4 1-1 1h-7c-.6 0-1-.4-1-1v-7c0-.5.4-1 1-1Z', 'M10.6 11.5v1c0 .8-.7 1.5-1.5 1.5H3.5C2.7 14 2 13.3 2 12.5V7c0-.8.7-1.5 1.5-1.5h1.1'],
      search: ['M7 2.8a4.2 4.2 0 1 1 0 8.4 4.2 4.2 0 0 1 0-8.4Z', 'M10.1 10.1 13.6 13.6'],
      close: ['M4 4l8 8', 'M12 4l-8 8'],
    }

    function Glyph({ name, size = 16 }) {
      const paths = GLYPHS[name]
      if (paths === undefined) return null
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', focusable: 'false', style: { display: 'block', flex: 'none' } },
        paths.map((d, index) => h('path', {
          key: index,
          d,
          stroke: 'currentColor',
          strokeWidth: 1.25,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        })),
      )
    }

    /** The sticky-note glyph the sidebar renders at 16px (18px when collapsed). */
    function StickyWallIcon({ size = 16 }) {
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true', focusable: 'false', style: { display: 'block' } },
        h('path', { d: 'M3.1 1.7h6.6l3.2 3.2v8.3c0 .7-.6 1.2-1.3 1.2H3.1c-.7 0-1.3-.5-1.3-1.2V2.9c0-.7.6-1.2 1.3-1.2Z', stroke: 'currentColor', strokeWidth: 1.2, strokeLinejoin: 'round' }),
        h('path', { d: 'M9.5 1.8v3.3h3.3', stroke: 'currentColor', strokeWidth: 1.2, strokeLinejoin: 'round' }),
        h('path', { d: 'M4.6 7.2h4.8M4.6 9.6h5.8M4.6 12h3.4', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }),
      )
    }

    // ── pieces ─────────────────────────────────────────────────────────────

    /** Actual keycaps of the capture command; `+` is a separator, not a key. */
    function Keycaps({ keys }) {
      if (keys === null) return null
      return h(React.Fragment, null, keys.map((key, index) => (key === '+'
        ? h('span', { key: 'sep-' + index, className: 'sw-kbd-plus', 'aria-hidden': 'true' }, '+')
        : h('kbd', { key: 'key-' + index, className: 'sw-kbd' }, key))))
    }

    /** The same shortcut as one plain sentence for the empty state. */
    function keyText(keys) {
      return keys.filter((key) => key !== '+').join(' + ')
    }

    /** Paper-color picker shared by the page composer and an edit in progress. */
    function Swatches({ t, value, onChange }) {
      return h(
        'div',
        { className: 'sw-swatches', role: 'group', 'aria-label': t('colorLabel') },
        COLORS.map((color) => h('button', {
          key: color,
          type: 'button',
          className: 'sw-swatch' + (color === value ? ' is-selected' : ''),
          style: { '--swatch': PAPER[color] },
          'aria-label': t('hue' + color.charAt(0).toUpperCase() + color.slice(1)),
          'aria-pressed': color === value,
          onClick: () => onChange(color),
        })),
      )
    }

    /**
     * The one text input of the plugin: the page's composer and both modes of
     * the dialog editor. `submitOnEnter` is the only behavioral difference —
     * quick capture saves on a bare Enter, every other surface keeps Enter for
     * new lines so a multi-line note is comfortable.
     */
    function NoteEditor({ t, value, color, hint, saveLabel, submitOnEnter, autoFocus, editing, inputRef, onValue, onColor, onSave, onCancel }) {
      return h(
        'div',
        {
          className: 'sw-composer' + (editing ? ' is-editing' : ''),
          style: { '--sw-color': PAPER[color] },
        },
        h('textarea', {
          ref: inputRef,
          className: 'sw-composer-input',
          value,
          rows: 2,
          autoFocus,
          maxLength: MAX_TEXT,
          placeholder: t(editing ? 'editPlaceholder' : 'composerPlaceholder'),
          'aria-label': t(editing ? 'editPlaceholder' : 'composerPlaceholder'),
          onChange: (event) => onValue(event.target.value),
          onKeyDown: (event) => {
            // An input-method candidate window owns Enter and Escape.
            if (event.nativeEvent !== undefined && (event.nativeEvent.isComposing || event.keyCode === 229)) return
            if (event.key === 'Escape' && onCancel !== undefined) {
              event.preventDefault()
              onCancel()
              return
            }
            if (event.key !== 'Enter') return
            const modified = event.metaKey || event.ctrlKey
            const plain = !modified && !event.shiftKey && !event.altKey
            if (!modified && !(plain && submitOnEnter)) return
            event.preventDefault()
            onSave()
          },
        }),
        h(
          'div',
          { className: 'sw-composer-bar' },
          h(Swatches, { t, value: color, onChange: onColor }),
          h(
            'div',
            { className: 'sw-composer-actions' },
            h('span', { className: 'sw-hint' }, hint),
            onCancel === undefined ? null : h('button', { type: 'button', className: 'sw-button', onClick: onCancel }, t('cancel')),
            h('button', {
              type: 'button',
              className: 'sw-button sw-button-primary',
              disabled: value.trim() === '',
              onClick: onSave,
            }, saveLabel),
          ),
        ),
      )
    }

    /** One sticky note in its reading state; clicking the body starts an edit. */
    function NoteCard({ t, note, onEdit, onPin, onDone, onCopy, onDelete }) {
      const action = (key, glyph, label, onClick, extra = '') => h('button', {
        key,
        type: 'button',
        className: 'sw-icon-button' + extra,
        'data-sw-action': key,
        'aria-label': label,
        title: label,
        onClick,
      }, h(Glyph, { name: glyph, size: 14 }))

      const when = note.done ? note.doneAt ?? note.updatedAt : note.createdAt
      const timeTitle = note.done
        ? t('doneAtLabel', { time: fullTime(when) })
        : note.updatedAt - note.createdAt > 1000
          ? t('editedAt', { time: fullTime(note.updatedAt) })
          : t('createdAt', { time: fullTime(note.createdAt) })

      // The lifecycle verb stays visible at rest; the destructive and secondary
      // actions wait for hover/focus so the card is not a toolbar.
      const secondary = []
      if (!note.done) secondary.push(action('pin', 'pin', note.pinned ? t('unpin') : t('pin'), () => onPin(note), note.pinned ? ' is-active' : ''))
      secondary.push(action('copy', 'copy', t('copy'), () => onCopy(note)))
      secondary.push(action('delete', 'trash', t('delete'), () => onDelete(note), ' is-danger'))

      const doneLabel = note.done ? t('restore') : t('done')
      const check = h('button', {
        type: 'button',
        className: 'sw-icon-button sw-note-check' + (note.done ? ' is-done' : ''),
        'data-sw-action': note.done ? 'restore' : 'done',
        'aria-label': doneLabel,
        title: doneLabel,
        onClick: () => onDone(note),
      }, h(Glyph, { name: note.done ? 'restore' : 'check', size: 14 }))

      return h(
        'article',
        {
          className: 'sw-note' + (note.pinned ? ' is-pinned' : '') + (note.done ? ' is-done' : ''),
          style: { '--sw-color': PAPER[note.color], '--sw-dark': PAPER_DARK[note.color] },
          role: 'listitem',
        },
        h(
          'div',
          { className: 'sw-note-head' },
          h(
            'div',
            { className: 'sw-note-meta' },
            note.pinned && !note.done
              ? h('span', { className: 'sw-note-status', title: t('pin') }, h(Glyph, { name: 'pin', size: 11 }))
              : null,
            note.done
              ? h('span', { className: 'sw-note-status is-done', title: t('done') }, h(Glyph, { name: 'checkCircle', size: 12 }))
              : null,
            h('time', { className: 'sw-note-time', dateTime: new Date(when).toISOString(), title: timeTitle }, formatWhen(when, t)),
          ),
          check,
          h('div', { className: 'sw-note-actions' }, secondary),
        ),
        h('button', { type: 'button', className: 'sw-note-text', title: t('edit'), onClick: () => onEdit(note) }, note.text),
      )
    }

    /** Notes / Done switch shared by the page header. */
    function ViewTabs({ t, view, counts, onChange }) {
      const move = (event, id) => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const next = event.key === 'Home'
          ? 'open'
          : event.key === 'End'
            ? 'done'
            : id === 'open' ? 'done' : 'open'
        onChange(next)
        // The new selection renders in the same commit; move focus afterwards.
        window.requestAnimationFrame(() => document.getElementById('sticky-wall-view-' + next)?.focus())
      }
      const button = (id, label, count) => h(
        'button',
        {
          key: id,
          id: 'sticky-wall-view-' + id,
          type: 'button',
          role: 'tab',
          'aria-selected': view === id,
          'aria-controls': 'sticky-wall-panel-' + id,
          tabIndex: view === id ? 0 : -1,
          className: 'sw-tab' + (view === id ? ' is-active' : ''),
          onClick: () => onChange(id),
          onKeyDown: (event) => move(event, id),
        },
        h('span', null, label),
        h('span', { className: 'sw-tab-count' }, String(count)),
      )
      return h(
        'div',
        { className: 'sw-tabs', role: 'tablist', 'aria-label': t('title') },
        button('open', t('viewOpen'), counts.open),
        button('done', t('viewDone'), counts.done),
      )
    }

    /** First use, empty filter, and "the other view has matches" states. */
    function EmptyState({ t, view, filtered, keys, allDone, otherCount, otherView, onOther }) {
      const done = view === 'done'
      const finished = !filtered && !done && allDone === true
      const titleKey = filtered
        ? (done ? 'emptyDoneFilteredTitle' : 'emptyOpenFilteredTitle')
        : (done ? 'emptyDoneTitle' : finished ? 'emptyOpenAllDoneTitle' : 'emptyOpenTitle')
      const bodyKey = filtered
        ? (done ? 'emptyDoneFilteredBody' : 'emptyOpenFilteredBody')
        : (done ? 'emptyDoneBody' : finished ? 'emptyOpenAllDoneBody' : 'emptyOpenBody')
      const body = !filtered && !done && !finished && keys !== null
        ? t('emptyOpenBodyShortcut', { keys: keyText(keys) })
        : t(bodyKey)
      return h(
        'div',
        { className: 'sw-empty' },
        h('p', { className: 'sw-empty-title' }, t(titleKey)),
        h('p', { className: 'sw-empty-body' }, body),
        otherCount === 0
          ? null
          : h(
            'div',
            { className: 'sw-empty-other' },
            h('p', { className: 'sw-empty-hint' }, t('otherViewHint', { view: t(otherView === 'done' ? 'viewDone' : 'viewOpen'), n: otherCount })),
            h('button', {
              type: 'button',
              className: 'sw-empty-action',
              onClick: onOther,
            }, t('otherViewAction', { view: t(otherView === 'done' ? 'viewDone' : 'viewOpen') })),
          ),
      )
    }

    /** Pinned first, then newest written; editing never reorders the wall. */
    function sortOpen(notes) {
      return notes
        .filter((note) => !note.done)
        .sort((left, right) => (left.pinned === right.pinned
          ? right.createdAt - left.createdAt
          : left.pinned ? -1 : 1))
    }

    /** Most recently finished first. */
    function sortDone(notes) {
      return notes
        .filter((note) => note.done)
        .sort((left, right) => (right.doneAt ?? right.updatedAt) - (left.doneAt ?? left.updatedAt))
    }

    // ── page ───────────────────────────────────────────────────────────────

    /** The wall panel: capture, search, the open wall, and the done shelf. */
    function WallPage({ t, store, editor, hotkey, composerDraft, toastApi }) {
      const state = useSyncExternalStore(store.subscribe, store.getSnapshot)
      const keys = useSyncExternalStore(hotkey.subscribe, hotkey.get)
      const draft = useSyncExternalStore(composerDraft.subscribe, composerDraft.get)
      const setDraft = composerDraft.set
      const [query, setQuery] = useState('')
      const [, setClock] = useState(0)
      const composerRef = useRef(null)

      const openRows = useMemo(() => sortOpen(state.notes), [state.notes])
      const doneRows = useMemo(() => sortDone(state.notes), [state.notes])
      const needle = query.trim().toLowerCase()
      const rows = state.view === 'done' ? doneRows : openRows
      const visible = useMemo(() => (needle === ''
        ? rows
        : rows.filter((note) => note.text.toLowerCase().includes(needle))), [rows, needle])
      const otherRows = useMemo(() => (needle === ''
        ? []
        : (state.view === 'done' ? openRows : doneRows).filter((note) => note.text.toLowerCase().includes(needle))), [needle, state.view, openRows, doneRows])
      const filtered = needle !== ''
      const otherView = state.view === 'done' ? 'open' : 'done'

      // One wall-clock tick a minute keeps "刚刚 / N 分钟前" honest while the
      // wall stays open; it stops on unmount and costs nothing elsewhere.
      useEffect(() => {
        const tick = () => setClock((value) => (value + 1) % 1000000)
        const timer = window.setInterval(tick, 60000)
        const onVisible = () => {
          if (!document.hidden) tick()
        }
        document.addEventListener('visibilitychange', onVisible)
        return () => {
          window.clearInterval(timer)
          document.removeEventListener('visibilitychange', onVisible)
        }
      }, [])

      function saveDraft() {
        const text = draft.trim()
        if (text === '') {
          composerRef.current?.focus()
          return
        }
        store.addNote(text, state.color)
        setDraft('')
        composerRef.current?.focus()
      }

      /** After a card leaves its shelf, keep the keyboard on the next survivor. */
      function focusCardAt(index) {
        window.requestAnimationFrame(() => {
          const cards = document.querySelectorAll('.sw-wall .sw-note-text')
          const target = cards[Math.min(index, Math.max(0, cards.length - 1))]
          if (target !== undefined) {
            target.focus()
            return
          }
          if (composerRef.current !== null) {
            composerRef.current.focus()
            return
          }
          document.getElementById('sticky-wall-view-' + store.getSnapshot().view)?.focus()
        })
      }

      function removeNote(note, index) {
        store.removeNote(note.id)
        toastApi.deleted(note)
        focusCardAt(index)
      }

      /** Leaving the wall is reversible; the note is kept, only its state changes. */
      function toggleDone(note, index) {
        store.toggleDone(note.id)
        toastApi.undoable(t(note.done ? 'noteRestored' : 'noteDone'), () => store.toggleDone(note.id))
        focusCardAt(index)
      }

      async function copyNote(note) {
        try {
          await navigator.clipboard.writeText(note.text)
          toastApi.info(t('copied'))
        } catch (_error) {
          toastApi.info(t('copyFailed'))
        }
      }

      const wall = h(
        'div',
        { className: 'sw-wall', role: 'list' },
        visible.map((note, index) => h(NoteCard, {
          key: note.id,
          t,
          note,
          onEdit: (item) => editor.openEdit(item),
          onPin: (item) => store.togglePin(item.id),
          onDone: (item) => toggleDone(item, index),
          onCopy: copyNote,
          onDelete: (item) => removeNote(item, index),
        })),
      )

      const empty = h(EmptyState, {
        t,
        view: state.view,
        filtered,
        keys,
        allDone: openRows.length === 0 && doneRows.length > 0,
        otherCount: otherRows.length,
        otherView,
        onOther: () => store.setView(otherView),
      })

      return h(
        'section',
        { className: 'sw-page' },
        h(
          'div',
          { className: 'sw-scroll' },
          h(
            'div',
            { className: 'sw-content' },
            // Title, search, and the shelf switch stick to the top of the
            // scroll container; the composer may scroll away with the cards.
            h(
              'div',
              { className: 'sw-bar' },
              h(
                'header',
                { className: 'sw-head' },
                h(
                  'div',
                  { className: 'sw-head-main' },
                  h('h1', { className: 'sw-title' }, t('title')),
                  keys === null
                    ? null
                    : h(
                      'span',
                      { className: 'sw-kbd-hint', title: t('capture') },
                      h(Keycaps, { keys }),
                      h('span', { className: 'sw-kbd-label' }, t('captureKeyHintLabel')),
                    ),
                ),
                h(
                  'label',
                  { className: 'sw-search' },
                  h(Glyph, { name: 'search', size: 14 }),
                  h('input', {
                    type: 'search',
                    value: query,
                    placeholder: t('search'),
                    'aria-label': t('search'),
                    onChange: (event) => setQuery(event.target.value),
                  }),
                  query === ''
                    ? null
                    : h('button', { type: 'button', className: 'sw-search-clear', 'aria-label': t('clearSearch'), onClick: () => setQuery('') }, h(Glyph, { name: 'close', size: 12 })),
                ),
              ),
              state.writable ? null : h('p', { className: 'sw-warn', role: 'status' }, t('storageBlocked')),
              h(ViewTabs, {
                t,
                view: state.view,
                counts: { open: openRows.length, done: doneRows.length },
                onChange: (next) => store.setView(next),
              }),
            ),
            h(
              'div',
              { id: 'sticky-wall-panel-' + state.view, role: 'tabpanel', 'aria-labelledby': 'sticky-wall-view-' + state.view },
              state.view === 'open'
                ? h(
                  React.Fragment,
                  null,
                  h(NoteEditor, {
                    t,
                    value: draft,
                    color: state.color,
                    hint: t('composerHint'),
                    saveLabel: t('save'),
                    submitOnEnter: false,
                    autoFocus: false,
                    editing: false,
                    inputRef: composerRef,
                    onValue: setDraft,
                    onColor: (color) => store.setColor(color),
                    onSave: saveDraft,
                  }),
                  visible.length === 0 ? empty : wall,
                )
                : h(
                  React.Fragment,
                  null,
                  h('p', { className: 'sw-done-hint' }, t('doneHint')),
                  visible.length === 0 ? empty : wall,
                ),
            ),
          ),
        ),
      )
    }

    // ── toast ──────────────────────────────────────────────────────────────

    /**
     * The one status line, mounted at the frame level so leaving the wall does
     * not throw away a pending delete undo. A delete toast outranks every other
     * message until it expires, and deleting several notes keeps them all in
     * one undo.
     */
    function ToastHost({ toast, toastApi }) {
      const current = useSyncExternalStore(toast.subscribe, toast.get)

      function runAction() {
        const value = toast.get()
        if (value === null || value.action === null) return
        value.action.run()
        toastApi.dismiss()
      }

      // Cmd/Ctrl+Z is the keyboard twin of the visible Undo, except inside a
      // text field where the field's own undo must win.
      useEffect(() => {
        if (current === null || current.action === null) return undefined
        const onKey = (event) => {
          if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return
          const active = document.activeElement
          if (active !== null && (active.tagName === 'TEXTAREA' || active.tagName === 'INPUT' || active.isContentEditable)) return
          event.preventDefault()
          runAction()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [current])

      if (current === null) return null
      return h(
        'div',
        { className: 'sw-toast', role: 'status', 'aria-live': 'polite' },
        h('span', null, current.message),
        current.action === null
          ? null
          : h('button', { type: 'button', className: 'sw-toast-action', onClick: runAction }, current.action.label),
      )
    }

    // ── editor ─────────────────────────────────────────────────────────────

    /**
     * The one dialog. It is mounted for the whole page life through
     * `shell.overlay`, renders nothing while closed, and serves both jobs:
     * capture from anywhere, and editing a note in place instead of sending
     * the reader back to the top of a long wall.
     */
    function EditorOverlay({ t, store, editor, hotkey }) {
      const open = useSyncExternalStore(editor.subscribe, editor.get)
      const state = useSyncExternalStore(store.subscribe, store.getSnapshot)
      const keys = useSyncExternalStore(hotkey.subscribe, hotkey.get)
      const [draft, setDraft] = useState('')
      const [color, setColor] = useState('yellow')
      const inputRef = useRef(null)
      const returnRef = useRef(null)
      const panelRef = useRef(null)
      /** What the dialog opened with, so a backdrop click can tell "untouched". */
      const initialRef = useRef({ text: '', color: 'yellow' })

      const openKey = open === null ? '' : open.type === 'edit' ? 'edit:' + open.id : 'create'
      const target = open !== null && open.type === 'edit' ? state.notes.find((note) => note.id === open.id) : undefined

      // Seed the dialog once per opening, before paint, and focus it there:
      // an external change must not overwrite text the reader is typing, and
      // opening must never flash the previous draft.
      useLayoutEffect(() => {
        if (open === null) return undefined
        const previous = document.activeElement
        returnRef.current = previous instanceof HTMLElement ? previous : null
        const note = open.type === 'edit'
          ? store.getSnapshot().notes.find((item) => item.id === open.id)
          : undefined
        const initialText = note === undefined ? '' : note.text
        const initialColor = note === undefined ? store.getSnapshot().color : note.color
        initialRef.current = { text: initialText, color: initialColor }
        setDraft(initialText)
        setColor(initialColor)
        inputRef.current?.focus()
        return () => {
          const node = returnRef.current
          if (node !== null && node.isConnected) node.focus()
        }
      }, [openKey, store])

      // Escape closes before the app's own handlers see it, so a pending
      // double-Escape sequence cannot fire while the dialog is open.
      useEffect(() => {
        if (open === null) return undefined
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          editor.close()
        }
        window.addEventListener('keydown', onKey, true)
        return () => window.removeEventListener('keydown', onKey, true)
      }, [open, editor])

      if (open === null) return null

      const editing = open.type === 'edit'
      const title = t(editing ? 'editorTitleEdit' : 'editorTitleCreate')

      function trapTab(event) {
        if (event.key !== 'Tab') return
        const panel = panelRef.current
        if (panel === null) return
        const focusables = Array.from(panel.querySelectorAll('button:not(:disabled), textarea:not(:disabled)'))
        if (focusables.length === 0) return
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault()
          last.focus()
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault()
          first.focus()
        }
      }

      function save() {
        const text = draft.trim()
        if (text === '') {
          // A quick capture dismissed with an empty Enter should just close;
          // an edit keeps the dialog open so nothing is lost by accident.
          if (!editing) editor.close()
          else inputRef.current?.focus()
          return
        }
        if (editing) {
          store.editNote(open.id, text, color, target?.createdAt)
        } else {
          store.addNote(text, color)
          // A capture from the Done shelf must be visible where it landed.
          if (store.getSnapshot().view === 'done') store.setView('open')
        }
        editor.close()
      }

      return h(
        'div',
        {
          className: 'sw-overlay',
          onMouseDown: (event) => {
            if (event.target !== event.currentTarget) return
            // A stray click outside the panel must not throw away a draft;
            // Esc and the close button remain the explicit ways to discard it.
            const initial = initialRef.current
            const dirty = draft.trim() !== initial.text.trim() || color !== initial.color
            if (!dirty) editor.close()
          },
        },
        h(
          'div',
          {
            className: 'sw-overlay-panel',
            style: { '--sw-color': PAPER[color] },
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': title,
            ref: panelRef,
            onKeyDown: trapTab,
          },
          h(
            'div',
            { className: 'sw-overlay-head' },
            h('h2', { className: 'sw-overlay-title' }, title),
            h('button', {
              type: 'button',
              className: 'sw-icon-button sw-overlay-close',
              'aria-label': t('close'),
              title: t('close'),
              onClick: () => editor.close(),
            }, h(Glyph, { name: 'close', size: 14 })),
          ),
          h(NoteEditor, {
            t,
            value: draft,
            color,
            hint: t(editing ? 'editHint' : 'captureHint'),
            saveLabel: t(editing ? 'saveEdit' : 'save'),
            submitOnEnter: !editing,
            autoFocus: false,
            editing,
            inputRef,
            onValue: setDraft,
            onColor: setColor,
            onSave: save,
            onCancel: () => editor.close(),
          }),
          keys === null || editing
            ? null
            : h(
              'div',
              { className: 'sw-overlay-foot' },
              h(Keycaps, { keys }),
              h('span', { className: 'sw-kbd-label' }, t('captureKeyHintLabel')),
            ),
        ),
      )
    }

    // ── styles ─────────────────────────────────────────────────────────────

    /**
     * Plugin-owned global stylesheet. Light and dark share every layout rule;
     * only surfaces, borders, and paper tints change in the dark block. The
     * wall itself is a CSS multi-column box: the browser balances the columns,
     * so the plugin never measures a card.
     */
    const STYLES = `
.sw-page{position:relative;display:flex;flex-direction:column;width:100%;height:100%;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family,inherit);font-size:14px;line-height:1.6}
.sw-scroll{flex:1;min-height:0;overflow:auto;scrollbar-gutter:stable}
.sw-content{max-width:1120px;margin:0 auto;padding:0 clamp(24px,4vw,48px) 72px}
.sw-bar{position:sticky;top:0;z-index:3;padding-top:30px;margin-bottom:16px;background:var(--dsw-alias-bg-base)}
[data-platform=darwin] .sw-bar{padding-top:calc(30px + var(--dsh-frame-top-clearance,0px))}
.sw-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px;margin-bottom:16px}
.sw-head-main{display:flex;flex-wrap:wrap;align-items:center;gap:12px;min-width:0}
.sw-title{margin:0;font-size:22px;font-weight:600;line-height:30px;letter-spacing:-.01em}
.sw-kbd-hint{display:inline-flex;align-items:center;gap:5px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:20px;white-space:nowrap}
.sw-kbd{display:inline-flex;align-items:center;justify-content:center;min-width:19px;height:19px;padding:0 5px;border:.5px solid var(--dsw-alias-border-l3);border-radius:4px;background:var(--dsw-alias-bg-layer-1);box-shadow:inset 0 -1px 0 var(--dsw-alias-border-l3);color:var(--dsw-alias-label-secondary);font:inherit;font-size:10px;line-height:1;font-variant-numeric:tabular-nums}
.sw-kbd-plus{padding:0 1px;color:var(--dsw-alias-label-caption);font-size:11px;line-height:1}
.sw-kbd-label{color:var(--dsw-alias-label-caption);font-size:12px;line-height:20px}
.sw-search{display:flex;align-items:center;gap:6px;height:32px;padding:0 9px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);color:var(--dsw-alias-label-tertiary);transition:border-color .15s}
.sw-search:hover{border-color:var(--dsw-alias-border-l4)}
.sw-search:focus-within{border-color:var(--dsw-alias-state-business-primary)}
.sw-search input{width:200px;min-width:0;padding:0;border:0;outline:none;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px}
.sw-search input::placeholder{color:var(--dsw-alias-label-caption)}
.sw-search input::-webkit-search-cancel-button{display:none}
.sw-search-clear{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;border:0;border-radius:var(--dsw-radius-xs);background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer}
.sw-search-clear:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sw-warn{margin:0 0 16px;padding:8px 10px;border:.5px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary) 45%,transparent);border-radius:var(--dsw-radius-sm);background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 8%,transparent);color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px}
.sw-tabs{display:flex;align-items:center;gap:2px;margin:0;border-bottom:.5px solid var(--dsw-alias-border-l3)}
.sw-tab{position:relative;display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 10px;border:0;border-radius:var(--dsw-radius-sm) var(--dsw-radius-sm) 0 0;background:transparent;color:var(--dsw-alias-label-tertiary);font:inherit;font-size:13px;line-height:20px;cursor:pointer;transition:background .12s,color .12s}
.sw-tab:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sw-tab.is-active{color:var(--dsw-alias-label-primary);font-weight:500}
.sw-tab.is-active::after{content:'';position:absolute;right:8px;bottom:-1px;left:8px;height:2px;border-radius:2px;background:var(--dsw-alias-state-business-primary)}
.sw-tab-count{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:3px;background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-tertiary);font-size:10px;line-height:16px;font-variant-numeric:tabular-nums}
.sw-tab.is-active .sw-tab-count{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 14%,transparent);color:var(--dsw-alias-state-business-primary)}
.sw-composer{margin-bottom:22px;padding:10px 12px 8px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);transition:border-color .15s}
.sw-composer:focus-within{border-color:var(--dsw-alias-state-business-primary)}
.sw-composer.is-editing{border-color:color-mix(in srgb,var(--sw-color,#F2C14E) 58%,var(--dsw-alias-border-l3))}
.sw-composer-input{display:block;width:100%;min-height:46px;max-height:220px;padding:4px 2px 8px;border:0;outline:none;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:22px;resize:none;overflow:auto;field-sizing:content}
.sw-composer-input::placeholder{color:var(--dsw-alias-label-caption)}
.sw-composer-bar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px}
.sw-swatches{display:flex;align-items:center;gap:4px}
.sw-swatch{position:relative;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:6px;background:transparent;cursor:pointer;transition:background .12s}
.sw-swatch::after{content:'';width:16px;height:16px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);border-radius:4px;background:var(--swatch);transition:border-color .12s,box-shadow .12s}
.sw-swatch:hover{background:var(--dsw-alias-interactive-bg-hover)}
.sw-swatch:hover::after{border-color:var(--dsw-alias-border-l4)}
.sw-swatch.is-selected::after{border-color:var(--dsw-alias-label-primary);box-shadow:0 0 0 1px var(--dsw-alias-label-primary)}
.sw-composer-actions{display:flex;align-items:center;gap:10px}
.sw-hint{color:var(--dsw-alias-label-caption);font-size:12px;line-height:20px}
.sw-button{display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 11px;border:.5px solid var(--dsw-alias-border-l3);border-radius:6px;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;white-space:nowrap;cursor:pointer;transition:background .15s,border-color .15s,opacity .15s}
.sw-button:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}
.sw-button:disabled{opacity:.45;cursor:default}
.sw-button-primary{border-color:transparent;background:var(--dsw-alias-button-primary-fill);color:var(--dsw-alias-label-primary-foreground);font-weight:500}
.sw-button-primary:hover:not(:disabled){background:var(--dsw-alias-button-primary-hover)}
.sw-done-hint{margin:-2px 0 16px;color:var(--dsw-alias-label-tertiary);font-size:12px;line-height:20px}
.sw-wall{column-width:220px;column-gap:14px}
.sw-note{position:relative;box-sizing:border-box;display:flex;flex-direction:column;gap:6px;width:100%;margin:0 0 14px;padding:9px 12px 12px;break-inside:avoid;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:color-mix(in oklab,var(--sw-color) 10%,var(--dsw-alias-bg-layer-1));transition:background .15s,border-color .15s}
.sw-note:hover{background:color-mix(in oklab,var(--sw-color) 14%,var(--dsw-alias-bg-layer-1));border-color:var(--dsw-alias-border-l4)}
.sw-note.is-pinned{background:color-mix(in oklab,var(--sw-color) 15%,var(--dsw-alias-bg-layer-1));border-color:color-mix(in oklab,var(--sw-color) 38%,var(--dsw-alias-border-l3))}
.sw-note.is-done{background:color-mix(in oklab,var(--sw-color) 5%,var(--dsw-alias-bg-layer-1))}
.sw-note-head{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:20px}
.sw-note-meta{display:flex;align-items:center;gap:5px;min-width:0}
.sw-note-status{display:inline-flex;flex:none;color:var(--dsw-alias-state-business-primary)}
.sw-note-status.is-done{color:var(--dsw-alias-state-success-primary)}
.sw-note-time{color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;white-space:nowrap;font-variant-numeric:tabular-nums}
.sw-note-actions{position:absolute;top:6px;right:39px;display:flex;align-items:center;gap:1px;padding:2px;border-radius:6px;background:var(--dsw-alias-bg-layer-1);opacity:0;pointer-events:none;transition:opacity .12s}
.sw-note:hover .sw-note-actions,.sw-note:focus-within .sw-note-actions{opacity:1;pointer-events:auto}
.sw-note-check{flex:none;color:var(--dsw-alias-label-tertiary)}
.sw-note-check:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-state-business-primary)}
.sw-note.is-done .sw-note-check{color:var(--dsw-alias-state-success-primary)}
.sw-note-text{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:12;width:100%;margin:0;padding:0;border:0;background:transparent;overflow:hidden;white-space:pre-wrap;overflow-wrap:anywhere;text-align:left;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:14px;line-height:22px;cursor:text;appearance:none}
.sw-note.is-done .sw-note-text{color:var(--dsw-alias-label-secondary)}
.sw-icon-button{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border:0;border-radius:6px;background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;transition:background .12s,color .12s}
.sw-icon-button:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}
.sw-icon-button.is-active{color:var(--dsw-alias-state-business-primary)}
.sw-icon-button.is-danger:hover{background:var(--dsw-alias-interactive-bg-hover-danger);color:var(--dsw-alias-state-error-primary)}
.sw-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:64px 24px;text-align:center;color:var(--dsw-alias-label-tertiary)}
.sw-empty-title{margin:0;color:var(--dsw-alias-label-secondary);font-size:14px;font-weight:600;line-height:22px}
.sw-empty-body{max-width:430px;margin:0;font-size:13px;line-height:21px}
.sw-empty-other{display:flex;flex-direction:column;align-items:center;gap:6px;margin-top:12px}
.sw-empty-hint{margin:0;color:var(--dsw-alias-label-caption);font-size:12px;line-height:18px}
.sw-empty-action{padding:0;border:0;background:transparent;color:var(--dsw-alias-state-business-primary);font:inherit;font-size:13px;line-height:20px;cursor:pointer}
.sw-empty-action:hover{text-decoration:underline}
.sw-overlay{position:fixed;inset:0;z-index:60;display:flex;align-items:flex-start;justify-content:center;padding:11vh 24px 24px;background:color-mix(in srgb,var(--dsw-alias-bg-base) 74%,transparent);pointer-events:auto;animation:sw-fade .12s ease-out}
.sw-overlay-panel{display:flex;flex-direction:column;width:100%;max-width:560px;max-height:78vh;padding:12px;border:.5px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-layer-1);box-shadow:var(--dsw-elevation-panel);overflow:auto}
.sw-overlay-head{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 2px 8px}
.sw-overlay-title{margin:0;font-size:14px;font-weight:600;line-height:22px}
.sw-overlay .sw-composer{display:flex;flex-direction:column;margin:0;padding:2px 4px 0;border:0;background:transparent}
.sw-overlay .sw-composer-input{max-height:46vh}
.sw-overlay-foot{display:flex;align-items:center;justify-content:flex-end;gap:6px;margin-top:10px;padding-top:8px;border-top:.5px solid var(--dsw-alias-border-l2)}
@keyframes sw-fade{from{opacity:0}to{opacity:1}}
.sw-toast{position:fixed;bottom:22px;left:50%;z-index:70;display:flex;align-items:center;gap:10px;max-width:min(560px,calc(100% - 48px));padding:8px 10px 8px 12px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-toast-bg);color:var(--dsw-alias-toast-label);box-shadow:var(--dsw-shadow-lv2);font-size:13px;line-height:20px;transform:translateX(-50%)}
.sw-toast span{min-width:0;overflow-wrap:anywhere}
.sw-toast-action{flex:none;height:26px;padding:0 10px;border:0;border-radius:4px;background:transparent;color:var(--dsw-alias-toast-action);font:inherit;font-size:13px;font-weight:500;cursor:pointer}
.sw-toast-action:hover{background:color-mix(in srgb,var(--dsw-alias-toast-label) 10%,transparent)}
.sw-page :focus-visible,.sw-overlay :focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:2px}
.sw-composer-input:focus-visible,.sw-search input:focus-visible{outline:none}
@media (hover:none){.sw-note-actions{opacity:1;pointer-events:auto}}
@media (width<=760px){.sw-search input{width:120px}.sw-wall{column-width:180px}.sw-content{padding-bottom:48px}.sw-bar{padding-top:24px}.sw-overlay{padding:8vh 16px 16px}}
@media (prefers-reduced-motion:reduce){.sw-overlay{animation:none}.sw-note,.sw-swatch,.sw-button,.sw-icon-button,.sw-note-check,.sw-search,.sw-composer,.sw-tab,.sw-empty-action,.sw-toast-action{transition:none}}
/* Dark palette: a sticky note is still coloured paper, not a grey tile. Each
   hue has a frozen dark-paper value derived in OKLCH; yellow is gold and
   orange is rust so they never collapse into the same brown. Borders are a
   translucent hairline of the light paper; hover and pin lift the same paper. */
body[data-ds-dark-theme] .sw-note{--sw-paper:var(--sw-dark,color-mix(in oklab,var(--sw-color) 30%,var(--dsw-alias-bg-layer-1)));background:var(--sw-paper);border-color:color-mix(in srgb,var(--sw-color) 34%,transparent)}
body[data-ds-dark-theme] .sw-note:hover{background:color-mix(in oklab,white 6%,var(--sw-paper));border-color:color-mix(in srgb,var(--sw-color) 50%,transparent)}
body[data-ds-dark-theme] .sw-note.is-pinned{background:color-mix(in oklab,white 9%,var(--sw-paper));border-color:color-mix(in srgb,var(--sw-color) 60%,transparent)}
body[data-ds-dark-theme] .sw-note.is-done{background:color-mix(in oklab,var(--sw-paper) 58%,var(--dsw-alias-bg-layer-1));border-color:var(--dsw-alias-border-l2)}
body[data-ds-dark-theme] .sw-note-time,body[data-ds-dark-theme] .sw-note-check{color:var(--dsw-alias-label-secondary)}
body[data-ds-dark-theme] .sw-note-actions{background:var(--dsw-alias-bg-layer-2)}
body[data-ds-dark-theme] .sw-composer-input::placeholder,body[data-ds-dark-theme] .sw-search input::placeholder{color:var(--dsw-alias-label-tertiary)}
body[data-ds-dark-theme] .sw-page .sw-composer{background:color-mix(in oklab,var(--sw-color) 10%,var(--dsw-alias-bg-layer-2))}
body[data-ds-dark-theme] .sw-overlay-panel{background:color-mix(in oklab,var(--sw-color) 8%,var(--dsw-alias-bg-layer-2));border-color:color-mix(in srgb,var(--sw-color) 22%,var(--dsw-alias-border-l3))}
body[data-ds-dark-theme] .sw-kbd{background:var(--dsw-alias-bg-layer-2)}
body[data-ds-dark-theme] .sw-tab{color:var(--dsw-alias-label-secondary)}
body[data-ds-dark-theme] .sw-hint{color:var(--dsw-alias-label-tertiary)}
`

    // ── plugin ─────────────────────────────────────────────────────────────

    /** Services this browser plugin needs before it activates. */
    const inject = ['slots', 'locale']

    /**
     * Contribute the sidebar entry, its wall page, the shared stylesheet, the
     * one dialog editor, and the capture command.
     * @param ctx - the browser plugin context.
     */
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, STRINGS), 'sticky-wall: dictionaries')
      const t = ctx.locale.bind(NS)
      const store = createStore()
      const editor = createSignal(null)
      /** The page composer's draft survives switching panels within the session. */
      const composerDraft = createSignal('')
      /** Actual keycaps of the capture command, once the shortcut service has them. */
      const hotkey = createSignal(null)
      /** The frame-level status line; see `ToastHost`. */
      const toast = createSignal(null)
      /** Notes deleted inside the current undo window, kept outside the page. */
      const pendingDeletes = []
      let toastTimer = 0

      function dismissToast() {
        window.clearTimeout(toastTimer)
        toast.set(null)
      }

      function restorePendingDeletes() {
        for (const note of pendingDeletes.splice(0, pendingDeletes.length)) store.restoreNote(note)
      }

      function showToast(message, action, kind) {
        const current = toast.get()
        // A pending delete undo must not be replaced by a friendly "copied";
        // another delete extends the same undo instead.
        if (current !== null && current.kind === 'delete' && kind !== 'delete') return
        window.clearTimeout(toastTimer)
        toast.set({ message, action, kind })
        toastTimer = window.setTimeout(() => {
          const value = toast.get()
          if (value !== null && value.kind === 'delete') pendingDeletes.length = 0
          toast.set(null)
        }, TOAST_MS)
      }

      const toastApi = {
        dismiss: dismissToast,
        info(message) {
          showToast(message, null, 'info')
        },
        undoable(message, run) {
          showToast(message, { label: t('undo'), run }, 'info')
        },
        deleted(note) {
          pendingDeletes.push(note)
          showToast(t('notesDeleted', { n: pendingDeletes.length }), { label: t('undo'), run: restorePendingDeletes }, 'delete')
        },
      }

      ctx.effect(() => () => {
        window.clearTimeout(toastTimer)
        pendingDeletes.length = 0
      }, 'sticky-wall: toast timer')

      ctx.effect(() => {
        const style = document.createElement('style')
        style.dataset.dshPlugin = PANEL_ID
        style.textContent = STYLES
        document.head.appendChild(style)
        return () => style.remove()
      }, 'sticky-wall: styles')

      // Another window of the same page may add, edit, finish, or remove notes.
      ctx.effect(() => {
        const sync = (event) => {
          if (event.key === NOTES_KEY || event.key === PREFS_KEY) store.reload()
        }
        window.addEventListener('storage', sync)
        return () => window.removeEventListener('storage', sync)
      }, 'sticky-wall: storage sync')

      ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
        name: 'sidebar.panellist',
        id: PANEL_ID,
        order: 20,
        locale: NS,
        label: () => t('panel'),
      }, StickyWallIcon))

      const Page = (props) => h(WallPage, { ...props, t, store, editor, hotkey, composerDraft, toastApi })
      ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID, locale: NS }, Page))

      const Overlay = (props) => h(EditorOverlay, { ...props, t, store, editor, hotkey })
      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: PANEL_ID + '.editor',
        order: 30,
        locale: NS,
      }, Overlay))

      const Toast = (props) => h(ToastHost, { ...props, toast, toastApi })
      ctx.slots.inject('shell.overlay', () => ctx.slots.register({
        name: 'shell.overlay',
        id: PANEL_ID + '.toast',
        order: 31,
        locale: NS,
      }, Toast))

      // Optional: a profile without the shortcut service keeps every surface,
      // it just cannot open capture from the keyboard.
      ctx.inject(['shortcuts'], (scope) => {
        scope.effect(() => {
          let dispose
          try {
            dispose = scope.shortcuts.register({
              id: CAPTURE_ID,
              label: () => t('capture'),
              aliases: ['sticky note', 'new note', '便签', '笔记'],
              defaults: {
                'desktop:macos': { code: 'KeyK', modifiers: ['primary', 'shift'] },
                'desktop:windows': { code: 'KeyK', modifiers: ['primary', 'shift'] },
                'desktop:linux': { code: 'KeyK', modifiers: ['primary', 'shift'] },
                'web:macos': { code: 'KeyK', modifiers: ['primary', 'shift'] },
                'web:windows': { code: 'KeyK', modifiers: ['primary', 'shift'] },
              },
              regions: ['page', 'editable'],
              modals: [],
              resolve: () => ({
                status: 'handled',
                run: () => {
                  // Never replace an edit in progress with an empty capture.
                  if (editor.get() === null) editor.openCreate()
                },
              }),
            })
          } catch (error) {
            // A conflicting combination is the app's to keep; the wall still works.
            console.warn('[sticky-wall] capture shortcut unavailable:', error)
            return undefined
          }
          const entry = scope.shortcuts.catalog.getSnapshot().find((item) => item.id === CAPTURE_ID)
          hotkey.set(entry !== undefined && Array.isArray(entry.keys) && entry.keys.length > 0
            ? entry.keys.slice()
            : null)
          return dispose
        }, 'sticky-wall: capture shortcut')
      })
    }

    return { inject, apply }
  },
})
