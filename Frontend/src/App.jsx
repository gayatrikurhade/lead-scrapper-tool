import { useEffect, useState } from "react";
import "./App.css";
import logo from './assets/LOGO_IMAGE_B64.png';
import illustration from './assets/login_illustration.png';
import Shell from "./dashboard";
import LandingPage from "./LandingPage";
import { API_URL } from "./api";

/* ---------- Small inline icons ---------- */
const Svg = ({ children, size = 18, fill = "none", sw = 1.8 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke="currentColor" strokeWidth={sw}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);

const EyeIcon = ({ off }) => (
  <Svg size={20}>
    {off ? (<><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>)
         : (<><path d="M3 3l18 18" /><path d="M10.6 6.1A9.8 9.8 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.1 4M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7c1.7 0 3.2-.4 4.5-1" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></>)}
  </Svg>
);
const ShieldIcon = () => <Svg><path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6l7-3z" /></Svg>;
const FunnelIcon = () => <Svg size={20} fill="currentColor" sw={1}><path d="M3 4h18l-7 8.5V20l-4-2v-5.5z" /></Svg>;
const DiamondIcon = () => <Svg size={20} sw={2.2}><path d="M12 3l7 9-7 9-7-9 7-9z" /><circle cx="12" cy="12" r="1.8" fill="currentColor" stroke="none" /></Svg>;
const TargetIcon = () => <Svg size={20} sw={2}><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4.5" /><circle cx="12" cy="12" r="1.5" fill="currentColor" /></Svg>;
const UserIcon = () => <Svg size={16} fill="currentColor" sw={0}><circle cx="12" cy="8" r="4.2" /><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7z" /></Svg>;
const UserPlusIcon = () => <Svg size={17}><circle cx="9" cy="8" r="4" /><path d="M2 21c0-3.9 3.1-6.5 7-6.5s7 2.6 7 6.5" /><path d="M19 8v6M16 11h6" /></Svg>;
const MailIcon = () => <Svg size={19}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></Svg>;
const LockIcon = () => <Svg size={19}><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></Svg>;
const IdIcon = () => <Svg size={19}><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" /></Svg>;

/* ---------- Brand logo (your existing image) ---------- */
const Logo = () => <img src={logo} alt="Kunash Media Logo" className="brand-logo" />;

/* ---------- Illustration ---------- */
const Illustration = () => (
  <div className="illustration">
    <img src={illustration} alt="Lead search illustration" className="login-illustration" />
    <div className="script-tagline">Better Leads<br /><span>Bigger Opportunities</span></div>
  </div>
);

/* One input row with a leading icon (and optional eye button) */
function Field({ icon, label, id, type = "text", show, onToggle, ...rest }) {
  return (
    <>
      <label className="label" htmlFor={id}>{label}</label>
      <div className="field">
        <span className="field-icon">{icon}</span>
        <input id={id} className={`input ${onToggle ? "pw-input" : ""}`} type={onToggle ? (show ? "text" : "password") : type} {...rest} />
        {onToggle && (
          <button type="button" className="eye-btn" onClick={onToggle} aria-label="Toggle password visibility">
            <EyeIcon off={show} />
          </button>
        )}
      </div>
    </>
  );
}

/* Which screen to show, from the address bar:  (nothing) = landing page, #/login, #/signup */
const readRoute = () => {
  const h = window.location.hash;
  if (h.startsWith("#/login")) return "login";
  if (h.startsWith("#/signup")) return "signup";
  return "landing";
};

/* ---------- Main App ---------- */
export default function App() {
  const [route, setRoute] = useState(readRoute());
  const [tab, setTab] = useState(readRoute() === "signup" ? "register" : "login"); // "login" | "register"

  useEffect(() => {
    const onHash = () => {
      const r = readRoute();
      setRoute(r);
      if (r === "login") setTab("login");
      if (r === "signup") setTab("register");
      setError("");
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const [isLoggedIn, setIsLoggedIn] = useState(
  !!sessionStorage.getItem("access_token")
);

  // Login state
  const [loginForm, setLoginForm] = useState({ username: "", password: "", remember: false });
  const [showLoginPw, setShowLoginPw] = useState(false);

  // Register state
  const [regForm, setRegForm] = useState({
    fullName: "",
    email: "",
    username: "",
    password: "",
    confirm: "",
    agree: false,
  });
  const [showRegPw, setShowRegPw] = useState(false);
  const [showRegConfirm, setShowRegConfirm] = useState(false);
  const [error, setError] = useState("");

  const switchTab = (t) => {
    setTab(t);
    setError("");
  };

  const handleLogin = async (e) => {
    e.preventDefault();
    if (!loginForm.username.trim() || !loginForm.password) {
      setError("Please enter your username and password.");
      return;
    }
    setError("");
    try {
      const response = await fetch(`${API_URL}/api/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          identifier: loginForm.username.trim(),
          password: loginForm.password,
      }),
    });
    const data = await response.json();

      if (!response.ok) {
        setError(data.detail || "Login failed. Please try again.");
        return;
      }

      sessionStorage.setItem("access_token", data.access_token);
      sessionStorage.setItem("refresh_token", data.refresh_token);
      sessionStorage.setItem("user", JSON.stringify(data.user));
      sessionStorage.setItem("km_login_toast", "1"); // Dashboard shows "Login successful" once

      setIsLoggedIn(true);
      setError("");
    } catch (err) {
      setError("Cannot connect to the server. Please check wheather the backend is running.");
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    const { fullName, email, username, password, confirm, agree } = regForm;
    if (!fullName.trim() || !email.trim() || !username.trim() || !password || !confirm) {
      setError("Please fill in all the fields.");
      return;
    }
    if (!/^\S+@\S+\.\S+$/.test(email)) {
      setError("Please enter a valid email address.");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    if (!agree) {
      setError("Please accept the Terms & Conditions.");
      return;
    }
  
    setError("");
    
    
try {
  const response = await fetch(`${API_URL}/api/register`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      username: username.trim(),
      email: email.trim(),
      password: password,
    }),
  });

  const data = await response.json();

  if (!response.ok) {
    setError(data.detail || "Registration failed. Please try again.");
    return;
  }

  setRegForm({
    fullName: "",
    email: "",
    username: "",
    password: "",
    confirm: "",
    agree: false,
  });

  setLoginForm({
    username: username.trim(),
    password: "",
    remember: false,
  });

  setError("Account created successfully. Please log in.");
  setTab("login");
} catch (error) {
  setError("Cannot connect to server. Please check whether the backend is running.");
}
};

const isLogin = tab === "login"; 

if (isLoggedIn) {
  return <Shell />;
}

if (route === "landing") {
  return <LandingPage />;
}

  return (
    <div className="page">
      <div className="blob blob-tl" />
      <div className="blob blob-br" />

      <div className="card">
        {/* ---------- LEFT PANEL ---------- */}
        <section className="left">
          <div className="brand">
            <Logo />
            <div>
              <h2 className="brand-name">Kunash Media</h2>
              <p className="brand-sub">Lead Generation</p>
            </div>
          </div>

          <h1 className="tool-title">Lead <span>Scrapper</span> Tool</h1>
          <p className="tool-tagline">Find. Analyze. Connect.</p>

          <ul className="features">
            <li><span className="feat-icon"><FunnelIcon /></span><div><b>Lead Analysis</b><small>Get quality leads with smart filters</small></div></li>
            <li><span className="feat-icon"><DiamondIcon /></span><div><b>Company Scoring</b><small>Find high-value companies</small></div></li>
            <li><span className="feat-icon"><TargetIcon /></span><div><b>Priority Identification</b><small>Focus on the right opportunities</small></div></li>
          </ul>

          <Illustration />
        </section>

        {/* ---------- RIGHT PANEL ---------- */}
        <section className="right">
          <h1 className="welcome">{isLogin ? <>Welcome <span>Back</span></> : <>Create <span>Account</span></>}</h1>
          <p className="welcome-sub">
            {isLogin ? "Sign in to your account to continue" : "Fill in your details to get started"}
          </p>

          <div className="tabs" role="tablist">
            <button type="button" role="tab" aria-selected={isLogin}
              className={`tab ${isLogin ? "active" : ""}`} onClick={() => switchTab("login")}>
              <UserIcon /> Login
            </button>
            <button type="button" role="tab" aria-selected={!isLogin}
              className={`tab ${!isLogin ? "active" : ""}`} onClick={() => switchTab("register")}>
              <UserPlusIcon /> Create Account
            </button>
          </div>

          {error && <div className="error-box">{error}</div>}

          {isLogin ? (
            <form onSubmit={handleLogin} noValidate>
              <Field id="login-user" label="Username or Email" icon={<MailIcon />}
                name="kunash-login-id" placeholder="Enter your username or email"
                value={loginForm.username} autoComplete="off" readOnly
                onFocus={(e) => e.target.removeAttribute("readonly")}
                onChange={(e) => setLoginForm({ ...loginForm, username: e.target.value })} />

              <Field id="login-pw" label="Password" icon={<LockIcon />}
                name="kunash-login-secret" placeholder="Enter your password"
                show={showLoginPw} onToggle={() => setShowLoginPw(!showLoginPw)}
                value={loginForm.password} autoComplete="new-password" readOnly
                onFocus={(e) => e.target.removeAttribute("readonly")}
                onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })} />

              <div className="row-between">
                <label className="check">
                  <input type="checkbox" checked={loginForm.remember}
                    onChange={(e) => setLoginForm({ ...loginForm, remember: e.target.checked })} />
                  <span>Remember me</span>
                </label>
                <a href="#forgot" className="link" onClick={(e) => e.preventDefault()}>Forgot password?</a>
              </div>

              <button type="submit" className="btn-primary"><span className="arrow">→</span> Login</button>
            </form>
          ) : (
            <form onSubmit={handleRegister} noValidate>
              <Field id="reg-name" label="Full Name" icon={<IdIcon />} placeholder="Full Name"
                value={regForm.fullName} autoComplete="name"
                onChange={(e) => setRegForm({ ...regForm, fullName: e.target.value })} />
              <Field id="reg-email" label="Email" type="email" icon={<MailIcon />} placeholder="you@company.com"
                value={regForm.email} autoComplete="email"
                onChange={(e) => setRegForm({ ...regForm, email: e.target.value })} />
              <Field id="reg-user" label="Username" icon={<IdIcon />} placeholder="Choose a username"
                value={regForm.username} autoComplete="username"
                onChange={(e) => setRegForm({ ...regForm, username: e.target.value })} />
              <Field id="reg-pw" label="Password" icon={<LockIcon />} placeholder="Create a password"
                show={showRegPw} onToggle={() => setShowRegPw(!showRegPw)}
                value={regForm.password} autoComplete="new-password"
                onChange={(e) => setRegForm({ ...regForm, password: e.target.value })} />
              <Field id="reg-confirm" label="Confirm Password" icon={<LockIcon />} placeholder="Re-enter password"
                show={showRegConfirm} onToggle={() => setShowRegConfirm(!showRegConfirm)}
                value={regForm.confirm} autoComplete="new-password"
                onChange={(e) => setRegForm({ ...regForm, confirm: e.target.value })} />

              <div className="row-between single">
                <label className="check">
                  <input type="checkbox" checked={regForm.agree}
                    onChange={(e) => setRegForm({ ...regForm, agree: e.target.checked })} />
                  <span>I agree to the Terms &amp; Conditions</span>
                </label>
              </div>

              <button type="submit" className="btn-primary"><span className="arrow">+</span> Create Account</button>

              <p className="switch-text">
                Already have an account?{" "}
                <a href="#login" className="link strong" onClick={(e) => { e.preventDefault(); switchTab("login"); }}>Login</a>
              </p>
            </form>
          )}

          <div className="secure-box">
            <ShieldIcon />
            <span>Secure access for authorized users only</span>
          </div>

          <p className="switch-text" style={{ marginTop: 14 }}>
            <a href="#/" className="link" onClick={() => { window.location.hash = ""; }}>← Back to home</a>
          </p>
        </section>
      </div>
    </div>
  );
}
