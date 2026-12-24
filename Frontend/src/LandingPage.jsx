import { useEffect, useLayoutEffect, useRef, useState } from "react";
import "./landing.css";
import { API_URL } from "./api";

const CONTACT = {
  email: "",          // e.g. "hello@kunashmedia.com"
  phone: "",          // e.g. "+91 98765 43210"
  whatsapp: "",       // e.g. "+91 98765 43210"
  address: "",        // e.g. "Pune, Maharashtra, India"
};

const _digits = (CONTACT.whatsapp || "").replace(/\D/g, "");
const CONFIG = {
  ...CONTACT,
  whatsappLink: _digits ? `https://wa.me/${_digits}` : "",
};

const FAQS = [
  [
    "What is Lead Scrapper?",
    "Lead Scrapper is a lead generation tool by Kunash Media Solution. You search by industry and city, it finds companies, crawls their websites for emails, phone numbers, LinkedIn pages and director names, scores every lead and lets you export the results to Excel."
  ],
  [
    "Where does the data come from?",
    "Company details come from Google Maps. Contact details such as email, phone and LinkedIn are read from each company's own public website. If a website has no email, the sheet says Not Found instead of guessing."
  ],
  [
    "What is in the Excel file?",
    "Company, email, phone, rating, reviews, website, LinkedIn link and followers, director, Google Maps link, priority, WhatsApp and call. Lead status, notes and follow-ups are kept separate from the scraped data."
  ],
  [
    "How does the Reports dashboard work?",
    "Download your leads as Excel or CSV, then import the file on the Reports page. Charts are created automatically from your columns. You can edit or delete charts, change their type, save the dashboard with a name and reopen it later."
  ],
  [
    "How many searches can I run?",
    "Daily search and company limits depend on your plan. You can see them in the Pricing section, and your remaining searches are shown on your dashboard."
  ],
  [
    "Is my data kept separate from other clients?",
    "Yes. Each client has their own account, and their leads, search history, reports and settings are kept separate."
  ],
  [
    "Can I get a demo before I sign up?",
    "Yes. Use the contact form below or message us on WhatsApp and we will set up a live demo with your own industry and city."
  ]
];

/* Shown only if the server cannot be reached. The real plans come from the Admin page. */
const FALLBACK_PLANS = [
  { id: 1, code: "starter", name: "Starter", daily_limit: 50, max_calls_per_day: 2, price_monthly: 0, price_yearly: 0 },
  { id: 2, code: "pro", name: "Pro", daily_limit: 200, max_calls_per_day: 4, price_monthly: 0, price_yearly: 0 },
  { id: 3, code: "enterprise", name: "Enterprise", daily_limit: 1000, max_calls_per_day: 10, price_monthly: 0, price_yearly: 0 },
];

const PLAN_TEXT = {
  starter: "For individuals and small teams getting started.",
  pro: "For teams that search every day and want reports.",
  enterprise: "For larger teams with bigger daily needs.",
};

const PLAN_FEATURES = {
  starter: ["Excel and CSV export", "Lead scoring", "Email support"],
  pro: ["Everything in Starter", "Reports and live dashboards", "AI assistant", "Company profiles", "Priority support"],
  enterprise: ["Everything in Pro", "Highest daily limits", "Custom setup and onboarding", "Dedicated support"],
};

const money = (n) => `₹${Number(n).toLocaleString("en-IN")}`;

const heading = { margin: 0, fontFamily: "'Space Grotesk',sans-serif", fontWeight: 700, fontSize: "clamp(28px,3.6vw,40px)", lineHeight: 1.06, letterSpacing: "-0.025em" };

function PlanFlow({ plans, yearly }) {
  const box = useRef(null);
  const cards = useRef([]);
  const paused = useRef(false);
  const targetPos = useRef(0);
  const holdUntil = useRef(0);
  const reps = plans.length >= 6 ? 1 : Math.ceil(6 / Math.max(plans.length, 1));
  const items = [];
  for (let r = 0; r < reps; r++) plans.forEach((p) => items.push({ p, r }));
  const N = items.length;

  useEffect(() => {
    let raf, last = performance.now(), pos = 0;
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const tick = (now) => {
      const dt = Math.min(now - last, 60) / 1000;
      last = now;

      if (now < holdUntil.current) {
        let diff = ((targetPos.current - pos) % N + N) % N;
        if (diff > N / 2) diff -= N;
        pos += diff * Math.min(1, dt * 7);
        if (Math.abs(diff) < 0.005) pos = targetPos.current;
      } else if (!paused.current && !reduce) {
        pos = (pos + dt * 0.28) % N;
      }

      const w = box.current ? box.current.clientWidth : 1000;
      const gap = Math.min(250, w * 0.62);

      cards.current.forEach((el, k) => {
        if (!el) return;
        let d = ((k - pos) % N + N) % N;
        if (d > N / 2) d -= N;
        const ad = Math.abs(d);
        const active = ad < 0.5;

        el.style.transform = `translateX(${d * gap}px) translateZ(${-ad * 140}px) rotateY(${-d * 30}deg) scale(${Math.max(0.5, 1 - ad * 0.1)})`;
        el.style.opacity = String(Math.max(0.18, Math.min(1, 1 - (ad - 1.6) * 0.5)));
        el.style.filter = active
          ? "blur(0px) brightness(1)"
          : `blur(${Math.min(3.5, ad * 1.8)}px) brightness(${Math.max(0.42, 1 - ad * 0.28)})`;
        el.style.zIndex = String(100 - Math.round(ad * 10));
        el.style.pointerEvents = ad < 1.6 ? "auto" : "none";
        el.classList.toggle("is-active", active);
      });

      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [N]);

  return (
    <div
      className="lp-flow"
      ref={box}
      onMouseEnter={() => (paused.current = true)}
      onMouseLeave={() => (paused.current = false)}
      onTouchStart={() => (paused.current = true)}
      onTouchEnd={() => setTimeout(() => (paused.current = false), 1500)}
    >
      <div className="lp-flow-stage">
        {items.map(({ p, r }, k) => {
          const hi = p.code === "pro";
          const price = yearly ? p.price_yearly : p.price_monthly;
          const save = p.price_monthly > 0 && p.price_yearly > 0 ? Math.round((1 - p.price_yearly / (p.price_monthly * 12)) * 100) : 0;
          const features = PLAN_FEATURES[p.code] || ["Excel and CSV export", "Lead scoring"];
          const first = p.code === "starter";
          return (
            <div
              className="lp-gl-pos"
              key={p.id + "-" + r}
              ref={(n) => (cards.current[k] = n)}
              onClick={() => {
                targetPos.current = k;
                holdUntil.current = performance.now() + 3500;
              }}
            >
              <div className={`lp-gl ${hi ? "lp-gl-hi" : ""}`}>
                <div className="lp-gl-top"><h3>{p.name}</h3><div className="lp-gl-price">{price > 0 ? money(price) : "₹0"}<small>{price > 0 ? (yearly ? " / year" : " / month") : " / free for now"}{yearly && save > 0 ? ` · save ${save}%` : ""}</small></div></div>
                <div className="lp-gl-list">
                  <div className="lp-ck">{p.max_calls_per_day} searches per day</div>
                  <div className="lp-ck">{Number(p.daily_limit).toLocaleString("en-IN")} companies per day</div>
                  {features.slice(0, 2).map((f) => <div className="lp-ck" key={f}>{f}</div>)}
                </div>
                <a className="lp-pc-btn" href={first ? "#/signup" : "#contact-us"} {...(first ? {} : { "data-talk": p.name })}><span>{first ? "Start free trial" : "Talk to us"}</span><i>↗</i></a>
              </div>
            </div>
          );
        })}
      </div>
      <div className="lp-pc-hint">Click a plan to explore · Hover to pause</div>
    </div>
  );
}

function Pricing() {
  const [plans, setPlans] = useState(FALLBACK_PLANS);
  const [yearly, setYearly] = useState(false);

  useEffect(() => {
    let off = false;
    fetch(`${API_URL}/api/public/plans`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (!off && d && Array.isArray(d.plans) && d.plans.length) setPlans(d.plans); })
      .catch(() => {});
    return () => { off = true; };
  }, []);

  return (
    <div id="pricing" style={{ maxWidth: 1200, margin: "0 auto", boxSizing: "border-box", padding: "112px 32px 96px", display: "flex", flexDirection: "column", gap: 44 }}>
      <div className="lp-rv" style={{ display: "flex", flexDirection: "column", alignItems: "center", textAlign: "center", gap: 14, margin: "0 auto", maxWidth: 700 }}>
        <div style={{ fontSize: 14, fontWeight: 600, color: "#FF6A1A", letterSpacing: ".1em", textTransform: "uppercase" }}>Pricing</div>
        <h2 style={heading}>Simple plans for every team.</h2>
        <p style={{ margin: 0, color: "#CFC2B0" }}>Pick the plan that matches how many companies you search each day. Switch between monthly and yearly billing.</p>
        <div role="group" aria-label="Billing period" style={{ display: "flex", gap: 4, padding: 5, background: "#151311", border: "1px solid #2A2521", borderRadius: 999, marginTop: 8 }}>
          <button type="button" className={`lp-tg ${yearly ? "" : "lp-tg-on"}`} onClick={() => setYearly(false)}>Monthly</button>
          <button type="button" className={`lp-tg ${yearly ? "lp-tg-on" : ""}`} onClick={() => setYearly(true)}>Yearly</button>
        </div>
      </div>

      <PlanFlow plans={plans} yearly={yearly} />
    </div>
  );
}

const PIPE_STEPS = [
  { n: "01", t: "Find", sub: "IT companies in Pune · 48 found", w: "100%", chips: ["Industry", "City", "Filters"] },
  { n: "02", t: "Enrich", sub: "Emails, phones, LinkedIn, director", w: "82%", chips: ["Email", "Phone", "LinkedIn"] },
  { n: "03", t: "Grow", sub: "Scored leads, ready to call", w: "92%", chips: ["Score 86", "Call", "WhatsApp", "Excel"] },
];

const DEMOS = [
  { key: "Rubber seals · Pune", leads: [
    ["Sample Gaskets Pvt Ltd", "Bhosari", 92, true, true], ["Example Seals & Rings", "Chakan", 86, true, true],
    ["Demo Polymers", "Pimpri", 78, true, false], ["Test Industrial Rubber", "Hadapsar", 71, false, true],
    ["Sample Oilseal Works", "Talegaon", 64, true, false], ["Example Rubber Co", "Ranjangaon", 55, false, false]] },
  { key: "Packaging · Mumbai", leads: [
    ["Sample Packwell Ltd", "Andheri", 90, true, true], ["Example Cartons", "Vashi", 84, true, true],
    ["Demo Pack Solutions", "Thane", 77, true, false], ["Test Labels & Print", "Bhiwandi", 69, true, true],
    ["Sample Film Works", "Navi Mumbai", 60, false, true], ["Example Boxes", "Dadar", 52, false, false]] },
  { key: "Dental clinics · Delhi", leads: [
    ["Sample Smile Clinic", "Saket", 94, true, true], ["Example Dental Care", "Dwarka", 85, true, true],
    ["Demo Tooth Studio", "Rohini", 76, true, false], ["Test Orthodontics", "Karol Bagh", 70, false, true],
    ["Sample Dentistry", "Janakpuri", 62, true, false], ["Example Oral Health", "Pitampura", 54, false, false]] },
];
const DEMO_STEPS = ["Searching Google Maps", "Crawling websites", "Finding emails and phones", "Scoring leads"];

function LiveDemo() {
  const [pick, setPick] = useState(0);
  const [shown, setShown] = useState(0);
  const [step, setStep] = useState(0);
  const [run, setRun] = useState(0);
  const demo = DEMOS[pick];
  useEffect(() => {
    setShown(0); setStep(0);
    const timers = [];
    DEMO_STEPS.forEach((_, i) => timers.push(setTimeout(() => setStep(i), i * 900)));
    for (let i = 1; i <= demo.leads.length; i++) timers.push(setTimeout(() => setShown(i), 900 + i * 650));
    return () => timers.forEach(clearTimeout);
  }, [pick, run]);
  const done = shown >= demo.leads.length;
  return (
    <div className="lp-demo" id="live-demo">
      <div className="lp-demo-head">
        <div className="lp-core-eyebrow">Try it live</div>
        <h2>Watch a search turn into leads.</h2>
        <p>Pick an industry and city. This is a sample run, so the names are made up, but the steps are exactly what Lead Scrapper does for you.</p>
      </div>
      <div className="lp-demo-box">
        <div className="lp-demo-tabs">
          {DEMOS.map((d, i) => (
            <button key={d.key} type="button" className={"lp-demo-tab" + (i === pick ? " lp-on" : "")} onClick={() => { setPick(i); setRun(run + 1); }}>{d.key}</button>
          ))}
          <button type="button" className="lp-demo-run" onClick={() => setRun(run + 1)}>Run again</button>
        </div>
        <div className="lp-demo-body">
          <div className="lp-radar">
            <div className="lp-radar-sweep" />
            <div className="lp-radar-c lp-c1" /><div className="lp-radar-c lp-c2" /><div className="lp-radar-c lp-c3" />
            {demo.leads.map((l, i) => {
              const ang = (i / demo.leads.length) * 6.283 + 0.5, rad = 22 + ((i * 17) % 24);
              return (<span key={demo.key + i} className={"lp-pin" + (i < shown ? " lp-pin-on" : "")} style={{ left: (50 + rad * Math.cos(ang)) + "%", top: (50 + rad * Math.sin(ang)) + "%" }} />);
            })}
            <div className="lp-radar-label">{demo.key}</div>
          </div>
          <div className="lp-demo-side">
            <div className="lp-demo-steps">
              {DEMO_STEPS.map((s, i) => (
                <div key={s} className={"lp-dstep" + (i < step || done ? " lp-dd" : i === step ? " lp-dn" : "")}><i />{s}</div>
              ))}
            </div>
            <div className="lp-demo-table">
              <div className="lp-drow lp-dh"><span>Company</span><span>Email</span><span>Phone</span><span>Score</span></div>
              {demo.leads.slice(0, shown).map((l, i) => (
                <div key={demo.key + l[0]} className="lp-drow lp-dr">
                  <span><b>{l[0]}</b><small>{l[1]}</small></span>
                  <span className={l[3] ? "lp-yes" : "lp-no"}>{l[3] ? "Found" : "-"}</span>
                  <span className={l[4] ? "lp-yes" : "lp-no"}>{l[4] ? "Found" : "-"}</span>
                  <span><em style={{ "--s": l[2] + "%" }}>{l[2]}</em></span>
                </div>
              ))}
              {shown === 0 && <div className="lp-dempty">Starting search...</div>}
            </div>
            {done && <div className="lp-ddone">{demo.leads.length} leads ready. Download as Excel in one click.</div>}
          </div>
        </div>
      </div>
    </div>
  );
}

function Pipeline() {
  const [step, setStep] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setStep((s) => (s + 1) % PIPE_STEPS.length), 2600);
    return () => clearInterval(t);
  }, []);
  const pos = ["lp-rg-a", "lp-rg-b", "lp-rg-c"];
  return (
    <div className="lp-rg" aria-label="Find, Enrich, Grow">
      <div className="lp-rg-ring lp-rg-back" aria-hidden="true" />
      <div className="lp-rg-ring lp-rg-front" aria-hidden="true" />
      {PIPE_STEPS.map((p, i) => (
        <div key={p.n} className={`lp-rg-item ${pos[i]} ${i === step ? "lp-rg-act" : ""}`} onMouseEnter={() => setStep(i)}>
          <i className="lp-rg-ln" />
          <div className="lp-rg-card">
            <div className="lp-rg-t">{p.t}</div>
            <div className="lp-rg-s">{p.sub}</div>
          </div>
        </div>
      ))}
    </div>
  );
}

