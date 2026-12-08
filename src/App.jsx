import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  BarChart3,
  Bookmark,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleHelp,
  Clock3,
  Compass,
  FileText,
  House,
  LoaderCircle,
  LogOut,
  MapPin,
  Menu,
  Moon,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Sun,
  TrendingUp,
  X,
} from "lucide-react";
import { API_BASE_URL, apiRequest, runResearchRequest } from "./api.js";

const TOKEN_KEY = "estateiq_access_token";
const THEME_KEY = "estateiq_theme";

function formatCurrency(value, compact = false) {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
    notation: compact ? "compact" : "standard",
  }).format(value);
}

function prettyLabel(value) {
  return String(value)
    .replace(/_/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function formatDate(value, options = { month: "short", day: "numeric", year: "numeric" }) {
  if (!value) return "Just now";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Recently updated" : date.toLocaleDateString("en-IN", options);
}

function statusLabel(status = "created") {
  return String(status).replace(/_/g, " ");
}

function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState(null);
  const [theme, setTheme] = useState(() => localStorage.getItem(THEME_KEY) || "light");
  const [sessions, setSessions] = useState([]);
  const [activeSession, setActiveSession] = useState(null);
  const [research, setResearch] = useState(null);
  const [health, setHealth] = useState(null);
  const [page, setPage] = useState("overview");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [loadingApp, setLoadingApp] = useState(Boolean(token));
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const signOut = useCallback(async (callApi = true) => {
    const currentToken = localStorage.getItem(TOKEN_KEY);
    let logoutFailed = false;
    if (callApi && currentToken) {
      try {
        await apiRequest("/api/v1/auth/logout", { method: "POST", token: currentToken });
      } catch {
        logoutFailed = true;
      }
    }
    localStorage.removeItem(TOKEN_KEY);
    setToken(null);
    setUser(null);
    setSessions([]);
    setActiveSession(null);
    setResearch(null);
    setPage("overview");
    setError(logoutFailed ? "Signed out locally, but the API logout request could not be completed." : "");
    setNotice("");
  }, []);

  const loadSessions = useCallback(async (accessToken) => {
    const data = await apiRequest("/api/v1/research/sessions?limit=100&offset=0", { token: accessToken });
    setSessions(data.items || []);
    return data.items || [];
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    apiRequest("/health")
      .then(setHealth)
      .catch(() => setHealth({ status: "unavailable" }));
  }, []);

  useEffect(() => {
    if (!token) {
      setLoadingApp(false);
      return;
    }
    let active = true;
    setLoadingApp(true);
    Promise.all([
      apiRequest("/api/v1/auth/me", { token }),
      apiRequest("/api/v1/research/sessions?limit=100&offset=0", { token }),
    ])
      .then(([profile, sessionData]) => {
        if (!active) return;
        setUser(profile);
        setSessions(sessionData.items || []);
        setError("");
      })
      .catch((requestError) => {
        if (!active) return;
        if (requestError.status === 401) {
          signOut(false);
          setError("Your session expired. Please sign in again.");
        } else {
          setError(requestError.message);
        }
      })
      .finally(() => active && setLoadingApp(false));
    return () => {
      active = false;
    };
  }, [token, signOut]);

  const toggleTheme = () => setTheme((current) => current === "light" ? "dark" : "light");
  const clearAlerts = () => {
    setError("");
    setNotice("");
  };

  const handleAuthenticated = (authData) => {
    localStorage.setItem(TOKEN_KEY, authData.access_token);
    setUser(authData.user);
    setToken(authData.access_token);
    setPage("overview");
    setError("");
  };

  const openSession = async (session) => {
    clearAlerts();
    setBusy("session");
    setActiveSession(session);
    setPage("overview");
    setSidebarOpen(false);
    try {
      const detail = await apiRequest(`/api/v1/research/sessions/${encodeURIComponent(session.thread_id)}`, { token });
      setActiveSession(detail);
      setResearch(detail.research || null);
    } catch (requestError) {
      setActiveSession(session);
      setResearch(null);
      setError(requestError.message);
    } finally {
      setBusy("");
    }
  };

  const handleNewResearch = async ({ title, query }) => {
    clearAlerts();
    setBusy("research");
    setResearch(null);
    try {
      const created = await apiRequest("/api/v1/research/sessions", {
        method: "POST",
        token,
        body: JSON.stringify(title.trim() ? { title: title.trim() } : {}),
      });
      setActiveSession(created);
      setPage("overview");
      try {
        const result = await runResearchRequest(
          `/api/v1/research/sessions/${encodeURIComponent(created.thread_id)}/generate`,
          { query: query.trim() },
          token,
        );
        setResearch(result);
        setNotice(result.status === "needs_clarification" ? "A quick follow-up will help us sharpen this research." : "Your research is ready.");
      } catch (requestError) {
        if (requestError.name === "AbortError") {
          const current = await apiRequest(`/api/v1/research/sessions/${encodeURIComponent(created.thread_id)}`, { token });
          setResearch(current.research || null);
          setNotice(current.research ? "Research completed while you were waiting." : "Research is still processing. Reopen this session shortly to check its progress.");
        } else {
          throw requestError;
        }
      }
      await loadSessions(token);
    } catch (requestError) {
      if (requestError.status === 401) signOut(false);
      setError(requestError.message);
    } finally {
      setBusy("");
    }
  };

  const handleResume = async (answer) => {
    if (!activeSession?.thread_id) return;
    clearAlerts();
    setBusy("resume");
    try {
      const result = await runResearchRequest(
        `/api/v1/research/sessions/${encodeURIComponent(activeSession.thread_id)}/resume`,
        { answer: answer.trim() },
        token,
      );
      setResearch(result);
      setNotice(result.status === "needs_clarification" ? "One more detail will help complete your brief." : "Your updated research is ready.");
      await loadSessions(token);
    } catch (requestError) {
      if (requestError.name === "AbortError") {
        try {
          const detail = await apiRequest(`/api/v1/research/sessions/${encodeURIComponent(activeSession.thread_id)}`, { token });
          setResearch(detail.research || null);
          setNotice(detail.research ? "Research completed while you were waiting." : "Research is still processing. Reopen this session shortly to check its progress.");
        } catch (detailError) {
          setError(detailError.message);
        }
      } else {
        setError(requestError.message);
      }
    } finally {
      setBusy("");
    }
  };

  const handleDelete = async (session) => {
    if (!window.confirm(`Delete “${session.title || "Untitled research"}”? This also removes its saved research.`)) return;
    clearAlerts();
    setBusy(`delete:${session.thread_id}`);
    try {
      await apiRequest(`/api/v1/research/sessions/${encodeURIComponent(session.thread_id)}`, { method: "DELETE", token });
      setSessions((existing) => existing.filter((item) => item.thread_id !== session.thread_id));
      if (activeSession?.thread_id === session.thread_id) {
        setActiveSession(null);
        setResearch(null);
      }
      setNotice("Research session deleted.");
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy("");
    }
  };

  if (!token) {
    return (
      <AuthScreen
        onAuthenticated={handleAuthenticated}
        theme={theme}
        onToggleTheme={toggleTheme}
        error={error}
        health={health}
      />
    );
  }

  if (loadingApp || !user) {
    return <LoadingScreen error={error} onSignOut={() => signOut(false)} />;
  }

  return (
    <div className="app-shell">
      {sidebarOpen && <button className="mobile-scrim" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />}
      <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
        <div className="brand-lockup">
          <div className="brand-mark"><House size={18} strokeWidth={2.2} /></div>
          <span>estate<span className="brand-light">iq</span></span>
          <span className="brand-edition">RESEARCH</span>
        </div>
        <div className="workspace-label">YOUR WORKSPACE</div>
        <button className={`nav-link ${page === "overview" ? "nav-active" : ""}`} onClick={() => { setPage("overview"); setActiveSession(null); setResearch(null); setSidebarOpen(false); }}>
          <Compass size={17} /> Overview <span className="nav-shortcut">01</span>
        </button>
        <button className={`nav-link ${page === "preferences" ? "nav-active" : ""}`} onClick={() => { setPage("preferences"); setActiveSession(null); setSidebarOpen(false); clearAlerts(); }}>
          <Bookmark size={17} /> My preferences
        </button>
        <div className="sidebar-divider" />
        <div className="sidebar-section-heading">
          <span>RESEARCH HISTORY</span>
          <span className="history-count">{sessions.length.toString().padStart(2, "0")}</span>
        </div>
        <div className="history-list">
          {sessions.length ? sessions.slice(0, 7).map((session) => (
            <button
              key={session.thread_id}
              className={`history-item ${activeSession?.thread_id === session.thread_id ? "history-selected" : ""}`}
              onClick={() => openSession(session)}
            >
              <span className={`history-dot dot-${String(session.status || "created").toLowerCase().replace(/[^a-z_]/g, "")}`} />
              <span className="history-copy">
                <span className="history-title">{session.title || "Untitled research"}</span>
                <span className="history-date">{formatDate(session.updated_at, { month: "short", day: "numeric" })}</span>
              </span>
            </button>
          )) : (
            <p className="history-empty">Your saved research will find a home here.</p>
          )}
          {sessions.length > 7 && (
            <button className="history-more" onClick={() => document.getElementById("all-research")?.scrollIntoView({ behavior: "smooth" })}>
              View all {sessions.length} <ArrowRight size={13} />
            </button>
          )}
        </div>
        <div className="sidebar-bottom">
          <div className="sidebar-note">
            <div className="note-icon"><ShieldCheck size={17} /></div>
            <p><strong>Evidence, not hype.</strong><br />Every insight is grounded in research.</p>
          </div>
          <button className="profile-button" onClick={() => setPage("preferences")}>
            <span className="avatar">{(user.full_name || user.email || "E").slice(0, 1).toUpperCase()}</span>
            <span className="profile-text"><strong>{user.full_name || "Investor"}</strong><span>Personal workspace</span></span>
            <ChevronDown size={16} className="profile-chevron" />
          </button>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="breadcrumb">
            <button className="mobile-menu" aria-label="Open navigation" onClick={() => setSidebarOpen(true)}><Menu size={19} /></button>
            <span className="breadcrumb-muted">Workspace</span><span className="breadcrumb-slash">/</span>
            <span>{page === "preferences" ? "Preferences" : activeSession?.title || "Overview"}</span>
          </div>
          <div className="topbar-actions">
            <span className={`api-indicator ${health?.status === "ok" ? "api-online" : ""}`}><span />{health?.status === "ok" ? "API connected" : health?.status === "unavailable" ? "API unavailable" : "Checking API"}</span>
            <button className="icon-button theme-toggle" onClick={toggleTheme} title={`Switch to ${theme === "light" ? "dark" : "light"} mode`} aria-label="Toggle color theme">
              {theme === "light" ? <Moon size={17} /> : <Sun size={17} />}
            </button>
            <button className="logout-button" onClick={() => signOut()} title="Sign out"><LogOut size={16} /><span>Sign out</span></button>
          </div>
        </header>

        <div className="content-wrap">
          {error && <Alert kind="error" message={error} onClose={() => setError("")} />}
          {notice && <Alert kind="success" message={notice} onClose={() => setNotice("")} />}
          {page === "preferences" ? (
            <PreferencesPage token={token} />
          ) : activeSession ? (
            <SessionPage
              session={activeSession}
              research={research}
              loading={busy === "session"}
              busy={busy}
              onResume={handleResume}
              onDelete={() => handleDelete(activeSession)}
              onBack={() => { setActiveSession(null); setResearch(null); }}
              onNew={() => { setActiveSession(null); setResearch(null); document.getElementById("research-composer")?.scrollIntoView({ behavior: "smooth" }); }}
            />
          ) : (
            <Dashboard
              user={user}
              sessions={sessions}
              busy={busy}
              onNewResearch={handleNewResearch}
              onOpenSession={openSession}
              onDelete={handleDelete}
            />
          )}
          <footer className="app-footer">
            <span>© {new Date().getFullYear()} EstateIQ</span>
            <span>Property, with perspective.</span>
            <a href={`${API_BASE_URL}/docs`} target="_blank" rel="noreferrer">API documentation <ArrowUpRight size={12} /></a>
          </footer>
        </div>
      </main>
    </div>
  );
}

function AuthScreen({ onAuthenticated, theme, onToggleTheme, error, health }) {
  const [mode, setMode] = useState("login");
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [values, setValues] = useState({ full_name: "", email: "", password: "" });
  const isRegister = mode === "register";

  const update = (event) => {
    setValues((current) => ({ ...current, [event.target.name]: event.target.value }));
    setFormError("");
  };

  const submit = async (event) => {
    event.preventDefault();
    setFormError("");
    if (isRegister && values.password.length < 12) {
      setFormError("Use at least 12 characters for your password.");
      return;
    }
    setBusy(true);
    try {
      if (isRegister) {
        await apiRequest("/api/v1/auth/register", {
          method: "POST",
          body: JSON.stringify({ full_name: values.full_name.trim(), email: values.email.trim(), password: values.password }),
        });
      }
      const authData = await apiRequest("/api/v1/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: values.email.trim(), password: values.password }),
      });
      onAuthenticated(authData);
    } catch (requestError) {
      setFormError(requestError.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <section className="auth-story">
        <div className="story-grid" />
        <div className="story-top">
          <Brand />
          <button className="story-theme" onClick={onToggleTheme} aria-label="Toggle color theme">
            {theme === "light" ? <Moon size={16} /> : <Sun size={16} />}
          </button>
        </div>
        <div className="story-content">
          <div className="eyebrow"><span className="eyebrow-dot" /> THE LONG VIEW OF REAL ESTATE</div>
          <h1>Good investments<br />start with <em>better questions.</em></h1>
          <p>Research your next property move with evidence-led insights on the places, prices and possibilities that matter to you.</p>
          <div className="story-stat-row">
            <div><strong>01</strong><span>Brief your goals</span></div>
            <i />
            <div><strong>02</strong><span>Study the market</span></div>
            <i />
            <div><strong>03</strong><span>Move with clarity</span></div>
          </div>
        </div>
        <div className="story-art" aria-hidden="true">
          <div className="art-ring ring-one" /><div className="art-ring ring-two" />
          <div className="art-building building-back" /><div className="art-building building-front" />
          <div className="art-ground" />
          <div className="art-label"><MapPin size={13} /> YOUR NEXT CHAPTER</div>
          <svg className="art-line" viewBox="0 0 360 128" fill="none"><path d="M1 108C44 100 48 78 87 84C124 90 129 44 175 51C216 57 226 19 266 28C298 36 311 9 359 5" stroke="currentColor" strokeWidth="1.5" strokeDasharray="3 6"/><path d="M1 126C54 116 64 101 101 105C138 109 155 79 188 85C233 92 250 57 286 62C319 67 334 43 359 38" stroke="currentColor" strokeOpacity=".35" strokeWidth="1.5"/></svg>
        </div>
        <div className="story-bottom"><span>BUILT FOR THE THOUGHTFUL INVESTOR</span><span>01 — 03</span></div>
      </section>

      <section className="auth-side">
        <div className="auth-side-top">
          <span className="auth-mobile-brand"><Brand /></span>
          <span className={`api-indicator ${health?.status === "ok" ? "api-online" : ""}`}><span />{health?.status === "ok" ? "All systems operational" : "Connecting to your workspace"}</span>
        </div>
        <div className="auth-card">
          <div className="auth-kicker">{isRegister ? "A MORE INFORMED MOVE" : "WELCOME BACK"}</div>
          <h2>{isRegister ? "Create your account" : "Your next move starts here."}</h2>
          <p className="auth-subtitle">{isRegister ? "Make room for a more considered way to invest." : "Sign in to pick up where your research left off."}</p>
          <div className="auth-tabs" role="tablist" aria-label="Authentication">
            <button role="tab" aria-selected={!isRegister} className={!isRegister ? "auth-tab-active" : ""} onClick={() => { setMode("login"); setFormError(""); }}>Sign in</button>
            <button role="tab" aria-selected={isRegister} className={isRegister ? "auth-tab-active" : ""} onClick={() => { setMode("register"); setFormError(""); }}>Create account</button>
          </div>
          {(formError || error) && <Alert kind="error" message={formError || error} onClose={() => setFormError("")} />}
          <form onSubmit={submit} className="auth-form">
            {isRegister && (
              <label className="field-label">Your name
                <input name="full_name" value={values.full_name} onChange={update} placeholder="Asha Sharma" autoComplete="name" required maxLength={120} />
              </label>
            )}
            <label className="field-label">Email address
              <input name="email" type="email" value={values.email} onChange={update} placeholder="you@example.com" autoComplete="email" required />
            </label>
            <label className="field-label">Password
              <input name="password" type="password" value={values.password} onChange={update} placeholder={isRegister ? "At least 12 characters" : "Enter your password"} autoComplete={isRegister ? "new-password" : "current-password"} required minLength={isRegister ? 12 : 1} maxLength={128} />
              {isRegister && <span className="field-hint">12+ characters, with uppercase, lowercase and a number.</span>}
            </label>
            <button className="primary-button auth-submit" type="submit" disabled={busy}>
              {busy ? <><LoaderCircle className="spin" size={16} /> {isRegister ? "Creating your account…" : "Signing you in…"}</> : <>{isRegister ? "Create my account" : "Sign in to EstateIQ"} <ArrowRight size={16} /></>}
            </button>
          </form>
          <div className="auth-assurance"><ShieldCheck size={15} /> Your research stays private to your account.</div>
        </div>
        <div className="auth-side-foot"><span>ANALYZE WITH INTENTION.</span><span>EstateIQ / 2026</span></div>
      </section>
    </div>
  );
}

function Brand() {
  return <div className="brand-lockup auth-brand"><div className="brand-mark"><House size={17} strokeWidth={2.2} /></div><span>estate<span className="brand-light">iq</span></span></div>;
}

function LoadingScreen({ error, onSignOut }) {
  return (
    <div className="loading-screen">
      <div className="loading-brand"><Brand /></div>
      {error ? <><div className="loading-error"><CircleHelp size={22} /><p>{error}</p></div><button className="secondary-button" onClick={onSignOut}>Return to sign in</button></> : <><LoaderCircle className="spin" size={24} /><p>Opening your workspace…</p></>}
    </div>
  );
}

function Dashboard({ user, sessions, busy, onNewResearch, onOpenSession, onDelete }) {
  const firstName = (user.full_name || "there").trim().split(/\s+/)[0];
  const completed = sessions.filter((session) => ["completed", "completed_with_warnings"].includes(session.status)).length;
  const [search, setSearch] = useState("");
  const shownSessions = useMemo(() => sessions.filter((session) => (session.title || "").toLowerCase().includes(search.toLowerCase())), [sessions, search]);

  return (
    <>
      <section className="welcome-strip">
        <div><span className="date-kicker">{new Intl.DateTimeFormat("en-IN", { weekday: "long", month: "long", day: "numeric" }).format(new Date()).toUpperCase()}</span><h1>A clearer view, {firstName}.</h1><p>Your next property decision deserves more than a hunch.</p></div>
        <div className="welcome-mark"><span>PROPERTY<br />INTELLIGENCE</span><Building2 size={26} strokeWidth={1.2} /></div>
      </section>

      <section className="dashboard-hero">
        <div className="hero-copy">
          <div className="hero-eyebrow"><Sparkles size={14} /> YOUR PERSONAL RESEARCH DESK</div>
          <h2>Find the place<br />behind the <em>potential.</em></h2>
          <p>Tell us what you’re considering. We’ll look into the localities, pricing signals and risks worth knowing before you make a move.</p>
          <div className="hero-proof"><span><Check size={13} /> Locality-led research</span><span><Check size={13} /> Evidence-backed signals</span><span><Check size={13} /> Your brief, kept private</span></div>
        </div>
        <div className="hero-graphic" aria-hidden="true">
          <div className="hero-graphic-caption"><span>NEIGHBORHOOD<br />POTENTIAL</span><span>INDIA / 01</span></div>
          <div className="hero-sun" />
          <div className="hero-skyline">
            <i /><i /><i /><i /><i /><i /><i /><i /><i />
          </div>
          <div className="hero-chart"><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /></div>
          <div className="graphic-pin"><MapPin size={15} fill="currentColor" /><span>LOOK CLOSER</span></div>
          <div className="graphic-coordinates">28° 36' 50.1"N<br />77° 12' 32.4"E</div>
        </div>
      </section>

      <div className="stat-grid">
        <StatCard icon={<FileText size={17} />} label="Research briefs" value={String(sessions.length).padStart(2, "0")} caption="Your saved explorations" />
        <StatCard icon={<BadgeCheck size={17} />} label="Completed studies" value={String(completed).padStart(2, "0")} caption="Ready for your review" />
        <StatCard icon={<TrendingUp size={17} />} label="Your approach" value="Evidence first" caption="A more considered way to invest" wide />
      </div>

      <ResearchComposer onSubmit={onNewResearch} busy={busy === "research"} />

      <section className="research-section" id="all-research">
        <div className="section-heading">
          <div><span className="section-eyebrow">YOUR NOTEBOOK</span><h2>Recent research <span>{sessions.length}</span></h2></div>
          {sessions.length > 0 && <label className="search-field"><Search size={15} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find a brief" aria-label="Search research" /></label>}
        </div>
        {sessions.length === 0 ? (
          <div className="empty-notebook"><div className="empty-icon"><Compass size={24} /></div><div><h3>Your next insight starts with a question.</h3><p>Create a research brief above to explore a market, locality or investment idea.</p></div><ArrowDownRight size={18} /></div>
        ) : shownSessions.length ? (
          <div className="session-table">
            <div className="session-table-head"><span>BRIEF</span><span>STATUS</span><span>LAST UPDATED</span><span /></div>
            {shownSessions.map((session, index) => (
              <div className="session-row" key={session.thread_id}>
                <button className="session-main" onClick={() => onOpenSession(session)}>
                  <span className="session-index">{String(index + 1).padStart(2, "0")}</span>
                  <span className="session-title-group"><strong>{session.title || "Untitled research"}</strong><small>{session.thread_id?.slice(0, 8)} · Created {formatDate(session.created_at)}</small></span>
                </button>
                <span className={`status-pill status-${String(session.status || "created").toLowerCase().replace(/[^a-z_]/g, "")}`}><span />{statusLabel(session.status)}</span>
                <span className="session-updated">{formatDate(session.updated_at)}</span>
                <div className="session-actions"><button title="Open research" aria-label={`Open ${session.title || "research"}`} onClick={() => onOpenSession(session)}><ArrowUpRight size={16} /></button><button title="Delete research" aria-label={`Delete ${session.title || "research"}`} onClick={() => onDelete(session)} disabled={busy === `delete:${session.thread_id}`}><X size={15} /></button></div>
              </div>
            ))}
          </div>
        ) : <div className="empty-filter">No briefs match “{search}”.</div>}
      </section>
      <div className="method-note"><ShieldCheck size={15} /><span>Market signals are indicators, not guarantees. Always verify independently before making an investment.</span></div>
    </>
  );
}

function StatCard({ icon, label, value, caption, wide }) {
  return <div className={`stat-card ${wide ? "stat-wide" : ""}`}><div className="stat-icon">{icon}</div><span className="stat-label">{label}</span><strong className={wide ? "stat-text-value" : ""}>{value}</strong><span className="stat-caption">{caption}</span></div>;
}

function ResearchComposer({ onSubmit, busy }) {
  const [title, setTitle] = useState("");
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    if (!query.trim() || busy) return;
    await onSubmit({ title, query });
    setTitle("");
    setQuery("");
  };
  const suggestions = [
    "I’m considering a 2-bedroom apartment in Pune under ₹90 lakh, with a 5-year horizon.",
    "Which neighborhoods in Hyderabad look promising for a first-time property investor?",
  ];

  return (
    <section className={`composer-card ${focused ? "composer-focused" : ""}`} id="research-composer">
      <div className="composer-head"><div className="composer-icon"><Search size={17} /></div><div><span className="section-eyebrow">START WITH YOUR THESIS</span><h2>What are you looking to understand?</h2></div><span className="composer-step">01 <i /> 03</span></div>
      <form onSubmit={submit}>
        <input className="brief-title-input" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Give this brief a name (optional)" maxLength={200} aria-label="Research brief title" />
        <div className="query-wrap"><textarea value={query} onChange={(event) => setQuery(event.target.value)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} placeholder="Share a location, your budget, property type or what matters most to you…" maxLength={20000} rows={4} required aria-label="Research question" /><span className="query-count">{query.length.toLocaleString()} / 20,000</span></div>
        <div className="composer-bottom"><div className="suggestions"><span>TRY</span>{suggestions.map((suggestion, index) => <button key={suggestion} type="button" onClick={() => setQuery(suggestion)}>{index === 0 ? "A specific brief" : "Explore a market"} <ArrowUpRight size={12} /></button>)}</div><button className="primary-button research-button" disabled={busy || !query.trim()} type="submit">{busy ? <><LoaderCircle className="spin" size={15} /> Researching…</> : <>Build my research <ArrowRight size={15} /></>}</button></div>
      </form>
      <div className="composer-footnote"><Sparkles size={13} /> A natural-language brief is all you need. We’ll ask if a detail needs clarifying.</div>
    </section>
  );
}

function SessionPage({ session, research, loading, busy, onResume, onDelete, onBack, onNew }) {
  const hasResearch = Boolean(research);
  return (
    <section className="session-detail-page">
      <div className="detail-back-row"><button className="back-button" onClick={onBack}><ArrowLeft size={15} /> All research</button><button className="detail-delete" onClick={onDelete}><X size={15} /> Delete brief</button></div>
      <div className="detail-heading"><div><span className="section-eyebrow">RESEARCH BRIEF · {session.thread_id?.slice(0, 8).toUpperCase()}</span><h1>{session.title || "Untitled research"}</h1><p>Created {formatDate(session.created_at)} <span className="dot-separator">·</span> Updated {formatDate(session.updated_at)}</p></div><span className={`status-pill status-${String(research?.status || session.status || "created").toLowerCase().replace(/[^a-z_]/g, "")}`}><span />{statusLabel(research?.status || session.status)}</span></div>
      {loading ? <div className="detail-loading"><LoaderCircle className="spin" size={22} /><span>Retrieving your saved research…</span></div> : !hasResearch ? (
        <div className="not-started-card"><div className="empty-icon"><Clock3 size={22} /></div><div><h2>This brief is ready when you are.</h2><p>No research result has been saved yet. Start a new brief to explore another investment question.</p></div><button className="primary-button" onClick={onNew}>Start a new brief <ArrowRight size={15} /></button></div>
      ) : (
        <>
          {research.status === "needs_clarification" && <ClarificationCard research={research} onSubmit={onResume} busy={busy === "resume"} />}
          {research.status === "no_localities_found" && <div className="inline-notice"><CircleHelp size={17} /><span>{research.message || "We couldn't identify a locality from this brief. Try adding a city or neighborhood."}</span></div>}
          {research.message && research.status !== "needs_clarification" && research.status !== "no_localities_found" && <div className="inline-notice"><Sparkles size={17} /><span>{research.message}</span></div>}
          {research.errors?.length > 0 && <div className="warning-card"><CircleHelp size={17} /><div><strong>A note on this research</strong>{research.errors.map((item, index) => <p key={index}>{typeof item === "string" ? item : item.message || JSON.stringify(item)}</p>)}</div></div>}
          {research.preferences && <PreferenceSummary preferences={research.preferences} />}
          {research.locality_rankings?.length > 0 && <RankingSection rankings={research.locality_rankings} />}
          {research.report ? <ReportView report={research.report} /> : !research.locality_rankings?.length && research.status !== "needs_clarification" && research.status !== "no_localities_found" && <div className="not-started-card"><div className="empty-icon"><FileText size={22} /></div><div><h2>Research is still coming together.</h2><p>Check back in a moment to see the saved findings for this brief.</p></div></div>}
        </>
      )}
    </section>
  );
}

function ClarificationCard({ research, onSubmit, busy }) {
  const [answer, setAnswer] = useState("");
  const fields = (research.missing_fields || []).map(prettyLabel);
  return (
    <div className="clarification-card">
      <div className="clarification-icon"><CircleHelp size={20} /></div>
      <div className="clarification-copy"><span className="section-eyebrow">ONE MORE THING</span><h2>Let’s make this research more useful.</h2><p>{research.message || "A little more context will help us tailor the research to your goals."}</p>{fields.length > 0 && <div className="missing-fields">{fields.map((field) => <span key={field}>{field}</span>)}</div>}</div>
      <form className="clarification-form" onSubmit={(event) => { event.preventDefault(); if (answer.trim()) onSubmit(answer); }}>
        <textarea value={answer} onChange={(event) => setAnswer(event.target.value)} placeholder="Add any details that would help — for example, your investment horizon or risk comfort…" rows={3} maxLength={20000} required />
        <button className="primary-button" type="submit" disabled={busy || !answer.trim()}>{busy ? <><LoaderCircle className="spin" size={15} /> Updating…</> : <>Continue research <Send size={14} /></>}</button>
      </form>
    </div>
  );
}

function PreferenceSummary({ preferences }) {
  const items = [
    ["Budget", typeof preferences.budget_inr === "number" ? formatCurrency(preferences.budget_inr) : null],
    ["Property", preferences.property_type ? prettyLabel(preferences.property_type) : null],
    ["Investment horizon", preferences.investment_horizon_years ? `${preferences.investment_horizon_years} years` : null],
    ["Risk comfort", preferences.risk_tolerance ? prettyLabel(preferences.risk_tolerance) : null],
    ["Cities", preferences.preferred_cities?.join(", ")],
    ["Localities", preferences.preferred_localities?.join(", ")],
  ].filter((item) => item[1]);
  if (!items.length) return null;
  return <section className="preference-summary"><div className="subsection-title"><span className="section-eyebrow">YOUR INVESTMENT LENS</span><h2>The brief, distilled.</h2></div><div className="preference-chips">{items.map(([label, value]) => <div className="preference-chip" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div></section>;
}

function RankingSection({ rankings }) {
  return (
    <section className="ranking-section"><div className="subsection-title"><span className="section-eyebrow">THE SHORTLIST</span><h2>Localities worth a closer look.</h2></div>
      <div className="ranking-grid">{rankings.slice(0, 6).map((item, index) => {
        const data = typeof item === "object" && item !== null ? item : { locality: String(item) };
        const name = data.locality || data.name || data.locality_name || `Locality ${index + 1}`;
        const score = data.score ?? data.total_score ?? data.ranking_score;
        return <article className="ranking-card" key={`${name}-${index}`}><div className="ranking-top"><span className="ranking-number">{String(index + 1).padStart(2, "0")}</span><span className="ranking-trend"><TrendingUp size={15} /></span></div><h3>{name}</h3><p>{data.city || data.region || "Locality insight"}</p><div className="ranking-bottom"><span>{data.verdict || data.status || "Research signal"}</span><strong>{score != null ? `${score}${typeof score === "number" ? "/100" : ""}` : "—"}</strong></div></article>;
      })}</div>
    </section>
  );
}

const reportSections = [
  { key: "findings", title: "What the research found", eyebrow: "THE EVIDENCE" },
  { key: "risks", title: "Risks to weigh", eyebrow: "A CLEAR-EYED VIEW" },
  { key: "overall_risks", title: "Risks to weigh", eyebrow: "A CLEAR-EYED VIEW" },
  { key: "recommendations", title: "Consider your next steps", eyebrow: "THOUGHTFUL NEXT STEPS" },
  { key: "due_diligence_checklist", title: "Before you commit", eyebrow: "DUE DILIGENCE" },
  { key: "data_gaps", title: "Where the picture is incomplete", eyebrow: "DATA GAPS" },
  { key: "sources", title: "Explore the sources", eyebrow: "FURTHER READING" },
];

function ReportView({ report }) {
  const locality = report.locality || report.city || "Your research";
  const summary = report.executive_summary || report.summary || report.overview;
  const displayed = new Set();
  return (
    <section className="report-view">
      <div className="report-cover">
        <div className="report-cover-top"><span><BarChart3 size={14} /> ESTATEIQ MARKET NOTE</span><span>{formatDate(new Date().toISOString())}</span></div>
        <div className="report-cover-body"><div><span className="section-eyebrow">PROPERTY OUTLOOK</span><h2>{locality}</h2>{report.city && report.locality && <p><MapPin size={14} /> {report.city}</p>}</div><div className="report-seal"><Compass size={25} /><span>RESEARCH<br />BRIEF</span></div></div>
        {summary && <p className="executive-summary">{summary}</p>}
      </div>
      {report.budget_compatibility && <ObjectSection title="Budget compatibility" eyebrow="FIT CHECK" content={report.budget_compatibility} icon={<CheckCircle2 size={17} />} />}
      {report.evidence_quality && <ObjectSection title="Evidence quality" eyebrow="CONFIDENCE & COVERAGE" content={report.evidence_quality} icon={<ShieldCheck size={17} />} />}
      {report.locality_rankings?.length > 0 && <RankingSection rankings={report.locality_rankings} />}
      <div className="report-sections">
        {reportSections.map(({ key, title, eyebrow }) => {
          const content = report[key];
          if (content == null || (Array.isArray(content) && content.length === 0) || displayed.has(key)) return null;
          if (key === "overall_risks" && report.risks != null) return null;
          displayed.add(key);
          if (key === "sources") return <SourcesSection key={key} sources={content} />;
          return <ObjectSection key={key} title={title} eyebrow={eyebrow} content={content} icon={key.includes("risk") ? <ShieldCheck size={17} /> : key === "findings" ? <Search size={17} /> : <CheckCircle2 size={17} />} />;
        })}
      </div>
      {report.disclaimer && <div className="disclaimer"><ShieldCheck size={15} /><p>{report.disclaimer}</p></div>}
      {!summary && !report.findings?.length && !report.recommendations?.length && <ObjectSection title="Research details" eyebrow="FULL REPORT" content={report} icon={<FileText size={17} />} />}
    </section>
  );
}

function ObjectSection({ title, eyebrow, content, icon }) {
  const entries = Array.isArray(content) ? content : typeof content === "object" && content !== null ? Object.entries(content).map(([label, value]) => ({ label, value })) : [content];
  if (!entries.length) return null;
  return (
    <section className="report-section"><div className="report-section-heading"><div className="report-section-icon">{icon}</div><div><span className="section-eyebrow">{eyebrow}</span><h3>{title}</h3></div></div>
      <div className={Array.isArray(content) ? "finding-list" : "report-fields"}>{entries.map((entry, index) => {
        if (typeof entry === "string" || typeof entry === "number") return <div className="finding-item" key={index}><span className="finding-bullet" /><p>{String(entry)}</p></div>;
        if (entry == null || typeof entry !== "object") return null;
        const label = entry.label || entry.title || entry.name || entry.category || entry.metric || entry.key;
        const rawValue = entry.value ?? entry.description ?? entry.summary ?? entry.detail ?? entry.text ?? entry.explanation;
        if (rawValue == null && !label) {
          return <div className="report-object-card" key={index}>{Object.entries(entry).filter(([, value]) => value != null && typeof value !== "object").slice(0, 5).map(([key, value]) => <div key={key}><span>{prettyLabel(key)}</span><strong>{String(value)}</strong></div>)}</div>;
        }
        return <div className="report-field" key={index}><span>{label ? prettyLabel(label) : "Insight"}</span><strong>{formatReportValue(rawValue ?? entry)}</strong>{entry.status && <em>{prettyLabel(entry.status)}</em>}</div>;
      })}</div>
    </section>
  );
}

function formatReportValue(value) {
  if (typeof value === "number") return Number.isInteger(value) ? value.toLocaleString("en-IN") : value.toFixed(1);
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map((item) => typeof item === "object" ? Object.values(item).filter((part) => typeof part === "string" || typeof part === "number").join(" · ") : String(item)).join(" · ");
  if (value && typeof value === "object") return Object.entries(value).map(([key, part]) => `${prettyLabel(key)}: ${typeof part === "object" ? JSON.stringify(part) : part}`).join(" · ");
  return value == null ? "—" : String(value);
}

function SourcesSection({ sources }) {
  const items = Array.isArray(sources) ? sources : Object.entries(sources).map(([label, value]) => ({ label, value }));
  return <section className="report-section"><div className="report-section-heading"><div className="report-section-icon"><Bookmark size={17} /></div><div><span className="section-eyebrow">FURTHER READING</span><h3>Explore the sources</h3></div></div><div className="source-list">{items.map((source, index) => {
    const item = typeof source === "string" ? { title: source } : source || {};
    const href = item.url || item.link || item.source_url;
    return <div className="source-item" key={index}><span className="source-number">{String(index + 1).padStart(2, "0")}</span><div><strong>{item.title || item.name || item.label || item.url || `Source ${index + 1}`}</strong>{(item.publisher || item.source || item.date) && <span>{[item.publisher, item.source, item.date].filter(Boolean).join(" · ")}</span>}</div>{href ? <a href={href} target="_blank" rel="noreferrer" aria-label="Open source"><ArrowUpRight size={15} /></a> : <FileText size={15} />}</div>;
  })}</div></section>;
}

function PreferencesPage({ token }) {
  const [preferences, setPreferences] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    apiRequest("/api/v1/preferences/me", { token })
      .then((data) => active && setPreferences(data.preferences))
      .catch((requestError) => {
        if (!active) return;
        if (requestError.status === 404) setNotFound(true);
        else setError(requestError.message);
      })
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [token]);
  const values = preferences ? [
    ["Investment budget", preferences.budget_inr != null ? formatCurrency(preferences.budget_inr) : null, <BarChart3 size={17} />],
    ["Preferred cities", preferences.preferred_cities?.join(", "), <MapPin size={17} />],
    ["Preferred localities", preferences.preferred_localities?.join(", "), <Compass size={17} />],
    ["Property type", preferences.property_type ? prettyLabel(preferences.property_type) : null, <House size={17} />],
    ["Investment horizon", preferences.investment_horizon_years ? `${preferences.investment_horizon_years} years` : null, <Clock3 size={17} />],
    ["Risk comfort", preferences.risk_tolerance ? prettyLabel(preferences.risk_tolerance) : null, <ShieldCheck size={17} />],
  ].filter(([, value]) => value) : [];
  return <section className="preferences-page"><span className="section-eyebrow">YOUR INVESTMENT LENS</span><h1>Preferences, remembered.</h1><p className="preferences-intro">The details your research has learned from you. These preferences help shape future briefs.</p>
    {loading ? <div className="detail-loading"><LoaderCircle className="spin" size={22} /><span>Retrieving your saved preferences…</span></div> : error ? <Alert kind="error" message={error} /> : notFound ? <div className="not-started-card"><div className="empty-icon"><Bookmark size={21} /></div><div><h2>Your point of view takes shape over time.</h2><p>Complete a research brief and your investment preferences will be saved here.</p></div></div> : <div className="preferences-grid">{values.map(([label, value, icon]) => <article className="preference-tile" key={label}><div>{icon}<span>{label}</span></div><strong>{value}</strong></article>)}</div>}
    <div className="preferences-note"><ShieldCheck size={16} /><p>Your preferences are private to your account and used only to personalize your research.</p></div>
  </section>;
}

function Alert({ kind, message, onClose }) {
  if (!message) return null;
  return <div className={`alert alert-${kind}`} role={kind === "error" ? "alert" : "status"}><span>{kind === "error" ? <CircleHelp size={16} /> : <CheckCircle2 size={16} />}</span><p>{message}</p>{onClose && <button onClick={onClose} aria-label="Dismiss notification"><X size={15} /></button>}</div>;
}

export default App;
