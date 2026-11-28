/**
 * Host half of the Side Chat bundle.
 *
 * The side chat is not an agent: a detour question is answered by one plain
 * model call, so it stays fast and cheap. This half owns that call — the browser
 * half only renders it.
 *
 * One loopback route:
 *
 *     POST /dsh-side-chat/ask     (text/event-stream)
 *
 * It takes the question, the passage the reader highlighted, the answer they
 * were reading, and the earlier turns of this side panel, turns them into one
 * user message, and streams the model's reply back as `text-delta` events. No
 * tools, no session, no tools loop: nothing enters the conversation these
 * questions belong to.
 *
 * @module @local/dsh-side-chat
 */

/** Route the browser half posts questions to. */
const ROUTE = '/dsh-side-chat/ask'

/** Bounded request fields: a side question is small by construction. */
const LIMITS = {
  question: 4000,
  quoted: 8000,
  context: 20000,
  historyTurns: 8,
  historyItem: 4000,
  body: 128 * 1024,
}

/** Bindings this half needs: the loopback route, the model service, the current model. */
export const inject = ['webServer', 'llm', 'agentDefaultModel']

/**
 * Cut text to a bound without splitting a surrogate pair.
 * @param value - candidate text.
 * @param max - maximum length.
 * @returns the bounded text.
 */
function clip(value, max) {
  if (typeof value !== 'string') return ''
  if (value.length <= max) return value
  const cut = value.slice(0, max)
  return /\p{Surrogate}$/u.test(cut) ? cut.slice(0, -1) : cut
}

/**
 * Whether a caller is a local page: a loopback peer, a loopback `Host` header,
 * and, when present, a loopback `Origin`. A rebinding page also reaches
 * 127.0.0.1, so the peer alone is not enough.
 * @param req - HTTP request.
 * @returns whether the request may use this route.
 */
function isLoopback(req) {
  const address = req.socket?.remoteAddress
  if (typeof address !== 'string') return false
  const peer = (address.startsWith('::ffff:') ? address.slice(7) : address).split('%')[0]
  if (!(peer === '::1' || peer.startsWith('127.'))) return false
  const host = req.headers.host
  if (typeof host !== 'string' || !isLoopbackHost(host)) return false
  const origin = req.headers.origin
  if (origin === undefined) return true
  try {
    return isLoopbackHost(new URL(origin).host)
  } catch (_invalidOrigin) {
    return false
  }
}

/**
 * Whether a `host[:port]` names this machine.
 * @param value - host header value.
 * @returns whether it is loopback.
 */
function isLoopbackHost(value) {
  if (typeof value !== 'string' || value === '') return false
  const host = value.startsWith('[') ? value.slice(1, value.indexOf(']')) : value.split(':')[0]
  return host === 'localhost' || host === '::1' || host === '0.0.0.0' || /^127\./.test(host)
}

/**
 * Read a bounded JSON request body.
 * @param req - HTTP request.
 * @returns the parsed body.
 */
function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > LIMITS.body) {
        reject(new Error('request body is too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('error', reject)
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8')
      if (text.trim() === '') {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(text))
      } catch (_invalidJson) {
        reject(new Error('request body is not JSON'))
      }
    })
  })
}

/**
 * Which answering mode a request asks for.
 *
 * `minimal` is the default and the reason this plugin exists: the reader wants
 * one doubt cleared in a few seconds, not a second essay.
 * @param body - request body from the browser half.
 * @returns the mode.
 */
export function modeOf(body) {
  return body?.mode === 'explain' ? 'explain' : 'minimal'
}

/**
 * Compose the single user message the model answers from. Everything the model
 * may see about the main conversation is here, bounded and quoted, so the reply
 * can stay about one passage.
 * @param body - request body from the browser half.
 * @returns the message text.
 */
export function composePrompt(body) {
  const english = body.locale === 'en'
  const question = clip(body.question, LIMITS.question).trim()
  const quoted = clip(body.quoted, LIMITS.quoted).trim()
  const context = clip(body.context, LIMITS.context).trim()
  const history = Array.isArray(body.history) ? body.history.slice(-LIMITS.historyTurns) : []
  const minimal = modeOf(body) === 'minimal'

  const rules = english
    ? minimal
      ? [
        'You are the assistant beside a conversation the reader is in the middle of reading.',
        'Answer only the specific thing being asked about, in as few words as it takes: the conclusion first, then at most one sentence of why.',
        'Hard limit: 60 words. Go over it only for a code snippet or a list the answer genuinely needs. No preamble, no headings, no summary.',
        'Do not restate the passage, do not summarise the main conversation, do not offer next steps, do not use tools.',
        'If the passage does not contain enough to answer, say in one line what is missing instead of guessing.',
      ]
      : [
        'You are the assistant beside a conversation the reader is in the middle of reading.',
        'Answer only the specific thing being asked about: the conclusion first, then the reasoning needed to trust it.',
        'Stay short: at most 120 words unless the question genuinely needs a list or a code snippet.',
        'Do not restate the passage, do not summarise the main conversation, do not offer next steps, do not use tools.',
        'If the passage does not contain enough to answer, say exactly what is missing instead of guessing.',
      ]
    : minimal
      ? [
        '你是在主对话旁边回答读者疑问的助手，读者正在读中间那段回答。',
        '只回答被问到的这一处，用最少的字：先给结论，再用最多一句说明为什么。',
        '硬上限 60 字。只有代码片段或确实需要列表时才可超出。不要寒暄、不要小标题、不要总结。',
        '不要复述原文，不要总结主对话，不要给后续建议，不要使用任何工具。',
        '如果给出的片段不足以回答，就用一句话说缺什么，不要编。',
      ]
      : [
        '你是在主对话旁边回答读者疑问的助手，读者正在读中间那段回答。',
        '只回答被问到的这一处：先给结论，再给支撑结论所必需的解释。',
        '要短：除非问题确实需要列表或代码，否则不超过 200 字。',
        '不要复述原文，不要总结主对话，不要给后续建议，不要使用任何工具。',
        '如果给出的片段不足以回答，就直接说不确定、还缺什么，不要编。',
      ]

  const parts = [rules.join('\n')]

  if (context !== '') {
    parts.push(english ? 'The answer the reader is reading:\n"""\n' + context + '\n"""' : '读者正在读的那段回答：\n"""\n' + context + '\n"""')
  }
  if (quoted !== '') {
    parts.push(english ? 'The passage the reader marked:\n"""\n' + quoted + '\n"""' : '读者特意标出的片段：\n"""\n' + quoted + '\n"""')
  }
  if (history.length > 0) {
    const lines = history.map((turn) => {
      const ask = clip(turn?.q, LIMITS.historyItem).trim()
      const answer = clip(turn?.a, LIMITS.historyItem).trim()
      return 'Q: ' + ask + (answer === '' ? '' : '\nA: ' + answer)
    })
    parts.push((english ? 'Earlier in this side panel:' : '这条侧栏里此前问过：') + '\n' + lines.join('\n\n'))
  }
  parts.push((english ? 'The question now:' : '现在的问题：') + '\n' + question)
  return parts.join('\n\n')
}