function FaqList() {
  const [open, setOpen] = useState(0);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {FAQS.map(([q, a], i) => (
        <div className="lp-faqitem" key={q}>
          <h3 style={{ margin: 0 }}>
            <button type="button" className="lp-faqbtn" aria-expanded={open === i} onClick={() => setOpen(open === i ? -1 : i)}>
              <span>{q}</span>
              <svg className="lp-plus" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#FF8A45" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d={open === i ? "M5 12h14" : "M12 5v14M5 12h14"} /></svg>
            </button>
          </h3>
          {open === i && <p className="lp-faqans">{a}</p>}
        </div>
      ))}
    </div>
  );
}

/* Icons shown floating around the laptop (Font Awesome Free, CC BY 4.0; Simple Icons, CC0) */
const FLOATERS = [
  { key: "linkedin", label: "LinkedIn", box: "0 0 448 512", d: "M100.28 448H7.4V148.9h92.88zM53.79 108.1C24.09 108.1 0 83.5 0 53.8a53.79 53.79 0 0 1 107.58 0c0 29.7-24.1 54.3-53.79 54.3zM447.9 448h-92.68V302.4c0-34.7-.7-79.2-48.29-79.2-48.29 0-55.69 37.7-55.69 76.7V448h-92.78V148.9h89.08v40.8h1.3c12.4-23.5 42.69-48.3 87.88-48.3 94 0 111.28 61.9 111.28 142.3V448z" },
  { key: "maps", label: "Google Maps", box: "0 0 24 24", d: "M19.527 4.799c1.212 2.608.937 5.678-.405 8.173-1.101 2.047-2.744 3.74-4.098 5.614-.619.858-1.244 1.75-1.669 2.727-.141.325-.263.658-.383.992-.121.333-.224.673-.34 1.008-.109.314-.236.684-.627.687h-.007c-.466-.001-.579-.53-.695-.887-.284-.874-.581-1.713-1.019-2.525-.51-.944-1.145-1.817-1.79-2.671L19.527 4.799zM8.545 7.705l-3.959 4.707c.724 1.54 1.821 2.863 2.871 4.18.247.31.494.622.737.936l4.984-5.925-.029.01c-1.741.601-3.691-.291-4.392-1.987a3.377 3.377 0 0 1-.209-.716c-.063-.437-.077-.761-.004-1.198l.001-.007zM5.492 3.149l-.003.004c-1.947 2.466-2.281 5.88-1.117 8.77l4.785-5.689-.058-.05-3.607-3.035zM14.661.436l-3.838 4.563a.295.295 0 0 1 .027-.01c1.6-.551 3.403.15 4.22 1.626.176.319.323.683.377 1.045.068.446.085.773.012 1.22l-.003.016 3.836-4.561A8.382 8.382 0 0 0 14.67.439l-.009-.003zM9.466 5.868L14.162.285l-.047-.012A8.31 8.31 0 0 0 11.986 0a8.439 8.439 0 0 0-6.169 2.766l-.016.018 3.665 3.084z" },
  { key: "email", label: "Email", box: "0 0 512 512", d: "M48 64C21.5 64 0 85.5 0 112c0 15.1 7.1 29.3 19.2 38.4L236.8 313.6c11.4 8.5 27 8.5 38.4 0L492.8 150.4c12.1-9.1 19.2-23.3 19.2-38.4c0-26.5-21.5-48-48-48L48 64zM0 176L0 384c0 35.3 28.7 64 64 64l384 0c35.3 0 64-28.7 64-64l0-208L294.4 339.2c-22.8 17.1-54 17.1-76.8 0L0 176z" },
  { key: "whatsapp", label: "WhatsApp", box: "0 0 448 512", d: "M380.9 97.1C339 55.1 283.2 32 223.9 32c-122.4 0-222 99.6-222 222 0 39.1 10.2 77.3 29.6 111L0 480l117.7-30.9c32.4 17.7 68.9 27 106.1 27h.1c122.3 0 224.1-99.6 224.1-222 0-59.3-25.2-115-67.1-157zm-157 341.6c-33.2 0-65.7-8.9-94-25.7l-6.7-4-69.8 18.3L72 359.2l-4.4-7c-18.5-29.4-28.2-63.3-28.2-98.2 0-101.7 82.8-184.5 184.6-184.5 49.3 0 95.6 19.2 130.4 54.1 34.8 34.9 56.2 81.2 56.1 130.5 0 101.8-84.9 184.6-186.6 184.6zm101.2-138.2c-5.5-2.8-32.8-16.2-37.9-18-5.1-1.9-8.8-2.8-12.5 2.8-3.7 5.6-14.3 18-17.6 21.8-3.2 3.7-6.5 4.2-12 1.4-32.6-16.3-54-29.1-75.5-66-5.7-9.8 5.7-9.1 16.3-30.3 1.8-3.7.9-6.9-.5-9.7-1.4-2.8-12.5-30.1-17.1-41.2-4.5-10.8-9.1-9.3-12.5-9.5-3.2-.2-6.9-.2-10.6-.2-3.7 0-9.7 1.4-14.8 6.9-5.1 5.6-19.4 19-19.4 46.3 0 27.3 19.9 53.7 22.6 57.4 2.8 3.7 39.1 59.7 94.8 83.8 35.2 15.2 49 16.5 66.6 13.9 10.7-1.6 32.8-13.4 37.4-26.4 4.6-13 4.6-24.1 3.2-26.4-1.3-2.5-5-3.9-10.5-6.6z" },
  { key: "web", label: "Website", box: "0 0 512 512", d: "M352 256c0 22.2-1.2 43.6-3.3 64l-185.3 0c-2.2-20.4-3.3-41.8-3.3-64s1.2-43.6 3.3-64l185.3 0c2.2 20.4 3.3 41.8 3.3 64zm28.8-64l123.1 0c5.3 20.5 8.1 41.9 8.1 64s-2.8 43.5-8.1 64l-123.1 0c2.1-20.6 3.2-42 3.2-64s-1.1-43.4-3.2-64zm112.6-32l-116.7 0c-10-63.9-29.8-117.4-55.3-151.6c78.3 20.7 142 77.5 171.9 151.6zm-149.1 0l-176.6 0c6.1-36.4 15.5-68.6 27-94.7c10.5-23.6 22.2-40.7 33.5-51.5C239.4 3.2 248.7 0 256 0s16.6 3.2 27.8 13.8c11.3 10.8 23 27.9 33.5 51.5c11.6 26 20.9 58.2 27 94.7zm-209 0L18.6 160C48.6 85.9 112.2 29.1 190.6 8.4C165.1 42.6 145.3 96.1 135.3 160zM8.1 192l123.1 0c-2.1 20.6-3.2 42-3.2 64s1.1 43.4 3.2 64L8.1 320C2.8 299.5 0 278.1 0 256s2.8-43.5 8.1-64zM194.7 446.6c-11.6-26-20.9-58.2-27-94.6l176.6 0c-6.1 36.4-15.5 68.6-27 94.6c-10.5 23.6-22.2 40.7-33.5 51.5C272.6 508.8 263.3 512 256 512s-16.6-3.2-27.8-13.8c-11.3-10.8-23-27.9-33.5-51.5zM135.3 352c10 63.9 29.8 117.4 55.3 151.6C112.2 482.9 48.6 426.1 18.6 352l116.7 0zm358.1 0c-30 74.1-93.6 130.9-171.9 151.6c25.5-34.2 45.2-87.7 55.3-151.6l116.7 0z" },
];

const SOCIAL_ICONS = {
  instagram: { box: "0 0 448 512", d: "M224.1 141c-63.6 0-114.9 51.3-114.9 114.9s51.3 114.9 114.9 114.9S339 319.5 339 255.9 287.7 141 224.1 141zm0 189.6c-41.1 0-74.7-33.5-74.7-74.7s33.5-74.7 74.7-74.7 74.7 33.5 74.7 74.7-33.6 74.7-74.7 74.7zm146.4-194.3c0 14.9-12 26.8-26.8 26.8-14.9 0-26.8-12-26.8-26.8s12-26.8 26.8-26.8 26.8 12 26.8 26.8zm76.1 27.2c-1.7-35.9-9.9-67.7-36.2-93.9-26.2-26.2-58-34.4-93.9-36.2-37-2.1-147.9-2.1-184.9 0-35.8 1.7-67.6 9.9-93.9 36.1s-34.4 58-36.2 93.9c-2.1 37-2.1 147.9 0 184.9 1.7 35.9 9.9 67.7 36.2 93.9s58 34.4 93.9 36.2c37 2.1 147.9 2.1 184.9 0 35.9-1.7 67.7-9.9 93.9-36.2 26.2-26.2 34.4-58 36.2-93.9 2.1-37 2.1-147.8 0-184.8zM398.8 388c-7.8 19.6-22.9 34.7-42.6 42.6-29.5 11.7-99.5 9-132.1 9s-102.7 2.6-132.1-9c-19.6-7.8-34.7-22.9-42.6-42.6-11.7-29.5-9-99.5-9-132.1s-2.6-102.7 9-132.1c7.8-19.6 22.9-34.7 42.6-42.6 29.5-11.7 99.5-9 132.1-9s102.7-2.6 132.1 9c19.6 7.8 34.7 22.9 42.6 42.6 11.7 29.5 9 99.5 9 132.1s2.7 102.7-9 132.1z" },
  facebook: { box: "0 0 320 512", d: "M80 299.3V512H196V299.3h86.5l18-97.8H196V166.9c0-51.7 20.3-71.5 72.7-71.5c16.3 0 29.4 .4 37 1.2V7.9C291.4 4 256.4 0 236.2 0C129.3 0 80 50.5 80 159.4v42.1H14v97.8H80z" },
};
const socialIcon = (key) => (SOCIAL_ICONS[key] || FLOATERS.find((f) => f.key === key));

