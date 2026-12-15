import { parseJson, truncate, estimateTokens } from './util.js'

export class WorkingStore {
  constructor(db) { this.db = db }

  get(sessionId) {
    const row = this.db.prepare('SELECT * FROM working_state WHERE session_id = ?').get(String(sessionId))
    if (!row) return null
    return {
      sessionId: row.session_id,
      goal: row.goal ?? '',
      plan: parseJson(row.plan_json, []),
      openLoops: parseJson(row.open_loops_json, []),
      decided: parseJson(row.decided_json, []),
      recentSummary: row.recent_summary ?? '',
      updatedAt: row.updated_at,
      expiresAt: row.expires_at,
    }
  }

  upsert(sessionId, patch = {}, options = {}) {
    const now = options.now ?? Date.now()
    const ttlMs = (options.ttlHours ?? 72) * 3600 * 1000
    const cur = this.get(sessionId)
    const next = {
      goal: patch.goal !== undefined ? String(patch.goal) : (cur?.goal ?? ''),
      plan: patch.plan !== undefined ? patch.plan : (cur?.plan ?? []),
      openLoops: patch.openLoops !== undefined ? patch.openLoops : (cur?.openLoops ?? []),
      decided: patch.decided !== undefined ? patch.decided : (cur?.decided ?? []),
      recentSummary: patch.recentSummary !== undefined ? String(patch.recentSummary) : (cur?.recentSummary ?? ''),
      expiresAt: now + ttlMs,
    }
    this.db.prepare('INSERT INTO working_state(session_id, goal, plan_json, open_loops_json, decided_json, recent_summary, updated_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET goal = excluded.goal, plan_json = excluded.plan_json, open_loops_json = excluded.open_loops_json, decided_json = excluded.decided_json, recent_summary = excluded.recent_summary, updated_at = excluded.updated_at, expires_at = excluded.expires_at').run(String(sessionId), next.goal, JSON.stringify(next.plan ?? []), JSON.stringify(next.openLoops ?? []), JSON.stringify(next.decided ?? []), next.recentSummary, now, next.expiresAt)
    return this.get(sessionId)
  }

  touch(sessionId, ttlHours = 72, now = Date.now()) {
    this.db.prepare('UPDATE working_state SET updated_at = ?, expires_at = ? WHERE session_id = ?').run(now, now + ttlHours * 3600 * 1000, String(sessionId))
  }

  clear(sessionId) {
    this.db.prepare('DELETE FROM working_state WHERE session_id = ?').run(String(sessionId))
  }

  clearExpired(now = Date.now()) {
    this.db.prepare('DELETE FROM working_state WHERE expires_at IS NOT NULL AND expires_at < ?').run(now)
  }

  format(row, maxTokens = 300) {
    if (!row) return ''
    const parts = []
    if (row.goal) parts.push(`goal: ${truncate(row.goal, 120)}`)
    if (Array.isArray(row.openLoops) && row.openLoops.length) parts.push(`open: ${truncate(row.openLoops.join('; '), 120)}`)
    if (Array.isArray(row.decided) && row.decided.length) parts.push(`decided: ${truncate(row.decided.join('; '), 120)}`)
    let text = parts.join(' | ')
    if (estimateTokens(text) > maxTokens) text = truncate(text, Math.max(0, maxTokens - 1))
    return text
  }
}
