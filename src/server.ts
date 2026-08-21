import express from "express";
import { InMemoryQueueAdapter } from "./queue/InMemoryQueueAdapter.js";
import { CheckInStore } from "./checkin/CheckInStore.js";
import { PrinterService } from "./printer/PrinterService.js";

const app = express();
app.use(express.json());

// ─── service wiring ───────────────────────────────────────────────────────────
//
// Swap InMemoryQueueAdapter → NatsQueueAdapter("nats-host:4222") to connect
// to a real NATS broker. Nothing else in this file (or any other) changes.
//
const queue   = new InMemoryQueueAdapter();
const store   = new CheckInStore();
const printer = new PrinterService(queue, store);

// Pre-seed the three test attendees so they appear in the UI from the start
const TEST_ATTENDEES = ["attendee-A", "attendee-B", "attendee-C"];

// ─── routes ───────────────────────────────────────────────────────────────────

/**
 * Staff scans an attendee's QR code.
 * POST /scan/:attendeeId
 */
app.post("/scan/:attendeeId", async (req, res) => {
  const result = await printer.handleScan(req.params.attendeeId);
  res.json(result);
});

/**
 * Vendor webhook: called when a print job completes.
 * POST /webhook/print-complete
 * Body: { attendeeId, jobId, status: "succeeded" | "failed" }
 *
 * This is the HTTP-callback delivery shape. The NATS-subscription shape
 * is handled automatically inside InMemoryQueueAdapter / NatsQueueAdapter.
 */
app.post("/webhook/print-complete", (req, res) => {
  const { attendeeId, jobId, status } = req.body ?? {};

  if (!attendeeId || !jobId) {
    return res.status(400).json({ error: "attendeeId and jobId are required." });
  }

  if (status !== "succeeded") {
    return res.json({
      applied: false,
      reason: `Print job did not succeed (status=${status}). Check-in NOT confirmed.`,
    });
  }

  const result = printer.handleWebhookConfirmation(attendeeId, jobId);
  res.json(result);
});

/**
 * UI polls this for live status updates.
 * GET /status/:attendeeId
 */
app.get("/status/:attendeeId", (req, res) => {
  res.json(printer.getStatus(req.params.attendeeId));
});

/**
 * All attendees' statuses in one call (used by the dashboard).
 * GET /status
 */
app.get("/status", (_req, res) => {
  // Return map of attendeeId → status record
  const all = printer.getAllStatuses();
  const map: Record<string, ReturnType<typeof printer.getStatus>> = {};
  for (const r of all) map[r.attendeeId] = r;
  // Ensure test attendees are always present
  for (const id of TEST_ATTENDEES) {
    if (!map[id]) map[id] = printer.getStatus(id);
  }
  res.json(map);
});

/** Reset an attendee back to NOT_STARTED (demo only). */
app.post("/demo/reset/:attendeeId", (req, res) => {
  store.reset(req.params.attendeeId);
  res.json({ ok: true, attendeeId: req.params.attendeeId, status: "NOT_STARTED" });
});

/** Reset all attendees (demo only). */
app.post("/demo/reset-all", (_req, res) => {
  store.resetAll();
  res.json({ ok: true });
});

/**
 * Interactive kiosk dashboard.
 * GET /
 */
app.get("/", (_req, res) => {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.send(KIOSK_HTML);
});

// ─── boot ─────────────────────────────────────────────────────────────────────
const PORT = process.env.PORT ?? 3001;
app.listen(PORT, () => {
  console.log(`\n✓ Solstice Events kiosk service running`);
  console.log(`  Dashboard:   http://localhost:${PORT}`);
  console.log(`  Scan API:    POST http://localhost:${PORT}/scan/:attendeeId`);
  console.log(`  Webhook:     POST http://localhost:${PORT}/webhook/print-complete`);
  console.log(`  Status:      GET  http://localhost:${PORT}/status/:attendeeId\n`);
});

