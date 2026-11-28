/**
 * Completion Notify — the delivery channel.
 *
 * Measured on this machine: spawning one hidden `powershell.exe` per toast costs
 * ~613 ms of wall clock and a 70 MB process, of which ~220 ms was an `Add-Type`
 * compile that turned out to be unnecessary (the desktop shell's Start-menu
 * shortcut already registers the AppUserModelID this build toasts through).
 *
 * So Windows keeps **one** helper process warm instead: it loads the WinRT toast
 * types once and then services newline-delimited JSON requests in ~10 ms. The
 * helper is spawned on the first notification that actually needs delivering and
 * exits after three idle minutes, so a plugin that is never used costs nothing.
 * It also exits on stdin EOF, which means a crashed host cannot leave it behind.
 *
 * The same interface covers macOS (`osascript`) and Linux (`notify-send`) with a
 * one-shot spawn, because process startup there is already single-digit
 * milliseconds.
 *
 * @module @local/dsh-completion-notify/deliver
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** The registered identity this build's Start-menu shortcut owns. */
const WINDOWS_APP_ID = 'electron.app.DeepSeek Harness'

/** A cold helper needs ~600 ms to load WinRT; anything past this is broken. */
const READY_TIMEOUT_MS = 4_000

/** One toast takes ~10 ms warm; 78 ms was the worst observed first request. */
const SHOW_TIMEOUT_MS = 2_000

/** Release the helper's ~65 MB private working set when nothing is happening. */
const IDLE_MS = 180_000

/** A burst must not pile up in memory while one toast is in flight. */
const MAX_QUEUE = 24

/**
 * The helper script. It loads the WinRT toast types once, reports its readiness
 * (and whether the user disabled this app's notifications), then serves one
 * request per line. Payload strings arrive base64-encoded so no console code
 * page can corrupt a Chinese title.
 */
const WINDOWS_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
try {
  [Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
  [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
} catch { }
function Emit($fields) {
  [Console]::Out.WriteLine(($fields | ConvertTo-Json -Compress -Depth 3))
  [Console]::Out.Flush()
}
function Decode([string]$text) {
  if ([string]::IsNullOrEmpty($text)) { return '' }
  return [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($text))
}
function Escape([string]$text) {
  return $text.Replace('&', '&amp;').Replace('<', '&lt;').Replace('>', '&gt;').Replace('"', '&quot;')
}
$appId = '__APP_ID__'
try {
  [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime] | Out-Null
  [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom, ContentType=WindowsRuntime] | Out-Null
  $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId)
  $setting = [int]$notifier.Setting
} catch {
  Emit @{ t = 'ready'; ok = 0; error = [string]$_.Exception.Message }
  exit 1
}
Emit @{ t = 'ready'; ok = 1; setting = $setting }
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $id = ''
  try {
    $request = $line | ConvertFrom-Json
    $id = [string]$request.id
    $watch = [System.Diagnostics.Stopwatch]::StartNew()
    $title = Escape (Decode ([string]$request.title))
    $body = Escape (Decode ([string]$request.body))
    $audio = ''
    if ([int]$request.silent -eq 1) { $audio = '<audio silent="true"/>' }
    $xml = '<toast><visual><binding template="ToastGeneric"><text>' + $title + '</text><text>' + $body + '</text></binding></visual>' + $audio + '</toast>'
    $document = New-Object Windows.Data.Xml.Dom.XmlDocument
    $document.LoadXml($xml)
    $toast = New-Object Windows.UI.Notifications.ToastNotification $document
    $tag = [string]$request.tag
    $group = [string]$request.group
    if (-not [string]::IsNullOrEmpty($tag)) { $toast.Tag = $tag }
    if (-not [string]::IsNullOrEmpty($group)) { $toast.Group = $group }
    $notifier.Show($toast)
    $watch.Stop()
    Emit @{ t = 'done'; id = $id; ok = 1; ms = [int]$watch.ElapsedMilliseconds; setting = [int]$notifier.Setting }
  } catch {
    Emit @{ t = 'done'; id = $id; ok = 0; error = [string]$_.Exception.Message }
  }
}
`

/** UTF-16LE base64, the only encoding `-EncodedCommand` accepts. */
function encodeCommand(text) {
  return Buffer.from(text, 'utf16le').toString('base64')
}

/** The exact process the Windows channel runs; exported for the smoke test. */
export function windowsHelperCommand() {
  return {
    command: powershellPath(),
    args: [
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-EncodedCommand',
      encodeCommand(WINDOWS_SCRIPT.replace('__APP_ID__', WINDOWS_APP_ID)),
    ],
  }
}

/** The Windows PowerShell 5.1 that ships with the OS, else whatever PATH has. */
function powershellPath() {
  const root = process.env.SystemRoot ?? 'C:\\Windows'
  const bundled = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return existsSync(bundled) ? bundled : 'powershell.exe'
}

/** `display notification` needs double-quoted AppleScript literals. */
function appleScriptString(text) {
  return `"${String(text).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/** One process, awaited to completion; resolves `{ ok, ms }` and never throws. */
