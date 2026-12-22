import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api";
import logoFull from "./assets/kunash-logo-full.png";
import AIAssistant from "./pages/AIAssistant";
import Reports from "./pages/Reports";
import "./dashboard.css"; 

const nf = (n) => Number(n || 0).toLocaleString();

const NOTIF_KEY = "km_notif_read_v1";

function loadRead() {
  try {
    const v = JSON.parse(localStorage.getItem(NOTIF_KEY));
    return Array.isArray(v) ? new Set(v) : null; // null = first time ever
  } catch { return null; }
}
function saveRead(set) {
  try { localStorage.setItem(NOTIF_KEY, JSON.stringify([...set].slice(-300))); } catch { /* ignore */ }
}

function Notifications({ usage, refreshKey }) {
  const [rows, setRows] = useState(null);
  const [read, setRead] = useState(loadRead);
  const [open, setOpen] = useState(false);
  const box = useRef(null);

  const load = useCallback(() => {
    api.get("/api/history").then((d) => setRows(d.history.slice(0, 15))).catch(() => {});
  }, []);

  // reload every 30 s, after every search (usage changes) and on refresh
  useEffect(() => {
    load();
    const t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [load, refreshKey, usage?.used, usage?.calls]);

  const items = useMemo(() => {
    const list = [];
    if (usage) {
      const day = usage.date;
      if (usage.remaining_today <= 0) {
        list.push({ id: `alert|${day}|limit`, kind: "alert", title: "Daily limit reached",
          text: `All ${usage.daily_limit} companies for today are used. It resets at midnight.`, time: day });
      } else if (usage.calls_left <= 0) {
        list.push({ id: `alert|${day}|calls`, kind: "alert", title: "No searches left today",
          text: `You used all ${usage.total_calls_allowed} searches for today.`, time: day });
      } else if (usage.calls_left === 1) {
        list.push({ id: `alert|${day}|last`, kind: "alert", title: "Only 1 search left today",
          text: `${usage.remaining_today} companies are still available today.`, time: day });
      }
    }
    (rows || []).forEach((r) => {
      list.push({
        id: `s|${r.date}|${r.time || ""}|${r.count}|${r.duplicate}|${r.keyword || ""}`,
        kind: "search",
        title: "New search completed",
        query: r.keyword ? `${r.keyword}${r.location ? ` in ${r.location}` : ""}` : "Search",
        text: `+${r.count} new · ${r.duplicate} duplicate${r.duplicate === 1 ? "" : "s"}`,
        time: `${r.date}${r.time ? ` ${r.time}` : ""}`,
      });
    });
    return list;
  }, [rows, usage]);

  // first time on this browser: old searches count as already read
  useEffect(() => {
    if (read === null && rows) {
      const s = new Set(items.filter((i) => i.kind === "search").map((i) => i.id));
      setRead(s);
      saveRead(s);
    }
  }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps

  const isRead = (id) => read === null || read.has(id);
  const unread = items.filter((i) => !isRead(i.id)).length;

  const markRead = (ids) => {
    const s = new Set([...(read || []), ...ids]);
    setRead(s);
    saveRead(s);
  };

  useEffect(() => {
    if (!open) return;
    const onDown = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="km-notif" ref={box}>
      <button className="km-bell" onClick={() => setOpen((o) => !o)} aria-label="Notifications" title="Notifications">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.7 21a2 2 0 0 1-3.4 0" />
        </svg>
        {unread > 0 && <span className="km-bell-badge">{unread > 9 ? "9+" : unread}</span>}
      </button>

      {open && (
        <div className="km-notif-menu">
          <div className="km-notif-head">
            <strong>Notifications</strong>
            <button disabled={unread === 0} onClick={() => markRead(items.map((i) => i.id))}>Mark all as read</button>
          </div>
          <div className="km-notif-list">
            {items.length === 0 && <div className="km-notif-empty">No notifications yet.<br />They appear after you run a search.</div>}
            {items.map((i) => (
              <button key={i.id} className={`km-notif-item ${isRead(i.id) ? "" : "unread"} ${i.kind}`} onClick={() => markRead([i.id])}>
                <span className="km-notif-dot" />
                <span className="km-notif-body">
                  <span className="km-notif-title">{i.title}</span>
                  {i.query && <span className="km-notif-query">{i.query}</span>}
                  <span className="km-notif-text">{i.text}</span>
                  <span className="km-notif-time">{i.time}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ======================================================================
// Page: Dashboard
// ======================================================================

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ORANGE = "#ff690d";

const KPI = [
  ["total_leads", "Total Leads Collected", "👥", "#ff690d"],
  ["leads_today", "Leads Today", "📅", "#e5484d"],
  ["daily_limit", "Daily Limit", "🏢", "#f5a524"],
  ["searches_left", "Searches Left Today", "＋", "#2fb344"],
];

function Trend({ t }) {
  const arrow = t.direction === "up" ? "↑" : t.direction === "down" ? "↓" : "—";
  const cls = t.direction === "up" ? "km-positive" : t.direction === "down" ? "km-negative" : "km-flat";
  return <span className={cls}>{arrow} {t.text}</span>;
}

function Spark({ values, color }) {
  const w = 200, h = 36, max = Math.max(...values, 1);
  const pts = values
    .map((v, i) => `${(i / Math.max(values.length - 1, 1)) * w},${h - 3 - (v / max) * (h - 8)}`)
    .join(" ");
  return (
    <svg className="km-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
      <polygon points={`0,${h} ${pts} ${w},${h}`} fill={color} opacity=".12" />
      <polyline points={pts} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function TrendChart({ trend }) {
  const { labels, values, tips, peak_index: peak } = trend;
  const W = 900, H = 186, L = 38, R = 884, B = 150, T = 34; // wide + short
  const [hover, setHover] = useState(null); // index of the point under the mouse / finger
  const n = values.length;
  const max = Math.max(...values, 1);
  const mag = 10 ** Math.floor(Math.log10(max));
  const top = Math.max(5, Math.ceil(max / mag) * mag);
  const x = (i) => L + (n > 1 ? (i * (R - L)) / (n - 1) : 0);
  const y = (v) => B - (v / top) * (B - T);
  const pts = values.map((v, i) => `${x(i)},${y(v)}`).join(" ");
  const every = Math.ceil(n / 14);

  // the tooltip follows the mouse; when nothing is hovered it shows the peak
  const active = hover !== null ? hover : peak;
  const hasActive = active !== null && active !== undefined && active < n;
  const tip = hasActive ? `${tips[active]}: ${nf(values[active])}` : "";
  const tipW = tip.length * 6.4 + 18;
  const tipX = hasActive ? Math.min(Math.max(x(active) - tipW / 2, L), R - tipW) : 0;

  // new key = the line draws itself again (first load, Year/Month, metric change)
  const animKey = `${labels.join("|")}-${values.join(",")}`;

  const pick = (clientX, svg) => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width || n === 0) return;
    const px = ((clientX - rect.left) / rect.width) * W;
    const step = n > 1 ? (R - L) / (n - 1) : 1;
    const i = Math.round((px - L) / step);
    setHover(Math.max(0, Math.min(n - 1, i)));
  };

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="trend-svg" role="img" aria-label="Leads trend"
      style={{ cursor: "crosshair", touchAction: "pan-y" }}
      onMouseMove={(e) => pick(e.clientX, e.currentTarget)}
      onMouseLeave={() => setHover(null)}
      onTouchStart={(e) => pick(e.touches[0].clientX, e.currentTarget)}
      onTouchMove={(e) => pick(e.touches[0].clientX, e.currentTarget)}
      onTouchEnd={() => setHover(null)}>
      <style>{`
        @keyframes km-draw { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
        @keyframes km-fade { from { opacity: 0; } to { opacity: .12; } }
        @keyframes km-pop  { from { transform: scale(0); opacity: 0; } to { transform: scale(1); opacity: 1; } }
        .km-line-draw { stroke-dasharray: 1; stroke-dashoffset: 0; animation: km-draw 1.2s ease-out both; }
        .km-area-fade { animation: km-fade 1.2s ease-out .3s both; }
        .km-dot-pop   { transform-box: fill-box; transform-origin: center; animation: km-pop .4s ease-out both; }
        @media (prefers-reduced-motion: reduce) {
          .km-line-draw, .km-area-fade, .km-dot-pop { animation: none; }
        }
      `}</style>

      {[0, 1, 2, 3, 4, 5].map((i) => {
        const v = (top * i) / 5;
        return (
          <g key={i}>
            <line x1={L} y1={y(v)} x2={R} y2={y(v)} stroke="#eee6df" />
            <text x={L - 8} y={y(v) + 4} textAnchor="end" fill="#76665d" fontSize="11">{Math.round(v)}</text>
          </g>
        );
      })}

      <g key={animKey}>
        <polygon className="km-area-fade" points={`${L},${B} ${pts} ${x(n - 1)},${B}`} fill="#ff790f" opacity=".12" />
        <polyline className="km-line-draw" pathLength="1" points={pts} fill="none" stroke={ORANGE}
          strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        {values.map((v, i) => (
          <circle key={i} className="km-dot-pop" cx={x(i)} cy={y(v)}
            r={i === active ? 6 : 3} fill={ORANGE} stroke="white" strokeWidth="1.5"
            style={{ animationDelay: `${0.5 + i * 0.05}s` }} />
        ))}
      </g>

      {hasActive && (
        <g pointerEvents="none">
          <line x1={x(active)} y1="26" x2={x(active)} y2={B} stroke="#e5a27c" strokeDasharray="4 4" />
          <circle cx={x(active)} cy={y(values[active])} r="11" fill={ORANGE} opacity=".18" />
          <rect x={tipX} y="0" width={tipW} height="25" rx="4" fill="#4a1c0c" />
          <text x={tipX + tipW / 2} y="16" textAnchor="middle" fill="white" fontSize="11" fontWeight="600">{tip}</text>
        </g>
      )}

      {labels.map((l, i) => i % every === 0 && (
        <text key={i} x={x(i)} y={B + 20} textAnchor="middle"
          fill={i === active ? "#4a1c0c" : "#58443a"} fontSize="11"
          fontWeight={i === active ? "700" : "400"}>{l}</text>
      ))}
    </svg>
  );
}

function DashboardHome({ refreshKey, onViewLeads }) {
  const today = new Date();
  const [start, setStart] = useState(ymd(new Date(today.getFullYear(), today.getMonth(), 1)));
  const [end, setEnd] = useState(ymd(today));
  const [status, setStatus] = useState("All");
  const [source, setSource] = useState("All");
  const [mode, setMode] = useState("Year");
  const [metric, setMetric] = useState("Leads");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [localKey, setLocalKey] = useState(0);

  const resetFilters = () => {
  const t = new Date();
  setStart(ymd(new Date(t.getFullYear(), t.getMonth(), 1))); 
  setEnd(ymd(t));                                           
  setStatus("All");
  setSource("All");
  setLocalKey((k) => k + 1); 
};

  useEffect(() => {
    let cancelled = false;
    const q = new URLSearchParams({ start, end, status, source, mode, metric });
    api.get(`/api/dashboard?${q}`)
      .then((d) => { if (!cancelled) { setData(d); setError(""); } })
      .catch((e) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, [start, end, status, source, mode, metric, refreshKey, localKey]);

  const nvd = data?.new_vs_duplicate;

  return (
    <>
      {error && <div className="km-error">{error}</div>}

      {!data && !error && <div className="km-center">Loading dashboard…</div>}

      {data && !(data.kpis && data.trend && data.new_vs_duplicate) && (
        <div className="km-error">
          /api/dashboard returned an unexpected response. Update backend/main.py to the version that matches this Dashboard.jsx
          (it must return: kpis, trend, new_vs_duplicate, enrichment, search_performance, recent_leads).
        </div>
      )}

      {data && data.kpis && data.trend && data.new_vs_duplicate && (
        <>
          <section className="km-kpis">
            {KPI.map(([key, label, icon, color]) => {
              const k = data.kpis[key];
              return (
                <div className="km-card km-kpi" key={key}>
                  <div className="km-kpi-top">
                    <div className="km-kpi-icon">{icon}</div>
                    <div className="km-kpi-label">{label}</div>
                  </div>
                  <div className="km-kpi-details">
                    <div>
                      <div className="km-kpi-number">{nf(k.value)}</div>
                      <div className="km-muted">{k.caption}</div>
                    </div>
                    <div style={{ textAlign: "right" }}>
                      <Trend t={k.trend} />
                      <div className="km-muted">{k.vs}</div>
                    </div>
                  </div>
                  <Spark values={k.spark} color={color} />
                </div>
              );
            })}
          </section>

          {/* row 1: trend + latest search (short) */}
          <section className="km-mid-grid">
            <div className="km-panel">
              <div className="km-panel-title">
                Leads Trend
                <div className="km-chart-options">
                  <select className="km-small-btn" value={metric} onChange={(e) => setMetric(e.target.value)}>
                    {["Leads", "New", "Duplicate"].map((m) => <option key={m}>{m}</option>)}
                  </select>
                  {["Year", "Month"].map((m) => (
                    <button key={m} className={`km-small-btn ${mode === m ? "selected" : ""}`} onClick={() => setMode(m)}>{m}</button>
                  ))}
                </div>
              </div>
              <TrendChart trend={data.trend} />
            </div>

            <div className="km-panel">
              <div className="km-panel-title">Latest Search · New vs Duplicate</div>
              {nvd.total === 0 ? (
                <div className="km-empty">Run a search to see this breakdown.</div>
              ) : (
                <div className="km-donut-layout">
                  <div className="km-donut"
                    style={{ background: `conic-gradient(${ORANGE} 0 ${nvd.new_pct}%, #ddd3ca ${nvd.new_pct}% 100%)` }}>
                    <div className="km-donut-center"><strong>{nf(nvd.total)}</strong><span>Total Leads</span></div>
                  </div>
                  <div className="km-legend">
                    <div className="km-legend-row"><i className="km-dot" style={{ background: ORANGE }} />
                      <div>New Leads<strong>{nf(nvd.new)} ({nvd.new_pct}%)</strong></div></div>
                    <div className="km-legend-row"><i className="km-dot" style={{ background: "#ddd3ca" }} />
                      <div>Duplicate Leads<strong>{nf(nvd.duplicate)} ({nvd.duplicate_pct}%)</strong></div></div>
                  </div>
                </div>
              )}
            </div>
          </section>

          {/* row 2: enrichment next to search performance */}
          <section className="km-row-2">
            <div className="km-panel">
              <div className="km-panel-title">Enrichment Success</div>
              <div className="km-enrichment">
                {data.enrichment.map((e) => (
                  <div key={e.label}>
                    <div className="km-progress-head">
                      <span>{e.label} <span className="km-table-progress-label" style={{ display: "inline", marginLeft: 6 }}>{e.found}/{e.total}</span></span>
                      <strong>{e.percent}%</strong>
                    </div>
                    <div className="km-progress"><span style={{ width: `${e.percent}%` }} /></div>
                  </div>
                ))}
              </div>
            </div>

            <div className="km-panel">
              <div className="km-panel-title">Search Performance</div>
              {data.search_performance.length === 0 ? (
                <div className="km-empty">No searches in this date range.</div>
              ) : (
                <div className="km-table-wrap">
                  <table className="km-table">
                    <thead><tr><th>Date</th><th>Leads</th><th>New · Duplicate</th><th>Volume</th><th>Change</th></tr></thead>
                    <tbody>
                      {data.search_performance.map((r, i) => (
                        <tr key={i}>
                          <td>{r.date}</td>
                          <td>{nf(r.count)}</td>
                          <td>{r.new} · {r.duplicate}</td>
                          <td><div className="km-table-progress"><div className="km-progress"><span style={{ width: `${r.bar_percent}%` }} /></div></div></td>
                          <td><Trend t={r.trend} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          {/* row 3: recent leads, full width */}
          <section className="km-filters">
            <div className="km-field">
              <label>Date Range</label>
              <div style={{ display: "flex", gap: 8 }}>
                <input type="date" value={start} max={end} onChange={(e) => setStart(e.target.value)} />
                <input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} />
              </div>
            </div>
            <div className="km-field">
              <label>Status</label>
              <select value={status} onChange={(e) => setStatus(e.target.value)}>
                {["All", "New", "Duplicate"].map((s) => <option key={s}>{s}</option>)}
              </select>
            </div>
            <div className="km-field">
              <label>Source</label>
              <select value={source} onChange={(e) => setSource(e.target.value)}>
                {["All", "Website", "LinkedIn", "Google Maps"].map((s) => <option key={s}>{s}</option>)}
              </select>
            </div>
            <button className="km-btn km-btn-primary" onClick={resetFilters} style={{ height: 40 }}>
              ↺ Reset Filters
            </button>
          </section>

          <section className="km-recent">
            <div className="km-panel">
              <div className="km-panel-title">
                Recent Leads
                <button className="km-viewall" onClick={onViewLeads}>View All</button>
              </div>
              {data.recent_leads.length === 0 ? (
                <div className="km-empty">No leads match these filters.</div>
              ) : (
                <div className="km-table-wrap">
                  <table className="km-table">
                    <thead><tr><th>Company</th><th>Contact</th><th>Source</th><th>Status</th><th>Score</th><th>Added</th></tr></thead>
                    <tbody>
                      {data.recent_leads.map((l) => (
                        <tr key={l.id}>
                          <td><div className="km-company"><span className="km-company-icon">▦</span><span className="km-ellipsis" title={l.company}>{l.company || "—"}</span></div></td>
                          <td className="km-contact">
                            <div className="km-ellipsis" title={l.director}>{l.director && l.director !== "Not Found" ? l.director : "—"}</div>
                            <span className="km-ellipsis" title={l.email}>{l.email && l.email !== "Not Found" ? l.email : "—"}</span>
                          </td>
                          <td>{l.source}</td>
                          <td><span className={`km-status ${l.status.toLowerCase()}`}>{l.status}</span></td>
                          <td className="km-score">{l.score}</td>
                          <td>{l.created_at || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        </>
      )}
    </>
  );
}

// ======================================================================
// Page: Leads
// ======================================================================

const NOT_FOUND = ["", "N/A", "Not Found", "Not Available", "Crawler Error", "None"];
const found = (v) => v !== null && v !== undefined && !NOT_FOUND.includes(String(v).trim());
const show = (v) => (found(v) ? v : <span className="km-dim">—</span>);
const link = (url, text) => (found(url) ? <a href={url} target="_blank" rel="noreferrer">{text}</a> : <span className="km-dim">—</span>);

const PROFILE_ROWS = [
  ["Email", "email"], ["Phone", "phone"], ["Director / Owner", "director"],
  ["LinkedIn page", "linkedin_url"], ["LinkedIn followers", "linkedin_followers"],
  ["Website", "website"], ["Rating", "rating"], ["Reviews", "reviews"],
];

function LeadProfile({ lead, onClose, onUpdated }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const added = (lead.created_at || "").slice(0, 10);
  const sourceText = (key, value) => {
    const s = lead.sources?.[key];
    if (s) return `${s.source} · ${s.date}`;
    return found(value) && added ? `Collected ${added}` : "";
  };

  const enrich = async () => {
    setBusy(true);
    setMsg("");
    try {
      const r = await api.post(`/api/leads/${lead.id}/enrich`, {});
      if (r.lead) onUpdated(r.lead);
      setMsg(r.message);
    } catch (e) { setMsg(e.message); }
    setBusy(false);
  };

  const missing = lead.missing || [];
  return (
    <div className="km-modal-overlay" onClick={onClose}>
      <div className="km-modal km-profile" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="km-profile-head">
          <div>
            <h3>{lead.company || "Company"}</h3>
            <span className={`km-prio ${lead.priority.toLowerCase()}`}>{lead.priority} priority</span>
            <span className="km-profile-score">Score {lead.score ?? 0}/100</span>
          </div>
          <button className="km-btn" onClick={onClose}>✕</button>
        </div>

        <div className="km-profile-body">
          <div className="km-profile-rows">
            {PROFILE_ROWS.map(([label, key]) => (
              <div className="km-profile-row" key={key}>
                <span className="km-profile-label">{label}</span>
                <span className="km-profile-value">
                  {key === "website" || key === "linkedin_url" ? link(lead[key], "Open") : show(lead[key])}
                </span>
                <span className="km-profile-src">{sourceText(key, lead[key])}</span>
              </div>
            ))}
            <div className="km-profile-row">
              <span className="km-profile-label">Google Maps</span>
              <span className="km-profile-value">{link(lead.google_maps, "Open map")}</span>
              <span className="km-profile-src" />
            </div>
          </div>

          <div className="km-profile-side">
            <h4>Why this score</h4>
            <ul>{(lead.score_reasons || []).map((r) => <li key={r}>{r}</li>)}</ul>
            <h4>Missing information</h4>
            {missing.length === 0
              ? <p className="km-muted">Nothing important is missing.</p>
              : <p>{missing.map((m) => <span className="km-chip" key={m}>{m}</span>)}</p>}
            <button className="km-btn km-btn-primary" disabled={busy} onClick={enrich}>
              {busy ? "Searching website… (up to a minute)" : "🔎 Find missing info"}
            </button>
            {msg && <p className="km-hint">{msg}</p>}
            <p className="km-hint">
              Added {added || "—"}
              {lead.enriched_at ? ` · last searched for missing info ${lead.enriched_at.slice(0, 10)}` : ""}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function Leads({ refreshKey }) {
  const [leads, setLeads] = useState(null);
  const [duplicates, setDuplicates] = useState(0);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [priority, setPriority] = useState("All");
  const [source, setSource] = useState("All");
  const [sortBy, setSortBy] = useState("newest");
  const [selectedId, setSelectedId] = useState(null);
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState("");

  useEffect(() => {
    let off = false;
    Promise.all([api.get("/api/leads"), api.get("/api/history")])
      .then(([l, h]) => {
        if (off) return;
        setLeads(l.leads);
        setDuplicates(h.history[0]?.duplicate || 0); // latest search
        setError("");
      })
      .catch((e) => !off && setError(e.message));
    return () => { off = true; };
  }, [refreshKey]);

  const filtered = useMemo(() => {
    if (!leads) return [];
    const needle = q.trim().toLowerCase();
    const list = leads.filter((l) =>
      (priority === "All" || l.priority === priority) &&
      (source === "All" || l.source === source) &&
      (!needle || [l.company, l.email, l.phone, l.director, l.website]
        .some((v) => String(v || "").toLowerCase().includes(needle))));
    return sortBy === "score" ? [...list].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)) : list;
  }, [leads, q, priority, source, sortBy]);

  useEffect(() => setPage(1), [q, priority, source, pageSize, sortBy]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const rows = filtered.slice((page - 1) * pageSize, page * pageSize);

  const stats = useMemo(() => {
    const all = leads || [];
    const n = all.length;
    const count = (fn) => all.filter(fn).length;
    const pct = (x) => (n ? `${Math.round((x / n) * 100)}%` : "0%");
    const emails = count((l) => found(l.email));
    const phones = count((l) => found(l.phone));
    const dirs = count((l) => found(l.director));
    const li = count((l) => found(l.linkedin_followers));
    const high = count((l) => l.priority === "High");
    const avg = n ? Math.round(all.reduce((t, l) => t + (l.score ?? 0), 0) / n) : 0;
    return [
      ["New Leads", n, "in database"],
      ["Duplicates Skipped", duplicates, "last search"],
      ["Emails Found", `${emails}/${n}`, pct(emails)],
      ["Directors Found", `${dirs}/${n}`, pct(dirs)],
      ["Phone Numbers Found", `${phones}/${n}`, pct(phones)],
      ["LinkedIn Followers Found", `${li}/${n}`, pct(li)],
      ["🔥 High Priority Leads", `${high}/${n}`, pct(high)],
      ["Average Lead Score", `${avg}/100`, "all leads"],
    ];
  }, [leads, duplicates]);

  const download = async (format) => {
    setBusy(format);
    try { await api.download(`/api/leads/export?format=${format}`, `lead_scrapper_data.${format}`); }
    catch (e) { setError(e.message); }
    setBusy("");
  };

  if (error && !leads) return <div className="km-error">{error}</div>;
  if (!leads) return <div className="km-center">Loading leads…</div>;
  if (leads.length === 0)
    return <div className="km-empty">No results yet — run a search from the Search page first.</div>;

  return (
    <>
      {error && <div className="km-error">{error}</div>}

      <section className="km-stat-grid  km-stat-grid-leads">
        {stats.map(([label, value, sub]) => (
          <div className="km-card km-stat" key={label}>
            <div className="km-stat-label">{label}</div>
            <div className="km-stat-value">{value}</div>
            <div className="km-muted">{sub}</div>
          </div>
        ))}
      </section>

      <section className="km-toolbar">
        <div className="km-field grow">
          <label>Search</label>
          <input placeholder="Company, email, phone, director…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="km-field">
          <label>Priority</label>
          <select value={priority} onChange={(e) => setPriority(e.target.value)}>
            {["All", "High", "Medium", "Low"].map((p) => <option key={p}>{p}</option>)}
          </select>
        </div>
        <div className="km-field">
          <label>Source</label>
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            {["All", "Website", "LinkedIn", "Google Maps"].map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>
        <div className="km-field">
          <label>Sort by</label>
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
            <option value="newest">Newest first</option>
            <option value="score">Highest score</option>
          </select>
        </div>
        <div className="km-field" style={{ minWidth: 110 }}>
          <label>Rows</label>
          <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}>
            {[25, 50, 100, 200].map((n) => <option key={n}>{n}</option>)}
          </select>
        </div>
        <div className="km-toolbar-right">
          <button className="km-btn" disabled={!!busy} onClick={() => download("csv")}>{busy === "csv" ? "…" : "Download CSV"}</button>
          <button className="km-btn km-btn-primary" disabled={!!busy} onClick={() => download("xlsx")}>{busy === "xlsx" ? "…" : "Download Excel"}</button>
        </div>
      </section>

      <div className="km-leads-wrap">
        <table className="km-leads-table">
          <thead>
            <tr>
              {["S.No", "Company", "Email", "Phone", "Rating", "Reviews", "Website", "LinkedIn", "Followers",
                "Director", "Google Maps", "Priority", "Score", "WhatsApp", "Call",
                "Crawl Status", "Website Check", "IT Match"].map((h) => <th key={h}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((l) => (
              <tr key={l.id}>
                <td>{l.serial ?? l.id}</td>
                <td><button className="km-link-btn" onClick={() => setSelectedId(l.id)} title="Open company profile">{l.company || "—"}</button></td>
                <td>{show(l.email)}</td>
                <td>{show(l.phone)}</td>
                <td>{l.rating ?? <span className="km-dim">—</span>}</td>
                <td>{l.reviews ?? <span className="km-dim">—</span>}</td>
                <td>{link(l.website, "Open")}</td>
                <td>{link(l.linkedin_url, "Profile")}</td>
                <td>{show(l.linkedin_followers)}</td>
                <td>{show(l.director)}</td>
                <td>{link(l.google_maps, "Map")}</td>
                <td><span className={`km-prio ${l.priority.toLowerCase()}`}>{l.priority}</span></td>
                <td title={[...(l.score_reasons || []), ...((l.missing || []).length ? ["Missing: " + l.missing.join(", ")] : [])].join("\n")}>
                  <span className="km-score">
                    <span className="km-score-bar"><i className={l.priority.toLowerCase()} style={{ width: `${l.score ?? 0}%` }} /></span>
                    <strong>{l.score ?? 0}</strong>
                  </span>
                </td>
                <td>{l.whatsapp ? <a href={l.whatsapp} target="_blank" rel="noreferrer">💬 Chat</a> : <span className="km-dim">—</span>}</td>
                <td>{l.call ? <a href={l.call}>📞 Call</a> : <span className="km-dim">—</span>}</td>
                <td>{show(l.crawl_status)}</td>
                <td>
                  {l.website_check === "Verify website"
                    ? <span style={{ color: "#d97706", fontWeight: 600 }} title="This website may belong to another company">⚠ Verify website</span>
                    : show(l.website_check)}
                </td>
                <td>{show(l.industry_match)}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={18} className="km-empty">No leads match these filters.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="km-pager">
        <span>{filtered.length} lead(s) · page {page} of {pages}</span>
        <span style={{ display: "flex", gap: 8 }}>
          <button className="km-btn" disabled={page <= 1} onClick={() => setPage(page - 1)}>← Prev</button>
          <button className="km-btn" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next →</button>
        </span>
      </div>

      {selectedId !== null && leads.find((l) => l.id === selectedId) && (
        <LeadProfile
          lead={leads.find((l) => l.id === selectedId)}
          onClose={() => setSelectedId(null)}
          onUpdated={(fresh) => setLeads((all) => all.map((x) => (x.id === fresh.id ? fresh : x)))}
        />
      )}
    </>
  );
}

// ======================================================================
// Page: Search
// ======================================================================

const KEYWORD_OPTIONS = [
  "IT companies", "Software companies", "Web development companies",
  "Digital marketing agencies", "Construction companies", "EPC companies",
  "Civil contractors", "Real estate developers", "Solar installers",
  "Manufacturing companies", "Logistics companies", "Engineering companies",
];

const CONSTRUCTION_WORDS = [
  "construction", "builder", "building", "civil", "epc",
  "contractor", "infrastructure", "real estate", "developer",
];
const defaultPagesFor = (kw) => {
  const k = (kw || "").toLowerCase();
  return CONSTRUCTION_WORDS.some((w) => k.includes(w)) ? "10" : "5";
};

const ICON = { error: "❌", wait: "⏳", success: "✅", process: "🔎", info: "🔹" };
const NO_STATE = "-- Select --";

function Search({ refreshKey, onUsageChanged, onViewLeads }) {
  const [countries, setCountries] = useState([]);
  const [states, setStates] = useState([]);
  const [cities, setCities] = useState(null); // null = not loaded, [] = none
  const [opts, setOpts] = useState(null);

  const [keyword, setKeyword] = useState("");
  const [country, setCountry] = useState("India");
  const [stateName, setStateName] = useState("");
  const [city, setCity] = useState("");
  const [area, setArea] = useState("");
  const [count, setCount] = useState("");
  const [maxPages, setMaxPages] = useState("5"); // website pages to crawl per company
  const [pagesTouched, setPagesTouched] = useState(false); // true once the user changes the dropdown
  const [customKeyword, setCustomKeyword] = useState(false); // true when "Other (type your own)" is chosen/

  const changeKeyword = (v) => {
    setKeyword(v);
    if (!pagesTouched) setMaxPages(defaultPagesFor(v));
  };

  const [job, setJob] = useState(null);
  const [logs, setLogs] = useState([]);
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const sinceRef = useRef(0);
  const jobIdRef = useRef(null);
  const consoleRef = useRef(null);

  const loadOptions = useCallback(() => {
    api.get("/api/search/options").then((o) => {
      setOpts(o);
      setCount((c) => (c && o.result_options.includes(Number(c)) ? c : String(o.result_options[0] ?? 0)));
    }).catch((e) => setError(e.message));
  }, []);

  useEffect(() => { loadOptions(); }, [loadOptions, refreshKey]);

  useEffect(() => {
    api.get("/api/search/countries").then((r) => {
      setCountries(r.countries);
      if (r.default) setCountry(r.default);
    }).catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    setStates([]); setStateName(""); setCities(null); setCity(""); setArea("");
    if (!country) return;
    let off = false;
    api.get(`/api/search/states?country=${encodeURIComponent(country)}`)
      .then((r) => !off && setStates(r.states)).catch(() => {});
    return () => { off = true; };
  }, [country]);

  const stateObj = states.find((s) => s.name === stateName);
  useEffect(() => {
    setCities(null); setCity(""); setArea("");
    if (!stateObj) return;
    let off = false;
    api.get(`/api/search/cities?country=${encodeURIComponent(country)}&state_code=${encodeURIComponent(stateObj.iso2)}`)
      .then((r) => !off && setCities(r.cities)).catch(() => !off && setCities([]));
    return () => { off = true; };
  }, [stateName]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- polling: also recovers a running / finished search after page change
  const running = job?.status === "running";
  useEffect(() => {
    let off = false, timer;
    const tick = async () => {
      try {
        const r = await api.get(`/api/search/status?since=${sinceRef.current}`);
        if (off) return;
        const j = r.job;
        if (j) {
          if (jobIdRef.current !== j.id) { jobIdRef.current = j.id; sinceRef.current = 0; setLogs([]); return tick(); }
          setJob(j);
          if (j.logs.length) setLogs((l) => [...l, ...j.logs]);
          sinceRef.current = j.next_since;
          onUsageChanged?.();
          if (j.status !== "running") { loadOptions(); return; }
        } else return;
      } catch (e) { /* keep trying */ }
      timer = setTimeout(tick, 1000);
    };
    tick();
    return () => { off = true; clearTimeout(timer); };
  }, [running]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = consoleRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs]);

  const remaining = opts?.remaining_today ?? 0;
  const noCalls = opts && opts.calls_left <= 0;
  const noQuota = opts && remaining <= 0;
  const blocked = noCalls || noQuota;
  const hasLocation = !!(country || stateName || city);

  const start = async () => {
    setError("");
    if (!keyword.trim() || !hasLocation) return setError("Please enter a Keyword and select at least a Country/State/City.");
    setStarting(true);
    try {
      sinceRef.current = 0; jobIdRef.current = null; setLogs([]);
      const j = await api.post("/api/search/start", {
        keyword: keyword.trim(), country, state: stateName || null,
        city: city.trim() || null, area: city.trim() && area.trim() ? area.trim() : null,
        count: Number(count),
        max_pages: Number(maxPages),
      });
      jobIdRef.current = j.id; setJob(j); setLogs(j.logs); sinceRef.current = j.next_since;
      onUsageChanged?.();
    } catch (e) { setError(e.message); }
    setStarting(false);
  };

  const stop = async () => { try { await api.post("/api/search/stop", {}); } catch (e) { setError(e.message); } };

  const result = job && job.status !== "running" ? job.result : null;
  const pct = job ? Math.round(job.progress * 100) : 0;
  const mins = (s) => `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;

  return (
    <>
      {error && <div className="km-error">{error}</div>}

      <div className="km-search-grid">
        <div className="km-panel">
          <div className="km-panel-title">Find New Leads</div>

          <div className="km-form-row">
            <div className="km-field">
              <label>Keyword</label>
              <select value={customKeyword ? "__other__" : keyword} disabled={running}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "__other__") { setCustomKeyword(true); changeKeyword(""); }
                  else { setCustomKeyword(false); changeKeyword(v); }
                }}>
                <option value="">{NO_STATE}</option>
                {KEYWORD_OPTIONS.map((k) => <option key={k} value={k}>{k}</option>)}
                <option value="__other__">Other (type your own)</option>
              </select>
              {customKeyword && (
                <input style={{ marginTop: 8 }} autoFocus value={keyword} disabled={running}
                  placeholder="Type keyword, e.g. EPC companies, Solar installers"
                  onChange={(e) => changeKeyword(e.target.value)} />
              )}
            </div>
            <div className="km-field">
              <label>Country</label>
              <select value={country} disabled={running} onChange={(e) => setCountry(e.target.value)}>
                {countries.map((c) => <option key={c}>{c}</option>)}
              </select>
            </div>
          </div>

          <div className="km-form-row three">
            <div className="km-field">
              <label>State</label>
              <select value={stateName} disabled={running || !states.length} onChange={(e) => setStateName(e.target.value)}>
                <option value="">{NO_STATE}</option>
                {states.map((s) => <option key={s.iso2 || s.name} value={s.name}>{s.name}</option>)}
              </select>
            </div>
            <div className="km-field">
              <label>City</label>
              {cities && cities.length > 0 ? (
                <select value={city} disabled={running} onChange={(e) => setCity(e.target.value)}>
                  <option value="">{NO_STATE}</option>
                  {cities.map((c) => <option key={c}>{c}</option>)}
                </select>
              ) : (
                <input value={city} disabled={running || !stateName} placeholder={stateName ? "Type city (optional)" : "Select a state first"}
                  onChange={(e) => setCity(e.target.value)} />
              )}
            </div>
            <div className="km-field">
              <label>Specific Area</label>
              <input value={area} disabled={running || !city} placeholder={city ? "e.g. Chinchwad (optional)" : "Select a city first"}
                onChange={(e) => setArea(e.target.value)} />
            </div>
          </div>

          <div className="km-form-row three">
            <div className="km-field">
              <label>Number of Results</label>
              <select value={count} disabled={running || blocked} onChange={(e) => setCount(e.target.value)}>
                {(opts?.result_options || []).map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
              {opts && !blocked && (
                <div className="km-hint">Selected: {count} companies (you have {remaining} remaining today)</div>
              )}
            </div>
            <div className="km-field">
              <label>Pages to crawl per website</label>
              <select value={maxPages} disabled={running}
                onChange={(e) => { setMaxPages(e.target.value); setPagesTouched(true); }}>
                <option value="1">1 page (fastest)</option>
                <option value="3">3 pages</option>
                <option value="5">5 pages</option>
                <option value="10">10 pages (slowest)</option>
              </select>
              <div className="km-hint">
                {pagesTouched
                  ? "More pages = more emails found, but slower."
                  : `Auto: ${maxPages} pages for this industry. You can change it.`}
              </div>
            </div>
            <div className="km-field" style={{ justifyContent: "flex-end" }}>
              {opts && (
                <div className="km-hint" style={{ marginBottom: 8 }}>
                  📊 Today: {opts.used}/{opts.daily_limit} used · {opts.calls_left}/{opts.total_calls_allowed} searches left
                  {opts.extra_calls > 0 ? ` (base ${opts.max_calls_per_day} + ${opts.extra_calls} extra)` : ""} (base limit set in Settings)
                </div>
              )}
            </div>
          </div>

          {noQuota && <div className="km-error">🚫 Today's limit is expired. Try again after midnight (00:00).</div>}
          {!noQuota && noCalls && <div className="km-error">🚫 You've used all searches for today. Try again after midnight (00:00).</div>}

          <button className="km-btn km-btn-primary" disabled={running || starting || blocked || !opts} onClick={start}>
            {running ? "Searching…" : starting ? "Starting…" : "🔍 Start Search"}
          </button>
        </div>

        <div className="km-panel">
          <div className="km-panel-title">Today's Usage</div>
          <div className="km-stat-grid" style={{ marginBottom: 0 }}>
            <div className="km-card km-stat">
              <div className="km-stat-label">Used Today</div>
              <div className="km-stat-value">{opts ? opts.used : "–"}</div>
              <div className="km-muted">of {opts?.daily_limit ?? "–"}</div>
            </div>
            <div className="km-card km-stat">
              <div className="km-stat-label">Searches Left</div>
              <div className="km-stat-value">{opts ? opts.calls_left : "–"}</div>
              <div className="km-muted">of {opts?.total_calls_allowed ?? "–"}</div>
            </div>
          </div>
        </div>
      </div>

      {job && (
        <div className="km-panel" style={{ marginTop: 16 }}>
          <div className="km-alert-row">
            <div className="km-panel-title" style={{ marginBottom: 0 }}>
              {running ? "Search in progress" : `Search ${job.status}`} — {job.keyword} · {job.location}
            </div>
            {running && <button className="km-btn" onClick={stop} disabled={job.stop_requested}>{job.stop_requested ? "Stopping…" : "■ Stop"}</button>}
          </div>
          <div className="km-progress-track" style={{ marginTop: 12 }}><span style={{ width: `${pct}%` }} /></div>
          <div className="km-run-stats">
            <span>{job.progress_label || "…"} ({pct}%)</span>
            <span>New: <strong>{job.collected}</strong> / {job.count}</span>
            <span>Duplicates skipped: <strong>{job.duplicates}</strong></span>
            <span>Time: <strong>{mins(job.elapsed_seconds)}</strong></span>
          </div>

          <div className="km-console" ref={consoleRef}>
            {logs.map((l) => (
              <div key={l.i} className={l.level}>
                <span className="ts">[{l.time}]</span>{ICON[l.level] || "🔹"} {l.message}
              </div>
            ))}
          </div>

          {result && (
            <div style={{ marginTop: 14 }}>
              <div className={result.type === "success" ? "km-success" : result.type === "warning" ? "km-warning" : "km-error"}>
                <div className="km-alert-row">
                  <span>{result.message}</span>
                  {result.new_count > 0 && <button className="km-btn km-btn-primary" onClick={onViewLeads}>View Leads</button>}
                </div>
              </div>
              {(result.warnings || []).map((w, i) => <div key={i} className="km-warning">{w}</div>)}
            </div>
          )}
        </div>
      )}
    </>
  );
}

// ======================================================================
// Page: Settings
// ======================================================================

function Settings({ refreshKey, onSaved }) {
  const [usage, setUsage] = useState(null);
  const [limit, setLimit] = useState("");
  const [calls, setCalls] = useState("");
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const [saving, setSaving] = useState(false);
  const isAdmin = JSON.parse(sessionStorage.getItem("user") || "null")?.role === "admin";

  useEffect(() => {
    let off = false;
    Promise.all([api.get("/api/settings"), api.get("/api/usage")])
      .then(([s, u]) => {
        if (off) return;
        setLimit(String(s.daily_limit));
        setCalls(String(s.max_calls_per_day));
        setUsage(u);
        setError("");
      })
      .catch((e) => !off && setError(e.message));
    return () => { off = true; };
  }, [refreshKey]);

  const save = async () => {
    if (!isAdmin) return;
    setOk(""); setError("");
    const d = Number(limit), c = Number(calls);
    if (!Number.isInteger(d) || d < 1 || d > 1000) return setError("Companies per day must be between 1 and 1000.");
    if (!Number.isInteger(c) || c < 1 || c > 20) return setError("Searches per day must be between 1 and 20.");
    setSaving(true);
    try {
      const r = await api.put("/api/settings", { daily_limit: d, max_calls_per_day: c });
      setUsage(r.usage);
      setOk(`Saved — ${d} companies/day, ${c} searches/day.`);
      onSaved?.();
    } catch (e) { setError(e.message); }
    setSaving(false);
  };

  if (!usage) return error ? <div className="km-error">{error}</div> : <div className="km-center">Loading settings…</div>;

  const bonus = usage.extra_calls > 0;
  return (
    <>
      {error && <div className="km-error">{error}</div>}
      {ok && <div className="km-success">{ok}</div>}

      <div className="km-settings-grid">
        <div className="km-panel full">
          <div className="km-panel-title">Daily Extraction Limit</div>
          <p className="km-muted" style={{ marginTop: -8, marginBottom: 16 }}>
            {isAdmin
              ? "Controls the maximum companies that can be scraped per day, and how many separate searches a user can run in that day."
              : "These limits come with your plan. To change them, please contact support."}
          </p>
          <div className="km-form-row">
            <div className="km-field">
              <label>Companies per day</label>
              <input type="number" min="1" max="1000" step="10" value={limit} disabled={!isAdmin} onChange={(e) => setLimit(e.target.value)} />
              <div className="km-hint">Total companies that can be extracted across all searches today.</div>
            </div>
            <div className="km-field">
              <label>Searches per day</label>
              <input type="number" min="1" max="20" step="1" value={calls} disabled={!isAdmin} onChange={(e) => setCalls(e.target.value)} />
              <div className="km-hint">Number of separate search runs allowed per day.</div>
            </div>
          </div>
          {isAdmin && <button className="km-btn km-btn-primary" disabled={saving} onClick={save}>{saving ? "Saving…" : "Save Settings"}</button>}
        </div>

        <div className="km-panel">
          <div className="km-panel-title">Today's Usage</div>
          <div className="km-stat-grid" style={{ marginBottom: 0 }}>
            <div className="km-card km-stat">
              <div className="km-stat-label">Used Today</div>
              <div className="km-stat-value">{usage.used}</div>
              <div className="km-muted">of {usage.daily_limit}</div>
            </div>
            <div className="km-card km-stat">
              <div className="km-stat-label">Searches Used</div>
              <div className="km-stat-value">{usage.calls}</div>
              <div className="km-muted">
                of {usage.total_calls_allowed}{bonus ? ` (base ${usage.max_calls_per_day} + ${usage.extra_calls} extra)` : ""}
              </div>
            </div>
          </div>
        </div>

        <div className="km-panel">
          <div className="km-panel-title">System Information</div>
          <div className="km-info-list">
            <div><span>Scraper Status</span><strong>Ready</strong></div>
            <div><span>Daily Company Limit</span><strong>{usage.daily_limit}</strong></div>
            <div><span>Daily Search Limit (base)</span><strong>{usage.max_calls_per_day}</strong></div>
            <div><span>Extra Searches Auto-Granted Today</span><strong>{usage.extra_calls}</strong></div>
            <div><span>Companies Remaining Today</span><strong>{usage.remaining_today}</strong></div>
            <div><span>Searches Remaining Today</span><strong>{usage.calls_left}</strong></div>
          </div>
        </div>
      </div>
      <p className="km-muted" style={{ marginTop: 14 }}>Usage resets automatically at midnight (00:00).</p>
    </>
  );
}

// ======================================================================
// Page: Account (profile, password, plan and usage)
// ======================================================================

function Account({ refreshKey }) {
  const stored = JSON.parse(sessionStorage.getItem("user") || "null");
  const [info, setInfo] = useState(null);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const [profile, setProfile] = useState({ username: stored?.username || "", email: stored?.email || "", current_password: "" });
  const [pw, setPw] = useState({ current_password: "", new_password: "", confirm: "" });
  const [busy, setBusy] = useState("");

  useEffect(() => {
    api.get("/api/account")
      .then((d) => {
        setInfo(d);
        setProfile((p) => ({ ...p, username: d.user.username, email: d.user.email }));
      })
      .catch((e) => setError(e.message));
  }, [refreshKey]);

  const saveTokens = (r) => {
    if (r.access_token) sessionStorage.setItem("access_token", r.access_token);
    if (r.refresh_token) sessionStorage.setItem("refresh_token", r.refresh_token);
  };

  const saveProfile = async () => {
    setError(""); setOk("");
    if (!profile.current_password) return setError("Enter your current password to save changes.");
    setBusy("profile");
    try {
      const r = await api.post("/api/account/profile", profile);
      saveTokens(r);
      sessionStorage.setItem("user", JSON.stringify(r.user));
      setOk(r.message);
      setTimeout(() => window.location.reload(), 600); // so the name at the top updates
    } catch (e) { setError(e.message); }
    setBusy("");
  };

  const savePassword = async () => {
    setError(""); setOk("");
    if (pw.new_password.length < 8) return setError("New password must contain at least 8 characters.");
    if (pw.new_password !== pw.confirm) return setError("The two new passwords are not the same.");
    setBusy("password");
    try {
      const r = await api.post("/api/account/password", { current_password: pw.current_password, new_password: pw.new_password });
      saveTokens(r);
      setPw({ current_password: "", new_password: "", confirm: "" });
      setOk("Password changed. You were logged out of all your other devices.");
    } catch (e) { setError(e.message); }
    setBusy("");
  };

  const u = info?.usage;
  const sub = info?.subscription;
  const bar = (used, total) => (
    <span className="km-score-bar" style={{ width: "100%", display: "block", marginTop: 8 }}>
      <i className="high" style={{ width: `${Math.min(100, total ? (used / total) * 100 : 0)}%` }} />
    </span>
  );

  return (
    <div className="km-stack">
      {error && <div className="km-error">{error}</div>}
      {ok && <div className="km-success">{ok}</div>}

      <div className="km-panel">
        <div className="km-panel-title">Your Plan &amp; Usage</div>
        {!u ? <div className="km-center">Loading…</div> : (
          <>
            <div className="km-info-list" style={{ marginBottom: 14 }}>
              <div><span>Current plan</span><strong>{sub ? sub.plan_name : "Custom limits"}</strong></div>
              {sub && <div><span>Billing</span><strong>{sub.billing === "yearly" ? "Yearly" : "Monthly"}</strong></div>}
              {sub?.expires_on && (
                <div>
                  <span>{sub.expired ? "Expired on" : "Valid until"}</span>
                  <strong style={{ color: sub.expired ? "#c0392b" : undefined }}>
                    {sub.expires_on}{!sub.expired && sub.days_left != null ? ` (${sub.days_left} days left)` : ""}
                  </strong>
                </div>
              )}
            </div>
            {sub?.expired && <div className="km-error" style={{ marginBottom: 14 }}>Your plan has expired, so new searches are blocked. Please contact support to renew.</div>}
            <section className="km-stat-grid" style={{ marginBottom: 0 }}>
              <div className="km-card km-stat">
                <div className="km-stat-label">Leads used today</div>
                <div className="km-stat-value">{u.used} / {u.daily_limit}</div>
                {bar(u.used, u.daily_limit)}
                <div className="km-muted">{u.remaining_today} remaining</div>
              </div>
              <div className="km-card km-stat">
                <div className="km-stat-label">Searches used today</div>
                <div className="km-stat-value">{u.calls} / {u.total_calls_allowed}</div>
                {bar(u.calls, u.total_calls_allowed)}
                <div className="km-muted">{u.calls_left} remaining</div>
              </div>
            </section>
            <p className="km-muted" style={{ marginTop: 12 }}>
              Your limits come with your plan. They reset every day at midnight. To get more, please contact support.
            </p>
          </>
        )}
      </div>

      {(info?.plans || []).length > 0 && (
        <div className="km-panel">
          <div className="km-panel-title">Available Plans</div>
          <div className="km-leads-wrap">
            <table className="km-table-plain">
              <thead><tr><th>Plan</th><th>Leads / day</th><th>Searches / day</th><th>Monthly</th><th>Yearly</th></tr></thead>
              <tbody>
                {info.plans.map((p) => (
                  <tr key={p.id}>
                    <td><strong>{p.name}</strong>{sub?.plan_id === p.id && <span className="km-badge user" style={{ marginLeft: 6 }}>Your plan</span>}</td>
                    <td>{p.daily_limit}</td><td>{p.max_calls_per_day}</td>
                    <td>₹{Number(p.price_monthly).toLocaleString("en-IN")}</td>
                    <td>₹{Number(p.price_yearly).toLocaleString("en-IN")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="km-muted" style={{ marginTop: 10 }}>To change or renew your plan, please contact support.</p>
        </div>
      )}

      <div className="km-panel">
        <div className="km-panel-title">Profile</div>
        <div className="km-form-row">
          <div className="km-field">
            <label>Username</label>
            <input value={profile.username} onChange={(e) => setProfile({ ...profile, username: e.target.value })} />
          </div>
          <div className="km-field">
            <label>Email</label>
            <input type="email" value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} />
          </div>
          <div className="km-field">
            <label>Current password</label>
            <input type="password" autoComplete="current-password" value={profile.current_password}
              onChange={(e) => setProfile({ ...profile, current_password: e.target.value })} />
            <div className="km-hint">Needed to confirm it is really you.</div>
          </div>
        </div>
        <button className="km-btn km-btn-primary" disabled={busy === "profile"} onClick={saveProfile}>
          {busy === "profile" ? "Saving…" : "Save Profile"}
        </button>
      </div>

      <div className="km-panel">
        <div className="km-panel-title">Change Password</div>
        <div className="km-form-row">
          <div className="km-field">
            <label>Current password</label>
            <input type="password" autoComplete="current-password" value={pw.current_password}
              onChange={(e) => setPw({ ...pw, current_password: e.target.value })} />
          </div>
          <div className="km-field">
            <label>New password</label>
            <input type="password" autoComplete="new-password" value={pw.new_password}
              onChange={(e) => setPw({ ...pw, new_password: e.target.value })} />
            <div className="km-hint">At least 8 characters.</div>
          </div>
          <div className="km-field">
            <label>Repeat new password</label>
            <input type="password" autoComplete="new-password" value={pw.confirm}
              onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
          </div>
        </div>
        <button className="km-btn km-btn-primary" disabled={busy === "password"} onClick={savePassword}>
          {busy === "password" ? "Saving…" : "Change Password"}
        </button>
      </div>
    </div>
  );
}

// ======================================================================
// Page: History
// ======================================================================

function DayBars({ days }) {
  if (days.length === 0) return <div className="km-empty">No searches yet.</div>;
  const max = Math.max(...days.map((d) => d.count), 1);
  const w = 640, h = 170, bw = Math.min(34, (w - 40) / days.length - 8);
  return (
    <svg viewBox={`0 0 ${w} ${h + 26}`} className="km-bars" role="img" aria-label="Leads per day">
      <line x1="20" y1={h} x2={w - 10} y2={h} stroke="#eee6df" />
      {days.map((d, i) => {
        const x = 30 + i * ((w - 50) / days.length);
        const bh = (d.count / max) * (h - 26);
        return (
          <g key={d.date}>
            <rect x={x} y={h - bh} width={bw} height={bh} rx="4" fill="#ff690d" opacity=".9"><title>{`${d.date}: ${d.count}`}</title></rect>
            <text x={x + bw / 2} y={h - bh - 6} textAnchor="middle" fontSize="10" fill="#58443a">{d.count}</text>
            <text x={x + bw / 2} y={h + 16} textAnchor="middle" fontSize="10" fill="#76665d">{d.date.slice(5)}</text>
          </g>
        );
      })}
    </svg>
  );
}

function History({ refreshKey }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [shown, setShown] = useState(25);

  useEffect(() => {
    let off = false;
    api.get("/api/history")
      .then((d) => { if (!off) { setRows(d.history); setError(""); } })
      .catch((e) => !off && setError(e.message));
    return () => { off = true; };
  }, [refreshKey]);

  const stats = useMemo(() => {
    const r = rows || [];
    const leads = r.reduce((s, x) => s + (x.count || 0), 0);
    const dups = r.reduce((s, x) => s + (x.duplicate || 0), 0);
    return [
      ["Total Searches", nf(r.length), "all time"],
      ["Leads Collected", nf(leads), "new companies added"],
      ["Duplicates Skipped", nf(dups), "already scraped before"],
      ["Avg per Search", r.length ? nf(Math.round(leads / r.length)) : "0", "new leads"],
    ];
  }, [rows]);

  const days = useMemo(() => {
    const byDay = {};
    (rows || []).forEach((x) => { byDay[x.date] = (byDay[x.date] || 0) + (x.count || 0); });
    return Object.keys(byDay).sort().slice(-14).map((date) => ({ date, count: byDay[date] }));
  }, [rows]);

  if (error && !rows) return <div className="km-error">{error}</div>;
  if (!rows) return <div className="km-center">Loading history…</div>;

  return (
    <div className="km-stack">
      {error && <div className="km-error">{error}</div>}
      <section className="km-stat-grid" style={{ marginBottom: 0 }}>
        {stats.map(([label, value, sub]) => (
          <div className="km-card km-stat" key={label}>
            <div className="km-stat-label">{label}</div>
            <div className="km-stat-value">{value}</div>
            <div className="km-muted">{sub}</div>
          </div>
        ))}
      </section>

      <div className="km-panel">
        <div className="km-panel-title">Leads per Day (last 14 days with searches)</div>
        <DayBars days={days} />
      </div>

      <div className="km-panel">
        <div className="km-panel-title">Search History</div>
        {rows.length === 0 ? (
          <div className="km-empty">No searches yet — run one from the Search page.</div>
        ) : (
          <>
            <div className="km-leads-wrap">
              <table className="km-table-plain">
                <thead>
                  <tr><th>Date</th><th>Time</th><th>Keyword</th><th>Location</th><th className="num">New Leads</th><th className="num">Duplicates</th></tr>
                </thead>
                <tbody>
                  {rows.slice(0, shown).map((r, i) => (
                    <tr key={i}>
                      <td>{r.date}</td>
                      <td>{r.time || <span className="km-dim">—</span>}</td>
                      <td>{r.keyword || <span className="km-dim">—</span>}</td>
                      <td>{r.location || <span className="km-dim">—</span>}</td>
                      <td className="num"><strong>{nf(r.count)}</strong></td>
                      <td className="num">{nf(r.duplicate)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {shown < rows.length && (
              <div className="km-more">
                <button className="km-btn" onClick={() => setShown(shown + 25)}>Show more ({rows.length - shown} left)</button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ======================================================================
// Page: Enrichment
// ======================================================================

function Enrichment({ refreshKey }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let off = false;
    api.get("/api/enrichment")
      .then((x) => { if (!off) { setD(x); setError(""); } })
      .catch((e) => !off && setError(e.message));
    return () => { off = true; };
  }, [refreshKey]);

  if (error && !d) return <div className="km-error">{error}</div>;
  if (!d) return <div className="km-center">Loading enrichment…</div>;
  if (d.total === 0) return <div className="km-empty">No leads yet — run a search first.</div>;

  return (
    <div className="km-stack">
      <section className="km-stat-grid" style={{ marginBottom: 0 }}>
        <div className="km-card km-stat">
          <div className="km-stat-label">Total Leads</div>
          <div className="km-stat-value">{nf(d.total)}</div>
          <div className="km-muted">in database</div>
        </div>
        <div className="km-card km-stat">
          <div className="km-stat-label">Average Coverage</div>
          <div className="km-stat-value">{d.average_coverage}%</div>
          <div className="km-muted">across 6 data fields</div>
        </div>
        <div className="km-card km-stat">
          <div className="km-stat-label">Full Contact Details</div>
          <div className="km-stat-value">{nf(d.complete_contacts.count)}</div>
          <div className="km-muted">{d.complete_contacts.percent}% have email + phone + director</div>
        </div>
        <div className="km-card km-stat">
          <div className="km-stat-label">High Priority</div>
          <div className="km-stat-value">{nf(d.priority.High)}</div>
          <div className="km-muted">Medium {nf(d.priority.Medium)} · Low {nf(d.priority.Low)}</div>
        </div>
      </section>

      <div className="km-two">
        <div className="km-panel">
          <div className="km-panel-title">Enrichment Success</div>
          <div className="km-enrichment">
            {d.fields.map((f) => (
              <div key={f.key}>
                <div className="km-progress-head"><span>{f.label}</span><strong>{f.percent}%</strong></div>
                <div className="km-progress"><span style={{ width: `${f.percent}%` }} /></div>
                <span className="km-table-progress-label">{nf(f.found)} / {nf(f.total)} found</span>
              </div>
            ))}
          </div>
        </div>

        <div className="km-panel">
          <div className="km-panel-title">Coverage by Source</div>
          <div className="km-leads-wrap">
            <table className="km-table-plain">
              <thead><tr><th>Source</th><th className="num">Leads</th><th className="num">Email</th><th className="num">Phone</th><th className="num">Director</th></tr></thead>
              <tbody>
                {d.by_source.map((s) => (
                  <tr key={s.source}>
                    <td><strong>{s.source}</strong></td>
                    <td className="num">{nf(s.count)}</td>
                    <td className="num">{s.count ? `${s.email}%` : "—"}</td>
                    <td className="num">{s.count ? `${s.phone}%` : "—"}</td>
                    <td className="num">{s.count ? `${s.director}%` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="km-hint">Source: Website if a website was found, else LinkedIn, else Google Maps.</p>
        </div>
      </div>

      <div className="km-panel">
        <div className="km-panel-title">Leads Missing the Most Data ({nf(d.attention_total)} leads have gaps)</div>
        <div className="km-leads-wrap">
          <table className="km-table-plain">
            <thead><tr><th>S.No</th><th>Company</th><th>Missing</th></tr></thead>
            <tbody>
              {d.attention.map((a) => (
                <tr key={a.id}>
                  <td>{a.id}</td>
                  <td><strong>{a.company || "—"}</strong></td>
                  <td>{a.missing.map((m) => <span className="km-chip" key={m}>{m}</span>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ======================================================================
// Page: Admin
// ======================================================================

function Admin({ refreshKey }) {
  const me = JSON.parse(sessionStorage.getItem("user") || "null");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [ok, setOk] = useState("");
  const [busyId, setBusyId] = useState(null);
  const [edit, setEdit] = useState(null); // { id, username, daily_limit, max_calls_per_day }
  const [query, setQuery] = useState("");
  const [planList, setPlanList] = useState([]);
  const [messages, setMessages] = useState([]);
  const [assign, setAssign] = useState(null); // { id, username, plan_id, billing, expires_on }

  const load = useCallback(() => {
    Promise.all([api.get("/api/admin/clients"), api.get("/api/admin/plans"), api.get("/api/admin/messages")])
      .then(([d, p, m]) => { setData(d); setPlanList(p.plans); setMessages(m.messages); setError(""); })
      .catch((e) => setError(e.message));
  }, []);
  useEffect(load, [load, refreshKey]);

  const run = async (id, work) => {
    setBusyId(id); setOk(""); setError("");
    let done = false;
    try { const r = await work(); setOk(r.message); load(); done = true; }
    catch (e) { setError(e.message); }
    setBusyId(null);
    return done;
  };

  const toggleActive = (c) => {
    const turnOff = c.is_active;
    const q = turnOff
      ? `Deactivate ${c.username}? They will be logged out at once and cannot log in until you activate them again. Their data is kept.`
      : `Activate ${c.username}?`;
    if (!window.confirm(q)) return;
    run(c.id, () => api.post(`/api/admin/users/${c.id}/active`, { active: !turnOff }));
  };

  const forceLogout = (c) => {
    if (!window.confirm(`Force ${c.username} to log out on all devices?`)) return;
    run(c.id, () => api.post(`/api/admin/users/${c.id}/logout`));
  };

  const saveAssign = () => {
    if (!assign.plan_id) { setError("Choose a plan."); return; }
    run(assign.id, () => api.post(`/api/admin/users/${assign.id}/plan`, {
      plan_id: Number(assign.plan_id), billing: assign.billing, expires_on: assign.expires_on || null,
    })).then((done) => { if (done) setAssign(null); });
  };

  const removePlan = (c) => {
    if (!window.confirm(`Remove the plan from ${c.username}? Their limits stay as they are and the expiry date is removed.`)) return;
    run(c.id, () => api.post(`/api/admin/users/${c.id}/plan/remove`));
  };

  const deleteMessage = (m) => {
    if (!window.confirm(`Delete the message from ${m.name}?`)) return;
    run(`msg${m.id}`, () => api.post(`/api/admin/messages/${m.id}/delete`));
  };

  const savePlan = (p) => {
    run(`plan${p.id}`, () => api.post(`/api/admin/plans/${p.id}`, {
      name: p.name, daily_limit: Number(p.daily_limit), max_calls_per_day: Number(p.max_calls_per_day),
      price_monthly: Number(p.price_monthly), price_yearly: Number(p.price_yearly), is_active: !!p.is_active,
    }));
  };

  const changePlanField = (id, field, value) =>
    setPlanList((list) => list.map((p) => (p.id === id ? { ...p, [field]: value } : p)));

  const saveLimits = () => {
    const daily = Number(edit.daily_limit);
    const calls = Number(edit.max_calls_per_day);
    if (!Number.isInteger(daily) || daily < 1 || daily > 10000) { setError("Daily leads must be a whole number from 1 to 10000."); return; }
    if (!Number.isInteger(calls) || calls < 1 || calls > 100) { setError("Searches per day must be a whole number from 1 to 100."); return; }
    run(edit.id, () => api.post(`/api/admin/users/${edit.id}/limits`, { daily_limit: daily, max_calls_per_day: calls }))
      .then((done) => { if (done) setEdit(null); });
  };

  if (me?.role !== "admin") return <div className="km-error">Access denied. Admin privileges are required.</div>;

  const sm = data?.summary;
  const q = query.trim().toLowerCase();
  const clients = (data?.clients || []).filter((c) => !q || c.username.toLowerCase().includes(q) || c.email.toLowerCase().includes(q));

  return (
    <div className="km-stack">
      {error && <div className="km-error">{error}</div>}
      {ok && <div className="km-success">{ok}</div>}

      {sm && (
        <section className="km-stat-grid">
          {[
            ["Clients", sm.clients, `${sm.active_clients} active`],
            ["Total Leads", sm.total_leads, "all clients"],
            ["Leads Today", sm.leads_today, "all clients"],
            ["Searches Today", sm.searches_today, "all clients"],
          ].map(([label, value, sub]) => (
            <div className="km-card km-stat" key={label}>
              <div className="km-stat-label">{label}</div>
              <div className="km-stat-value">{value}</div>
              <div className="km-muted">{sub}</div>
            </div>
          ))}
        </section>
      )}

      <div className="km-panel">
        <div className="km-panel-title">Clients</div>
        <div className="km-field" style={{ marginBottom: 12, maxWidth: 360 }}>
          <input className="km-input" placeholder="Search name or email…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {!data ? <div className="km-center">Loading clients…</div> : (
          <div className="km-leads-wrap">
            <table className="km-table-plain">
              <thead>
                <tr>
                  <th>ID</th><th>Username</th><th>Email</th><th>Status</th><th>Plan</th><th>Leads</th>
                  <th>Today (leads)</th><th>Today (searches)</th><th>Searches</th><th>Last search</th><th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {clients.map((c) => {
                  const self = c.id === data.me;
                  const isAdmin = c.role === "admin";
                  const callsAllowed = c.max_calls_per_day + c.extra_calls;
                  return (
                    <tr key={c.id}>
                      <td>{c.id}</td>
                      <td><strong>{c.username}</strong>{isAdmin && <span className="km-badge admin" style={{ marginLeft: 6 }}>admin</span>}{self && <span className="km-dim"> (you)</span>}</td>
                      <td>{c.email}</td>
                      <td><span className={`km-badge ${c.is_active ? "user" : "admin"}`}>{c.is_active ? "Active" : "Deactivated"}</span></td>
                      <td>
                        {c.plan_name
                          ? <>{c.plan_name}<div className="km-muted" style={{ color: c.plan_expired ? "#c0392b" : undefined }}>
                              {c.plan_expired ? "Expired " : "Until "}{c.plan_expires_on}</div></>
                          : <span className="km-dim">—</span>}
                      </td>
                      <td>{c.leads}</td>
                      <td>{c.used_today} / {c.daily_limit}</td>
                      <td>{c.calls_today} / {callsAllowed}</td>
                      <td>{c.searches}</td>
                      <td>{c.last_search || <span className="km-dim">—</span>}</td>
                      <td>
                        <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                          <button className="km-btn" disabled={busyId === c.id}
                            onClick={() => setEdit({ id: c.id, username: c.username, daily_limit: c.daily_limit, max_calls_per_day: c.max_calls_per_day })}>Limits</button>
                          <button className="km-btn" disabled={busyId === c.id}
                            onClick={() => setAssign({ id: c.id, username: c.username, plan_id: planList[0]?.id || "", billing: "monthly", expires_on: "" })}>Plan</button>
                          {c.plan_name && <button className="km-btn" disabled={busyId === c.id} onClick={() => removePlan(c)}>Remove plan</button>}
                          <button className="km-btn" disabled={self || busyId === c.id} title={self ? "You cannot deactivate yourself." : ""}
                            onClick={() => toggleActive(c)}>{c.is_active ? "Deactivate" : "Activate"}</button>
                          <button className="km-btn" disabled={self || busyId === c.id}
                            onClick={() => forceLogout(c)}>Force logout</button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
                {clients.length === 0 && <tr><td colSpan={11} className="km-dim">No clients found.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {assign && (
        <div className="km-panel">
          <div className="km-panel-title">Give a plan to {assign.username}</div>
          <div className="km-toolbar">
            <div className="km-field">
              <label>Plan</label>
              <select value={assign.plan_id} onChange={(e) => setAssign({ ...assign, plan_id: e.target.value })}>
                {planList.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.daily_limit} leads/day, {p.max_calls_per_day} searches/day</option>)}
              </select>
            </div>
            <div className="km-field">
              <label>Billing</label>
              <select value={assign.billing} onChange={(e) => setAssign({ ...assign, billing: e.target.value })}>
                <option value="monthly">Monthly (30 days)</option>
                <option value="yearly">Yearly (365 days)</option>
              </select>
            </div>
            <div className="km-field">
              <label>Expiry date (optional)</label>
              <input type="date" value={assign.expires_on} onChange={(e) => setAssign({ ...assign, expires_on: e.target.value })} />
            </div>
            <button className="km-btn km-btn-primary" style={{ height: 40 }} disabled={busyId === assign.id} onClick={saveAssign}>Give plan</button>
            <button className="km-btn" style={{ height: 40 }} onClick={() => setAssign(null)}>Cancel</button>
          </div>
          <p className="km-muted" style={{ marginTop: 10 }}>The plan's limits are applied to the client right away. After the expiry date the client cannot start new searches until you renew.</p>
        </div>
      )}

      {edit && (
        <div className="km-panel">
          <div className="km-panel-title">Limits for {edit.username}</div>
          <div className="km-toolbar">
            <div className="km-field">
              <label>Leads per day</label>
              <input className="km-input" type="number" min="1" max="10000" value={edit.daily_limit}
                onChange={(e) => setEdit({ ...edit, daily_limit: e.target.value })} />
            </div>
            <div className="km-field">
              <label>Searches per day</label>
              <input className="km-input" type="number" min="1" max="100" value={edit.max_calls_per_day}
                onChange={(e) => setEdit({ ...edit, max_calls_per_day: e.target.value })} />
            </div>
            <button className="km-btn km-btn-primary" style={{ height: 40 }} disabled={busyId === edit.id} onClick={saveLimits}>Save limits</button>
            <button className="km-btn" style={{ height: 40 }} onClick={() => setEdit(null)}>Cancel</button>
          </div>
        </div>
      )}

      <div className="km-panel">
        <div className="km-panel-title">Plans</div>
        <div className="km-leads-wrap">
          <table className="km-table-plain">
            <thead><tr><th>Name</th><th>Leads / day</th><th>Searches / day</th><th>Price / month (₹)</th><th>Price / year (₹)</th><th>Visible</th><th></th></tr></thead>
            <tbody>
              {planList.map((p) => (
                <tr key={p.id}>
                  <td><input className="km-input" style={{ width: 130 }} value={p.name} onChange={(e) => changePlanField(p.id, "name", e.target.value)} /></td>
                  <td><input className="km-input" type="number" style={{ width: 90 }} value={p.daily_limit} onChange={(e) => changePlanField(p.id, "daily_limit", e.target.value)} /></td>
                  <td><input className="km-input" type="number" style={{ width: 80 }} value={p.max_calls_per_day} onChange={(e) => changePlanField(p.id, "max_calls_per_day", e.target.value)} /></td>
                  <td><input className="km-input" type="number" style={{ width: 100 }} value={p.price_monthly} onChange={(e) => changePlanField(p.id, "price_monthly", e.target.value)} /></td>
                  <td><input className="km-input" type="number" style={{ width: 110 }} value={p.price_yearly} onChange={(e) => changePlanField(p.id, "price_yearly", e.target.value)} /></td>
                  <td><input type="checkbox" checked={!!p.is_active} onChange={(e) => changePlanField(p.id, "is_active", e.target.checked)} /></td>
                  <td><button className="km-btn" disabled={busyId === `plan${p.id}`} onClick={() => savePlan(p)}>Save</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="km-muted" style={{ marginTop: 10 }}>Changing a plan does not change clients already on it. Use the Plan button on a client to apply it again.</p>
      </div>

      <div className="km-panel">
        <div className="km-panel-title">Website Messages ({messages.length})</div>
        {messages.length === 0 ? <div className="km-muted">No messages from the landing page yet.</div> : (
          <div className="km-leads-wrap">
            <table className="km-table-plain">
              <thead><tr><th>Date</th><th>Name</th><th>Email</th><th>Phone</th><th>Company</th><th>Message</th><th></th></tr></thead>
              <tbody>
                {messages.map((m) => (
                  <tr key={m.id}>
                    <td>{m.created_at}</td>
                    <td><strong>{m.name}</strong></td>
                    <td><a href={`mailto:${m.email}`}>{m.email}</a></td>
                    <td>{m.phone || <span className="km-dim">—</span>}</td>
                    <td>{m.company || <span className="km-dim">—</span>}</td>
                    <td style={{ whiteSpace: "pre-wrap", maxWidth: 420 }}>{m.message}</td>
                    <td><button className="km-btn" disabled={busyId === `msg${m.id}`} onClick={() => deleteMessage(m)}>Delete</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ======================================================================
// Layout: sidebar + top bar + page switch (this is the default export)
// ======================================================================

// ======================================================================
// Page: Insights (analytics)
// ======================================================================

function BarList({ rows, valueKey = "count", labelKey = "name", suffix = "", max }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r[valueKey]));
  if (!rows.length) return <div className="km-empty">No data yet.</div>;
  return (
    <div className="km-barlist">
      {rows.map((r) => (
        <div className="km-barrow" key={r[labelKey]}>
          <span className="km-barlabel" title={r[labelKey]}>{r[labelKey]}</span>
          <span className="km-progress"><span style={{ width: `${(r[valueKey] / top) * 100}%` }} /></span>
          <strong className="km-barvalue">{r[valueKey]}{suffix}</strong>
        </div>
      ))}
    </div>
  );
}

function downloadCsv(name, rows) {
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const blob = new Blob(["﻿" + rows.map((r) => r.map(esc).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

function Insights({ refreshKey }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let off = false;
    api.get("/api/insights")
      .then((x) => { if (!off) { setD(x); setError(""); } })
      .catch((e) => !off && setError(e.message));
    return () => { off = true; };
  }, [refreshKey]);

  if (error && !d) return <div className="km-error">{error}</div>;
  if (!d) return <div className="km-center">Loading insights…</div>;
  if (d.total === 0) return <div className="km-empty">No leads yet — run a search first.</div>;

  const priorityRows = ["High", "Medium", "Low"].map((p) => ({ name: p, count: d.priority[p] }));
  const contactRows = Object.entries(d.contact).map(([k, v]) => ({ name: k[0].toUpperCase() + k.slice(1), count: v.percent }));
  const maxDay = Math.max(1, ...d.over_time.map((x) => x.count));

  const exportReport = () => {
    const rows = [["Lead Insights Report"], ["Total leads", d.total], ["Average score", d.avg_score], [],
      ["Priority", "Leads"], ...priorityRows.map((r) => [r.name, r.count]), [],
      ["Industry", "Leads", "Avg score", "High priority"], ...d.by_industry.map((r) => [r.name, r.count, r.avg_score, r.high]), [],
      ["City", "Leads", "Avg score", "High priority"], ...d.by_location.map((r) => [r.name, r.count, r.avg_score, r.high]), [],
      ["Date", "New leads"], ...d.over_time.map((r) => [r.date, r.count]), [],
      ["Contact detail", "% of leads"], ...contactRows.map((r) => [r.name, r.count])];
    downloadCsv("lead_insights_report.csv", rows);
  };

  return (
    <div className="km-stack">
      <section className="km-stat-grid">
        {[
          ["Total leads", d.total, "in database"],
          ["Average score", `${d.avg_score}/100`, "all leads"],
          ["High priority", d.priority.High, `Medium ${d.priority.Medium} · Low ${d.priority.Low}`],
          ["With email", `${d.contact.email.percent}%`, `${d.contact.email.count} of ${d.total}`],
        ].map(([label, value, sub]) => (
          <div className="km-card km-stat" key={label}>
            <div className="km-stat-label">{label}</div>
            <div className="km-stat-value">{value}</div>
            <div className="km-muted">{sub}</div>
          </div>
        ))}
      </section>

      <div className="km-two">
        <section className="km-panel"><h3 className="km-panel-title">Priority</h3><BarList rows={priorityRows} /></section>
        <section className="km-panel"><h3 className="km-panel-title">Contact details available</h3><BarList rows={contactRows} suffix="%" max={100} /></section>
      </div>

      <div className="km-two">
        <section className="km-panel">
          <h3 className="km-panel-title">Leads by industry</h3>
          <BarList rows={d.by_industry} />
          <p className="km-hint">Industry is saved for leads from new searches. Older leads show as Unknown.</p>
        </section>
        <section className="km-panel">
          <h3 className="km-panel-title">Leads by city</h3>
          <BarList rows={d.by_location} />
        </section>
      </div>

      <section className="km-panel">
        <h3 className="km-panel-title">New leads over time (last 30 days with data)</h3>
        <div className="km-daybars">
          {d.over_time.map((x) => (
            <div className="km-daycol" key={x.date} title={`${x.date}: ${x.count}`}>
              <span style={{ height: `${(x.count / maxDay) * 100}%` }} />
              <small>{x.date.slice(5)}</small>
            </div>
          ))}
        </div>
      </section>

      <section className="km-panel">
        <h3 className="km-panel-title">
          <span>High priority leads that still miss details</span>
          <button className="km-btn" onClick={exportReport}>⬇ Export report (CSV)</button>
        </h3>
        {d.hot_missing.length === 0
          ? <div className="km-empty">Great — every high priority lead is complete.</div>
          : (
            <table className="km-table-plain">
              <thead><tr><th>Company</th><th className="num">Score</th><th>Missing</th></tr></thead>
              <tbody>
                {d.hot_missing.map((r) => (
                  <tr key={r.id}>
                    <td><strong>{r.company}</strong></td>
                    <td className="num">{r.score}</td>
                    <td>{r.missing.map((m) => <span className="km-chip" key={m}>{m}</span>)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </section>
    </div>
  );
}

const PAGES = {
  Dashboard: { icon: "⌂", subtitle: "Lead Analysis · Company Scoring · Priority Identification" },
  Leads: { icon: "♧", subtitle: "All extracted leads" },
  Enrichment: { icon: "◉", subtitle: "Email, phone, director and LinkedIn coverage" },
  Search: { icon: "⌕", subtitle: "Find and extract new leads" },
  History: { icon: "◷", subtitle: "Past searches" },
  Insights: { icon: "◔", subtitle: "Lead analytics: score, industry, city and contact coverage" },
  Reports: { icon: "▤", subtitle: "Create and manage your report dashboards" },
  Settings: { icon: "⚙", subtitle: "Configure daily extraction limits" },
  Account: { icon: "☺", subtitle: "Your profile, password, plan and usage" },
  "AI Assistant": { icon: "✦", subtitle: "Chat, ask questions, or paste a company website link" },
  Admin: { icon: "♛", subtitle: "Administration · User Management", adminOnly: true },
};


// Sidebar icons (inline SVG, they take the text colour)
const ICONS = {
  Dashboard: (a) => (<><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" fill={a ? "currentColor" : "none"} /></>),
  Leads: (a) => (<><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" /></>),
  Enrichment: (a) => (<><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4.5" fill="currentColor" /></>),
  Search: (a) => (<><circle cx="14" cy="10" r="6.5" /><path d="M9.5 14.5 4 20" /></>),
  History: (a) => (<><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>),
  Insights: (a) => (<><path d="M21 12a9 9 0 1 1-9-9v9z" /><path d="M15 3.5A9 9 0 0 1 20.5 9H15z" /></>),
  Reports: (a) => (<><path d="M4 20V4" /><path d="M4 20h16" /><path d="M9 16v-5" /><path d="M14 16V8" /><path d="M19 16v-3" /></>),
  Account: (a) => (<><circle cx="12" cy="8" r="4" fill={a ? "currentColor" : "none"} /><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7" /></>),
  Settings: (a) => (<><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" /><circle cx="12" cy="12" r="3" /></>),
  "AI Assistant": (a) => (<><path d="M12 2l2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6z" fill="currentColor" /></>),
  Admin: (a) => (<><path d="M12 3 4.5 6v5.5c0 4.5 3.2 8 7.5 9.5 4.3-1.5 7.5-5 7.5-9.5V6z" /><circle cx="12" cy="10" r="2.3" /><path d="M8.2 16c.6-1.8 2.1-2.8 3.8-2.8s3.2 1 3.8 2.8" /></>),
};

function NavIcon({ name, active }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name](active)}
    </svg>
  );
}

// Shows the real error on screen instead of a blank white page.
class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { err: null }; }
  static getDerivedStateFromError(err) { return { err }; }
  componentDidCatch(err, info) { console.error("Dashboard crashed:", err, info); }
  componentDidUpdate(prev) { if (prev.resetKey !== this.props.resetKey && this.state.err) this.setState({ err: null }); }
  render() {
    if (!this.state.err) return this.props.children;
    return (
      <div className="km-error" style={{ margin: 16, whiteSpace: "pre-wrap" }}>
        <strong>This page crashed:</strong> {String(this.state.err.message || this.state.err)}
        {"\n\n"}Most likely the backend (backend/main.py) is returning a different response than this page expects. Press F12 → Console for details.
      </div>
    );
  }
}

export default function Dashboard() {
  let user = null;
  try { user = JSON.parse(sessionStorage.getItem("user") || "null"); } catch { user = null; }
  const isAdmin = user?.role === "admin";
  const names = Object.keys(PAGES).filter((n) => !PAGES[n].adminOnly || isAdmin);

  const [page, setPage] = useState(() => {
    const h = decodeURIComponent(window.location.hash.slice(1));
    return names.includes(h) ? h : "Dashboard";
  });
  const [refreshKey, setRefreshKey] = useState(0);
  const [usage, setUsage] = useState(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem("km_sidebar_collapsed") === "1"; } catch { return false; }
  });
  const toggleSidebar = () => setCollapsed((c) => {
    const next = !c;
    try { localStorage.setItem("km_sidebar_collapsed", next ? "1" : "0"); } catch { /* ignore */ }
    return next;
  });

  const [reportsKey, setReportsKey] = useState(0); // new value = Reports opens at its two options again
  const go = (name) => {
    if (name === "Reports") setReportsKey((k) => k + 1);
    setPage(name);
    window.location.hash = encodeURIComponent(name);
  };

  const loadUsage = useCallback(() => {
    api.get("/api/usage").then(setUsage).catch(() => {});
  }, []);
  useEffect(loadUsage, [loadUsage, refreshKey, page]);

  // "Login successful" toast: shown once right after login, hides by itself
  const [toast, setToast] = useState(() => {
    try {
      if (sessionStorage.getItem("km_login_toast")) {
        sessionStorage.removeItem("km_login_toast");
        return `Login successful${user?.username ? ` — welcome, ${user.username}` : ""}`;
      }
    } catch { /* ignore */ }
    return "";
  });
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(""), 3000);
    return () => clearTimeout(t);
  }, [toast]);

  const [confirmLogout, setConfirmLogout] = useState(false);
  const logout = () => { setMenuOpen(false); setConfirmLogout(true); };
  const refresh = () => setRefreshKey((k) => k + 1);


  return (
    <div className={`km-app ${collapsed ? "collapsed" : ""}`}>
      <aside className="km-sidebar">
        <div className="km-brand" style={{ justifyContent: collapsed ? "center" : "flex-start", padding: collapsed ? "2px 0 18px" : "4px 6px 18px", gap: 0 }}>
          {collapsed ? (
            <div
              role="img"
              aria-label="Kunash Media"
              style={{
                width: 40,
                height: 46,
                backgroundImage: `url(${logoFull})`,
                backgroundRepeat: "no-repeat",
                backgroundSize: "147px auto",
                backgroundPosition: "-5px -5px",
              }}
            />
          ) : (
            <img src={logoFull} alt="Kunash Media" style={{ display: "block", width: "100%", maxWidth: 205, height: "auto" }} />
          )}
        </div>

        <nav className="km-nav">
          {names.map((n) => (
            <button key={n} className={page === n ? "active" : ""} onClick={() => go(n)} title={collapsed ? n : undefined}>
              <span className="km-nav-icon"><NavIcon name={n} active={page === n} /></span>
              <span className="km-nav-label">{n}</span>
            </button>
          ))}
        </nav>

        <div className="km-sidebar-bottom">
          <button className="km-collapse-btn" onClick={toggleSidebar} title={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
            <span className="km-collapse-icon">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M11 17l-5-5 5-5" /><path d="M18 17l-5-5 5-5" />
              </svg>
            </span>
            <span className="km-nav-label">Collapse</span>
          </button>
          <svg className="km-wave" viewBox="0 0 240 70" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="kmWaveBack" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#ffd2ae" stopOpacity=".8" />
                <stop offset="1" stopColor="#ffe3cd" stopOpacity=".95" />
              </linearGradient>
              <linearGradient id="kmWaveFront" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#ffe0c6" stopOpacity=".9" />
                <stop offset="1" stopColor="#fff0e2" stopOpacity="1" />
              </linearGradient>
            </defs>
            <path d="M0 32 C30 12 62 12 92 28 S152 52 188 32 S226 12 240 24 V70 H0 Z" fill="url(#kmWaveBack)" />
            <path d="M0 46 C28 30 62 30 96 44 S156 62 192 46 S226 34 240 42 V70 H0 Z" fill="url(#kmWaveFront)" />
          </svg>
        </div>
      </aside>

      <main className="km-main">
        <header className="km-top">
          <div>
            <h1 className="km-title">{page}</h1>
            <div className="km-subtitle">{PAGES[page].subtitle}</div>
          </div>
          <div className="km-top-actions">
            <Notifications usage={usage} refreshKey={refreshKey} />
            <div className="km-user-wrap">
              <button className="km-user" onClick={() => setMenuOpen((o) => !o)}>
                <span className="km-avatar">{(user?.username || "U")[0].toUpperCase()}</span>
                <span>{user?.username || "User"}</span>
              </button>
              {menuOpen && (
                <div className="km-user-menu">
                  <button onClick={() => { setMenuOpen(false); go("Account"); }}>My Account</button>
                  <button onClick={logout}>Logout</button>
                </div>
              )}
            </div>
          </div>
        </header>

        <div className="km-content">
          <ErrorBoundary resetKey={page}>
          {page === "Dashboard" && <DashboardHome refreshKey={refreshKey} onViewLeads={() => go("Leads")} />}
          {page === "Leads" && <Leads refreshKey={refreshKey} />}
          {page === "Search" && <Search refreshKey={refreshKey} onUsageChanged={loadUsage} onViewLeads={() => go("Leads")} />}
          {page === "Settings" && <Settings refreshKey={refreshKey} onSaved={refresh} />}
          {page === "Account" && <Account refreshKey={refreshKey} />}
          {page === "Enrichment" && <Enrichment refreshKey={refreshKey} />}
          {page === "History" && <History refreshKey={refreshKey} />}
          {page === "AI Assistant" && <AIAssistant />}
          {page === "Insights" && <Insights refreshKey={refreshKey} />}
          {page === "Reports" && <Reports key={reportsKey} />}
          {page === "Admin" && <Admin refreshKey={refreshKey} />}
          </ErrorBoundary>
        </div>
      </main>

      {toast && (
        <div className="km-toast" role="status">
          <span className="km-toast-icon">✓</span>{toast}
        </div>
      )}

      {confirmLogout && (
        <div className="km-modal-overlay" onClick={() => setConfirmLogout(false)}>
          <div className="km-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="km-modal-icon">⎋</div>
            <h3>Log out?</h3>
            <p>Are you sure you want to log out?</p>
            <div className="km-modal-actions">
              <button className="km-btn" onClick={() => setConfirmLogout(false)}>No</button>
              <button className="km-btn km-btn-primary" onClick={() => api.logout()}>Yes, Logout</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}