const kunashLogo = "data:image/png;base64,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";
const dashLogo = "data:image/png;base64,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";

/* Demo dashboard shown on the laptop screen. All figures are sample data. */
const DASH_HTML = "<aside><img src=\"__LOGO__\" alt=\"\"><div class=\"n on\"><i></i>Dashboard</div><div class=\"n\"><i></i>Leads</div><div class=\"n\"><i></i>Enrichment</div><div class=\"n\"><i></i>Search</div><div class=\"n\"><i></i>History</div><div class=\"n\"><i></i>Insights</div><div class=\"n\"><i></i>Reports</div><div class=\"n\"><i></i>Settings</div></aside><main>\n<header><div><h1>Dashboard</h1><small>Lead Analysis · Company Scoring · Priority Identification</small></div><div class=\"u\"><i>D</i>Demo User</div></header>\n<div class=\"r\" style=\"grid-template-columns:repeat(4,1fr)\"><div class=\"c k\"><span>Total Leads</span><b>4,820</b><small>All-time records</small><em>▲ 10%</em></div><div class=\"c k\"><span>Leads Today</span><b>142</b><small>of 200 daily limit</small><em>▲ 18%</em></div><div class=\"c k\"><span>Emails Found</span><b>3,567</b><small>74% of all leads</small><em>▲ 6%</em></div><div class=\"c k\"><span>Searches Left</span><b>2</b><small>of 4 allowed today</small><em>Pro plan</em></div></div>\n<div class=\"r\" style=\"grid-template-columns:2.4fr 1fr\"><div class=\"c\"><h3>Leads Trend</h3><svg viewBox=\"0 0 700 230\" width=\"100%\"><line x1=\"40\" x2=\"680\" y1=\"200\" y2=\"200\" stroke=\"#f3e3d5\"/><text x=\"0\" y=\"204\">0</text><line x1=\"40\" x2=\"680\" y1=\"149\" y2=\"149\" stroke=\"#f3e3d5\"/><text x=\"0\" y=\"153\">200</text><line x1=\"40\" x2=\"680\" y1=\"97\" y2=\"97\" stroke=\"#f3e3d5\"/><text x=\"0\" y=\"101\">400</text><line x1=\"40\" x2=\"680\" y1=\"46\" y2=\"46\" stroke=\"#f3e3d5\"/><text x=\"0\" y=\"50\">600</text><polygon points=\"40,200 40,154 98,141 156,131 215,120 273,110 331,100 389,92 447,84 505,77 564,66 622,51 680,35 680,200\" fill=\"#ff6a0d\" opacity=\".12\"/><polyline points=\"40,154 98,141 156,131 215,120 273,110 331,100 389,92 447,84 505,77 564,66 622,51 680,35\" fill=\"none\" stroke=\"#ff6a0d\" stroke-width=\"3\"/><circle cx=\"40\" cy=\"154\" r=\"4\" fill=\"#ff6a0d\"/><circle cx=\"98\" cy=\"141\" r=\"4\" fill=\"#ff6a0d\"/><circle cx=\"156\" cy=\"131\" r=\"4\" fill=\"#ff6a0d\"/><circle cx=\"215\" cy=\"120\" r=\"4\" fill=\"#ff6a0d\"/><circle cx=\"273\" cy=\"110\" r=\"4\" fill=\"#ff6a0d\"/><circle cx=\"331\" cy=\"100\" r=\"4\" fill=\"#ff6a0d\"/><circle cx=\"389\" cy=\"92\" r=\"4\" fill=\"#ff6a0d\"/><circle cx=\"447\" cy=\"84\" r=\"4\" fill=\"#ff6a0d\"/><circle cx=\"505\" cy=\"77\" r=\"4\" fill=\"#ff6a0d\"/><circle cx=\"564\" cy=\"66\" r=\"4\" fill=\"#ff6a0d\"/><circle cx=\"622\" cy=\"51\" r=\"4\" fill=\"#ff6a0d\"/><circle cx=\"680\" cy=\"35\" r=\"4\" fill=\"#ff6a0d\"/><text x=\"30\" y=\"224\">Jan</text><text x=\"88\" y=\"224\">Feb</text><text x=\"146\" y=\"224\">Mar</text><text x=\"205\" y=\"224\">Apr</text><text x=\"263\" y=\"224\">May</text><text x=\"321\" y=\"224\">Jun</text><text x=\"379\" y=\"224\">Jul</text><text x=\"437\" y=\"224\">Aug</text><text x=\"495\" y=\"224\">Sep</text><text x=\"554\" y=\"224\">Oct</text><text x=\"612\" y=\"224\">Nov</text><text x=\"670\" y=\"224\">Dec</text></svg></div><div class=\"c\"><h3>Latest Search</h3><div class=\"d\"><div><b>50</b>Total Leads</div></div><div class=\"l\"><span>New 42</span><span>Duplicate 8</span></div></div></div>\n<div class=\"r\" style=\"grid-template-columns:1fr 1.6fr;flex:1\"><div class=\"c\"><h3>Enrichment Success</h3><div class=\"b\"><p>Email<small>3,567 / 4,820</small><b>74%</b></p><u><i style=\"width:74%\"></i></u></div><div class=\"b\"><p>Phone<small>4,435 / 4,820</small><b>92%</b></p><u><i style=\"width:92%\"></i></u></div><div class=\"b\"><p>LinkedIn<small>2,940 / 4,820</small><b>61%</b></p><u><i style=\"width:61%\"></i></u></div><div class=\"b\"><p>Director<small>2,217 / 4,820</small><b>46%</b></p><u><i style=\"width:46%\"></i></u></div></div><div class=\"c\"><h3>Search Performance</h3><table><tr><th>Search</th><th>Leads</th><th>New · Duplicate</th><th style=\"width:130px\">Volume</th><th>Status</th></tr><tr><td>IT Services · Pune</td><td>92</td><td>84 · 8</td><td><u><i style=\"width:92%\"></i></u></td><td><s>Done</s></td></tr><tr><td>Packaging · Mumbai</td><td>50</td><td>42 · 8</td><td><u><i style=\"width:50%\"></i></u></td><td><s>Done</s></td></tr><tr><td>Manufacturing · Nashik</td><td>88</td><td>79 · 9</td><td><u><i style=\"width:88%\"></i></u></td><td><s>Done</s></td></tr><tr><td>Dental Clinics · Delhi</td><td>64</td><td>58 · 6</td><td><u><i style=\"width:64%\"></i></u></td><td><s>Done</s></td></tr></table></div></div></main>".replace("__LOGO__", dashLogo);