function runOnce(command, args, timeoutMs, platform) {
  return new Promise((resolve) => {
    const started = Date.now()
    let settled = false
    const finish = (ok) => {
      if (settled) return
      settled = true
      resolve({ ok, ms: Date.now() - started })
    }
    try {
      const child = spawn(command, args, { stdio: 'ignore', windowsHide: true, detached: platform !== 'win32' })
      const timer = setTimeout(() => {
        try {
          child.kill()
        } catch {
          /* already gone */
        }
        finish(false)
      }, timeoutMs)
      child.on('error', () => {
        clearTimeout(timer)
        finish(false)
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        finish(code === 0)
      })
    } catch {
      finish(false)
    }
  })
}

/**
 * The Windows helper: one child process, one request in flight, bounded queue.
 *
 * Every public method resolves; nothing here may reject into the event handler
 * that triggered it. A wedged helper is killed and respawned on the next call.
 */
class WindowsChannel {
  #logger
  #idleMs
  #child = null
  #ready = null
  #buffer = ''
  #pending = new Map()
  #sequence = 0
  #idleTimer = null
  #queue = []
  #sending = false
  #disposed = false
  #osSetting = 'unknown'
  #lastError = undefined
  #lastMs = undefined

  constructor(logger, idleMs) {
    this.#logger = logger
    this.#idleMs = idleMs
  }