/**
 * Register the ask route.
 * @param ctx - Host context carrying the web server, the model service, and the current model.
 */
export function apply(ctx) {
  /**
   * Answer one question as one model call, streamed as SSE.
   * @param req - HTTP request.
   * @param res - HTTP response.
   */
  const handler = async (req, res) => {
    if (req.method !== 'POST') {
      res.statusCode = 405
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ error: 'POST required' }))
      return
    }
    if (!isLoopback(req)) {
      res.statusCode = 403
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ error: 'loopback callers only' }))
      return
    }

    let body
    try {
      body = await readJsonBody(req)
    } catch (error) {
      res.statusCode = 400
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ error: String(error?.message ?? error) }))
      return
    }

    const question = typeof body?.question === 'string' ? body.question.trim() : ''
    if (question === '') {
      res.statusCode = 400
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.end(JSON.stringify({ error: 'question is required' }))
      return
    }

    res.statusCode = 200
    res.setHeader('content-type', 'text/event-stream; charset=utf-8')
    res.setHeader('cache-control', 'no-cache, no-transform')
    res.setHeader('connection', 'keep-alive')
    res.setHeader('x-accel-buffering', 'no')
    if (typeof res.flushHeaders === 'function') res.flushHeaders()

    const send = (payload) => { res.write('data: ' + JSON.stringify(payload) + '\n\n') }
    let closed = false
    req.on('close', () => { closed = true })

    const selection = ctx.agentDefaultModel.currentSelection()
    const controller = new AbortController()
    res.on('close', () => { controller.abort() })

    // The stream's terminal chunk carries a `FinishReason` object, not a bare
    // string: `{ kind: 'stop' }`, `{ kind: 'error', failure }`, and so on.
    let sawText = false
    let settled = false
    try {
      const stream = ctx.llm.stream({
        provider: selection.provider,
        model: selection.model,
        ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
        // Some routes need the owning session to answer at all — the side
        // question is asked from inside one, so it names it here.
        ...(typeof body.sessionId === 'string' && body.sessionId !== '' ? { sessionId: body.sessionId } : {}),
        messages: [{ role: 'user', content: [{ type: 'text', text: composePrompt(body) }] }],
        temperature: 0.3,
        maxTokens: modeOf(body) === 'minimal' ? 600 : 1200,
        signal: controller.signal,
      })

      for await (const chunk of stream) {
        if (closed) break
        if (chunk?.type === 'text-delta' && typeof chunk.text === 'string' && chunk.text !== '') {
          sawText = true
          send({ delta: chunk.text })
          continue
        }
        if (chunk?.type === 'finish') {
          const kind = chunk.reason === null || chunk.reason === undefined ? 'stop' : String(chunk.reason.kind ?? 'stop')
          settled = true
          if (kind === 'error' || kind === 'aborted') {
            send({ error: describeFailure(chunk.reason?.failure, kind) })
          } else if (sawText !== true) {
            send({ error: '模型没有返回内容（' + kind + '）' })
          } else {
            send({ done: true })
          }
        }
      }
      if (settled !== true) send({ done: true })
    } catch (error) {
      send({ error: String(error?.message ?? error) })
    } finally {
      res.end()
    }
  }

  ctx.effect(() => ctx.webServer.register({ kind: 'exact', path: ROUTE, handler }), 'side-chat: ask route')
}

/**
 * Turn a terminal failure into one readable line.
 * @param failure - failure carried by the finish chunk.
 * @param reason - finish reason.
 * @returns the message shown in the panel.
 */
function describeFailure(failure, reason) {
  const code = failure?.code
  if (code === 'MISSING_CREDENTIAL' || code === 'INVALID_CREDENTIAL') return '还没有配置模型凭据（' + String(code) + '）'
  if (code === 'AUTH') return '模型凭据被拒绝（AUTH），检查 API Key'
  if (code === 'NO_ADAPTER') return '当前没有可用的模型适配器'
  if (code === 'RATE_LIMIT') return '模型限流，稍后再试'
  if (typeof failure?.message === 'string' && failure.message !== '') return failure.message
  return '模型调用失败（' + String(reason ?? 'unknown') + '）'
}
