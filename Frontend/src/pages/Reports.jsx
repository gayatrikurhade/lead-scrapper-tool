import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api";
import "./Reports.css";

/*  Reading files and preparing chart data  */
const CHART_TYPES = [
  { id: "bar", label: "Bar Chart" },
  { id: "line", label: "Line Chart" },
  { id: "pie", label: "Pie Chart" },
  { id: "column", label: "Column Chart" },
  { id: "area", label: "Area Chart" },
  { id: "funnel", label: "Funnel Chart" },
  { id: "gauge", label: "Gauge (Percent)" },
  { id: "radar", label: "Radar Chart" },
  { id: "treemap", label: "Treemap" },
  { id: "table", label: "Table" },
];
const typeLabel = (id) => CHART_TYPES.find((t) => t.id === id).label;

const MAX_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 10000;

/* CSV */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (s[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/* Excel (.xlsx is a zip of XML files) */
async function unzip(buffer) {
  const view = new DataView(buffer);
  let end = buffer.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error("This is not a valid .xlsx file.");
  const files = {};
  let p = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const local = view.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buffer, p + 46, nameLen));
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    files[name] = { method, data: new Uint8Array(buffer, start, size) };
    p += 46 + nameLen + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
  }
  return files;
}

async function readXml(files, name) {
  const f = files[name];
  if (!f) return null;
  const text = f.method === 0
    ? new TextDecoder().decode(f.data)
    : await new Response(new Blob([f.data]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).text();
  return new DOMParser().parseFromString(text, "application/xml");
}

const tags = (node, name) => (node ? Array.from(node.getElementsByTagNameNS("*", name)) : []);
const textOf = (node) => tags(node, "t").filter((t) => t.parentNode.localName !== "rPh").map((t) => t.textContent).join("");

async function parseXlsx(buffer) {
  const files = await unzip(buffer);
  const shared = tags(await readXml(files, "xl/sharedStrings.xml"), "si").map(textOf);

  // which cell styles are dates
  const styles = await readXml(files, "xl/styles.xml");
  const custom = Object.fromEntries(tags(styles, "numFmt").map((f) => [f.getAttribute("numFmtId"), f.getAttribute("formatCode")]));
  const dateStyle = tags(tags(styles, "cellXfs")[0], "xf").map((x) => {
    const id = Number(x.getAttribute("numFmtId"));
    return (id >= 14 && id <= 22) || /[yd]/i.test((custom[id] || "").replace(/"[^"]*"|\[[^\]]*\]/g, ""));
  });

  // first sheet of the workbook
  const book = await readXml(files, "xl/workbook.xml");
  const rels = await readXml(files, "xl/_rels/workbook.xml.rels");
  const first = tags(book, "sheet")[0];
  const rid = first && (first.getAttribute("r:id") || first.getAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "id"));
  const target = tags(rels, "Relationship").find((r) => r.getAttribute("Id") === rid)?.getAttribute("Target") || "worksheets/sheet1.xml";
  const sheet = await readXml(files, target.startsWith("/") ? target.slice(1) : `xl/${target}`);
  if (!sheet) throw new Error("Could not read the first sheet of this Excel file.");

  return tags(sheet, "row").map((r) => {
    const out = [];
    tags(r, "c").forEach((c) => {
      const letters = (c.getAttribute("r") || "").replace(/\d/g, "");
      const col = letters ? [...letters].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1 : out.length;
      const type = c.getAttribute("t");
      const v = tags(c, "v")[0]?.textContent ?? "";
      let value = v;
      if (type === "s") value = shared[Number(v)] ?? "";
      else if (type === "inlineStr") value = textOf(c);
      else if (v !== "" && (!type || type === "n") && dateStyle[Number(c.getAttribute("s"))])
        value = new Date(Math.round((Number(v) - 25569) * 86400000)).toISOString().slice(0, 10);
      out[col] = value;
    });
    return out;
  });
}

async function readDataFile(file) {
  const name = file.name.toLowerCase();
  if (!name.endsWith(".csv") && !name.endsWith(".xlsx")) throw new Error("Please choose a .csv or .xlsx file.");
  if (file.size > MAX_BYTES) throw new Error("File is bigger than 5 MB.");
  const grid = name.endsWith(".csv") ? parseCsv(await file.text()) : await parseXlsx(await file.arrayBuffer());
  const filled = grid.filter((r) => r.some((v) => String(v ?? "").trim() !== ""));
  if (filled.length < 2) throw new Error("This file has no data rows.");
  if (filled.length - 1 > MAX_ROWS) throw new Error(`File has more than ${MAX_ROWS} rows.`);
  const seen = {};
  const columns = Array.from(filled[0], (h, i) => {
    const base = String(h ?? "").trim() || `Column ${i + 1}`;
    seen[base] = (seen[base] || 0) + 1;
    return seen[base] > 1 ? `${base} (${seen[base]})` : base;
  });
  const rows = filled.slice(1).map((r) => Object.fromEntries(columns.map((c, i) => [c, String(r[i] ?? "").trim()])));
  return { fileName: file.name, columns, rows };
}

/*analysing the columns  */
const EMPTY = new Set(["", "n/a", "na", "not found", "not available", "crawler error", "none", "null", "-", "—"]);
const hasValue = (v) => !EMPTY.has(String(v ?? "").trim().toLowerCase());
const toNumber = (v) => {
  const s = String(v).replace(/,/g, "").trim();
  return s !== "" && Number.isFinite(Number(s)) ? Number(s) : null;
};
const toDay = (v) => {
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/.exec(v); // dd-mm-yyyy
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : null;
};

function analyse({ columns, rows }) {
  return columns.map((name) => {
    const values = rows.map((r) => r[name]).filter(hasValue);
    const mostly = (test) => values.length > 0 && values.filter(test).length / values.length >= 0.9;
    const isPhone = /phone|mobile|whatsapp|call|contact|s\.?\s?no|^id$/i.test(name);
    return {
      name,
      filled: values.length,
      unique: new Set(values).size,
      isDate: mostly((v) => toDay(v) !== null),
      isNumber: !isPhone && mostly((v) => toNumber(v) !== null),
    };
  });
}

const FOUND = "found:"; // group by "Found / Not Found"
const FILLED = "filled:"; // how many records have a value, column by column
const isSerial = (name) => /^((s|sr|sl)\.?\s*no\.?|serial.*|id|#)$/i.test(name.trim());

// "used" = what the other charts already show, so that charts do not repeat
function defaultChart(type, data, used = []) {
  const info = analyse(data);
  const base = { type, x: "", agg: "count", y: "" };
  if (type === "table") return { ...base, title: autoTitle(base) };

  const maxGroups = Math.max(12, Math.min(40, Math.floor(data.rows.length / 3)));
  const rank = (name) => {
    const i = [/priority/i, /industry|category|sector|type/i, /city|location|district/i, /state|country|region/i, /status|source|match/i]
      .findIndex((re) => re.test(name));
    return i < 0 ? 9 : i;
  };
  const dates = info.filter((c) => c.isDate && c.unique > 1).map((c) => c.name);
  const ratings = info.filter((c) => /rating|score|year/i.test(c.name) && c.isNumber && c.unique > 1).map((c) => c.name);
  const groups = info
    .filter((c) => !c.isDate && !c.isNumber && !isSerial(c.name)
      && !/phone|mobile|e-?mail|director|owner|name|company|address|web ?site|linkedin|url|link|note|remark/i.test(c.name) && c.unique > 1 && c.unique <= maxGroups)
    .sort((a, b) => rank(a.name) - rank(b.name));
  const categories = groups.map((c) => c.name);
  const many = groups.filter((c) => c.unique >= 3).map((c) => c.name);
  const presence = [/e-?mail/i, /phone|mobile|contact/i, /web ?site/i, /linkedin/i, /director|owner/i]
    .map((re) => info.find((c) => re.test(c.name) && c.filled > 0))
    .filter(Boolean)
    .map((c) => FOUND + c.name);
  const metric = info.find((c) => c.isNumber && !isSerial(c.name) && /reviews|revenue|amount|sales|followers|employees|value/i.test(c.name));

  const options = {
    pie: [...categories, ...presence],
    gauge: [...presence, ...categories],
    bar: [...categories, FILLED, ...presence],
    column: [...ratings, ...categories, ...dates, ...presence, FILLED],
    line: [...dates, ...ratings, FILLED],
    area: [...dates, ...ratings, ...categories, FILLED],
    funnel: [FILLED, ...categories],
    radar: [...many, FILLED],
    treemap: [...many, FILLED, ...categories],
  }[type] || categories;

  // when the first choices are taken, use something that is not on the dashboard yet
  const spare = ["radar", "treemap"].includes(type) ? [] : [...presence, ...categories, FILLED];
  base.x = [...options, ...spare].find((x) => !used.includes(x)) || options[0] || FILLED;
  const canAdd = ["bar", "column", "line", "area"].includes(type) && (dates.includes(base.x) || categories.includes(base.x));
  if (metric && canAdd) Object.assign(base, { agg: "sum", y: metric.name });
  return { ...base, title: autoTitle(base) };
}

function autoTitle({ type, x, agg, y }) {
  if (type === "table") return "Data Table";
  if (!x) return typeLabel(type);
  if (x === FILLED) return "Records Filled in Each Column";
  if (x.startsWith(FOUND)) return `${x.slice(FOUND.length)}: Found vs Not Found`;
  if (agg === "count") return `Records by ${x}`;
  return `${agg === "sum" ? "Total" : "Average"} ${y} by ${x}`;
}

/** Returns [{ label, value }] for one chart. */
function chartData({ type, x, agg, y }, data) {
  if (!x) return [];
  if (x === FILLED) {
    const all = data.columns.filter((c) => !isSerial(c))
      .map((c) => ({ label: c, value: data.rows.filter((r) => hasValue(r[c])).length }));
    if (type === "line" || type === "area") return all.slice(0, 20); // keep the file's column order
    all.sort((a, b) => b.value - a.value);
    return all.slice(0, { pie: 7, funnel: 6, radar: 8, treemap: 12, bar: 6 }[type] || 10);
  }
  const presence = x.startsWith(FOUND);
  const column = presence ? x.slice(FOUND.length) : x;
  if (!data.columns.includes(column)) return [];
  const info = analyse(data).find((c) => c.name === column);
  const isDate = info.isDate && !presence;
  // many different days make an unreadable chart, so group them by month
  const byMonth = isDate && info.unique > 31;
  const groups = new Map();
  data.rows.forEach((row) => {
    const raw = row[column];
    let key;
    if (presence) key = hasValue(raw) ? "Found" : "Not Found";
    else if (!hasValue(raw)) return;
    else key = isDate ? toDay(raw) : raw;
    if (key === null) return;
    if (byMonth) key = key.slice(0, 7);
    const g = groups.get(key) || { sum: 0, n: 0 };
    if (agg === "count") g.n++;
    else {
      const num = hasValue(row[y]) ? toNumber(row[y]) : null;
      if (num === null) return;
      g.sum += num; g.n++;
    }
    groups.set(key, g);
  });
  let list = [...groups].map(([label, g]) => ({
    label,
    value: agg === "count" ? g.n : Math.round((agg === "sum" ? g.sum : g.sum / g.n) * 100) / 100,
  }));

  if (isDate) {
    list.sort((a, b) => a.label.localeCompare(b.label));
    if (type === "line" || type === "area") return list;
    return list.slice(-(type === "pie" ? 7 : 12)); // latest dates only
  }
  if ((type === "line" || type === "area" || type === "column") && info.isNumber)
    return list.sort((a, b) => toNumber(a.label) - toNumber(b.label));
  list.sort((a, b) => b.value - a.value);
  const limit = { pie: 7, funnel: 6, radar: 8, treemap: 12, bar: 6 }[type] || 10; // a bar list must fit inside its tile
  if (list.length <= limit) return list;
  const top = list.slice(0, limit);
  // "Others" only makes sense when the values can be added together
  if (type === "pie" && agg !== "avg")
    top.push({ label: "Others", value: Math.round(list.slice(limit).reduce((s, d) => s + d.value, 0) * 100) / 100 });
  return top;
}

/* Small helpers for drawing  */
const COLORS = ["#f26a0f", "#0f766e", "#f5a623", "#4c3f91", "#d9485f", "#2f9e68", "#7a3214", "#a8998f"];
const short = (s, n = 14) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const inr = (n) => Number(n).toLocaleString("en-IN");

/*  Power BI style report page (fixed 16:9 canvas)  */
const PAGE_W = 1280, PAGE_H = 720; // the standard Power BI page size
const PAD = 14, GAP = 10, BANNER_H = 62, KPI_H = 76, PER_PAGE = 6;
const WEIGHT = { line: 1.7, area: 1.5, table: 2 }; // trend charts and tables get more width
const ORDER = ["line", "pie", "column", "bar", "area", "funnel", "gauge", "treemap", "radar", "table"];
const PLANS = [[1], [2], [1, 2], [2, 2], [2, 3], [3, 3]]; // visuals per row, by number of visuals

// Position of every visual on a page (in canvas pixels)
function layoutPage(types, hasKpi) {
  const top = PAD + BANNER_H + GAP + (hasKpi ? KPI_H + GAP : 0);
  const W = PAGE_W - PAD * 2, H = PAGE_H - top - PAD;
  const rows = PLANS[types.length - 1] || [];
  const rowH = (H - GAP * (rows.length - 1)) / (rows.length || 1);
  const rects = [];
  let next = 0;
  rows.forEach((n, r) => {
    const weights = types.slice(next, next + n).map((t) => WEIGHT[t] || 1);
    const sum = weights.reduce((a, b) => a + b, 0);
    let left = PAD;
    weights.forEach((weight) => {
      const width = ((W - GAP * (n - 1)) * weight) / sum;
      rects.push({ left, top: top + r * (rowH + GAP), width, height: rowH });
      left += width + GAP;
    });
    next += n;
  });
  return rects;
}

// Columns that make good filters (a few repeating values)
function filterColumns(data) {
  return analyse(data)
    .filter((c) => !c.isDate && !c.isNumber && c.unique > 1 && c.unique <= 25 && c.unique < data.rows.length / 2
      && !/phone|mobile|e-?mail|director|owner|name|company|address|web ?site|linkedin|url|link|note|remark/i.test(c.name))
    .slice(0, 3)
    .map((c) => ({ name: c.name, values: [...new Set(data.rows.map((r) => r[c.name]).filter(hasValue))].sort() }));
}

// Title bar of the report page, with filters (slicers)
function Banner({ title, subtitle, slicers, filters, onFilter }) {
  return (
    <div className="km-pbi-banner">
      <div className="km-pbi-banner-title">
        <h2 title={title}>{title}</h2>
        <span title={subtitle}>{subtitle}</span>
      </div>
      {slicers.map((f) => (
        <label key={f.name}>
          <span title={f.name}>{f.name}</span>
          <select value={filters[f.name] || ""} onChange={(e) => onFilter(f.name, e.target.value)}>
            <option value="">All</option>
            {f.values.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </label>
      ))}
    </div>
  );
}

// Measures an element (layout size, so it is not affected by the canvas scaling)
function useSize(ref) {
  const [size, setSize] = useState({ w: 600, h: 240 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

// 1280 x 720 page that shrinks to fit the screen (never grows beyond 100%)
function Canvas({ children }) {
  const stage = useRef(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = stage.current;
    const update = () => setScale(Math.min(el.clientWidth / PAGE_W, 1));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="km-pbi-stage" ref={stage}>
      <div className="km-pbi-frame" style={{ width: PAGE_W * scale, height: PAGE_H * scale }}>
        <div className="km-pbi-canvas" style={{ width: PAGE_W, height: PAGE_H, transform: `scale(${scale})` }}>
          {children}
        </div>
      </div>
    </div>
  );
}

// 1234 -> 1.2K, 2500000 -> 2.5M
function compact(v) {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(1).replace(/\.0$/, "")}K`;
  return String(Math.round(v * 100) / 100);
}

// a "nice" top value for the y axis: 7 -> 10, 130 -> 200, 42 -> 50
function niceMax(v) {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return [1, 1.2, 1.6, 2, 2.4, 3.2, 4, 6, 8, 10].find((s) => n <= s) * p;
}

// smooth curve through the points (never dips below the baseline)
function smoothPath(pts, base) {
  if (pts.length === 1) return `M${pts[0][0]},${pts[0][1]}`;
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    // keep the curve between the two real values, so it never shows more or less than the data
    const low = Math.min(p1[1], p2[1]), high = Math.min(Math.max(p1[1], p2[1]), base);
    const c1y = Math.max(low, Math.min(p1[1] + (p2[1] - p0[1]) / 6, high));
    const c2y = Math.max(low, Math.min(p2[1] - (p3[1] - p1[1]) / 6, high));
    d += ` C${p1[0] + (p2[0] - p0[0]) / 6},${c1y} ${p2[0] - (p3[0] - p1[0]) / 6},${c2y} ${p2[0]},${p2[1]}`;
  }
  return d;
}

/*  Top summary cards */
function KpiCards({ data }) {
  if (!data) {
    return (
      <div className="km-kpi-row">
        {["Total Records", "Emails", "Phone Numbers", "Websites"].map((label, i) => (
          <div key={label} className={`km-kpi ${i === 0 ? "hl" : ""}`}>
            <div className="km-kpi-top"><span>{label}</span></div>
            <strong>—</strong>
            <small>Waiting for data</small>
          </div>
        ))}
      </div>
    );
  }
  const info = analyse(data);
  const total = data.rows.length;
  const share = total || 1;
  const category = info.find((c) => /industry|category|sector|city/i.test(c.name) && c.unique > 0)
    || info.find((c) => !c.isDate && !c.isNumber && c.unique > 1 && c.unique <= 50);
  const available = (icon, label, re) => {
    const c = info.find((col) => re.test(col.name));
    return c && { icon, label, value: inr(c.filled), note: `${Math.round((c.filled / share) * 100)}% of records` };
  };
  const cells = total * data.columns.length;
  const filled = info.reduce((sum, c) => sum + c.filled, 0);

  const cards = [
    { icon: "▦", label: "Total Records", value: inr(total), note: data.fileName, hl: true },
    category && { icon: "◎", label: `Unique ${category.name}`, value: inr(category.unique), note: "different values" },
    available("✉", "Emails Available", /e-?mail/i),
    available("✆", "Phones Available", /phone|mobile|contact no/i),
    available("↗", "Websites Available", /web ?site/i),
    { icon: "✓", label: "Data Completeness", value: `${cells ? Math.round((filled / cells) * 100) : 0}%`, note: "cells with a value" },
    { icon: "▥", label: "Columns", value: inr(data.columns.length), note: "in this file" },
  ].filter(Boolean).slice(0, 5);

  return (
    <div className="km-kpi-row">
      {cards.map((c) => (
        <div key={c.label} className={`km-kpi ${c.hl ? "hl" : ""}`}>
          <div className="km-kpi-top">
            <span title={c.label}>{c.label}</span>
            <i>{c.icon}</i>
          </div>
          <strong>{c.value}</strong>
          <small title={c.note}>{c.note}</small>
        </div>
      ))}
    </div>
  );
}

/*  One chart */
function BarList({ items, agg }) {
  const max = Math.max(...items.map((d) => Math.abs(d.value)), 1);
  const total = items.reduce((s, d) => s + Math.abs(d.value), 0) || 1;
  return (
    <div className="km-rb-bars">
      {items.map((d) => (
        <div key={d.label} className="km-rb-bar" title={`${d.label}: ${d.value}`}>
          <div className="km-rb-bar-top">
            <span className="km-rb-bar-label">{d.label}</span>
            <b>
              {compact(d.value)}
              {agg !== "avg" && <em> · {Math.round((Math.abs(d.value) / total) * 100)}%</em>}
            </b>
          </div>
          <span className="km-rb-bar-track"><span style={{ width: `${(Math.abs(d.value) / max) * 100}%` }} /></span>
        </div>
      ))}
    </div>
  );
}

// Column, Line and Area share the same axes
function AxisChart({ type, items, gid }) {
  const [hover, setHover] = useState(null);
  const box = useRef(null);
  const size = useSize(box); // the chart fills whatever space the visual gets
  const W = Math.max(size.w, 220), H = Math.max(size.h, 140), L = 46, R = 14, T = 20;
  const top = niceMax(Math.max(...items.map((d) => d.value), 0));
  const step = (W - L - R) / items.length;
  const every = Math.ceil(items.length / Math.max(4, Math.floor((W - L - R) / 64)));
  const tilt = step * every < 64; // long labels are tilted and need more room below
  const B = tilt ? 58 : 32;
  const base = H - B;
  const px = (i) => L + step * i + step / 2;
  const py = (v) => T + (base - T) * (1 - Math.max(v, 0) / top);
  const pts = items.map((d, i) => [px(i), py(d.value)]);
  const isColumn = type === "column";

  const move = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    setHover(Math.max(0, Math.min(items.length - 1, Math.floor((x - L) / step))));
  };

  const line = isColumn ? "" : smoothPath(pts, base);
  const area = isColumn ? "" : `${line} L${pts[pts.length - 1][0]},${base} L${pts[0][0]},${base} Z`;
  const tip = hover === null ? null : items[hover];
  const tipX = tip ? Math.max(L, Math.min(px(hover) - 55, W - R - 110)) : 0;
  const tipY = tip ? Math.max(py(tip.value) - 54, 2) : 0;

  return (
    <div className="km-rb-fill" ref={box}>
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="km-rb-svg" role="img" onMouseMove={move} onMouseLeave={() => setHover(null)}>
      <defs>
        <linearGradient id={`g-${gid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ff7a00" stopOpacity="0.3" />
          <stop offset="100%" stopColor="#ff7a00" stopOpacity="0" />
        </linearGradient>
      </defs>

      {[0, 0.25, 0.5, 0.75, 1].map((f) => (
        <g key={f}>
          <line x1={L} x2={W - R} y1={py(top * f)} y2={py(top * f)} stroke="#f3e4d8" strokeDasharray={f === 0 ? "" : "4 4"} />
          <text x={L - 8} y={py(top * f) + 4} textAnchor="end">{compact(top * f)}</text>
        </g>
      ))}

      {hover !== null && !isColumn && (
        <rect x={L + step * hover} y={T} width={step} height={base - T} fill="#fff1e3" />
      )}

      {isColumn && items.map((d, i) => (
        <rect key={d.label} x={px(i) - Math.min(step * 0.32, 26)} width={Math.min(step * 0.64, 52)} y={py(d.value)}
          height={Math.max(base - py(d.value), 0)} rx="5" fill={hover === i ? "#e86a00" : "#ff7a00"} />
      ))}

      {type === "area" && <path d={area} fill={`url(#g-${gid})`} />}
      {!isColumn && <path d={line} fill="none" stroke="#ff7a00" strokeWidth="2.5" strokeLinecap="round" />}
      {!isColumn && items.length <= 31 && items.map((d, i) => (
        <circle key={d.label} cx={px(i)} cy={py(d.value)} r={hover === i ? 5.5 : 3} fill={hover === i ? "#fff" : "#ff7a00"} stroke="#ff7a00" strokeWidth={hover === i ? 2.5 : 0} />
      ))}
      {!isColumn && items.length > 31 && hover !== null && (
        <circle cx={px(hover)} cy={py(tip.value)} r="5.5" fill="#fff" stroke="#ff7a00" strokeWidth="2.5" />
      )}

      {items.length <= 12 && hover === null && items.map((d, i) => (
        <text key={`v-${d.label}`} x={px(i)} y={py(d.value) - 8} textAnchor="middle" className="km-val">{compact(d.value)}</text>
      ))}

      {items.map((d, i) => i % every === 0 && (
        tilt
          ? <text key={d.label} transform={`translate(${px(i)},${base + 16}) rotate(-30)`} textAnchor="end">{short(d.label)}</text>
          : <text key={d.label} x={px(i)} y={base + 18} textAnchor="middle">{short(d.label, 12)}</text>
      ))}

      {tip && (
        <g pointerEvents="none">
          <rect x={tipX} y={tipY} width="110" height="42" rx="8" fill="#fff" stroke="#f0d8c6" />
          <text x={tipX + 10} y={tipY + 16} className="km-tt-label">{short(tip.label, 16)}</text>
          <text x={tipX + 10} y={tipY + 34} className="km-tt-value">{compact(tip.value)}</text>
        </g>
      )}
    </svg>
    </div>
  );
}

function Donut({ items }) {
  const slices = items.filter((d) => d.value > 0);
  const total = slices.reduce((s, d) => s + d.value, 0);
  if (!total) return <div className="km-empty">No positive values to show in a pie chart.</div>;
  const r = 70, C = 2 * Math.PI * r;
  let used = 0;
  return (
    <div className="km-rb-pie">
      <svg viewBox="0 0 200 200" role="img">
        <g transform="rotate(-90 100 100)">
          <circle cx="100" cy="100" r={r} fill="none" stroke="#fff1e3" strokeWidth="30" />
          {slices.map((d, i) => {
            const len = (d.value / total) * C;
            const gap = slices.length > 1 ? Math.min(3, len / 2) : 0;
            const el = (
              <circle key={d.label} cx="100" cy="100" r={r} fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth="30"
                strokeDasharray={`${Math.max(len - gap, 0)} ${C - Math.max(len - gap, 0)}`} strokeDashoffset={-used}>
                <title>{`${d.label}: ${d.value}`}</title>
              </circle>
            );
            used += len;
            return el;
          })}
        </g>
        <text x="100" y="86" textAnchor="middle" className="km-donut-sub">Total</text>
        <text x="100" y="120" textAnchor="middle" className="km-donut-total">{compact(total)}</text>
      </svg>
      <ul>
        {slices.map((d, i) => (
          <li key={d.label}>
            <i style={{ background: COLORS[i % COLORS.length] }} />
            <span title={d.label}>{short(d.label, 22)}</span>
            <b>{compact(d.value)} <em>({Math.round((d.value / total) * 100)}%)</em></b>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Narrowing bars, biggest on top (like a conversion funnel)
const FUNNEL = ["#ff7a00", "#ff9a3d", "#ffb870", "#ffd0a1", "#ffe2c5", "#ffeedd"];
function Funnel({ items }) {
  const max = Math.max(...items.map((d) => d.value), 1);
  return (
    <div className="km-rb-funnel">
      {items.map((d, i) => (
        <div key={d.label} title={`${d.label}: ${d.value}`}>
          <div className="km-fn-bar" style={{ width: `${Math.max((d.value / max) * 100, 22)}%`, background: FUNNEL[Math.min(i, FUNNEL.length - 1)], color: i < 2 ? "#fff" : "#401b0d" }}>
            <span>{short(d.label, 22)}</span>
            <b>{compact(d.value)}</b>
          </div>
        </div>
      ))}
    </div>
  );
}

// Half-circle meter: share of "Found", or share of the biggest group
function Gauge({ items }) {
  const total = items.reduce((s, d) => s + Math.max(d.value, 0), 0);
  const found = items.find((d) => d.label === "Found");
  const main = found || items[0];
  const pct = total > 0 ? Math.round((Math.max(main.value, 0) / total) * 100) : 0;
  const len = Math.PI * 80;
  return (
    <div className="km-rb-gauge">
      <svg viewBox="0 0 200 120" role="img">
        <path d="M20,100 A80,80 0 0 1 180,100" fill="none" stroke="#ffe2c5" strokeWidth="18" strokeLinecap="round" />
        {pct > 0 && (
          <path d="M20,100 A80,80 0 0 1 180,100" fill="none" stroke="#ff7a00" strokeWidth="18" strokeLinecap="round"
            strokeDasharray={`${(pct / 100) * len} ${len}`} />
        )}
        <text x="100" y="92" textAnchor="middle" className="km-donut-total">{pct}%</text>
        <text x="100" y="114" textAnchor="middle" className="km-donut-sub">{short(main.label, 24)}</text>
      </svg>
      <div className="km-hint">{compact(main.value)} of {compact(total)}</div>
    </div>
  );
}

function Radar({ items }) {
  if (items.length < 3) return <div className="km-empty">Radar chart needs at least 3 groups. Click Edit and choose another Group By column.</div>;
  const C = 110, R = 80, n = items.length;
  const top = niceMax(Math.max(...items.map((d) => d.value), 0));
  const ang = (i) => (i * 2 * Math.PI) / n - Math.PI / 2;
  const at = (i, r) => [C + r * Math.cos(ang(i)), C + r * Math.sin(ang(i))];
  const poly = (r) => items.map((_, i) => at(i, r).join(",")).join(" ");
  const shape = items.map((d, i) => at(i, (Math.max(d.value, 0) / top) * R).join(",")).join(" ");
  return (
    <svg viewBox="0 0 220 220" className="km-rb-svg km-rb-radar" role="img">
      {[0.25, 0.5, 0.75, 1].map((f) => <polygon key={f} points={poly(R * f)} fill="none" stroke="#f3e4d8" />)}
      {items.map((d, i) => <line key={d.label} x1={C} y1={C} x2={at(i, R)[0]} y2={at(i, R)[1]} stroke="#f3e4d8" />)}
      <polygon points={shape} fill="rgba(255,122,0,.25)" stroke="#ff7a00" strokeWidth="2" />
      {items.map((d, i) => (
        <circle key={d.label} cx={at(i, (Math.max(d.value, 0) / top) * R)[0]} cy={at(i, (Math.max(d.value, 0) / top) * R)[1]} r="3.5" fill="#ff7a00">
          <title>{`${d.label}: ${d.value}`}</title>
        </circle>
      ))}
      {items.map((d, i) => {
        const [x, y] = at(i, R + 14);
        const c = Math.cos(ang(i));
        return <text key={d.label} x={x} y={y + 3} textAnchor={c > 0.3 ? "start" : c < -0.3 ? "end" : "middle"}>{short(d.label, 10)}</text>;
      })}
    </svg>
  );
}

// Tiles whose size follows the value (split the box in two again and again)
function layoutTiles(list, x, y, w, h, out = []) {
  if (list.length === 1) { out.push({ ...list[0], x, y, w, h }); return out; }
  const total = list.reduce((s, d) => s + d.value, 0);
  let acc = 0, k = 0;
  while (k < list.length - 1 && acc + list[k].value <= total / 2) { acc += list[k].value; k++; }
  if (k === 0) { acc = list[0].value; k = 1; }
  const f = acc / total;
  if (w >= h) {
    layoutTiles(list.slice(0, k), x, y, w * f, h, out);
    layoutTiles(list.slice(k), x + w * f, y, w * (1 - f), h, out);
  } else {
    layoutTiles(list.slice(0, k), x, y, w, h * f, out);
    layoutTiles(list.slice(k), x, y + h * f, w, h * (1 - f), out);
  }
  return out;
}

function Treemap({ items }) {
  const list = items.filter((d) => d.value > 0);
  if (!list.length) return <div className="km-empty">No positive values to show in a treemap.</div>;
  const tiles = layoutTiles(list, 0, 0, 100, 100);
  return (
    <div className="km-rb-tree">
      {tiles.map((t, i) => (
        <div key={t.label} title={`${t.label}: ${t.value}`}
          style={{ left: `${t.x}%`, top: `${t.y}%`, width: `${t.w}%`, height: `${t.h}%` }}>
          <span style={{ background: COLORS[i % COLORS.length], color: [2, 6, 7].includes(i % COLORS.length) ? "#1b2433" : "#fff" }}>
            <strong>{short(t.label, 18)}</strong>
            <em>{compact(t.value)}</em>
          </span>
        </div>
      ))}
    </div>
  );
}

function DataTable({ data }) {
  return (
    <>
      <div className="km-rb-table">
        <table className="km-leads-table">
          <thead><tr>{data.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>
            {data.rows.slice(0, 100).map((r, i) => (
              <tr key={i}>{data.columns.map((c) => <td key={c} title={r[c]}>{r[c] || "—"}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="km-hint">Showing {Math.min(100, data.rows.length)} of {data.rows.length} rows</div>
    </>
  );
}

// Small picture for each chart type
const ICON_PATHS = {
  bar: "M8 4v40M8 12h42M8 24h28M8 36h48",
  line: "M4 44h56M6 34l14-14 13 9 23-21",
  pie: "M32 5a19 19 0 1 0 19 19H32zM40 3a19 19 0 0 1 17 17H40z",
  column: "M4 44h56M14 44V24M28 44V10M42 44V30M54 44V18",
  area: "M4 44h56M6 44V32l14-14 13 9 23-19v36",
  funnel: "M6 6h52L40 26v14l-16 4V26z",
  gauge: "M8 40a24 24 0 0 1 48 0M32 40l12-14",
  radar: "M32 4l24 17-9 23H17L8 21zM32 15l13 9-5 12H24l-5-12z",
  treemap: "M6 6h52v36H6zM34 6v36M34 24h24",
  table: "M6 6h52v36H6zM6 18h52M6 30h52M26 6v36",
};
const ChartIcon = ({ type, size = 20 }) => (
  <svg viewBox="0 0 64 48" width={size} height={size * 0.75} fill="none" stroke="currentColor" strokeWidth={size > 30 ? 3 : 5}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICON_PATHS[type]} /></svg>
);

// Box shown for a selected chart before data is imported
function EmptyBox({ type, style }) {
  return (
    <div className="km-panel km-rb-card km-pbi-visual" style={style}>
      <div className="km-rb-head"><h3>{typeLabel(type)}</h3></div>
      <div className="km-rb-slot">
        <ChartIcon type={type} size={64} />
        <p>Import data to see this chart</p>
      </div>
    </div>
  );
}

function ChartCard({ chart, data, style, onChange, onDelete }) {
  const [editing, setEditing] = useState(false);
  const isTable = chart.type === "table";
  const items = isTable ? [] : chartData(chart, data);
  const info = analyse(data);
  const numbers = info.filter((c) => c.isNumber);

  // when columns change, the title follows unless the user typed a title
  const update = (patch) => {
    const next = { ...chart, ...patch };
    if (!("title" in patch) && chart.title === autoTitle(chart)) next.title = autoTitle(next);
    onChange(next);
  };

  let body;
  if (isTable) body = <DataTable data={data} />;
  else if (!items.length)
    body = (
      <div className="km-empty">
        {!chart.x && (chart.type === "line" || chart.type === "area")
          ? "This file has no date or rating column. Click Edit and choose a Group By column."
          : "No data for this selection. Click Edit and choose other columns."}
      </div>
    );
  else if (chart.type === "bar") body = <BarList items={items} agg={chart.x === FILLED ? "avg" : chart.agg} />; // no % share for column counts
  else if (chart.type === "pie") body = <Donut items={items} />;
  else if (chart.type === "funnel") body = <Funnel items={items} />;
  else if (chart.type === "gauge") body = <Gauge items={items} />;
  else if (chart.type === "radar") body = <Radar items={items} />;
  else if (chart.type === "treemap") body = <Treemap items={items} />;
  else body = <AxisChart type={chart.type} items={items} gid={chart.id} />;

  return (
    <div className="km-panel km-rb-card km-pbi-visual" style={style}>
      <div className="km-rb-head">
        <h3 title={chart.title}>{chart.title}</h3>
        {/* like Power BI, the visual's tools appear when the mouse is over it */}
        <div className={`km-pbi-ctrl ${editing ? "open" : ""}`}>
          <select value={chart.type} onChange={(e) => update({ type: e.target.value })} aria-label="Chart type">
            {CHART_TYPES.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
          <button type="button" className="km-small-btn" onClick={() => setEditing((v) => !v)}>{editing ? "Done" : "Edit"}</button>
          <button type="button" className="km-small-btn" onClick={onDelete}>Delete</button>
        </div>
      </div>

      {editing && (
        <div className="km-rb-edit">
          <label>Title<input value={chart.title} onChange={(e) => update({ title: e.target.value })} /></label>
          {!isTable && (
            <>
              <label>Group By
                <select value={chart.x} onChange={(e) => update({ x: e.target.value })}>
                  <option value="">-- Select --</option>
                  <option value={FILLED}>All columns (records filled)</option>
                  {data.columns.map((c) => <option key={c} value={c}>{c}</option>)}
                  {data.columns.map((c) => <option key={FOUND + c} value={FOUND + c}>{c} (Found / Not Found)</option>)}
                </select>
              </label>
              <label>Value
                <select value={chart.agg} onChange={(e) => update({ agg: e.target.value, y: e.target.value === "count" ? "" : chart.y || numbers[0]?.name || "" })}>
                  <option value="count">Count</option>
                  <option value="sum" disabled={!numbers.length}>Sum</option>
                  <option value="avg" disabled={!numbers.length}>Average</option>
                </select>
              </label>
              {chart.agg !== "count" && (
                <label>Number Column
                  <select value={chart.y} onChange={(e) => update({ y: e.target.value })}>
                    {numbers.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
                  </select>
                </label>
              )}
            </>
          )}
        </div>
      )}
      <div className="km-pbi-body">{body}</div>
    </div>
  );
}

/* Create / edit a dashboard  */
const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const makeChart = (type, data, others = []) => ({ id: newId(), from: type, ...defaultChart(type, data, others.map((c) => c.x)) });
// Pie and gauge need small groups, so they choose first. The selected order stays the same.
function makeCharts(types, data) {
  const first = (t) => (t === "pie" ? 0 : t === "line" ? 1 : t === "gauge" ? 3 : 2);
  const made = [];
  [...types].sort((a, b) => first(a) - first(b)).forEach((t) => made.push(makeChart(t, data, made)));
  return types.map((t) => made.find((c) => c.type === t));
}

// A new dashboard gets saved = null (blank). A saved one is passed in to reopen it.
function DashboardBuilder({ saved, dirtyRef }) {
  const [selected, setSelected] = useState(saved?.selected || []); // ticked chart types
  const [open, setOpen] = useState(false); // chart type dropdown
  const [data, setData] = useState(saved?.data || null); // imported file
  const [charts, setCharts] = useState(saved?.charts || []);
  const [savedId, setSavedId] = useState(saved?.id || null);
  const [name, setName] = useState(saved?.name || "");
  const [asking, setAsking] = useState(false); // "dashboard name" popup
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const fileInput = useRef(null);
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState({}); // slicer values, only for viewing

  // warn before unsaved work is lost (Back button or closing the tab)
  const untouched = useRef(true);
  useEffect(() => {
    if (untouched.current) { untouched.current = false; return; }
    dirtyRef.current = charts.length > 0;
  }, [charts, name, dirtyRef]);
  useEffect(() => {
    const warn = (e) => { if (dirtyRef.current) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => { window.removeEventListener("beforeunload", warn); dirtyRef.current = false; };
  }, [dirtyRef]);

  const toggle = (type) => {
    const on = !selected.includes(type);
    setSelected(on ? [...selected, type] : selected.filter((t) => t !== type));
    if (data) setCharts(on ? [...charts, makeChart(type, data, charts)] : charts.filter((c) => c.from !== type));
  };

  // Export Dashboard: opens the print window with every page of the dashboard; choose "Save as PDF"
  const [printing, setPrinting] = useState(false);
  const exportDashboard = () => {
    setPrinting(true);
    setTimeout(() => {
      window.print();
      setTimeout(() => setPrinting(false), 1000);
    }, 600);
  };

  const importFile = async (e) => {
    const file = e.target.files[0];
    e.target.value = ""; // the same file can be chosen again
    if (!file) return;
    setBusy("import"); setError("");
    try {
      const next = await readDataFile(file);
      setData(next);
      setCharts(makeCharts(selected, next));
      setPage(0);
      setFilters({});
    } catch (err) {
      setError(err.message || "Could not read this file.");
    }
    setBusy("");
  };

  const removeChart = (chart) => {
    const rest = charts.filter((c) => c.id !== chart.id);
    setCharts(rest);
    if (!rest.some((c) => c.from === chart.from)) setSelected(selected.filter((t) => t !== chart.from));
  };

  const save = async (e) => {
    e?.preventDefault();
    if (!name.trim()) { setAsking(true); return; }
    setBusy("save"); setError(""); setMessage("");
    try {
      const body = { name: name.trim(), content: { selected, data, charts } };
      const result = await api.post(savedId ? `/api/dashboards/${savedId}` : "/api/dashboards", body);
      setSavedId(result.id);
      dirtyRef.current = false;
      setAsking(false);
      setMessage(`"${name.trim()}" saved. You can open it from Saved Reports.`);
    } catch (err) {
      setAsking(false);
      setError(err.message || "Could not save the dashboard.");
    }
    setBusy("");
  };

  // before import: one empty box per selected chart. after import: the real charts
  const rank = (c) => ORDER.indexOf(c.type);
  const slots = (data ? [...charts] : selected.map((type) => ({ id: type, type }))).sort((a, b) => rank(a) - rank(b));
  const slicers = data ? filterColumns(data) : [];
  const view = data && { ...data, rows: data.rows.filter((r) => Object.entries(filters).every(([k, v]) => !v || r[k] === v)) };
  const banner = (
    <Banner title={name.trim() || "Lead Analysis Dashboard"}
      subtitle={view ? `${view.fileName} · ${inr(view.rows.length)} of ${inr(data.rows.length)} records` : "No data imported yet"}
      slicers={slicers} filters={filters} onFilter={(k, v) => setFilters((f) => ({ ...f, [k]: v }))} />
  );
  // visuals are placed on report pages, 6 per page (like pages in Power BI)
  const pageCount = Math.max(1, Math.ceil(slots.length / PER_PAGE));
  const current = Math.min(page, pageCount - 1);
  const onPage = slots.slice(current * PER_PAGE, (current + 1) * PER_PAGE);
  const showKpi = current === 0 && !!data;
  const rects = layoutPage(onPage.map((c) => c.type), showKpi);

  return (
    <>
      {error && <div className="km-error">{error}</div>}
      {message && <div className="km-success">{message}</div>}

      <div className="km-rb-toolbar km-rb-toolbar-right">
        <div className="km-rb-dropdown">
          <button type="button" className="km-btn" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            Select Chart Type{selected.length ? ` (${selected.length})` : ""} ▾
          </button>
          {open && (
            <>
              <div className="km-rb-backdrop" onClick={() => setOpen(false)} />
              <div className="km-rb-menu">
                {CHART_TYPES.map((t) => (
                  <label key={t.id}>
                    <input type="checkbox" checked={selected.includes(t.id)} onChange={() => toggle(t.id)} />
                    <ChartIcon type={t.id} />
                    <span>{t.label}</span>
                  </label>
                ))}
                <button type="button" className="km-btn km-btn-primary" onClick={() => setOpen(false)}>Done</button>
              </div>
            </>
          )}
        </div>
        {selected.length > 0 && (
          <>
            <button type="button" className="km-btn" disabled={!!busy || printing || charts.length === 0}
              title={charts.length === 0 ? "Import data first" : "Save the dashboard as a PDF"} onClick={exportDashboard}>
              {printing ? "Preparing…" : "Export Dashboard"}
            </button>
            <button type="button" className="km-btn km-btn-primary" disabled={!!busy} onClick={() => fileInput.current.click()}>
              {busy === "import" ? "Reading file…" : "Import Data"}
            </button>
          </>
        )}
        {charts.length > 0 && (
          <button type="button" className="km-btn km-btn-primary km-rb-savebtn" disabled={!!busy}
            onClick={() => (savedId ? save() : setAsking(true))}>
            {busy === "save" ? "Saving…" : savedId ? "Save Changes" : "Save Dashboard"}
          </button>
        )}
        <input ref={fileInput} type="file" accept=".csv,.xlsx" hidden onChange={importFile} />
      </div>

          {slots.length === 0 ? (
            <div className="km-panel km-report-blank">
              <h2>New Blank Dashboard</h2>
              <p>Select one or more chart types to begin.</p>
            </div>
          ) : (
            <div className="km-pbi-surround">
              <Canvas>
                {banner}
                {showKpi && <KpiCards data={view} />}
                {onPage.map((chart, i) => (data ? (
                  <ChartCard key={chart.id} chart={chart} data={view} style={rects[i]}
                    onChange={(next) => setCharts((list) => list.map((c) => (c.id === next.id ? next : c)))}
                    onDelete={() => removeChart(chart)} />
                ) : (
                  <EmptyBox key={chart.id} type={chart.type} style={rects[i]} />
                )))}
              </Canvas>
              <div className="km-pbi-tabs">
                {Array.from({ length: pageCount }, (_, p) => (
                  <button key={p} type="button" className={p === current ? "active" : ""} onClick={() => setPage(p)}>Page {p + 1}</button>
                ))}
              </div>
            </div>
          )}

      {printing && createPortal(
        <div className="km-pbi-print-root">
          {Array.from({ length: pageCount }, (_, p) => {
            const list = slots.slice(p * PER_PAGE, (p + 1) * PER_PAGE);
            const kpi = p === 0 && !!data;
            const pos = layoutPage(list.map((c) => c.type), kpi);
            return (
              <div key={p} className="km-pbi-printpage">
                <div className="km-pbi-canvas" style={{ width: PAGE_W, height: PAGE_H }}>
                  {banner}
                  {kpi && <KpiCards data={view} />}
                  {list.map((chart, i) => (
                    <ChartCard key={chart.id} chart={chart} data={view} style={pos[i]} onChange={() => {}} onDelete={() => {}} />
                  ))}
                </div>
              </div>
            );
          })}
        </div>,
        document.body,
      )}

      {asking && (
        <div className="km-modal-overlay">
          <form className="km-modal" onSubmit={save}>
            <h3>Save Dashboard</h3>
            <p>Enter a name for this dashboard</p>
            <input className="km-rb-name" autoFocus maxLength={150} value={name} onChange={(e) => setName(e.target.value)} />
            <div className="km-modal-actions">
              <button type="button" className="km-btn" onClick={() => { setAsking(false); if (!savedId) setName(""); }}>Cancel</button>
              <button type="submit" className="km-btn km-btn-primary" disabled={!name.trim() || !!busy}>Save</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

/* Saved Reports  */
function SavedReports({ onOpen }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState("");
  const [renaming, setRenaming] = useState(null); // { id, name }
  const [deleting, setDeleting] = useState(null); // dashboard waiting for confirm

  const load = useCallback(() => {
    api.get("/api/dashboards")
      .then((r) => setList(r.dashboards))
      .catch((e) => setError(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);

  const run = async (action) => {
    setError("");
    try { await action(); } catch (e) { setError(e.message); }
  };
  const open = (id) => run(async () => onOpen(await api.get(`/api/dashboards/${id}`)));
  const rename = (e) => {
    e.preventDefault();
    run(async () => {
      await api.post(`/api/dashboards/${renaming.id}/rename`, { name: renaming.name.trim() });
      setRenaming(null);
      load();
    });
  };
  const remove = () => run(async () => {
    const { id } = deleting;
    setDeleting(null);
    await api.post(`/api/dashboards/${id}/delete`, {});
    load();
  });
  const download = (id, format) => run(() => api.download(`/api/dashboards/${id}/export?format=${format}`, `dashboard_${id}.${format}`));

  return (
    <>
      {error && <div className="km-error">{error}</div>}
      {!list && !error && <div className="km-center">Loading saved reports…</div>}
      {list && list.length === 0 && (
        <div className="km-panel km-report-blank"><h2>Saved Reports</h2><p>No saved dashboards yet.</p></div>
      )}
      {list && list.map((d) => (
        <div className="km-panel km-rb-row" key={d.id}>
          {renaming?.id === d.id ? (
            <form onSubmit={rename}>
              <input className="km-rb-name" autoFocus maxLength={150} value={renaming.name}
                onChange={(e) => setRenaming({ id: d.id, name: e.target.value })} />
              <button type="submit" className="km-small-btn selected" disabled={!renaming.name.trim()}>Save</button>
              <button type="button" className="km-small-btn" onClick={() => setRenaming(null)}>Cancel</button>
            </form>
          ) : (
            <>
              <div className="km-rb-row-name"><strong>{d.name}</strong><span className="km-muted">Last saved: {d.updated_at}</span></div>
              <button type="button" className="km-small-btn selected" onClick={() => open(d.id)}>Open / Edit</button>
              <button type="button" className="km-small-btn" onClick={() => setRenaming({ id: d.id, name: d.name })}>Rename</button>
              <button type="button" className="km-small-btn" onClick={() => download(d.id, "xlsx")}>Export Excel</button>
              <button type="button" className="km-small-btn" onClick={() => download(d.id, "csv")}>Export CSV</button>
              <button type="button" className="km-small-btn" onClick={() => setDeleting(d)}>Delete</button>
            </>
          )}
        </div>
      ))}
      {deleting && (
        <div className="km-modal-overlay">
          <div className="km-modal" role="dialog" aria-modal="true">
            <h3>Delete dashboard?</h3>
            <p>"{deleting.name}" will be deleted permanently.</p>
            <div className="km-modal-actions">
              <button type="button" className="km-btn" onClick={() => setDeleting(null)}>No</button>
              <button type="button" className="km-btn km-btn-primary" onClick={remove}>Yes, Delete</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/*  Reports home page */
const STEPS = [
  ["Select Charts", "Choose one or more chart types"],
  ["Import Data", "Upload an Excel or CSV file"],
  ["Review Dashboard", "Use filters, edit or delete charts"],
  ["Save & Export", "Save it by name or export it as PDF"],
];

function ReportsHome({ onView, onOpen }) {
  const [saved, setSaved] = useState(null); // null = loading or not available
  const [leads, setLeads] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let off = false;
    api.get("/api/dashboards")
      .then((r) => !off && setSaved(r.dashboards))
      .catch((e) => !off && setError(`Saved dashboards could not be loaded: ${e.message}`));
    api.get("/api/leads")
      .then((r) => !off && setLeads(r.leads))
      .catch((e) => !off && setError(`Leads could not be loaded: ${e.message}`));
    return () => { off = true; };
  }, []);

  const open = async (id) => {
    try { onOpen(await api.get(`/api/dashboards/${id}`)); }
    catch (e) { setError(e.message); }
  };

  const count = (test) => (leads ? inr(leads.filter(test).length) : "—");
  const percent = (key) => (leads && leads.length
    ? `${Math.round((leads.filter((l) => hasValue(l[key])).length / leads.length) * 100)}% of all leads`
    : "from your lead data");
  const stats = [
    { label: "Saved Dashboards", value: saved ? inr(saved.length) : "—", note: saved?.[0] ? `Latest: ${saved[0].name}` : "Your saved reports" },
    { label: "Total Leads", value: leads ? inr(leads.length) : "—", note: "available to export" },
    { label: "Leads with Email", value: count((l) => hasValue(l.email)), note: percent("email") },
    { label: "Leads with Phone", value: count((l) => hasValue(l.phone)), note: percent("phone") },
  ];
  const options = [
    { id: "create", icon: "+", title: "Create New Dashboard", text: "Start with a new blank dashboard", action: "Create now →" },
    { id: "saved", icon: "▤", title: "Saved Reports", text: "Open, rename, export or delete your saved dashboards", action: "View all →" },
  ];

  return (
    <div className="km-rh">
      {error && <div className="km-error">{error}</div>}

      <div className="km-rh-stats">
        {stats.map((k) => (
          <div className="km-card km-rh-stat" key={k.label}>
            <span>{k.label}</span>
            <strong>{k.value}</strong>
            <small title={k.note}>{k.note}</small>
          </div>
        ))}
      </div>

      <div className="km-rh-options">
        {options.map((x) => (
          <button key={x.id} type="button" className="km-card km-rh-option" onClick={() => onView(x.id)}>
            <span className="km-report-icon">{x.icon}</span>
            <span className="km-rh-option-text">
              <strong>{x.title}</strong>
              <span className="km-muted">{x.text}</span>
              <b>{x.action}</b>
            </span>
          </button>
        ))}
      </div>

      <div className="km-rh-columns">
        <section className="km-card km-rh-panel">
          <h3>Recent Dashboards</h3>
          {!saved && <div className="km-empty">{error ? "Not available right now." : "Loading…"}</div>}
          {saved && saved.length === 0 && <div className="km-empty">No saved dashboards yet. Create your first dashboard.</div>}
          {saved && saved.slice(0, 5).map((d) => (
            <div className="km-rh-recent" key={d.id}>
              <div><strong title={d.name}>{d.name}</strong><span className="km-muted">Last saved: {d.updated_at}</span></div>
              <button type="button" className="km-small-btn" onClick={() => open(d.id)}>Open</button>
            </div>
          ))}
        </section>

        <section className="km-card km-rh-panel">
          <h3>How It Works</h3>
          <ol className="km-rh-steps">
            {STEPS.map(([title, text], i) => (
              <li key={title}><i>{i + 1}</i><div><strong>{title}</strong><span className="km-muted">{text}</span></div></li>
            ))}
          </ol>
        </section>
      </div>

      <section className="km-card km-rh-panel">
        <h3>Available Chart Types ({CHART_TYPES.length})</h3>
        <div className="km-rh-types">
          {CHART_TYPES.map((t) => (
            <div key={t.id}><ChartIcon type={t.id} size={34} /><span>{t.label}</span></div>
          ))}
        </div>
      </section>
    </div>
  );
}

/*  Reports page */
export default function Reports() {
  const [view, setView] = useState("home"); // "home" | "create" | "saved" | "open"
  const [opened, setOpened] = useState(null); // saved dashboard being edited
  const dirty = useRef(false); // true while the open dashboard has unsaved changes

  const goBack = () => {
    if (dirty.current && !window.confirm("You have unsaved changes. Leave without saving?")) return;
    setView(view === "open" ? "saved" : "home");
  };

  if (view === "home") {
    return <ReportsHome onView={setView} onOpen={(d) => { setOpened(d); setView("open"); }} />;
  }

  // Leaving "create" removes the builder, so the next new dashboard always starts blank.
  return (
    <>
      <button type="button" className="km-btn km-report-back" onClick={goBack}>
        {view === "open" ? "← Back to Saved Reports" : "← Back to Reports"}
      </button>
      {view === "create" && <DashboardBuilder key="new" saved={null} dirtyRef={dirty} />}
      {view === "open" && <DashboardBuilder key={opened.id} saved={opened} dirtyRef={dirty} />}
      {view === "saved" && <SavedReports onOpen={(d) => { setOpened(d); setView("open"); }} />}
    </>
  );
}