  /** `{ mode, os, lastMs, lastError }` for the settings row. */
  status() {
    const mode = this.#child === null ? (this.#lastError === undefined ? 'idle' : 'unavailable') : 'warm'
    return { mode, os: this.#osSetting, lastMs: this.#lastMs, lastError: this.#lastError }
  }

  /** Deliver one toast; resolves `{ ok, ms, reason? }`. */
  show(item) {
    if (this.#disposed) return Promise.resolve({ ok: false, ms: 0, reason: 'disposed' })
    if (this.#queue.length >= MAX_QUEUE) return Promise.resolve({ ok: false, ms: 0, reason: 'busy' })
    return new Promise((resolve) => {
      this.#queue.push({ item, resolve })
      void this.#drain()
    })
  }

  async #drain() {
    if (this.#sending) return
    this.#sending = true
    try {
      while (this.#queue.length > 0 && !this.#disposed) {
        const entry = this.#queue.shift()
        let result
        try {
          result = await this.#send(entry.item)
        } catch (error) {
          result = { ok: false, ms: 0, reason: 'error', error: String(error) }
        }
        entry.resolve(result)
      }
    } finally {
      this.#sending = false
    }
  }

  async #send(item) {
    const started = Date.now()
    const ready = await this.#ensure()
    if (ready.ok !== true) return { ok: false, ms: Date.now() - started, reason: ready.reason }
    const id = String((this.#sequence += 1))
    const payload = JSON.stringify({
      id,
      title: Buffer.from(item.title ?? '', 'utf8').toString('base64'),
      body: Buffer.from(item.body ?? '', 'utf8').toString('base64'),
      tag: item.tag ?? '',
      group: item.group ?? '',
      silent: item.silent === true ? 1 : 0,
    })
    const child = this.#child
    if (child === null) return { ok: false, ms: Date.now() - started, reason: 'not-running' }
    const reply = new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id)
        resolve({ ok: false, reason: 'timeout' })
      }, SHOW_TIMEOUT_MS)
      this.#pending.set(id, (value) => {
        clearTimeout(timer)
        this.#pending.delete(id)
        resolve(value)
      })
    })
    try {
      child.stdin.write(`${payload}\n`)
    } catch {
      this.#pending.delete(id)
      this.#discard()
      return { ok: false, ms: Date.now() - started, reason: 'write-failed' }
    }
    const result = await reply
    const elapsed = Date.now() - started
    if (result.ok === true) {
      this.#lastError = undefined
    } else {
      this.#lastError = result.reason ?? result.error ?? 'unknown'
      if (result.reason === 'timeout') this.#discard()
    }
    this.#lastMs = elapsed
    this.#armIdle()
    return { ...result, ms: elapsed }
  }

  /** Ensure a warm helper is running and has reported readiness. */
  #ensure() {
    if (this.#child !== null && this.#ready !== null) return this.#ready
    if (this.#ready !== null) return this.#ready
    this.#ready = new Promise((resolve) => {
      let settled = false
      const finish = (value) => {
        if (settled) return
        settled = true
        resolve(value)
      }
      let child
      try {
        const command = windowsHelperCommand()
        child = spawn(command.command, command.args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
      } catch (error) {
        this.#lastError = String(error)
        finish({ ok: false, reason: 'spawn-failed' })
        return
      }
      this.#child = child
      this.#buffer = ''
      const timer = setTimeout(() => {
        this.#lastError = 'helper did not become ready'
        this.#discard()
        finish({ ok: false, reason: 'ready-timeout' })
      }, READY_TIMEOUT_MS)
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk) => this.#ingest(chunk))
      child.on('error', (error) => {
        clearTimeout(timer)
        this.#lastError = String(error)
        this.#discard()
        finish({ ok: false, reason: 'spawn-failed' })
      })
      child.on('close', () => {
        clearTimeout(timer)
        // A helper that dies while idle is not an error: it is the idle exit.
        if (this.#child === child) {
          this.#child = null
          this.#ready = null
          this.#rejectPending('helper-exited')
        }
        finish({ ok: false, reason: 'helper-exited' })
      })
      const onReady = (ok, setting) => {
        clearTimeout(timer)
        if (ok !== true) {
          this.#lastError = 'toast API unavailable'
          this.#discard()
          finish({ ok: false, reason: 'toast-unavailable' })
          return
        }
        if (setting === 1) this.#osSetting = 'disabled'
        else if (setting === 0) this.#osSetting = 'enabled'
        finish({ ok: true })
      }
      this.#onReady = onReady
      this.#armIdle()
    })
    return this.#ready
  }

  #onReady = null

  /** Split stdout into JSON lines without trusting chunk boundaries. */
  #ingest(chunk) {
    this.#buffer += chunk
    let index = this.#buffer.indexOf('\n')
    while (index !== -1) {
      const line = this.#buffer.slice(0, index).replace(/\r$/, '')
      this.#buffer = this.#buffer.slice(index + 1)
      if (line !== '') this.#handle(line)
      index = this.#buffer.indexOf('\n')
    }
    if (this.#buffer.length > 64 * 1024) this.#buffer = ''
  }

  #handle(line) {
    let message
    try {
      message = JSON.parse(line)
    } catch {
      return
    }
    if (message.t === 'ready') {
      this.#onReady?.(message.ok === 1, message.setting)
      return
    }
    if (message.t === 'done') {
      if (typeof message.setting === 'number') {
        this.#osSetting = message.setting === 1 ? 'disabled' : 'enabled'
      }
      const settle = this.#pending.get(String(message.id))
      if (settle !== undefined) {
        settle(message.ok === 1 ? { ok: true } : { ok: false, reason: 'show-failed', error: message.error })
      }
    }
  }

  /** Kill the helper and forget its readiness; the next call respawns. */
  #discard() {
    const child = this.#child
    this.#child = null
    this.#ready = null
    this.#rejectPending('discarded')
    this.#disarmIdle()
    if (child !== null) {
      try {
        child.stdin.end()
        child.kill()
      } catch {
        /* already gone */
      }
    }
  }

  #rejectPending(reason) {
    for (const [id, settle] of this.#pending) {
      this.#pending.delete(id)
      settle({ ok: false, reason })
    }
  }

  #armIdle() {
    this.#disarmIdle()
    this.#idleTimer = setTimeout(() => {
      this.#idleTimer = null
      // Idle exit: closing stdin lets the helper's read loop end on its own.
      const child = this.#child
      this.#child = null
      this.#ready = null
      if (child !== null) {
        try {
          child.stdin.end()
        } catch {
          /* already gone */
        }
      }
    }, this.#idleMs)
    this.#idleTimer.unref?.()
  }

  #disarmIdle() {
    if (this.#idleTimer !== null) {
      clearTimeout(this.#idleTimer)
      this.#idleTimer = null
    }
  }

  dispose() {
    this.#disposed = true
    this.#queue = []
    this.#discard()
  }
}

