export const PANEL_PATH = '/selective-memory'

export function isLoopbackRequest(req) {
  const addr = req?.socket?.remoteAddress ?? ''
  if (!addr) return false
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1'
}

export function sendJson(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(text) })
  res.end(text)
}

export function readJsonBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => { size += chunk.length; if (size > limit) { reject(new Error('body too large')); req.destroy(); return } chunks.push(chunk) })
    req.on('end', () => { if (size === 0) return resolve({}); try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) } catch (error) { reject(new Error('bad json')) } })
    req.on('error', reject)
  })
}

export function renderPanelHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>DSH 选择性记忆</title>
<style>
  :root { color-scheme: light dark; --bg:#f6f7f9; --card:#fff; --fg:#1f2328; --muted:#667085; --line:#e4e7ec; --accent:#4b6bfb; --danger:#d92d20; --ok:#067647; }
  @media (prefers-color-scheme: dark) { :root { --bg:#0f1115; --card:#171a21; --fg:#e6e8ee; --muted:#98a2b3; --line:#252a34; --accent:#7c93ff; --danger:#f97066; --ok:#75e0a7; } }
  * { box-sizing: border-box; } body { margin:0; padding:24px; background:var(--bg); color:var(--fg); font: 14px/1.5 ui-sans-serif, system-ui, "Segoe UI", "Microsoft YaHei", sans-serif; }
  h1 { font-size: 20px; margin: 0 0 4px; } h2 { font-size: 15px; margin: 24px 0 8px; }
  .sub { color: var(--muted); font-size: 12px; margin-bottom: 16px; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 14px; overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; } th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); vertical-align: top; } th { color: var(--muted); font-weight: 600; white-space: nowrap; }
  .b { display:inline-block; padding:1px 7px; border-radius:999px; font-size:11px; border:1px solid var(--line); white-space:nowrap; } .b-active { color: var(--ok); border-color: var(--ok); } .b-candidate, .b-draft { color: #b54708; border-color:#f79009; } .b-disputed { color: var(--danger); border-color: var(--danger); }
  button { font: inherit; font-size: 12px; padding: 2px 8px; margin: 1px 3px 1px 0; border: 1px solid var(--line); border-radius: 6px; background: transparent; color: var(--fg); cursor: pointer; } button:hover { border-color: var(--accent); color: var(--accent); } button.danger:hover { border-color: var(--danger); color: var(--danger); }
  .body { max-width: 420px; white-space: pre-wrap; word-break: break-word; } .muted { color: var(--muted); } .empty { color: var(--muted); padding: 8px 0; }
  code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; }
</style>
</head>
<body>
<h1>DSH 选择性记忆 <span class="muted" style="font-size:12px;font-weight:400">/ selective-memory</span></h1>
<div class="sub">默认不记、默认不带：这里是全局管理与审核页。会话级开关用输入框里的 <code>/memory</code> 命令。</div>
<div id="app" class="card">加载中…</div>
<script>
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]));
let DATA = null;
async function refresh(){ try { const r = await fetch("/selective-memory/api/state"); DATA = await r.json(); render(); } catch(e) { document.getElementById("app").textContent = "加载失败: " + e.message; } }
async function act(action, id, extra){ try { await fetch("/selective-memory/api/action", { method:"POST", headers:{ "content-type":"application/json" }, body: JSON.stringify(Object.assign({ action, id }, extra||{})) }); await refresh(); } catch(e) { alert(e.message); } }
function memRow(m){
  const acts = [];
  if (m.status === "candidate" || m.status === "draft") acts.push("<button data-a=\"approve\" data-id=\""+esc(m.id)+"\">批准</button><button class=\"danger\" data-a=\"reject\" data-id=\""+esc(m.id)+"\">拒绝</button>");
  if (m.kind === "reflective" && m.status === "active") acts.push("<button class=\"danger\" data-a=\"challenge\" data-id=\""+esc(m.id)+"\">标记争议</button>");
  acts.push("<button data-a=\""+(m.injectPolicy === "pinned" ? "unpin" : "pin")+"\" data-id=\""+esc(m.id)+"\">"+(m.injectPolicy === "pinned" ? "取消置顶" : "置顶")+"</button>");
  acts.push("<button class=\"danger\" data-a=\"forget\" data-id=\""+esc(m.id)+"\">删除</button>");
  return "<tr><td><span class=\"b b-"+esc(m.status)+"\">"+esc(m.status)+"</span></td><td>"+esc(m.kind)+"</td><td>"+esc(m.spaceId)+"</td><td><b>"+esc(m.title)+"</b><div class=\"body\">"+esc(m.body)+"</div></td><td>"+Number(m.confidence).toFixed(2)+"</td><td class=\"muted\">"+esc(m.updatedAt ? new Date(m.updatedAt).toISOString().slice(0,10) : "")+"</td><td>"+acts.join(" ")+"</td></tr>";
}
function table(rows, empty){ if (!rows || !rows.length) return "<div class=\"empty\">"+esc(empty)+"</div>"; return "<table><thead><tr><th>状态</th><th>类型</th><th>空间</th><th>内容</th><th>置信</th><th>更新</th><th>操作</th></tr></thead><tbody>"+rows.map(memRow).join("")+"</tbody></table>"; }
function render(){
  if (!DATA) return;
  const m = DATA.memories || [];
  const cand = DATA.candidates || [];
  const active = m.filter(x => x.status === "active");
  const refl = m.filter(x => x.kind === "reflective");
  const spaces = (DATA.spaces || []).map(s => "<tr><td><code>"+esc(s.id)+"</code></td><td>"+esc(s.kind)+"</td><td>"+esc(s.description)+"</td></tr>").join("");
  const pol = (DATA.policies || []).map(p => "<tr><td><code>"+esc(p.sessionId.slice(0,12))+"</code></td><td>"+esc(p.readMode)+"</td><td>"+esc(p.writeMode)+"</td><td>"+esc((p.readSpaces||[]).join(", "))+"</td><td>"+esc(p.writeSpace || "-")+"</td></tr>").join("");
  const logs = (DATA.injections || []).map(i => "<tr><td>"+esc(i.sessionId.slice(0,12))+"</td><td>"+esc(new Date(i.createdAt).toISOString().replace("T"," ").slice(0,19))+"</td><td>"+esc((i.memoryIds||[]).length)+"</td><td>"+esc(i.tokens)+"</td><td>"+esc(i.latencyMs == null ? "-" : i.latencyMs + "ms")+"</td></tr>").join("");
  document.getElementById("app").innerHTML =
    "<h2 style=\"margin-top:0\">候选箱 / 待批准（"+cand.length+"）</h2>" + table(cand, "没有待处理的候选或 draft 反思。") +
    "<h2>活跃记忆（"+active.length+" / 共 "+m.length+"）</h2>" + table(active, "还没有活跃记忆。用 /remember 或开启 write 模式试试。") +
    "<h2>反思（"+refl.length+"）</h2>" + table(refl, "还没有反思。巩固任务（/memory dream）会从多个 episode 的重复教训中起草。") +
    "<h2>记忆空间</h2><table><thead><tr><th>id</th><th>kind</th><th>说明</th></tr></thead><tbody>"+(spaces||"<tr><td colspan=3 class=muted>无</td></tr>")+"</tbody></table>" +
    "<h2>最近会话策略</h2><table><thead><tr><th>session</th><th>read</th><th>write</th><th>read spaces</th><th>write space</th></tr></thead><tbody>"+(pol||"<tr><td colspan=5 class=muted>无</td></tr>")+"</tbody></table>" +
    "<h2>最近注入日志</h2><table><thead><tr><th>session</th><th>时间</th><th>条数</th><th>tokens</th><th>耗时</th></tr></thead><tbody>"+(logs||"<tr><td colspan=5 class=muted>无</td></tr>")+"</tbody></table>" +
    "<div class=\"sub\" style=\"margin-top:18px\">数据：<code>~/.dsh/dsh-selective-memory/memory.db</code>；刷新本页 = 重新读取。</div>";
  document.querySelectorAll("button[data-a]").forEach(b => b.addEventListener("click", () => { const a = b.getAttribute("data-a"); const id = b.getAttribute("data-id"); if ((a === "forget" || a === "reject") && !confirm("确定？")) return; act(a, id); }));
}
let timer = setInterval(refresh, 5000); refresh();
</script>
</body>
</html>`
}