// ─── Kiosk Dashboard (inlined) ────────────────────────────────────────────────
const KIOSK_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Solstice Events — Badge Check-in Kiosk</title>
  <meta name="description" content="Assignment 2: Solstice Events Co. async badge check-in kiosk — async webhook pivot prototype." />
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet" />
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    :root {
      --bg:      #07071a;
      --bg2:     #0d0d22;
      --surface: #12122a;
      --border:  #1e1e40;
      --purple:  #7c3aed;
      --indigo:  #6366f1;
      --cyan:    #22d3ee;
      --green:   #10b981;
      --amber:   #f59e0b;
      --red:     #ef4444;
      --text:    #e2e2ff;
      --muted:   #6b6b99;
      --radius:  14px;
    }
    body {
      background: var(--bg);
      color: var(--text);
      font-family: 'Inter', system-ui, sans-serif;
      min-height: 100vh;
      padding: 0;
    }

    /* ── hero header ── */
    .hero {
      background: linear-gradient(135deg, #0d0d22 0%, #100d2e 50%, #0d1a22 100%);
      border-bottom: 1px solid var(--border);
      padding: 28px 32px 24px;
      display: flex; align-items: center; gap: 20px; flex-wrap: wrap;
    }
    .hero-icon {
      width: 52px; height: 52px; border-radius: 14px; flex-shrink: 0;
      background: linear-gradient(135deg, var(--purple), var(--cyan));
      display: flex; align-items: center; justify-content: center;
      font-size: 1.5rem;
      box-shadow: 0 0 30px rgba(99,102,241,.4);
    }
    .hero-text h1 { font-size: 1.3rem; font-weight: 800; letter-spacing: -.03em; }
    .hero-text p  { font-size: .82rem; color: var(--muted); margin-top: 3px; }
    .hero-badge {
      margin-left: auto;
      background: rgba(124,58,237,.15); border: 1px solid rgba(124,58,237,.4);
      border-radius: 999px; padding: 5px 14px;
      font-size: .75rem; font-weight: 600; color: #c4b5fd;
    }
    .pivot-banner {
      background: linear-gradient(90deg, rgba(99,102,241,.1), rgba(34,211,238,.1));
      border-bottom: 1px solid rgba(99,102,241,.25);
      padding: 10px 32px;
      font-size: .8rem; color: var(--muted);
      display: flex; gap: 20px; flex-wrap: wrap; align-items: center;
    }
    .pivot-banner strong { color: var(--cyan); }

    /* ── layout ── */
    .main { display: flex; gap: 0; height: calc(100vh - 115px); }
    .left  { flex: 1; padding: 28px 24px; overflow-y: auto; }
    .right { width: 340px; border-left: 1px solid var(--border);
             background: var(--bg2); display: flex; flex-direction: column; }

    /* ── section titles ── */
    .section-title {
      font-size: .7rem; font-weight: 700; color: var(--muted);
      text-transform: uppercase; letter-spacing: .1em; margin-bottom: 14px;
    }

    /* ── attendee cards ── */
    .attendees { display: flex; flex-direction: column; gap: 16px; }
    .attendee-card {
      background: var(--surface); border: 1px solid var(--border);
      border-radius: var(--radius); padding: 20px 22px;
      display: flex; align-items: center; gap: 18px;
      transition: border-color .25s, box-shadow .25s;
    }
    .attendee-card.pending {
      border-color: rgba(245,158,11,.4);
      box-shadow: 0 0 16px rgba(245,158,11,.08);
      animation: pendingPulse 2s ease-in-out infinite;
    }
    .attendee-card.checked-in {
      border-color: rgba(16,185,129,.45);
      box-shadow: 0 0 16px rgba(16,185,129,.1);
    }
    @keyframes pendingPulse {
      0%,100% { box-shadow: 0 0 8px rgba(245,158,11,.08); }
      50%      { box-shadow: 0 0 20px rgba(245,158,11,.18); }
    }

    .qr-icon {
      width: 54px; height: 54px; flex-shrink: 0;
      background: linear-gradient(135deg, var(--surface), #1e1e40);
      border: 1px solid var(--border); border-radius: 10px;
      display: flex; align-items: center; justify-content: center;
      font-size: 1.6rem;
    }
    .attendee-info { flex: 1; }
    .attendee-name { font-size: .95rem; font-weight: 700; margin-bottom: 4px; }
    .attendee-id   { font-size: .72rem; font-family:'JetBrains Mono',monospace; color: var(--muted); }
    .attendee-job  { font-size: .72rem; font-family:'JetBrains Mono',monospace; color: var(--purple); margin-top:2px; }

    /* ── status badges ── */
    .status-badge {
      padding: 4px 12px; border-radius: 999px;
      font-size: .72rem; font-weight: 700; letter-spacing: .04em;
      white-space: nowrap;
    }
    .status-badge.not-started { background: rgba(107,107,153,.15); color: var(--muted); border: 1px solid rgba(107,107,153,.3); }
    .status-badge.pending     { background: rgba(245,158,11,.15);  color: var(--amber); border: 1px solid rgba(245,158,11,.4); }
    .status-badge.checked-in  { background: rgba(16,185,129,.15);  color: var(--green); border: 1px solid rgba(16,185,129,.4); }
    .status-badge.duplicate   { background: rgba(239,68,68,.1);    color: var(--red);   border: 1px solid rgba(239,68,68,.3); }

    /* ── actions column ── */
    .attendee-actions { display: flex; flex-direction: column; gap: 6px; align-items: flex-end; }

    .btn {
      border: none; border-radius: 8px; padding: 8px 14px;
      font-size: .78rem; font-weight: 700; cursor: pointer;
      transition: opacity .15s, transform .1s; white-space: nowrap;
    }
    .btn:hover:not(:disabled) { opacity:.85; transform:translateY(-1px); }
    .btn:active:not(:disabled){ transform: scale(.97); }
    .btn:disabled { opacity:.35; cursor: not-allowed; }

    .btn-scan     { background: linear-gradient(135deg, var(--purple), var(--indigo)); color:#fff; }
    .btn-webhook  { background: linear-gradient(135deg, var(--green), #059669); color:#fff; }
    .btn-reset    { background: var(--border); color: var(--muted); }
    .btn-danger   { background: rgba(239,68,68,.15); color:var(--red); border:1px solid rgba(239,68,68,.3); }

    /* ── controls row ── */
    .controls {
      display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 24px;
      padding: 16px; background: var(--surface); border-radius: var(--radius);
      border: 1px solid var(--border);
    }
    .controls label { font-size:.75rem; color:var(--muted); display:block; margin-bottom:4px; }
    .controls input {
      background: var(--bg2); border: 1px solid var(--border);
      color: var(--text); border-radius: 6px; padding: 6px 10px;
      font-family:'JetBrains Mono',monospace; font-size:.8rem; outline:none; width:100%;
    }
    .controls input:focus { border-color: var(--purple); }
    .ctrl-group { flex:1; min-width:130px; }

    /* ── event log ── */
    .log-header { padding: 16px 18px 10px; border-bottom: 1px solid var(--border); }
    .log-header h2 { font-size: .85rem; font-weight: 700; }
    .log-header p  { font-size: .72rem; color: var(--muted); margin-top:2px; }
    .log-list { flex:1; overflow-y:auto; padding: 12px 0; }
    .log-entry {
      padding: 8px 18px; border-bottom: 1px solid rgba(30,30,64,.4);
      display: flex; gap: 10px; align-items: flex-start;
    }
    .log-entry:last-child { border-bottom: none; }
    .log-icon { flex-shrink:0; font-size:1rem; }
    .log-body { flex:1; }
    .log-who  { font-size: .78rem; font-weight:600; }
    .log-what { font-size: .72rem; color: var(--muted); line-height:1.4; }
    .log-time { font-size: .68rem; color: var(--muted); font-family:'JetBrains Mono',monospace; white-space:nowrap; }

    /* ── footer note ── */
    .footer-note {
      padding: 14px 18px;
      border-top: 1px solid var(--border);
      font-size: .72rem; color: var(--muted); line-height:1.6;
    }
    .footer-note a { color: var(--purple); text-decoration:none; }

    /* ── checked-in time ── */
    .confirmed-at { font-size:.72rem; color:var(--green); margin-top:2px; }

    /* ── pending spinner ── */
    .spinner { display:inline-block; animation: spin 1s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }

    @media (max-width: 900px) {
      .main  { flex-direction: column; height: auto; }
      .right { width: 100%; border-left: none; border-top: 1px solid var(--border); }
    }
  </style>
</head>
<body>

<div class="hero">
  <div class="hero-icon">🎫</div>
  <div class="hero-text">
    <h1>Solstice Events Co. — Badge Check-in Kiosk</h1>
    <p>Async print-queue model · Assignment 2 — Meridian Pivot Sprint</p>
  </div>
  <div class="hero-badge">POST-PIVOT: Async / Webhook</div>
</div>

<div class="pivot-banner">
  <span>⚠️ <strong>Pivot applied:</strong> synchronous REST print API deprecated.</span>
  <span>Now: QR scan → publish to <strong>message queue</strong> → vendor POSTs webhook → show <strong>Checked In</strong>.</span>
  <span>Duplicate protection still holds even with out-of-order confirmations.</span>
</div>

<div class="main">
  <div class="left">

    <!-- Custom scan form -->
    <div class="controls">
      <div class="ctrl-group">
        <label for="customId">Custom Attendee ID</label>
        <input type="text" id="customId" placeholder="e.g. attendee-D" />
      </div>
      <div class="ctrl-group" style="display:flex;flex-direction:column;justify-content:flex-end;">
        <button class="btn btn-scan" onclick="scanCustom()">📷 Scan Custom</button>
      </div>
      <div class="ctrl-group" style="display:flex;flex-direction:column;justify-content:flex-end;">
        <button class="btn btn-danger" onclick="resetAll()">↺ Reset All</button>
      </div>
    </div>

    <p class="section-title">Conference Attendees</p>
    <div class="attendees" id="attendeeList"></div>

  </div>

  <!-- Event log -->
  <div class="right">
    <div class="log-header">
      <h2>📋 Event Log</h2>
      <p>Real-time record of scans, queue publishes &amp; webhook confirmations</p>
    </div>
    <div class="log-list" id="logList">
      <div class="log-entry">
        <span class="log-icon">ℹ️</span>
        <div class="log-body">
          <div class="log-what">Ready. Scan a QR code to begin.</div>
        </div>
      </div>
    </div>
    <div class="footer-note">
      <strong>Webhook endpoint:</strong><br />
      <code>POST /webhook/print-complete</code><br />
      <code>Body: { attendeeId, jobId, status }</code><br /><br />
      The <em>InMemoryQueueAdapter</em> simulates the vendor automatically.
      Swap to <em>NatsQueueAdapter</em> for a real broker.
    </div>
  </div>
</div>

<script>
  const ATTENDEES = {
    'attendee-A': { name: 'Alice Mwangi',   emoji: '👩‍💻' },
    'attendee-B': { name: 'Brian Otieno',   emoji: '👨‍💼' },
    'attendee-C': { name: 'Carol Wanjiku',  emoji: '👩‍🔬' },
  };
  const log = [];

  function addLog(icon, who, what) {
    log.unshift({ icon, who, what, time: new Date().toLocaleTimeString() });
    if (log.length > 60) log.pop();
    renderLog();
  }

  function renderLog() {
    const el = document.getElementById('logList');
    el.innerHTML = log.map(e => \`
      <div class="log-entry">
        <span class="log-icon">\${e.icon}</span>
        <div class="log-body">
          <div class="log-who">\${e.who}</div>
          <div class="log-what">\${e.what}</div>
        </div>
        <span class="log-time">\${e.time}</span>
      </div>
    \`).join('');
  }

  // Track pending jobs for each attendee
  const pendingJobs = {};

  async function scan(attendeeId) {
    const meta = ATTENDEES[attendeeId] || { name: attendeeId, emoji: '👤' };
    addLog('📷', meta.name, 'QR code scanned — publishing print request to queue…');
    try {
      const res  = await fetch(\`/scan/\${attendeeId}\`, { method: 'POST' });
      const data = await res.json();
      if (data.status === 'PENDING') {
        pendingJobs[attendeeId] = data.jobId;
        addLog('📨', meta.name, \`Print job queued: \${data.jobId.slice(0,8)}… · Waiting for vendor webhook…\`);
      } else if (data.status === 'DUPLICATE_IGNORED') {
        addLog('⊘', meta.name, 'Duplicate scan rejected — print already in progress. No second badge.');
      } else if (data.status === 'CHECKED_IN') {
        addLog('✅', meta.name, 'Already checked in — no action taken.');
      }
    } catch (e) {
      addLog('❌', meta.name, 'Scan failed: ' + e.message);
    }
    await refreshStatus();
  }

  async function triggerWebhook(attendeeId) {
    const jobId = pendingJobs[attendeeId];
    if (!jobId) { addLog('⚠️', attendeeId, 'No pending job found — scan first.'); return; }
    const meta = ATTENDEES[attendeeId] || { name: attendeeId, emoji: '👤' };
    addLog('🔔', 'Vendor Webhook', \`Sending print-complete callback for \${meta.name} (job \${jobId.slice(0,8)}…)\`);
    try {
      const res  = await fetch('/webhook/print-complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ attendeeId, jobId, status: 'succeeded' }),
      });
      const data = await res.json();
      if (data.applied) {
        addLog('✅', meta.name, 'Webhook accepted — status updated to CHECKED IN.');
        delete pendingJobs[attendeeId];
      } else {
        addLog('ℹ️', meta.name, 'Webhook applied=false: ' + (data.reason || JSON.stringify(data)));
      }
    } catch (e) {
      addLog('❌', 'Webhook', 'Failed: ' + e.message);
    }
    await refreshStatus();
  }

  async function resetAttendee(attendeeId) {
    const meta = ATTENDEES[attendeeId] || { name: attendeeId, emoji: '👤' };
    await fetch(\`/demo/reset/\${attendeeId}\`, { method: 'POST' });
    delete pendingJobs[attendeeId];
    addLog('↺', meta.name, 'Reset to NOT STARTED (demo only).');
    await refreshStatus();
  }

  async function resetAll() {
    await fetch('/demo/reset-all', { method: 'POST' });
    Object.keys(pendingJobs).forEach(k => delete pendingJobs[k]);
    addLog('↺', 'System', 'All attendees reset to NOT STARTED.');
    await refreshStatus();
  }

  async function scanCustom() {
    const id = document.getElementById('customId').value.trim();
    if (!id) return;
    await scan(id);
  }

  async function refreshStatus() {
    try {
      const data = await fetch('/status').then(r => r.json());

      // Add custom attendees that might have been scanned
      const allIds = new Set([...Object.keys(ATTENDEES), ...Object.keys(data)]);

      const el = document.getElementById('attendeeList');
      el.innerHTML = [...allIds].map(id => {
        const meta  = ATTENDEES[id] || { name: id, emoji: '👤' };
        const rec   = data[id] || { status: 'NOT_STARTED', jobId: null, confirmedAt: null };
        const s     = rec.status;

        let statusBadge = '';
        let cardClass   = '';
        if (s === 'NOT_STARTED') {
          statusBadge = '<span class="status-badge not-started">NOT STARTED</span>';
        } else if (s === 'PENDING') {
          statusBadge = '<span class="status-badge pending"><span class="spinner">⏳</span> PENDING</span>';
          cardClass = 'pending';
        } else if (s === 'CHECKED_IN') {
          statusBadge = '<span class="status-badge checked-in">✓ CHECKED IN</span>';
          cardClass = 'checked-in';
        }

        const confirmedLine = rec.confirmedAt
          ? \`<div class="confirmed-at">✓ Confirmed at \${new Date(rec.confirmedAt).toLocaleTimeString()}</div>\`
          : '';
        const jobLine = rec.jobId
          ? \`<div class="attendee-job">job: \${rec.jobId.slice(0,8)}…</div>\`
          : '';

        const canScan       = s === 'NOT_STARTED';
        const canWebhook    = s === 'PENDING' && pendingJobs[id];
        const canReset      = s !== 'NOT_STARTED';

        return \`
          <div class="attendee-card \${cardClass}" id="card-\${id}">
            <div class="qr-icon">\${meta.emoji}</div>
            <div class="attendee-info">
              <div class="attendee-name">\${meta.name}</div>
              <div class="attendee-id">\${id}</div>
              \${jobLine}
              \${confirmedLine}
            </div>
            <div class="attendee-actions">
              \${statusBadge}
              <button class="btn btn-scan"    \${canScan    ? '' : 'disabled'} onclick="scan('\${id}')">📷 Scan QR</button>
              <button class="btn btn-webhook" \${canWebhook ? '' : 'disabled'} onclick="triggerWebhook('\${id}')">🔔 Trigger Webhook</button>
              <button class="btn btn-reset"   \${canReset   ? '' : 'disabled'} onclick="resetAttendee('\${id}')">↺ Reset</button>
            </div>
          </div>
        \`;
      }).join('');
    } catch(e) {
      console.error('refresh failed', e);
    }
  }

  // Auto-refresh for the automatic InMemoryQueueAdapter callbacks
  setInterval(refreshStatus, 1000);
  refreshStatus();
</script>
</body>
</html>`;