/** macOS / Linux channel: one short-lived process per toast. */
class SpawnChannel {
  #platform
  #osSetting = 'unknown'
  #lastError = undefined
  #lastMs = undefined

  constructor(platform) {
    this.#platform = platform
  }

  status() {
    const mode = this.#lastError === undefined ? this.#platform : 'unavailable'
    return { mode, os: this.#osSetting, lastMs: this.#lastMs, lastError: this.#lastError }
  }

  async show(item) {
    const title = String(item.title ?? '')
    const body = String(item.body ?? '')
    let result
    if (this.#platform === 'darwin') {
      const script = `display notification ${appleScriptString(body)} with title ${appleScriptString(title)} sound name "Glass"`
      result = await runOnce('osascript', ['-e', script], SHOW_TIMEOUT_MS, this.#platform)
    } else if (this.#platform === 'linux') {
      result = await runOnce('notify-send', [title, body], SHOW_TIMEOUT_MS, this.#platform)
    } else {
      return { ok: false, ms: 0, reason: 'unsupported-platform' }
    }
    this.#lastMs = result.ms
    if (!result.ok) this.#lastError = 'notifier-exited'
    return result
  }

  dispose() {}
}

/**
 * Build the channel for one host lifecycle.
 *
 * @param options - `{ logger, platform }`; `platform` exists so tests and the
 * unit tests can pin the branch without touching `process.platform`.
 * @returns `{ show, status, dispose }`.
 */
export function createChannel(options = {}) {
  const platform = options.platform ?? process.platform
  if (platform !== 'win32') return new SpawnChannel(platform)
  const idleMs = Number(options.idleMs)
  return new WindowsChannel(options.logger, Number.isFinite(idleMs) && idleMs > 0 ? idleMs : IDLE_MS)
}

/** Exposed for the documentation test that renders the helper's contract. */
export const CHANNEL_LIMITS = Object.freeze({
  WINDOWS_APP_ID,
  READY_TIMEOUT_MS,
  SHOW_TIMEOUT_MS,
  IDLE_MS,
  MAX_QUEUE,
})