function DemoDashboard() {
  const box = useRef(null);
  const [scale, setScale] = useState(0);
  useEffect(() => {
    const el = box.current;
    const fit = () => setScale(el.clientWidth / 1440);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="lp-screen" ref={box} role="img" aria-label="Sample Lead Scrapper dashboard with demo data">
      <div className="lp-dash" aria-hidden="true" style={{ transform: `scale(${scale})` }} dangerouslySetInnerHTML={{ __html: DASH_HTML }} />
    </div>
  );
}

function LaptopShowcase() {
  return (
    <div className="lp-universe-wrap" aria-label="Animated AI lead intelligence visual">
      <div className="lp-universe-grid" aria-hidden="true" />
      <div className="lp-universe">
        <div className="lp-earth">
          <div className="lp-earth-land" />
          <div className="lp-earth-glow" />
          <div className="lp-earth-lines" />
        </div>
        <div className="lp-earth-orbit lp-earth-orbit-a"><i /></div>
        <div className="lp-earth-orbit lp-earth-orbit-b"><i /></div>
        <div className="lp-earth-orbit lp-earth-orbit-c"><i /></div>
        <div className="lp-ai-core"><span>AI</span></div>
        <div className="lp-universe-label lp-label-one"><b>✦</b> AI ENRICHMENT <em>LIVE</em></div>
        <div className="lp-universe-label lp-label-two"><b>↗</b> LEAD DISCOVERY <strong>1,248</strong></div>
        <div className="lp-universe-label lp-label-three"><b>◎</b> DATA FLOW <strong>ACTIVE</strong></div>
        {Array.from({ length: 34 }, (_, i) => (
          <i key={i} className="lp-universe-particle" style={{
            "--x": `${(i * 37) % 100}%`, "--y": `${(i * 61) % 100}%`,
            "--delay": `${(i % 9) * -0.7}s`, "--duration": `${5 + (i % 6)}s`
          }} />
        ))}
      </div>
      <div className="lp-live-dashboard">
        <div className="lp-live-dash-head"><span><i /> LIVE LEAD INTELLIGENCE</span><b>● LIVE</b></div>
        <div className="lp-live-kpis">
          <div><small>Leads found</small><strong>1,248</strong><em>+18.6%</em></div>
          <div><small>Verified emails</small><strong>864</strong><em>+12.4%</em></div>
          <div><small>High priority</small><strong>326</strong><em>+8.2%</em></div>
        </div>
        <div className="lp-live-chart">
          <div className="lp-live-chart-title">Lead discovery activity <small>THIS WEEK</small></div>
          <svg viewBox="0 0 600 110" preserveAspectRatio="none" aria-hidden="true">
            <defs><linearGradient id="lpChartFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#9B5CFF" stopOpacity=".38"/><stop offset="1" stopColor="#9B5CFF" stopOpacity="0"/></linearGradient></defs>
            <path d="M0 90 C50 82 55 65 100 72 S160 86 205 52 S270 68 315 38 S380 60 420 30 S490 42 530 18 S570 25 600 5 V110 H0Z" fill="url(#lpChartFill)"/>
            <path d="M0 90 C50 82 55 65 100 72 S160 86 205 52 S270 68 315 38 S380 60 420 30 S490 42 530 18 S570 25 600 5" fill="none" stroke="#B77CFF" strokeWidth="3" vectorEffect="non-scaling-stroke"/>
          </svg>
        </div>
        <div className="lp-live-dash-foot"><span>● Data synced</span><span>AI scoring active</span><span>Updated just now</span></div>
      </div>
      <div className="lp-l3d-note">AI-powered lead discovery · Live demo dashboard</div>
    </div>
  );
}

/* Headline words appear one after another, like in the reference video */
function Words({ text, accent = "", className = "" }) {
  const all = [...text.split(" ").map((w) => [w, ""]), ...(accent ? accent.split(" ").map((w) => [w, "lp-acc"]) : [])];
  return (
    <span className={`lp-words ${className}`} data-rv="">
      {all.map(([w, c], i) => (<span key={i}><span className={`lp-w ${c}`} style={{ "--i": i }}>{w}</span>{" "}</span>))}
    </span>
  );
}

const HERO_CHIPS = ["Company", "Email", "Phone", "LinkedIn", "Director", "Website", "Google Maps link", "Lead score"];
const SPARKS = [[8, 22], [17, 64], [26, 38], [34, 14], [66, 18], [74, 56], [83, 30], [91, 70], [12, 84], [88, 12], [58, 82], [41, 74]];

function OrbitAndConnect() {
  const nodes = [
    { label: "Google Maps", key: "maps", x: 12, y: 22, title: "Business discovery", detail: "Company name, full address, location, rating and customer reviews." },
    { label: "Website", key: "web", x: 6, y: 50, title: "Website intelligence", detail: "Crawls important pages to find business emails, contact details and decision-makers." },
    { label: "Phone", key: "", x: 12, y: 78, title: "Direct contact", detail: "Collects available business phone numbers so your team can call prospects faster." },
    { label: "Email", key: "email", x: 88, y: 22, title: "Email discovery", detail: "Finds publicly listed business email addresses for targeted outreach." },
    { label: "LinkedIn", key: "linkedin", x: 94, y: 50, title: "LinkedIn insights", detail: "Finds company LinkedIn pages and available profile and follower information." },
    { label: "WhatsApp", key: "whatsapp", x: 88, y: 78, title: "Faster follow-ups", detail: "Keep contact details ready for quick, one-to-one WhatsApp follow-up." },
  ];
  return (
    <>
      <section className="lp-sec lp-orbit-sec lp-whosec">
        <h2><Words text="Built for people who" accent="sell to businesses." /></h2>
        <p className="lp-sub" data-rv="">Any industry, any city. If your customers are companies, Lead Scrapper finds them.</p>
        <div className="lp-whogrid"><div className="lp-glass lp-who" data-rv="" style={{ "--i": 0 }}><span className="lp-who-ic"><svg viewBox="0 0 24 24" aria-hidden="true"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/><polyline points="17 6 23 6 23 12"/></svg></span><h3>Marketing agencies</h3><p>Build a client list for every service you sell, city by city.</p></div><div className="lp-glass lp-who" data-rv="" style={{ "--i": 1 }}><span className="lp-who-ic"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.05 5A5 5 0 0 1 19 8.95M15.05 1A9 9 0 0 1 23 8.94m-1 7.98v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg></span><h3>Sales teams</h3><p>Start the day with fresh, scored leads and call the best ones first.</p></div><div className="lp-glass lp-who" data-rv="" style={{ "--i": 2 }}><span className="lp-who-ic"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="M3.27 6.96 12 12.01l8.73-5.05M12 22.08V12"/></svg></span><h3>Manufacturers and exporters</h3><p>Find dealers, distributors and buyers in any industrial area.</p></div><div className="lp-glass lp-who" data-rv="" style={{ "--i": 3 }}><span className="lp-who-ic"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg></span><h3>Freelancers and consultants</h3><p>Find businesses that need your work, with the owner's contact.</p></div></div>
      </section>
      <section className="lp-sec">
        <h2><Words text="Connects" accent="every channel you need" /></h2>
        <p className="lp-sub" data-rv="">Find a company once, then reach it the way that suits you.</p>
        <div className="lp-net" data-rv="">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {nodes.map(({ label, x, y }) => <path key={label} d={`M${x} ${y} H${x < 50 ? 30 : 70} V50 H50`} />)}
          </svg>
          <div className="lp-net-hub"><img src={kunashLogo} alt="Kunash Media" /></div>
          {nodes.map(({ label, key, x, y, title, detail }) => {
            const icon = FLOATERS.find((f) => f.key === key);
            const side = x < 50 ? "left" : "right";
            return (
              <div key={label} className={`lp-node-group lp-node-${side}`} style={{ left: `${x}%`, top: `${y}%` }}>
                <div className="lp-node">
                  {icon && <svg viewBox={icon.box} aria-hidden="true"><path d={icon.d} /></svg>}{label}
                </div>
                <div className="lp-node-detail">
                  <span className="lp-node-detail-kicker">{label}</span>
                  <strong>{title}</strong>
                  <p>{detail}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}

function WhyUs() {
  return (
    <section className="lp-whyx">
      <svg className="lp-waves" viewBox="0 0 1440 640" preserveAspectRatio="none" aria-hidden="true">
<defs>
<linearGradient id="wyo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#FF9A3D"/><stop offset=".55" stopColor="#E35D08" stopOpacity=".75"/><stop offset="1" stopColor="#7A2A04" stopOpacity=".1"/></linearGradient>
<linearGradient id="wyb" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#FF7A1A" stopOpacity=".9"/><stop offset=".45" stopColor="#8A3206" stopOpacity=".35"/><stop offset="1" stopColor="#FF7A1A" stopOpacity=".75"/></linearGradient>
<linearGradient id="wyd" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#3A302A" stopOpacity=".9"/><stop offset="1" stopColor="#14100D" stopOpacity="0"/></linearGradient>
</defs>
<path fill="url(#wyd)" d="M0 0H620C480 30 470 130 320 150C160 170 70 240 0 380Z"/>
<path fill="url(#wyo)" d="M0 0H300C250 55 150 50 90 100C50 132 20 150 0 190Z"/>
<path fill="url(#wyo)" transform="translate(1440 0) scale(-1 1)" d="M0 0H330C290 40 190 30 140 90C100 140 40 150 0 240Z"/>
<path fill="url(#wyd)" d="M1440 380C1300 420 1290 540 1120 560C960 580 900 640 820 640H1440Z"/>
<path fill="url(#wyb)" d="M0 540C130 520 210 610 420 604C640 598 700 640 820 640H0ZM900 640C1090 640 1180 566 1300 558C1370 553 1420 540 1440 528V640Z"/>
<path className="edge" d="M0 540C130 520 210 610 420 604C640 598 700 640 820 640M900 640C1090 640 1180 566 1300 558C1370 553 1420 540 1440 528M0 190C20 150 50 132 90 100C150 50 250 55 300 0"/>
</svg>
      <div className="lp-whyx-in">
        <div className="lp-whyx-head">
          <span className="lp-pill">✦ Smart Lead Extraction</span>
          <h2>Why Lead<br /><em>Scrapper?</em></h2>
          <p>Clean data you can trust, kept private to your account.</p>
        </div>
        <div className="lp-whyx-art" aria-hidden="true">
          <div className="lp-podium"><i /><i /></div>
          <div className="lp-orbit" />
          <div className="lp-screen">
            <div className="lp-dots3"><i /><i /><i /></div>
            <div className="lp-screen-body">
              <div className="lp-mini-bars">{[30, 42, 55, 70, 92].map((h, i) => <u key={h} style={{ height: `${h}%`, animationDelay: `${i * 0.12}s` }} />)}</div>
              <div className="lp-mini-list">{[1, 2, 3].map((i) => <span key={i}><b>✓</b><s /></span>)}</div>
            </div>
          </div>
          <div className="lp-fi f1"><svg viewBox="0 0 24 24"><path d="M12 21s7-6 7-11a7 7 0 10-14 0c0 5 7 11 7 11zM12 8a2.5 2.5 0 100 5 2.5 2.5 0 000-5z"/></svg></div>
          <div className="lp-fi f2"><svg viewBox="0 0 24 24"><path d="M3 6h18v12H3zM3 7l9 7 9-7"/></svg></div>
          <div className="lp-fi f3"><svg viewBox="0 0 24 24"><path d="M5 21V4h9v17M14 9h5v12M3 21h18M8 8h3M8 12h3M8 16h3"/></svg></div>
          <div className="lp-fi f4"><svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3"/><path d="M3 20c0-4 2.5-6 6-6s6 2 6 6M16 6a3 3 0 010 6M18 14c2 1 3 3 3 6"/></svg></div>
        </div>
        <div className="lp-wcards">
<a className="lp-wcard" data-rv="" href="#features"><i><svg viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5"/></svg></i><div><h3>Honest data</h3><p>If a website has no email, the sheet says Not Found instead of guessing.</p></div><b aria-hidden="true">→</b></a>
<a className="lp-wcard" data-rv="" href="#how"><i><svg viewBox="0 0 24 24"><path d="M13 2L4 14h7l-1 8 9-12h-7z"/></svg></i><div><h3>Fast</h3><p>Search by industry and city, then download Excel.</p></div><b aria-hidden="true">→</b></a>
<a className="lp-wcard" data-rv="" href="#pricing"><i><svg viewBox="0 0 24 24"><path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5"/></svg></i><div><h3>Separate</h3><p>Your leads, history and reports stay in your own account.</p></div><b aria-hidden="true">→</b></a>
        </div>
      </div>
    </section>
  );
}

function FinalCta() {
  return (
    <section className="lp-sec lp-final">
      <h2><Words text="When you need more than" accent="just a lead list" /></h2>
      <div className="lp-glass lp-cta" data-rv="">
        <div>Start your first search <span className="lp-acc">with Lead Scrapper</span></div>
        <div className="lp-row"><a className="lp-btn-o" href="#/signup">Start free trial</a><a className="lp-btn-g" href="#contact-us" data-talk="">Talk to us</a></div>
      </div>
    </section>
  );
}


/* Cinematic Reports animation (scripted like the reference video). All figures are sample data.
   The scene is drawn on a fixed 1280x720 stage and scaled to fit the page. */
const LOOP_MS = 10500;
const NAV = ["Dashboard", "Leads", "Search", "History", "Reports", "Settings"];
const BARS = [42, 66, 38, 80, 55, 92, 48, 74, 60, 88, 52, 70];
const at = (s) => ({ "--d": `${s}s` });

function Count({ to, from, run, suffix = "" }) {
  const [n, setN] = useState(to);
  useEffect(() => {
    if (!run) { setN(to); return undefined; }
    setN(0);
    let raf = 0;
    const t0 = performance.now() + from * 1000;
    const tick = (now) => {
      const k = Math.max(0, Math.min(1, (now - t0) / 2000));
      setN(Math.round(to * (1 - Math.pow(1 - k, 2))));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [to, from, run]);
  return <>{n}{suffix}</>;
}

function Donut({ d }) {
  return (
    <svg className="rc-donut" viewBox="0 0 100 100" style={at(d)}>
      <circle cx="50" cy="50" r="38" className="rc-track" />
      <circle cx="50" cy="50" r="38" className="rc-ring" pathLength="100" />
    </svg>
  );
}

function Scene({ run }) {
  return (
    <div className="rc-scene">
      <div className="rc-grid" />
      <div className="rc-beam" />
      <div className="rc-planet"><i /></div>

      <div className="rc-intro"><b>✦</b> Lead Scrapper</div>
      <div className="rc-title">
        <div className="rc-star"><i /><span>✦</span><i /></div>
        <strong>Smart Reports</strong>
        <small>Customized Dashboard</small>
      </div>

      <div className="rc-word">Lead Scrapper</div>
      <div className="rc-ghost rc-g1"><Donut d={4.4} /></div>
      <div className="rc-ghost rc-g2"><Donut d={4.6} /></div>
      <div className="rc-ghost rc-g3">{BARS.map((h, i) => <u key={i} style={{ height: `${h}%` }} />)}</div>
      <div className="rc-ghost rc-g4">{BARS.map((h, i) => <u key={i} style={{ height: `${100 - h / 2}%` }} />)}</div>

      <div className="rc-win-pos">
        <div className="rc-win">
          <aside>
            <em>✦ Lead Scrapper</em>
            <div className="rc-user"><i />Demo User</div>
            {NAV.map((n, i) => <div key={n} className={`rc-nav rc-up${i === 4 ? " on" : ""}`} style={at(1.6 + i * 0.07)}><i />{n}</div>)}
          </aside>
          <div className="rc-main">
            <div className="rc-search"><span>Search</span><i /><i /><i /></div>
            <div className="rc-hello rc-up" style={at(1.55)}>Hello, there</div>
            <div className="rc-ask">Your report is ready to explore</div>
            <div className="rc-chips">
              {["Bar", "Line", "Pie"].map((c, i) => <span key={c} className="rc-up" style={at(2 + i * 0.12)}>{c}</span>)}
            </div>

            <div className="rc-views">
              <div className="rc-view rc-va">
                <div className="rc-card rc-up rc-file" style={at(1.85)}>
                  <small>Imported file</small>
                  <b>leads-export.xlsx</b>
                  <p>120 rows read. Charts created from your columns.</p>
                  <span className="rc-btn">Open report</span>
                </div>
                <div className="rc-card rc-up rc-gauge" style={at(2.05)}>
                  <small>Email coverage</small>
                  <svg viewBox="0 0 120 70"><path d="M12 62a48 48 0 0 1 96 0" className="rc-track" /><path d="M12 62a48 48 0 0 1 96 0" className="rc-arc" pathLength="100" /></svg>
                  <b><Count to={70} from={2.1} run={run} suffix="%" /></b>
                </div>
                <div className="rc-card rc-up rc-split" style={at(2.3)}>
                  <small>New vs duplicate</small>
                  <Donut d={2.5} />
                </div>
                <div className="rc-card rc-up rc-rows" style={at(2.45)}>
                  <small>Top cities</small>
                  {["Pune", "Mumbai", "Nashik"].map((c, i) => <div key={c}><span>{c}</span><s><i style={{ width: `${90 - i * 22}%`, ...at(2.7 + i * 0.15) }} /></s></div>)}
                </div>
              </div>

              <div className="rc-view rc-vb">
                <div className="rc-card rc-up rc-kpi" style={at(5.1)}>
                  <small>Total leads</small>
                  <b><Count to={120} from={5.2} run={run} /></b>
                  <s><i style={{ width: "70%", ...at(5.3) }} /></s>
                </div>
                <div className="rc-card rc-up rc-bars" style={at(5.25)}>
                  <small>Leads by city</small>
                  <div>{BARS.map((h, i) => <u key={i} style={{ height: `${h}%`, ...at(5.4 + i * 0.07) }} />)}</div>
                </div>
                <div className="rc-card rc-up rc-area" style={at(5.55)}>
                  <small>Leads over time</small>
                  <svg viewBox="0 0 300 90" preserveAspectRatio="none">
                    <path className="rc-fill" d="M0 72L40 58L80 66L120 36L160 48L200 22L240 34L300 8V90H0Z" />
                    <path className="rc-line" pathLength="100" d="M0 72L40 58L80 66L120 36L160 48L200 22L240 34L300 8" />
                  </svg>
                </div>
                <div className="rc-card rc-up rc-checks" style={at(5.75)}>
                  {["Bar chart added", "Line chart added", "Pie chart added", "Saved to reports"].map((t, i) => <div key={t} className="rc-up" style={at(5.9 + i * 0.15)}><i>✓</i>{t}</div>)}
                </div>
              </div>
            </div>
          </div>
          <div className="rc-fab">✦</div>
        </div>

        <div className="rc-float rc-f1">▦ Excel</div>
        <div className="rc-float rc-f2">≡ CSV</div>
        <div className="rc-float rc-f3">
          <small>New report</small>
          <p>Analyse, customise and understand your lead data</p>
          <s><i style={{ width: "77%", ...at(2.4) }} /></s>
          <em><Count to={77} from={2.4} run={run} suffix="%" /></em>
        </div>
      </div>
    </div>
  );
}

function ReportsCinema() {
  const box = useRef(null);
  const [fit, setFit] = useState({ s: 0, w: 1280 });
  const [seen, setSeen] = useState(false);
  const [take, setTake] = useState(0);
  const [still] = useState(() => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);

  useEffect(() => {
    const el = box.current;
    const resize = () => {
      const w = el.clientWidth;
      // phones get their own narrow 600x720 scene so the text stays readable
      const phone = w < 640;
      setFit({ s: w / (phone ? 600 : 1280), w: phone ? 600 : 1280 });
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    // the animation waits until the page intro is over
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting && !el.closest(".lp-run")), { threshold: 0.35 });
    io.observe(el);
    const afterIntro = () => { io.unobserve(el); io.observe(el); };
    window.addEventListener("lp-intro-done", afterIntro);
    return () => { ro.disconnect(); io.disconnect(); window.removeEventListener("lp-intro-done", afterIntro); };
  }, []);

  useEffect(() => {
    if (!seen || still) return undefined;
    const id = setInterval(() => setTake((t) => t + 1), LOOP_MS);
    return () => clearInterval(id);
  }, [seen, still]);

  const run = seen && !still;
  return (
    <div className={`rc${run ? " rc-run" : ""}${still ? " rc-still" : ""}${fit.w === 600 ? " rc-phone" : ""}`} ref={box} role="img" aria-label="Animated sample Reports dashboard with placeholder data">
      <div className="rc-stage" aria-hidden="true" style={{ height: 720 * fit.s }}>
        <div style={{ position: "absolute", left: 0, top: 0, width: fit.w, height: 720, transform: `scale(${fit.s})`, transformOrigin: "0 0" }}>
          <Scene key={`${take}-${run}`} run={run} />
        </div>
      </div>
    </div>
  );
}

function LandingPageInner() {
  const [menuOpen, setMenuOpen] = useState(false);
  const toggleMenu = () => setMenuOpen((o) => !o);
  const closeMenu = () => setMenuOpen(false);
  const [sent, setSent] = useState("");

  // smooth scrolling for the menu links, only while this page is open
  useEffect(() => {
    const root = document.documentElement;
    const oldBehavior = root.style.scrollBehavior;
    const oldSnap = root.style.scrollSnapType;
    root.style.scrollBehavior = "smooth";
    root.style.scrollSnapType = "y proximity";   // sections settle one screen at a time
    const oldPad = root.style.scrollPaddingTop;
    root.style.scrollPaddingTop = "76px";   // keeps headings clear of the fixed header
    return () => { root.style.scrollBehavior = oldBehavior; root.style.scrollSnapType = oldSnap; root.style.scrollPaddingTop = oldPad; };
  }, []);

  // sections fade up and headlines type in as they scroll into view
  useEffect(() => {
    const root = document.querySelector(".lp");
    if (!root || !("IntersectionObserver" in window)) return undefined;
    root.classList.add("lp-motion");
    const io = new IntersectionObserver((entries) => entries.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add("lp-in"); io.unobserve(e.target); }
    }), { threshold: 0.15 });
    root.querySelectorAll("[data-rv]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  const [talk, setTalk] = useState(null);
  const [talkMsg, setTalkMsg] = useState("");
  useEffect(() => {
    const h = (e) => {
      const a = e.target.closest && e.target.closest("[data-talk]");
      if (!a) return;
      e.preventDefault();
      setTalkMsg(""); setTalk(a.getAttribute("data-talk") || "");
    };
    const k = (e) => { if (e.key === "Escape") setTalk(null); };
    document.addEventListener("click", h); document.addEventListener("keydown", k);
    return () => { document.removeEventListener("click", h); document.removeEventListener("keydown", k); };
  }, []);
  const sendTalk = async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const d = Object.fromEntries(new FormData(form).entries());
    if (!String(d.name || "").trim() || !String(d.email || "").trim()) { setTalkMsg("Please enter your name and email."); return; }
    setTalkMsg("Sending…");
    try {
      const msg = (talk ? `[${talk} plan] ` : "") + (String(d.message || "").trim() || "Please contact me about the plan.");
      const r = await fetch(`${API_URL}/api/public/contact`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: d.name, email: d.email, phone: d.phone || "", company: d.company || "", message: msg }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { setTalkMsg(j.detail || "Could not send. Please try again."); return; }
      setTalkMsg("done");
      form.reset();
    } catch { setTalkMsg("Cannot connect to the server. Please try again later."); }
  };

  const sendMessage = async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());
    if (!String(data.name || "").trim() || !String(data.email || "").trim() || !String(data.message || "").trim()) {
      setSent("Please fill in your name, email and message.");
      return;
    }
    setSent("Sending…");
    try {
      const r = await fetch(`${API_URL}/api/public/contact`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: data.name, email: data.email, phone: data.phone || "",
          company: data.company || "", message: data.message,
        }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setSent(d.detail || "Could not send the message. Please try again."); return; }
      setSent("Thank you! We have received your message and will reply soon.");
      form.reset();
    } catch {
      setSent("Cannot connect to the server. Please try again later.");
    }
  };

  return (
    <div className="lp">
      <div style={{"background":"#0B0B0B","color":"#F5EBDD","fontFamily":"Inter,system-ui,sans-serif","fontSize":"16px","lineHeight":"1.6","width":"100%","boxSizing":"border-box","overflow":"clip"}}>


{talk !== null && (
  <div className="lp-modal" onMouseDown={(e) => { if (e.target === e.currentTarget) setTalk(null); }} role="dialog" aria-modal="true">
    <form className="lp-modal-box" onSubmit={sendTalk}>
      <button type="button" className="lp-modal-x" onClick={() => setTalk(null)} aria-label="Close">×</button>
      {talkMsg === "done" ? (
        <div className="lp-modal-ok"><div className="lp-modal-tick">✓</div><h3>Thank you!</h3><p>We have received your details and will contact you soon.</p><button type="button" className="lp-btn-o" onClick={() => setTalk(null)}>Close</button></div>
      ) : (<>
        <h3>Talk to us{talk ? ` about ${talk}` : ""}</h3>
        <p>Fill in your details and we will get back to you.</p>
        <input name="name" placeholder="Your name *" autoComplete="name" />
        <input name="email" type="email" placeholder="Email *" autoComplete="email" />
        <input name="phone" placeholder="Phone / WhatsApp" autoComplete="tel" />
        <input name="company" placeholder="Company" autoComplete="organization" />
        <textarea name="message" rows={3} placeholder="Anything you want to tell us (optional)" />
        {talkMsg && <div className="lp-modal-msg">{talkMsg}</div>}
        <button type="submit" className="lp-pc-btn"><span>Send</span><i>↗</i></button>
      </>)}
    </form>
  </div>
)}

{/* HERO WRAP */}
<div style={{"position":"relative","overflow":"clip"}}>
<div className="lp-par" style={{"position":"absolute","top":"-160px","left":"-120px"}}><div className="lp-orb" style={{"position":"relative","width":"560px","height":"560px","background":"#FF6A1A","opacity":".38","animation":"lp-orbMove 12s ease-in-out infinite"}}></div></div>
<div className="lp-par" style={{"position":"absolute","top":"200px","right":"-160px"}}><div className="lp-orb" style={{"position":"relative","width":"480px","height":"480px","background":"#C2410C","opacity":".32","animation":"lp-orbMove 15s ease-in-out infinite reverse"}}></div></div>

{/* NAV */}
<div className="lp-header">
<a className="lp-brand" href="#top" onClick={(e) => { e.preventDefault(); window.scrollTo({ top: 0 }); }}>
<img className="lp-logo" src={kunashLogo} alt="Kunash Media" />
<span className="lp-brandname">Lead Scrapper</span>
</a>
<button type="button" className="lp-menubtn" onClick={toggleMenu} aria-label="Open menu">Menu</button>
<div className="lp-dnav" style={{"display":"flex","flexWrap":"wrap","alignItems":"center","gap":"8px 28px"}}>
<a className="lp-navlink" href="#features">Features</a>
<a className="lp-navlink" href="#reports">Reports</a>
<a className="lp-navlink" href="#how">How it works</a>
<a className="lp-navlink" href="#pricing">Pricing</a>
<a className="lp-navlink" href="#faq">FAQ</a>
<a className="lp-navlink" href="#contact-us">Contact</a>
<a className="lp-navlink" href="#/login">Login</a>
<a href="#/signup" style={{"background":"#F5EBDD","color":"#0B0B0B","textDecoration":"none","fontWeight":"600","fontSize":"15px","padding":"11px 22px","borderRadius":"999px"}}>Sign up</a>
</div>
</div>

{menuOpen && (<>
<div className="lp-mpanel">
<a href="#features" onClick={closeMenu}>Features</a>
<a href="#reports" onClick={closeMenu}>Reports</a>
<a href="#how" onClick={closeMenu}>How it works</a>
<a href="#pricing" onClick={closeMenu}>Pricing</a>
<a href="#faq" onClick={closeMenu}>FAQ</a>
<a href="#contact-us" onClick={closeMenu}>Contact</a>
<a href="#/login" onClick={closeMenu}>Login</a>
<a href="#/signup" onClick={closeMenu} style={{"background":"#FF6A1A","color":"#0B0B0B","fontWeight":"600","textAlign":"center"}}>Sign up</a>
</div>
</>)}

<div className="lp-hero">
{/* HERO TEXT */}
<div style={{"position":"relative","maxWidth":"1000px","margin":"0 auto","boxSizing":"border-box","padding":"56px 32px 24px","display":"flex","flexDirection":"column","alignItems":"center","textAlign":"center","gap":"26px"}}>
<div style={{"display":"flex","alignItems":"center","gap":"10px","background":"#151311","border":"1px solid #3A322B","borderRadius":"999px","padding":"8px 18px","fontSize":"14px","fontWeight":"500"}}>
<div className="lp-livedot"></div>AI lead engine · Find. Enrich. Grow.
</div>
<h1 style={{"margin":"0","fontFamily":"'Space Grotesk',sans-serif","fontWeight":"700","fontSize":"clamp(34px,5vw,58px)","lineHeight":"1.02","letterSpacing":"-0.03em"}}><Words text="Find every lead" /><br /><Words text="before your" accent="competitor does." /></h1>
<p style={{"margin":"0","fontSize":"17px","color":"#CFC2B0","maxWidth":"600px"}}>Search any industry and city. Lead Scrapper crawls each company website, finds emails, phones and LinkedIn pages, and scores every lead for you.</p>
<div style={{"display":"flex","flexWrap":"wrap","justifyContent":"center","gap":"14px","marginTop":"6px"}}>
<a className="lp-btn-o" href="#/signup">Start free trial</a>
<a className="lp-btn-g" href="#how">See how it works</a>
</div>
<div style={{"fontSize":"13px","color":"#B8AC9C"}}>7 days free. No card needed.</div>
</div>

<div data-rv="" className="lp-heroart lp-heroart-enhanced">
<LaptopShowcase />
<div className="lp-ai-float lp-ai-float-top" aria-hidden="true">
  <span className="lp-ai-pulse"></span><span>AI ENRICHMENT</span><b>Running</b>
  <div className="lp-ai-track"><i /></div>
</div>
<div className="lp-ai-float lp-ai-float-bottom" aria-hidden="true">
  <div className="lp-ai-miniicon">✦</div>
  <div><small>LEADS DISCOVERED</small><strong>1,248 <em>+18.6%</em></strong></div>
  <div className="lp-ai-bars"><i /><i /><i /><i /><i /><i /><i /></div>
</div>
<div className="lp-ai-orbit lp-ai-orbit-one" aria-hidden="true"></div>
<div className="lp-ai-orbit lp-ai-orbit-two" aria-hidden="true"></div>
</div>

<div className="lp-herochips" data-rv="">
<div>Every lead comes with</div>
<p>{HERO_CHIPS.map((c, i) => <span key={c} style={{ "--i": i }}>{c}</span>)}</p>
</div>
{SPARKS.map(([x, y], i) => <i key={i} className="lp-spark" style={{ left: `${x}%`, top: `${y}%`, animationDelay: `${i * -0.4}s` }} />)}
</div>


</div>

<div className="lp-flowstrip" aria-label="Lead generation workflow">
  <div className="lp-flowstrip-label">FROM SEARCH TO SALES-READY LEADS</div>
  <div className="lp-flowstrip-track">
    <span><i>⌕</i> Discover companies</span><b>→</b>
    <span><i>◎</i> Crawl websites</span><b>→</b>
    <span><i>✉</i> Enrich contacts</span><b>→</b>
    <span><i>✦</i> Score &amp; export</span>
  </div>
</div>

<LiveDemo />
<OrbitAndConnect />

{/* FEATURES */}
<div id="features" style={{"maxWidth":"1200px","margin":"0 auto","boxSizing":"border-box","padding":"0 32px 112px","display":"flex","flexDirection":"column","gap":"48px"}}>
<div className="lp-rv" style={{"display":"flex","flexDirection":"column","gap":"14px","maxWidth":"700px"}}>
<div style={{"fontSize":"14px","fontWeight":"600","color":"#FF6A1A","letterSpacing":".1em","textTransform":"uppercase"}}>Features</div>
<h2 style={{"margin":"0","fontFamily":"'Space Grotesk',sans-serif","fontWeight":"700","fontSize":"clamp(28px,3.6vw,40px)","lineHeight":"1.06","letterSpacing":"-0.025em"}}>One tool. The whole lead pipeline.</h2>
</div>
<div className="lp-bento">
<div data-rv="" style={{"minWidth":"0","display":"flex"}}><div className="lp-tilt"><div className="lp-pop" style={{"width":"52px","height":"52px","borderRadius":"16px","background":"#FF6A1A","display":"flex","alignItems":"center","justifyContent":"center","marginBottom":"18px"}}><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#0B0B0B" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg></div><h3 style={{"margin":"0 0 10px","fontFamily":"'Space Grotesk',sans-serif","fontSize":"20px","fontWeight":"600"}}>Targeted search</h3><p style={{"margin":"0","color":"#CFC2B0"}}>Country, state, city and industry, with an IT-only filter that removes parks, shops and clinics.</p></div></div>
<div data-rv="" style={{"minWidth":"0","display":"flex"}}><div className="lp-tilt"><div className="lp-pop" style={{"width":"52px","height":"52px","borderRadius":"16px","background":"#FF6A1A","display":"flex","alignItems":"center","justifyContent":"center","marginBottom":"18px"}}><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#0B0B0B" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/></svg></div><h3 style={{"margin":"0 0 10px","fontFamily":"'Space Grotesk',sans-serif","fontSize":"20px","fontWeight":"600"}}>Deep crawling</h3><p style={{"margin":"0","color":"#CFC2B0"}}>Finds every email on a company site. Choose how many pages to crawl. No email? It says Not Found.</p></div></div>
<div data-rv="" style={{"minWidth":"0","display":"flex"}}><div className="lp-tilt"><div className="lp-pop" style={{"width":"52px","height":"52px","borderRadius":"16px","background":"#FF6A1A","display":"flex","alignItems":"center","justifyContent":"center","marginBottom":"18px"}}><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#0B0B0B" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg></div><h3 style={{"margin":"0 0 10px","fontFamily":"'Space Grotesk',sans-serif","fontSize":"20px","fontWeight":"600"}}>Lead scoring</h3><p style={{"margin":"0","color":"#CFC2B0"}}>A 0 to 100 score on every lead, so your team calls the best ones first.</p></div></div>

<div data-rv="" style={{"minWidth":"0","display":"flex"}}><div className="lp-tilt"><div className="lp-pop" style={{"width":"52px","height":"52px","borderRadius":"16px","background":"#F5EBDD","display":"flex","alignItems":"center","justifyContent":"center","marginBottom":"18px"}}><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#0B0B0B" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9h10M7 13h6"/></svg></div><h3 style={{"margin":"0 0 10px","fontFamily":"'Space Grotesk',sans-serif","fontSize":"20px","fontWeight":"600"}}>Company profiles</h3><p style={{"margin":"0","color":"#CFC2B0"}}>Contacts, LinkedIn, director, rating, reviews and map link in one clean view.</p></div></div>
<div data-rv="" style={{"minWidth":"0","display":"flex"}}><div className="lp-tilt"><div className="lp-pop" style={{"width":"52px","height":"52px","borderRadius":"16px","background":"#F5EBDD","display":"flex","alignItems":"center","justifyContent":"center","marginBottom":"18px"}}><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#0B0B0B" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v9h9"/><path d="M20.5 15A9 9 0 1 1 9 3.5"/></svg></div><h3 style={{"margin":"0 0 10px","fontFamily":"'Space Grotesk',sans-serif","fontSize":"20px","fontWeight":"600"}}>Insights and reports</h3><p style={{"margin":"0","color":"#CFC2B0"}}>Build dashboards with bar, line, pie, column and area charts. Save, reopen and export.</p></div></div>
<div data-rv="" style={{"minWidth":"0","display":"flex"}}><div className="lp-tilt"><div className="lp-pop" style={{"width":"52px","height":"52px","borderRadius":"16px","background":"#F5EBDD","display":"flex","alignItems":"center","justifyContent":"center","marginBottom":"18px"}}><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#0B0B0B" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 19h16"/></svg></div><h3 style={{"margin":"0 0 10px","fontFamily":"'Space Grotesk',sans-serif","fontSize":"20px","fontWeight":"600"}}>Clean Excel export</h3><p style={{"margin":"0","color":"#CFC2B0"}}>Only scraped data in the sheet. Lead status, notes and follow-ups stay separate.</p></div></div>
</div>
</div>

{/* REPORTS */}
<div id="reports" style={{"position":"relative","overflow":"hidden","background":"#0E0D0C","borderTop":"1px solid #2A2521","borderBottom":"1px solid #2A2521"}}>
<div className="lp-par" style={{"position":"absolute","top":"-120px","right":"-140px"}}><div className="lp-orb" style={{"position":"relative","width":"460px","height":"460px","background":"#FF6A1A","opacity":".22","animation":"lp-orbMove 14s ease-in-out infinite"}}></div></div>
<div style={{"position":"relative","maxWidth":"1200px","margin":"0 auto","boxSizing":"border-box","padding":"112px 32px 104px","display":"flex","flexDirection":"column","gap":"56px"}}>

<div className="lp-rv" style={{"display":"flex","flexDirection":"column","gap":"14px","maxWidth":"780px"}}>
<div style={{"fontSize":"14px","fontWeight":"600","color":"#FF6A1A","letterSpacing":".1em","textTransform":"uppercase"}}>Reports</div>
<h2 style={{"margin":"0","fontFamily":"'Space Grotesk',sans-serif","fontWeight":"700","fontSize":"clamp(28px,3.6vw,40px)","lineHeight":"1.06","letterSpacing":"-0.025em"}}>Download the Excel. Import it. <span className="lp-shine">Your dashboard builds itself.</span></h2>
<p style={{"margin":"0","color":"#CFC2B0","maxWidth":"620px"}}>Take the data you exported from Lead Scrapper, drop it into the Reports page, and a live dashboard with charts is ready in seconds. No formulas, no manual charting.</p>
</div>

<div className="lp-steps" style={{"display":"flex","flexWrap":"wrap","gap":"20px"}}>
<div className="lp-rv" style={{"flex":"1 1 300px","minWidth":"0","display":"flex"}}><div className="lp-tilt"><div className="lp-pop" style={{"width":"52px","height":"52px","borderRadius":"16px","background":"#FF6A1A","display":"flex","alignItems":"center","justifyContent":"center","marginBottom":"18px"}}><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#0B0B0B" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 19h16"/></svg></div><div style={{"fontSize":"13px","fontWeight":"600","color":"#FF6A1A","letterSpacing":".08em"}}>STEP 1</div><h3 style={{"margin":"4px 0 10px","fontFamily":"'Space Grotesk',sans-serif","fontSize":"20px","fontWeight":"600"}}>Download Excel</h3><p style={{"margin":"0","color":"#CFC2B0"}}>Export your scraped leads as an Excel or CSV file from the Results page.</p></div></div>
<div className="lp-rv" style={{"flex":"1 1 300px","minWidth":"0","display":"flex"}}><div className="lp-tilt"><div className="lp-pop" style={{"width":"52px","height":"52px","borderRadius":"16px","background":"#FF6A1A","display":"flex","alignItems":"center","justifyContent":"center","marginBottom":"18px"}}><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#0B0B0B" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 15V3M7 8l5-5 5 5"/><path d="M4 19h16"/></svg></div><div style={{"fontSize":"13px","fontWeight":"600","color":"#FF6A1A","letterSpacing":".08em"}}>STEP 2</div><h3 style={{"margin":"4px 0 10px","fontFamily":"'Space Grotesk',sans-serif","fontSize":"20px","fontWeight":"600"}}>Import in Reports</h3><p style={{"margin":"0","color":"#CFC2B0"}}>Open the Reports page, choose Create New Dashboard and import the file.</p></div></div>
<div className="lp-rv" style={{"flex":"1 1 300px","minWidth":"0","display":"flex"}}><div className="lp-tilt"><div className="lp-pop" style={{"width":"52px","height":"52px","borderRadius":"16px","background":"#FF6A1A","display":"flex","alignItems":"center","justifyContent":"center","marginBottom":"18px"}}><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="#0B0B0B" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg></div><div style={{"fontSize":"13px","fontWeight":"600","color":"#FF6A1A","letterSpacing":".08em"}}>STEP 3</div><h3 style={{"margin":"4px 0 10px","fontFamily":"'Space Grotesk',sans-serif","fontSize":"20px","fontWeight":"600"}}>Live dashboard</h3><p style={{"margin":"0","color":"#CFC2B0"}}>Charts are generated automatically from your columns. Save it and reopen anytime.</p></div></div>
</div>

<div>
<ReportsCinema />
<div style={{"fontSize":"12px","color":"#8F8272","textAlign":"center","marginTop":"20px"}}>Sample dashboard with placeholder data</div>
</div>

<div style={{"display":"flex","flexWrap":"wrap","gap":"16px 32px"}}>
<div style={{"flex":"1 1 240px","minWidth":"0","display":"flex","gap":"12px","alignItems":"flex-start"}}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#FF6A1A" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{"flex":"none","marginTop":"3px"}}><path d="M5 12.5l4.5 4.5L19 7.5"/></svg><div style={{"color":"#CFC2B0"}}>Bar, line, pie, column, area and table charts</div></div>
<div style={{"flex":"1 1 240px","minWidth":"0","display":"flex","gap":"12px","alignItems":"flex-start"}}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#FF6A1A" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{"flex":"none","marginTop":"3px"}}><path d="M5 12.5l4.5 4.5L19 7.5"/></svg><div style={{"color":"#CFC2B0"}}>Edit, change the type of, or delete any chart</div></div>
<div style={{"flex":"1 1 240px","minWidth":"0","display":"flex","gap":"12px","alignItems":"flex-start"}}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#FF6A1A" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{"flex":"none","marginTop":"3px"}}><path d="M5 12.5l4.5 4.5L19 7.5"/></svg><div style={{"color":"#CFC2B0"}}>Save named dashboards in Saved Reports</div></div>
<div style={{"flex":"1 1 240px","minWidth":"0","display":"flex","gap":"12px","alignItems":"flex-start"}}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#FF6A1A" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{"flex":"none","marginTop":"3px"}}><path d="M5 12.5l4.5 4.5L19 7.5"/></svg><div style={{"color":"#CFC2B0"}}>Reopen, rename and export to Excel or CSV anytime</div></div>
</div>

</div>
</div>

{/* HOW IT WORKS + CUBE */}
<div id="how" style={{"background":"#F5EBDD","color":"#0B0B0B","overflow":"hidden"}}>
<div style={{"maxWidth":"1200px","margin":"0 auto","boxSizing":"border-box","padding":"104px 32px","display":"flex","flexWrap":"wrap","alignItems":"center","gap":"56px"}}>
<div style={{"flex":"1 1 340px","minWidth":"0","background":"#0B0B0B","borderRadius":"32px","height":"360px","display":"flex","alignItems":"center","justifyContent":"center","overflow":"hidden"}}>
<Pipeline />
</div>
<div style={{"flex":"1 1 420px","minWidth":"0","display":"flex","flexDirection":"column","gap":"28px"}}>
<div className="lp-rv" style={{"display":"flex","flexDirection":"column","gap":"12px"}}>
<div style={{"fontSize":"14px","fontWeight":"600","color":"#9A3412","letterSpacing":".1em","textTransform":"uppercase"}}>How it works</div>
<h2 style={{"margin":"0","fontFamily":"'Space Grotesk',sans-serif","fontWeight":"700","fontSize":"clamp(28px,3.6vw,40px)","lineHeight":"1.06","letterSpacing":"-0.025em"}}>Search in the morning. Call by lunch.</h2>
</div>
<div className="lp-rv" style={{"display":"flex","gap":"18px","alignItems":"flex-start"}}><div style={{"fontFamily":"'Space Grotesk',sans-serif","fontSize":"34px","fontWeight":"700","lineHeight":"1","color":"transparent","webkitTextStroke":"2px #C2410C","flex":"none"}}>01</div><div><h3 style={{"margin":"0 0 4px","fontFamily":"'Space Grotesk',sans-serif","fontSize":"20px","fontWeight":"600"}}>Find</h3><p style={{"margin":"0","color":"#3D342B"}}>Pick the industry and city. Results come back filtered to businesses you want.</p></div></div>
<div className="lp-rv" style={{"display":"flex","gap":"18px","alignItems":"flex-start"}}><div style={{"fontFamily":"'Space Grotesk',sans-serif","fontSize":"34px","fontWeight":"700","lineHeight":"1","color":"transparent","webkitTextStroke":"2px #C2410C","flex":"none"}}>02</div><div><h3 style={{"margin":"0 0 4px","fontFamily":"'Space Grotesk',sans-serif","fontSize":"20px","fontWeight":"600"}}>Enrich</h3><p style={{"margin":"0","color":"#3D342B"}}>The crawler adds emails, phones, LinkedIn, followers and director from each company website.</p></div></div>
<div className="lp-rv" style={{"display":"flex","gap":"18px","alignItems":"flex-start"}}><div style={{"fontFamily":"'Space Grotesk',sans-serif","fontSize":"34px","fontWeight":"700","lineHeight":"1","color":"transparent","webkitTextStroke":"2px #C2410C","flex":"none"}}>03</div><div><h3 style={{"margin":"0 0 4px","fontFamily":"'Space Grotesk',sans-serif","fontSize":"20px","fontWeight":"600"}}>Grow</h3><p style={{"margin":"0","color":"#3D342B"}}>Scored leads with one-tap call and WhatsApp. Export to Excel or CSV when ready.</p></div></div>
</div>
</div>
</div>

{/* AI ASSISTANT */}
<div id="assistant" className="lp-ai">
<svg className="lp-waves" viewBox="0 0 1440 640" preserveAspectRatio="none" aria-hidden="true">
<defs>
<linearGradient id="aio" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#FF9A3D"/><stop offset=".55" stopColor="#E35D08" stopOpacity=".75"/><stop offset="1" stopColor="#7A2A04" stopOpacity=".1"/></linearGradient>
<linearGradient id="aib" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#FF7A1A" stopOpacity=".9"/><stop offset=".45" stopColor="#8A3206" stopOpacity=".35"/><stop offset="1" stopColor="#FF7A1A" stopOpacity=".75"/></linearGradient>
<linearGradient id="aid" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#3A302A" stopOpacity=".9"/><stop offset="1" stopColor="#14100D" stopOpacity="0"/></linearGradient>
</defs>
<path fill="url(#aid)" d="M0 0H620C480 30 470 130 320 150C160 170 70 240 0 380Z"/>
<path fill="url(#aio)" d="M0 0H300C250 55 150 50 90 100C50 132 20 150 0 190Z"/>
<path fill="url(#aio)" transform="translate(1440 0) scale(-1 1)" d="M0 0H330C290 40 190 30 140 90C100 140 40 150 0 240Z"/>
<path fill="url(#aid)" d="M1440 380C1300 420 1290 540 1120 560C960 580 900 640 820 640H1440Z"/>
<path fill="url(#aib)" d="M0 540C130 520 210 610 420 604C640 598 700 640 820 640H0ZM900 640C1090 640 1180 566 1300 558C1370 553 1420 540 1440 528V640Z"/>
<path className="edge" d="M0 540C130 520 210 610 420 604C640 598 700 640 820 640M900 640C1090 640 1180 566 1300 558C1370 553 1420 540 1440 528M0 190C20 150 50 132 90 100C150 50 250 55 300 0"/>
</svg>
<div className="lp-ai-in">
<div className="lp-rv lp-ai-text">
<span className="lp-pill">✦ AI assistant</span>
<h2>Ask your leads<br /><em>anything.</em></h2>
<p>The assistant reads your own collected data. Ask who to call first, which companies have no email, or what to say in the first message.</p>
<a className="lp-ai-btn" href="#contact-us" data-talk="">Contact<i>→</i></a>
</div>
<div className="lp-rv lp-ai-art">
<div className="lp-bot" aria-hidden="true"><svg viewBox="0 0 64 64"><path d="M32 8v8"/><circle cx="32" cy="7" r="3"/><rect x="13" y="16" width="38" height="30" rx="15"/><rect className="face" x="19" y="23" width="26" height="16" rx="8"/><circle className="eye" cx="27" cy="30" r="2.6"/><circle className="eye" cx="37" cy="30" r="2.6"/><path d="M13 27H9v10h4M51 27h4v10h-4M22 54c2-5 18-5 20 0"/></svg></div>
<div className="lp-chat">
<div className="lp-chat-q">Which leads should I call first?</div>
<div className="lp-chat-row"><b>✕</b><div>Start with leads scoring 80 and above that have both an email and a phone number. I can list them with director names.</div></div>
<div className="lp-chat-row"><b>✕</b><div className="lp-dotsy"><i /><i /><i /></div></div>
<div className="lp-chat-in" aria-hidden="true"><span>Ask anything…</span><em>➤</em></div>
</div>
</div>
</div>
</div>

{/* ABOUT */}
<div id="about" className="lp-about">
<div className="lp-about-in">
<div className="lp-rv lp-about-head">
<div className="lp-about-eye">About us</div>
<h2>Built to make prospecting simple.</h2>
<p>Kunash Media Solution builds tools that help businesses find and reach the right customers. Lead Scrapper brings the slow parts of prospecting into one place: searching, visiting websites and copying contact details. It is made for teams that want a clean list of real companies, not a pile of guesses.</p>
</div>
<div className="lp-notes">
{[
  ["01", "Honest data", "If a contact is not on a company's website, you see Not Found. Nothing is guessed or made up."],
  ["02", "Built for action", "Every lead gets a score and a priority, with call and WhatsApp ready in the sheet."],
  ["03", "Simple to start", "Choose an industry and a city. Lead Scrapper does the searching, crawling and sorting."],
  ["04", "Made for teams", "Share one clean list, export to Excel and keep follow-ups separate from scraped data."],
].map(([n, t, d], i) => (
  <div className="lp-note" data-rv="" style={{ "--i": i }} key={n}>
    <span className="lp-tape" />
    <div className="lp-note-in"><b>{n}</b><h3>{t}</h3><p>{d}</p></div>
  </div>
))}
</div>
</div>
</div>

<WhyUs />

{/* PRICING */}
<Pricing />

<div id="faq-contact" className="lp-fc">
{/* FAQ */}
<div id="faq" style={{"maxWidth":"900px","margin":"0 auto","boxSizing":"border-box","padding":"48px 32px 112px","display":"flex","flexDirection":"column","gap":"36px"}}>
<div className="lp-rv" style={{"display":"flex","flexDirection":"column","alignItems":"center","textAlign":"center","gap":"14px"}}>
<div style={{"fontSize":"14px","fontWeight":"600","color":"#FF6A1A","letterSpacing":".1em","textTransform":"uppercase"}}>FAQ</div>
<h2 style={{"margin":"0","fontFamily":"'Space Grotesk',sans-serif","fontWeight":"700","fontSize":"clamp(28px,3.6vw,40px)","lineHeight":"1.06","letterSpacing":"-0.025em"}}>FAQ</h2>
</div>
<FaqList />
</div>

{/* CONTACT */}
<div id="contact-us" style={{"maxWidth":"1200px","margin":"0 auto","boxSizing":"border-box","padding":"0 32px 112px","display":"flex","flexWrap":"wrap","gap":"48px"}}>
<div className="lp-rv" style={{"flex":"1 1 340px","minWidth":"0","display":"flex","flexDirection":"column","gap":"18px"}}>
<div style={{"fontSize":"14px","fontWeight":"600","color":"#FF6A1A","letterSpacing":".1em","textTransform":"uppercase"}}>Contact us</div>
<h2 style={{"margin":"0","fontFamily":"'Space Grotesk',sans-serif","fontWeight":"700","fontSize":"clamp(28px,3.6vw,40px)","lineHeight":"1.06","letterSpacing":"-0.025em"}}>Let's talk about your leads.</h2>
<p style={{"margin":"0","color":"#CFC2B0","maxWidth":"440px"}}>Tell us what you sell and who you want to reach. We will reply with a live demo or answers to your questions.</p>
<div style={{"display":"flex","flexDirection":"column","gap":"16px","marginTop":"8px"}}>
<ul className="lp-next"><li><b>1</b><span>Send us your industry and city</span></li><li><b>2</b><span>We reply with a live demo</span></li><li><b>3</b><span>Start finding leads the same day</span></li></ul>{CONFIG.email && (<div><div className="lp-flabel">Email</div><div style={{"color":"#CFC2B0"}}>{CONFIG.email}</div></div>)}
{CONFIG.phone && (<div><div className="lp-flabel">Phone</div><div style={{"color":"#CFC2B0"}}>{CONFIG.phone}</div></div>)}
{CONFIG.whatsapp && (<div><div className="lp-flabel">WhatsApp</div><div style={{"color":"#CFC2B0"}}>{CONFIG.whatsapp}</div></div>)}
{CONFIG.address && (<div><div className="lp-flabel">Address</div><div style={{"color":"#CFC2B0"}}>{CONFIG.address}</div></div>)}
</div>
</div>
<div className="lp-rv" style={{"flex":"1.2 1 420px","minWidth":"0","display":"flex"}}><form onSubmit={sendMessage} style={{"flex":"1","background":"#151311","border":"1px solid #3A322B","borderRadius":"24px","padding":"32px","display":"flex","flexDirection":"column","gap":"18px"}}>
<div style={{"display":"flex","flexWrap":"wrap","gap":"18px"}}>
<div style={{"flex":"1 1 200px","minWidth":"0","display":"flex","flexDirection":"column","gap":"8px"}}><label className="lp-flabel" htmlFor="c-name">Name</label><input className="lp-field" id="c-name" name="name" type="text" placeholder="Your name" /></div>
<div style={{"flex":"1 1 200px","minWidth":"0","display":"flex","flexDirection":"column","gap":"8px"}}><label className="lp-flabel" htmlFor="c-email">Work email</label><input className="lp-field" id="c-email" name="email" type="email" placeholder="you@company.com" /></div>
</div>
<div style={{"display":"flex","flexWrap":"wrap","gap":"18px"}}>
<div style={{"flex":"1 1 200px","minWidth":"0","display":"flex","flexDirection":"column","gap":"8px"}}><label className="lp-flabel" htmlFor="c-phone">Phone</label><input className="lp-field" id="c-phone" name="phone" type="tel" placeholder="Phone number" /></div>
<div style={{"flex":"1 1 200px","minWidth":"0","display":"flex","flexDirection":"column","gap":"8px"}}><label className="lp-flabel" htmlFor="c-company">Company</label><input className="lp-field" id="c-company" name="company" type="text" placeholder="Company name" /></div>
</div>
<div style={{"display":"flex","flexDirection":"column","gap":"8px"}}><label className="lp-flabel" htmlFor="c-msg">Message</label><textarea className="lp-field" id="c-msg" name="message" rows="4" placeholder="What industry and city do you want to search?"></textarea></div>
<button type="submit" className="lp-btn-o" style={{"border":"0","cursor":"pointer","font":"600 16px Inter,sans-serif","alignSelf":"flex-start"}}>Send message</button>{sent && (<div style={{"color":"#FFB27A","fontSize":"15px"}}>{sent}</div>)}
</form></div>
</div>

</div>
<FinalCta />

{/* FOOTER */}
<footer className="lp-foot">
<div className="lp-foot-body">
<div className="lp-foot-cols">
<div className="lp-foot-brand">
<div className="lp-foot-logo"><span style={{ backgroundImage: `url(${kunashLogo})` }} /><div><b>KUNASH</b><em>MEDIA SOLUTION</em></div></div>
<p>Find. Enrich. Grow. A lead generation tool by Kunash Media Solution.</p>
</div>
<nav className="lp-foot-col" aria-label="Product"><h4>Product</h4><a href="#features">Features</a><a href="#reports">Reports</a><a href="#how">How it works</a><a href="#pricing">Pricing</a></nav>
<nav className="lp-foot-col" aria-label="Company"><h4>Company</h4><a href="#about">About us</a><a href="#faq">FAQ</a><a href="#contact-us">Contact</a></nav>
<nav className="lp-foot-col" aria-label="Account"><h4>Account</h4><a href="#/login">Login</a><a href="#/signup">Sign up</a></nav>
<div className="lp-foot-col lp-foot-follow"><h4>Follow us</h4>
<div className="lp-social-links" aria-label="Kunash Media social media links">
    <a href="https://www.instagram.com/kunash_media_solutions/" target="_blank" rel="noopener noreferrer" aria-label="Instagram" title="Instagram"><svg className="lp-social-svg" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.3" cy="6.7" r=".6" fill="currentColor"/></svg></a>
    <a href="https://www.linkedin.com/company/kunash-media/" target="_blank" rel="noopener noreferrer" aria-label="LinkedIn" title="LinkedIn"><svg className="lp-social-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M16 8a6 6 0 0 1 6 6v7h-4v-7a2 2 0 0 0-4 0v7h-4v-7a6 6 0 0 1 6-6z" transform="translate(-2 0) scale(.92)"/><rect x="2.5" y="9.5" width="3.6" height="11"/><circle cx="4.3" cy="4.6" r="1.9"/></svg></a>
    <a href="https://www.facebook.com/kunashmediasolutions/" target="_blank" rel="noopener noreferrer" aria-label="Facebook" title="Facebook"><svg className="lp-social-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z"/></svg></a>
    <a href="https://wa.me/918080473916" target="_blank" rel="noopener noreferrer" aria-label="WhatsApp" title="WhatsApp"><svg className="lp-social-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5a8.4 8.4 0 0 1-12.4 7.4L3 21l1.9-5.5A8.4 8.4 0 1 1 21 11.5z"/><path d="M9 8.5c0 3.2 2.8 6 6 6l1-1.6-2-1-.9.8c-.9-.4-1.7-1.2-2.1-2.1l.8-.9-1-2z"/></svg></a>
  </div>
</div>
</div>
<div className="lp-foot-bar">
<span>© 2026 Kunash Media Solution. All rights reserved.</span>
<strong>Find. Analyse. <b>Connect.</b></strong>
<button type="button" className="lp-foot-up" aria-label="Back to top" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>↑</button>
</div>
</div>
</footer>
</div>
    </div>
  );
}


/* ================= cinematic intro: the real page flies by in 3D ================= */
let introPlayed = false; // plays on every fresh page load / refresh

const INTRO_STOPS = [
  ["Home", null],
  ["Features", "#features"],
  ["Reports", "#reports"],
  ["How it works", "#how"],
  ["AI assistant", "#assistant"],
  ["About us", "#about"],
  ["Pricing", "#pricing"],
  ["FAQ & Contact", "#faq-contact"],
];

/* The intro runs on the REAL page (no iframe): the page is scaled and tilted like a
   camera shot, its sections are added one by one, and at the end it settles to normal. */
function LandingIntro() {
  const skip = (() => {
    try {
      if (window.self !== window.top) return true;
      if (/nointro/.test(window.location.search)) return true;
      if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return true;
      if (introPlayed) return true;
    } catch { /* ignore */ }
    return false;
  })();
  const [on, setOn] = useState(!skip);
  const [cap, setCap] = useState("");
  const stopRef = useRef(null);

  useLayoutEffect(() => {
    if (!on) return undefined;
    const lp = document.querySelector(".lp");
    const wrap = lp && lp.firstElementChild;
    if (!lp || !wrap) { introPlayed = true; setOn(false); return undefined; }
    const html = document.documentElement;
    let raf = 0, dead = false, started = false, timer = 0;
    const kids = Array.from(wrap.children);
    let info = [];

    const cleanup = () => {
      cancelAnimationFrame(raf); clearTimeout(timer);
      info.forEach((k) => { (k.cards || []).forEach((c) => { c.style.transition = ""; c.style.transitionDelay = ""; c.style.opacity = ""; c.style.transform = ""; }); k.el.style.transition = "none"; k.el.style.opacity = ""; k.el.style.transform = ""; k.el.style.transitionDelay = ""; k.el.style.transformOrigin = ""; });
      lp.classList.remove("lp-run");
      lp.style.transform = ""; lp.style.width = ""; lp.style.filter = "";
      html.style.overflow = ""; document.body.style.overflow = "";
      window.scrollTo(0, 0);
      // let the page itself reveal everything normally
      requestAnimationFrame(() => info.forEach((k) => { k.el.style.transition = ""; }));
      introPlayed = true;
      setOn(false);
      window.dispatchEvent(new Event("lp-intro-done"));
    };
    stopRef.current = () => { dead = true; cleanup(); };

    html.style.overflow = "hidden";
    window.scrollTo(0, 0);
    const vw = window.innerWidth, vh = window.innerHeight;
    const narrow = vw < 700;
    lp.classList.add("lp-run");
    lp.style.width = vw + "px";
    info = kids.map((el) => ({ el, shown: false, y: 0, h: 0 }));
    info.forEach((k) => {
      k.el.style.opacity = "0";
      k.el.style.transform = "translateY(200px) scale(.92)";
      k.el.style.transformOrigin = "50% 0";
      k.el.style.transition = "none";
    });

    const cardsOf = (el) => Array.from(el.querySelectorAll(".lp-bento > *"));
    info.forEach((k) => {
      k.cards = cardsOf(k.el);
      k.cards.forEach((c) => {
        c.style.opacity = "0"; c.style.transform = "translateY(70px) scale(.85)";
        c.style.transition = "none";
      });
    });
    const begin = () => {
      try {
        info.forEach((k) => {
          k.el.style.transition = "opacity .55s ease, transform .65s cubic-bezier(.2,.8,.2,1)";
          k.cards.forEach((c) => { c.style.transition = "opacity .4s ease, transform .5s cubic-bezier(.2,.9,.3,1.15)"; });
        });
        const base = lp.getBoundingClientRect().top;
        info.forEach((k) => { const r = k.el.getBoundingClientRect(); k.y = r.top - base; k.h = r.height; });
        const H = lp.offsetHeight;
        const list = vw > 980 ? INTRO_STOPS : INTRO_STOPS.flatMap((x) => (x[1] === "#faq-contact" ? [["FAQ", "#faq"], ["Contact us", "#contact-us"]] : [x]));
        const stops = list.map(([name, sel]) => {
          const el = sel ? wrap.querySelector(sel) : kids[0];
          const i = Math.max(0, kids.findIndex((k) => k === el || (el && k.contains(el))));
          const part = el && el !== info[i].el && (sel === "#faq" || sel === "#contact-us");
          const top = part ? (el.getBoundingClientRect().top - info[i].el.getBoundingClientRect().top) / 0.92 : 0;
          return { name, i, top, h: part ? el.offsetHeight : 0 };
        });
        // Match the reference clip: one continuous, quick camera glide through
        // the real page, then zoom back out and settle on the opening view.
        const sStop = narrow ? 0.9 : 0.74;
        const sFull = Math.min((vh * 0.78) / H, 0.86);
        const PER = 780, MOVE = 500, N = stops.length;
        const tFly = N * PER, tBack = 750, tHold = 250, tDive = 550;
        const E = (x) => (x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
        const L = (a, b, k) => a + (b - a) * k;
        const cl = (v) => Math.max(0, Math.min(1, v));
        const camFor = (i, pan) => {
          const k = info[stops[i].i];
          const extra = Math.max(0, (stops[i].h || k.h) - vh / sStop + 80);
          return { s: sStop, ty: Math.max(0, k.y + stops[i].top - 28 + extra * pan), rx: 8 };
        };
        const start = { s: sStop * 0.66, ty: 0, rx: 28 };
        const reveal = (idx) => {
          const lim = info[idx].y + info[idx].h;
          let n = 0;
          info.forEach((k) => {
            if (!k.shown && k.y < lim - 1) {
              k.shown = true; k.el.style.transitionDelay = (n * 0.08) + "s"; n++;
              k.el.style.opacity = "1"; k.el.style.transform = "none";
              k.cards.forEach((c, ci) => { c.style.transitionDelay = (0.15 + ci * 0.07) + "s"; c.style.opacity = "1"; c.style.transform = "none"; });
            }
          });
        };
        let revealed = -1, last = performance.now(), lastY = 0, dived = false;
        const t0 = performance.now();
        started = true;
        const tick = (now) => {
          if (dead) return;
          // the first frame can carry a time slightly before t0; never go below zero
          const t = Math.max(0, now - t0);
          let c;
          if (t < tFly) {
            const i = Math.floor(t / PER), u = t - i * PER;
            if (i !== revealed) { revealed = i; reveal(stops[i].i); setCap(stops[i].name); }
            const from = i === 0 ? start : camFor(i - 1, 1);
            const k = E(cl(u / MOVE));
            const to = camFor(i, 0);
            const hold = camFor(i, E(cl((u - MOVE) / (PER - MOVE))));
            c = { s: L(from.s, to.s, k), ty: k < 1 ? L(from.ty, to.ty, k) : hold.ty, rx: L(from.rx, to.rx, k) };
          } else if (t < tFly + tBack) {
            const k = E((t - tFly) / tBack);
            const f = camFor(N - 1, 1);
            c = { s: L(f.s, sFull, k), ty: L(f.ty, 0, k), rx: L(f.rx, 0, k) };
            if (revealed !== 99) { revealed = 99; info.forEach((x) => { x.shown = true; x.el.style.opacity = "1"; x.el.style.transform = "none"; x.cards.forEach((c) => { c.style.transitionDelay = "0s"; c.style.opacity = "1"; c.style.transform = "none"; }); }); setCap("Everything in one place"); }
          } else if (t < tFly + tBack + tHold) {
            c = { s: sFull, ty: 0, rx: 0 };
          } else if (t < tFly + tBack + tHold + tDive) {
            if (!dived) { dived = true; setCap(""); }
            const k = E((t - tFly - tBack - tHold) / tDive);
            c = { s: L(sFull, 1, k), ty: 0, rx: 0 };
          } else { cleanup(); return; }
          const x0 = (vw - vw * c.s) / 2;
          lp.style.transform = `perspective(1400px) translate(${vw / 2}px, ${vh / 2}px) rotateX(${c.rx}deg) translate(${-vw / 2}px, ${-vh / 2}px) translate(${x0}px, ${-c.ty * c.s}px) scale(${c.s})`;
          const dt = Math.max(1, now - last);
          last = now; lastY = c.ty;
          lp.style.filter = "none";
          raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      } catch (err) { cleanup(); }
    };
    timer = setTimeout(begin, 300);
    return () => { dead = true; if (!started) { clearTimeout(timer); } };
  }, [on]);

  if (!on) return null;
  return (
    <>
      <div className="lp-intro-bg" />
      {cap && <div className="lp-intro-cap" key={cap}>{cap}</div>}
      <button type="button" className="lp-intro-skip" onClick={() => stopRef.current && stopRef.current()}>Skip intro</button>
    </>
  );
}

export default function LandingPage() {
  return (<><LandingIntro /><LandingPageInner /></>);
}