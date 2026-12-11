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
  Download,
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
import { API_BASE_URL, ApiConnectionError, apiRequest, runResearchRequest } from "./api.js";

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

function isSessionReadyForResearch(session) {
  const status = String(session?.status || "").toLowerCase().replace(/[\s-]+/g, "_");
  return ["created", "ready_for_research"].includes(status);
}

function hasResearchResult(research) {
  if (!research) return false;
  if (research.report != null || research.locality_rankings?.length) return true;
  const status = String(research.status || "").toLowerCase().replace(/[\s-]+/g, "_");
  return [
    "needs_clarification",
    "no_localities_found",
    "completed",
    "completed_with_warnings",
    "failed",
    "error",
  ].includes(status);
}

function emptyPreferenceForm() {
  return {
    budget_inr: "",
    preferred_cities: "",
    preferred_localities: "",
    property_type: "",
    investment_horizon_years: "",
    risk_tolerance: "",
    locality_choice: "",
    state: "",
  };
}

function preferenceFormFromApi(preferences) {
  const localities = preferences.preferred_localities || [];
  return {
    budget_inr: preferences.budget_inr ?? "",
    preferred_cities: (preferences.preferred_cities || []).join(", "),
    preferred_localities: localities.join(", "),
    property_type: preferences.property_type || "",
    investment_horizon_years: preferences.investment_horizon_years ?? "",
    risk_tolerance: preferences.risk_tolerance || "",
    locality_choice: localities.length ? "preferred" : "",
    state: "",
  };
}

function buildPreferencePayload(form) {
  return {
    budget_inr: Number(form.budget_inr),
    preferred_cities: form.preferred_cities.split(",").map((city) => city.trim()).filter(Boolean),
    preferred_localities: form.locality_choice === "preferred"
      ? form.preferred_localities.split(",").map((locality) => locality.trim()).filter(Boolean)
      : [],
    property_type: form.property_type,
    investment_horizon_years: Number(form.investment_horizon_years),
    risk_tolerance: form.risk_tolerance,
  };
}

async function persistResearchPreferences(form, token) {
  const payload = buildPreferencePayload(form);
  let method = "POST";
  try {
    await apiRequest("/api/v1/preferences/me", { token });
    method = "PUT";
  } catch (requestError) {
    if (requestError.status !== 404) throw requestError;
  }

  await apiRequest("/api/v1/preferences/me", {
    method,
    token,
    body: JSON.stringify(payload),
  });
}

function buildResearchPrompt(form) {
  const localityInstructions = form.locality_choice === "preferred"
    ? `My preferred locality is ${form.preferred_localities.trim()}. Focus on this locality; if relevant evidence is unavailable, say so and ask whether I want alternative localities suggested. Do not silently substitute another locality.`
    : "I have no preferred locality for this brief. Do not reuse any previously saved locality preference. Suggest suitable localities within the city using the available evidence.";
  const propertyLabel = form.property_type === "commercial"
    ? "commercial property"
    : prettyLabel(form.property_type).toLowerCase().replace("_", " ");
  const article = ["apartment", "independent house"].includes(propertyLabel) ? "an" : "a";

  return [
    `I want to invest in ${article} ${propertyLabel} in ${form.preferred_cities.trim()}, ${form.state.trim()}.`,
    `My maximum budget is ${formatCurrency(Number(form.budget_inr))}.`,
    `My investment horizon is ${form.investment_horizon_years} years.`,
    localityInstructions,
    `Keep every recommendation strictly within ${form.preferred_cities.trim()}, ${form.state.trim()}. Do not include results from any other city, state, or locality outside this city.`,
    `My risk tolerance is ${form.risk_tolerance}.`,
    "For every suggestion, show the locality and city, relevant property-price evidence with its date/context when available, and direct source links.",
    "Do not invent prices, sources, or facts. If required information is missing or unclear, explain what is unavailable and ask me for clarification instead of assuming a preference.",
  ].join(" ");
}

function buildSavedPreferencesPrompt(preferences) {
  const cities = (preferences.preferred_cities || []).filter(Boolean).join(", ");
  if (!cities || !preferences.property_type || !preferences.budget_inr || !preferences.investment_horizon_years || !preferences.risk_tolerance) {
    throw new Error("This saved brief is missing required investment preferences. Update your preferences before starting research.");
  }

  const propertyType = prettyLabel(preferences.property_type).toLowerCase();
  const localities = (preferences.preferred_localities || []).filter(Boolean);
  const localityInstructions = localities.length
    ? `Focus on the preferred locality${localities.length > 1 ? "ies" : ""}: ${localities.join(", ")}. Do not silently substitute another locality.`
    : "No locality is preferred. Suggest suitable localities within the requested city; do not reuse any earlier locality preference.";

  return [
    `Research an investment in ${propertyType} in ${cities}.`,
    `The maximum budget is ${formatCurrency(Number(preferences.budget_inr))}.`,
    `The investment horizon is ${preferences.investment_horizon_years} years.`,
    localityInstructions,
    `Keep every recommendation strictly within ${cities}.`,
    `Risk tolerance is ${preferences.risk_tolerance}.`,
    "Show locality and city, relevant property-price evidence with its date/context when available, and direct source links.",
    "Do not invent prices, sources, or facts. Identify missing or unclear information rather than assuming it.",
  ].join(" ");
}

function markdownValue(value) {
  if (value == null) return "Not provided";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    if (!value.length) return "None";
    return value.map((item) => {
      if (item && typeof item === "object") {
        const label = item.title || item.name || item.locality || item.label;
        const url = item.url || item.link || item.source_url;
        if (label && url) return `- [${label}](${url})`;
        return `- ${Object.entries(item).map(([key, child]) => `**${prettyLabel(key)}:** ${markdownValue(child)}`).join(" · ")}`;
      }
      return `- ${markdownValue(item)}`;
    }).join("\n");
  }
  return Object.entries(value)
    .map(([key, child]) => `**${prettyLabel(key)}:** ${markdownValue(child)}`)
    .join("\n\n");
}

function buildResearchMarkdown(session, research) {
  const report = research.report || {};
  const title = session.title || report.locality || report.city || "EstateIQ research";
  const sections = [
    `# ${title}`,
    "",
    `- **Status:** ${statusLabel(research.status)}`,
    `- **Created:** ${formatDate(session.created_at)}`,
    `- **Exported:** ${formatDate(new Date().toISOString())}`,
  ];

  if (research.preferences) {
    sections.push("", "## Investment brief", "", markdownValue(research.preferences));
  }
  if (research.locality_rankings?.length) {
    sections.push("", "## Locality rankings", "", markdownValue(research.locality_rankings));
  }
  if (Object.keys(report).length) {
    sections.push("", "## Research report", "");
    for (const [key, value] of Object.entries(report)) {
      if (value == null || (Array.isArray(value) && value.length === 0)) continue;
      sections.push(`### ${prettyLabel(key)}`, "", markdownValue(value), "");
    }
  }
  if (research.message) sections.push("", "## Research note", "", research.message);
  if (research.errors?.length) sections.push("", "## Warnings", "", markdownValue(research.errors));
  return `${sections.join("\n").trim()}\n`;
}

function downloadMarkdown(session, research) {
  const content = buildResearchMarkdown(session, research);
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  const filename = (session.title || "estateiq-research").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  anchor.href = url;
  anchor.download = `${filename || "estateiq-research"}.md`;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function App() {
  const [token, setToken] = useState(() => localStorage.getItem(TOKEN_KEY));
  const [user, setUser] = useState(null);
  const [theme, setTheme] = useState(() => localStorage.getItem(THEME_KEY) || "light");
  const [sessions, setSessions] = useState([]);
  const [activeSession, setActiveSession] = useState(null);
  const [research, setResearch] = useState(null);
  const [pendingResearchThreadId, setPendingResearchThreadId] = useState(null);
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
    setPendingResearchThreadId(null);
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

  useEffect(() => {
    if (!token || !pendingResearchThreadId) return undefined;
    let cancelled = false;
    let timerId;
    let attempts = 0;
    const pollSession = async () => {
      if (cancelled) return;
      attempts += 1;
      try {
        const detail = await apiRequest(
          `/api/v1/research/sessions/${encodeURIComponent(pendingResearchThreadId)}`,
          { token },
        );
        if (cancelled) return;
        if (activeSession?.thread_id === pendingResearchThreadId) {
          setActiveSession(detail);
          setResearch(detail.research || null);
        }
        if (hasResearchResult(detail.research)) {
          setPendingResearchThreadId(null);
          await loadSessions(token);
          return;
        }
      } catch (requestError) {
        if (requestError.status === 401) {
          setPendingResearchThreadId(null);
          signOut(false);
          setError("Your session expired. Please sign in again.");
          return;
        }
      }

      if (attempts >= 180) {
        setPendingResearchThreadId(null);
        if (activeSession?.thread_id === pendingResearchThreadId) {
          setError("Research is taking longer than expected. Refresh this brief to check whether the results are ready.");
        }
        return;
      }
      timerId = window.setTimeout(pollSession, 5000);
    };

    timerId = window.setTimeout(pollSession, 5000);
    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
  }, [activeSession?.thread_id, loadSessions, pendingResearchThreadId, signOut, token]);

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
      if (hasResearchResult(detail.research)) setPendingResearchThreadId(null);
      else if (!isSessionReadyForResearch({ status: detail.research?.status || detail.status })) {
        setPendingResearchThreadId(detail.thread_id);
      } else {
        setPendingResearchThreadId(null);
      }
    } catch (requestError) {
      setActiveSession(session);
      setResearch(null);
      setError(requestError.message);
    } finally {
      setBusy("");
    }
  };

  const handleNewResearch = async ({ title, form }) => {
    clearAlerts();
    setBusy("research");
    setResearch(null);
    setPendingResearchThreadId(null);
    const query = buildResearchPrompt(form);
    const researchTitle = title.trim() || `${prettyLabel(form.property_type)} in ${form.preferred_cities.trim()}`;
    try {
      await persistResearchPreferences(form, token);
      const created = await apiRequest("/api/v1/research/sessions", {
        method: "POST",
        token,
        body: JSON.stringify({ title: researchTitle }),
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
        if (!hasResearchResult(result)) setPendingResearchThreadId(created.thread_id);
        setNotice(result.status === "needs_clarification" ? "A quick follow-up will help us sharpen this research." : "Your research is ready.");
      } catch (requestError) {
        if (requestError.name === "AbortError" || requestError instanceof ApiConnectionError) {
          try {
            const current = await apiRequest(`/api/v1/research/sessions/${encodeURIComponent(created.thread_id)}`, { token });
            setActiveSession(current);
            setResearch(current.research || null);
            if (hasResearchResult(current.research)) {
              setNotice("Research completed while you were waiting.");
            } else {
              setPendingResearchThreadId(created.thread_id);
              if (requestError instanceof ApiConnectionError) {
                setError("The connection dropped before the research result arrived. Your brief is saved and may still be processing. Its status will refresh automatically.");
              } else {
                setNotice("Research is still processing. Its status will refresh automatically.");
              }
            }
          } catch (statusError) {
            if (requestError instanceof ApiConnectionError) {
              setPendingResearchThreadId(created.thread_id);
              setError(`${requestError.message} We couldn't verify whether this research completed. Your brief is saved in history; check it before retrying.`);
            } else {
              throw statusError;
            }
          }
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

  const handleStartResearch = async (session) => {
    if (!session?.thread_id || busy) return;
    clearAlerts();
    setBusy("research");
    try {
      const saved = await apiRequest("/api/v1/preferences/me", { token });
      const query = buildSavedPreferencesPrompt(saved.preferences || {});
      const result = await runResearchRequest(
        `/api/v1/research/sessions/${encodeURIComponent(session.thread_id)}/generate`,
        { query },
        token,
      );
      setResearch(result);
      setPendingResearchThreadId(hasResearchResult(result) ? null : session.thread_id);
      setNotice(result.status === "needs_clarification" ? "A quick follow-up will help us sharpen this research." : "Your research is ready.");
      await loadSessions(token);
    } catch (requestError) {
      if (requestError.name === "AbortError" || requestError instanceof ApiConnectionError || requestError.status === 409) {
        try {
          const current = await apiRequest(`/api/v1/research/sessions/${encodeURIComponent(session.thread_id)}`, { token });
          setActiveSession(current);
          setResearch(current.research || null);
          if (hasResearchResult(current.research)) {
            setNotice("Research results are ready.");
          } else {
            setPendingResearchThreadId(session.thread_id);
            setNotice("Research is processing. Its status will refresh automatically.");
          }
          await loadSessions(token);
        } catch (statusError) {
          setPendingResearchThreadId(session.thread_id);
          setError(statusError.message);
        }
      } else {
        if (requestError.status === 401) signOut(false);
        setError(requestError.message);
      }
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
      setPendingResearchThreadId(hasResearchResult(result) ? null : activeSession.thread_id);
      setNotice(result.status === "needs_clarification" ? "One more detail will help complete your brief." : "Your updated research is ready.");
      await loadSessions(token);
    } catch (requestError) {
      if (requestError.name === "AbortError") {
        try {
          const detail = await apiRequest(`/api/v1/research/sessions/${encodeURIComponent(activeSession.thread_id)}`, { token });
          setResearch(detail.research || null);
          if (hasResearchResult(detail.research)) {
            setPendingResearchThreadId(null);
            setNotice("Research completed while you were waiting.");
          } else {
            setPendingResearchThreadId(activeSession.thread_id);
            setNotice("Research is still processing. Its status will refresh automatically.");
          }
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
              pending={pendingResearchThreadId === activeSession.thread_id || (busy === "research" && !research)}
              busy={busy}
              onResume={handleResume}
              onStartResearch={() => handleStartResearch(activeSession)}
              onRefresh={() => openSession(activeSession)}
              onDelete={() => handleDelete(activeSession)}
              onBack={() => { setActiveSession(null); setResearch(null); }}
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

function AuthScreen({ onAuthenticated, theme, onToggleTheme, error }) {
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
  const [form, setForm] = useState(emptyPreferenceForm);
  const [focused, setFocused] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (form.preferred_cities.includes(",")) {
      setFocused(true);
      return;
    }
    await onSubmit({ title, form });
    setTitle("");
    setForm(emptyPreferenceForm());
  };

  return (
    <section className={`composer-card ${focused ? "composer-focused" : ""}`} id="research-composer">
      <div className="composer-head"><div className="composer-icon"><Search size={17} /></div><div><span className="section-eyebrow">START WITH YOUR THESIS</span><h2>Build a complete investment brief.</h2></div></div>
      <form onSubmit={submit} className="structured-research-form">
        <p className="form-intro">Every field is required so your report can stay focused on your budget, location and risk comfort.</p>
        <div className="form-grid">
          <label className="form-field">Property type
            <select required value={form.property_type} onChange={(event) => setForm((current) => ({ ...current, property_type: event.target.value }))}>
              <option value="" disabled>Choose a property type</option>
              <option value="apartment">Apartment</option>
              <option value="independent_house">Independent house</option>
              <option value="plot">Plot</option>
              <option value="commercial">Commercial property</option>
            </select>
          </label>
          <label className="form-field">City
            <input required value={form.preferred_cities} onChange={(event) => setForm((current) => ({ ...current, preferred_cities: event.target.value }))} placeholder="e.g. Pune" autoComplete="address-level2" />
            {form.preferred_cities.includes(",") && <span className="validation-hint">Use one city per research brief.</span>}
          </label>
          <label className="form-field">State
            <input required value={form.state} onChange={(event) => setForm((current) => ({ ...current, state: event.target.value }))} placeholder="e.g. Maharashtra" autoComplete="address-level1" />
          </label>
          <label className="form-field">Maximum budget (₹)
            <input required type="number" min="1" step="1" value={form.budget_inr} onChange={(event) => setForm((current) => ({ ...current, budget_inr: event.target.value }))} placeholder="e.g. 8000000" inputMode="numeric" />
            <span className="field-help">Enter the amount in rupees (₹80 lakh = 8000000).</span>
          </label>
          <label className="form-field">Investment horizon
            <span className="input-suffix"><input required type="number" min="1" max="100" step="1" value={form.investment_horizon_years} onChange={(event) => setForm((current) => ({ ...current, investment_horizon_years: event.target.value }))} placeholder="e.g. 5" /><span>years</span></span>
          </label>
          <label className="form-field">Risk tolerance
            <select required value={form.risk_tolerance} onChange={(event) => setForm((current) => ({ ...current, risk_tolerance: event.target.value }))}>
              <option value="" disabled>Choose your comfort level</option>
              <option value="low">Low — prioritize stability</option>
              <option value="medium">Medium — balance growth and risk</option>
              <option value="high">High — comfortable with volatility</option>
            </select>
          </label>
          <fieldset className="locality-fieldset">
            <legend>Do you have a preferred locality? <span>Choose one</span></legend>
            <div className="choice-row">
              <label className={`choice-card ${form.locality_choice === "preferred" ? "choice-selected" : ""}`}>
                <input type="radio" name="research-locality-choice" value="preferred" required checked={form.locality_choice === "preferred"} onChange={() => setForm((current) => ({ ...current, locality_choice: "preferred" }))} />
                <span><strong>Yes, I have one</strong><small>I’ll enter the locality below.</small></span>
              </label>
              <label className={`choice-card ${form.locality_choice === "suggest" ? "choice-selected" : ""}`}>
                <input type="radio" name="research-locality-choice" value="suggest" required checked={form.locality_choice === "suggest"} onChange={() => setForm((current) => ({ ...current, locality_choice: "suggest", preferred_localities: "" }))} />
                <span><strong>No, suggest options</strong><small>Find suitable localities in my city.</small></span>
              </label>
            </div>
            {form.locality_choice === "preferred" && <label className="form-field locality-input">Preferred locality
              <input required value={form.preferred_localities} onChange={(event) => setForm((current) => ({ ...current, preferred_localities: event.target.value }))} placeholder="e.g. Baner" />
            </label>}
          </fieldset>
        </div>
        <div className="research-title-row"><label className="form-field">Brief name <span className="optional-label">Optional</span>
          <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="e.g. Pune apartment investment" maxLength={200} />
        </label></div>
        <div className="composer-bottom structured-form-bottom"><div className="composer-footnote"><Sparkles size={13} /> We’ll ask before suggesting alternatives to a preferred locality.</div><button className="primary-button research-button" disabled={busy} type="submit">{busy ? <><LoaderCircle className="spin" size={15} /> Researching…</> : <>Build my research <ArrowRight size={15} /></>}</button></div>
      </form>
    </section>
  );
}

function SessionPage({ session, research, loading, pending, busy, onResume, onStartResearch, onRefresh, onDelete, onBack }) {
  const hasResult = hasResearchResult(research);
  const hasExportableResearch = Boolean(research?.report || research?.locality_rankings?.length);
  const readyToStart = !hasResult && isSessionReadyForResearch({ status: research?.status || session.status }) && !pending;
  return (
    <section className="session-detail-page">
      <div className="detail-back-row"><button className="back-button" onClick={onBack}><ArrowLeft size={15} /> All research</button><button className="detail-delete" onClick={onDelete}><X size={15} /> Delete brief</button></div>
      <div className="detail-heading"><div><span className="section-eyebrow">RESEARCH BRIEF · {session.thread_id?.slice(0, 8).toUpperCase()}</span><h1>{session.title || "Untitled research"}</h1><p>Created {formatDate(session.created_at)} <span className="dot-separator">·</span> Updated {formatDate(session.updated_at)}</p></div><div className="detail-heading-actions"><span className={`status-pill status-${String(research?.status || session.status || "created").toLowerCase().replace(/[^a-z_]/g, "")}`}><span />{statusLabel(research?.status || session.status)}</span>{hasExportableResearch && <div className="export-actions"><button type="button" className="secondary-button" onClick={() => downloadMarkdown(session, research)}><Download size={15} /> Markdown</button><button type="button" className="secondary-button" title="Opens the print dialog; choose Save as PDF." onClick={() => window.print()}><Download size={15} /> Save as PDF</button></div>}</div></div>
      {!loading && research?.preferences && <PreferenceSummary preferences={research.preferences} />}
      {loading ? <div className="detail-loading"><LoaderCircle className="spin" size={22} /><span>Retrieving your saved research…</span></div> : !hasResult ? (
        <div className="not-started-card">
          <div className="empty-icon">{pending ? <LoaderCircle className="spin" size={22} /> : <Clock3 size={22} />}</div>
          <div>
            <h2>{readyToStart ? "Your brief is ready for research." : "Research is still coming together."}</h2>
            <p>{readyToStart
              ? "Start the research run using the investment preferences saved with this brief."
              : "We’re checking this saved brief for findings. Refresh its status if the results don’t appear."}</p>
          </div>
          {readyToStart
            ? <button className="primary-button" onClick={onStartResearch} disabled={Boolean(busy)}>Start research <ArrowRight size={15} /></button>
            : <button className="secondary-button" onClick={onRefresh} disabled={Boolean(busy)}><ArrowRight size={15} /> Refresh status</button>}
        </div>
      ) : (
        <>
          {research.status === "needs_clarification" && <ClarificationCard research={research} onSubmit={onResume} busy={busy === "resume"} />}
          {research.status === "no_localities_found" && <div className="inline-notice"><CircleHelp size={17} /><span>{research.message || "We couldn't identify a locality from this brief. Try adding a city or neighborhood."}</span></div>}
          {research.message && research.status !== "needs_clarification" && research.status !== "no_localities_found" && <div className="inline-notice"><Sparkles size={17} /><span>{research.message}</span></div>}
          {research.errors?.length > 0 && <div className="warning-card"><CircleHelp size={17} /><div><strong>A note on this research</strong>{research.errors.map((item, index) => <p key={index}>{typeof item === "string" ? item : item.message || JSON.stringify(item)}</p>)}</div></div>}
          {research.report ? <ReportView report={research.report} rankings={research.locality_rankings} /> : research.locality_rankings?.length > 0 ? <RankingSection rankings={research.locality_rankings} /> : research.status !== "needs_clarification" && research.status !== "no_localities_found" && <div className="not-started-card"><div className="empty-icon"><FileText size={22} /></div><div><h2>Research is still coming together.</h2><p>Check back in a moment to see the saved findings for this brief.</p></div></div>}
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
        const details = Object.fromEntries(Object.entries(data).filter(([key]) => !["locality", "name", "locality_name", "city", "region", "score", "total_score", "ranking_score", "verdict", "status"].includes(key)));
        return <article className="ranking-card" key={`${name}-${index}`}><div className="ranking-top"><span className="ranking-number">{String(index + 1).padStart(2, "0")}</span><span className="ranking-trend"><TrendingUp size={15} /></span></div><h3>{name}</h3><p>{data.city || data.region || "Locality insight"}</p><div className="ranking-bottom"><span>{data.verdict || data.status || "Research signal"}</span><strong>{score != null ? `${score}${typeof score === "number" ? "/100" : ""}` : "—"}</strong></div>{Object.keys(details).length > 0 && <div className="ranking-details"><ReportValue value={details} /></div>}</article>;
      })}</div>
    </section>
  );
}

const reportGroups = [
  {
    title: "At a glance",
    eyebrow: "THE OPPORTUNITY",
    fields: [
      ["quick_summary", "Quick summary"],
      ["locality_overview", "Locality overview"],
      ["investment_potential", "Investment potential"],
    ],
  },
  {
    title: "Pricing & budget",
    eyebrow: "MARKET FIT",
    fields: [
      ["budget_assessments", "Budget assessments"],
      ["budget_compatibility", "Budget compatibility"],
      ["evidence_quality", "Evidence quality"],
    ],
  },
  {
    title: "Local market signals",
    eyebrow: "WHAT'S CHANGING",
    fields: [
      ["infrastructure_projects", "Infrastructure projects"],
      ["advantages", "Advantages"],
      ["disadvantages", "Disadvantages"],
    ],
  },
  {
    title: "Findings & decision guide",
    eyebrow: "THE DETAIL",
    fields: [
      ["findings", "Research findings"],
      ["risks", "Risks to weigh"],
      ["overall_risks", "Overall risks"],
      ["recommendations", "Recommendations"],
      ["due_diligence_checklist", "Due diligence checklist"],
      ["data_gaps", "Data gaps & uncertainties"],
    ],
  },
];

function ReportView({ report, rankings }) {
  const locality = report.locality || report.city || "Your research";
  const summary = [report.executive_summary, report.summary, report.overview].find((value) => typeof value === "string" && value.trim());
  const consumed = new Set(["locality", "city", "disclaimer", "sources", "locality_rankings", "investor_brief"]);
  if (typeof report.executive_summary === "string") consumed.add("executive_summary");
  if (typeof report.summary === "string") consumed.add("summary");
  if (typeof report.overview === "string") consumed.add("overview");
  const reportRankings = report.locality_rankings?.length ? report.locality_rankings : rankings;
  const orderedGroups = reportGroups.map((group) => ({
    ...group,
    entries: group.fields
      .filter(([key]) => report[key] != null && (!Array.isArray(report[key]) || report[key].length > 0))
      .map(([key, title]) => {
        consumed.add(key);
        return { key, title, content: report[key] };
      }),
  })).filter((group) => group.entries.length);
  const additionalEntries = Object.entries(report).filter(([key, value]) =>
    !consumed.has(key) && value != null && (!Array.isArray(value) || value.length > 0),
  );
  return (
    <section className="report-view">
      <div className="report-cover">
        <div className="report-cover-top"><span><BarChart3 size={14} /> ESTATEIQ MARKET NOTE</span><span>{formatDate(new Date().toISOString())}</span></div>
        <div className="report-cover-body"><div><span className="section-eyebrow">PROPERTY OUTLOOK</span><h2>{locality}</h2>{report.city && report.locality && <p><MapPin size={14} /> {report.city}</p>}</div><div className="report-seal"><Compass size={25} /><span>RESEARCH<br />BRIEF</span></div></div>
        {summary && <p className="executive-summary">{summary}</p>}
      </div>
      {reportRankings?.length > 0 && <RankingSection rankings={reportRankings} />}
      {report.investor_brief != null && <section className="investor-brief">
        <div className="report-group-heading"><span className="section-eyebrow">YOUR INVESTMENT DECISION</span><h3>Investor brief</h3></div>
        <ReportValue value={report.investor_brief} />
      </section>}
      <div className="report-groups">
        {orderedGroups.map((group) => <section className="report-group" key={group.title}>
          <div className="report-group-heading"><span className="section-eyebrow">{group.eyebrow}</span><h3>{group.title}</h3></div>
          <div className="report-sections">{group.entries.map(({ key, title, content }) => (
            <ObjectSection key={key} title={title} eyebrow={key.replace(/_/g, " ").toUpperCase()} content={content} />
          ))}</div>
        </section>)}
      </div>
      {report.sources != null && <SourcesSection sources={report.sources} />}
      {additionalEntries.length > 0 && <section className="report-group additional-report-data">
        <div className="report-group-heading"><span className="section-eyebrow">MORE FROM THE REPORT</span><h3>Additional details</h3></div>
        <div className="report-sections">{additionalEntries.map(([key, value]) => (
          <ObjectSection key={key} title={prettyLabel(key)} eyebrow="REPORT DETAIL" content={value} />
        ))}</div>
      </section>}
      {report.disclaimer && <div className="disclaimer"><ShieldCheck size={15} /><p>{report.disclaimer}</p></div>}
    </section>
  );
}

function ObjectSection({ title, eyebrow, content }) {
  return (
    <article className="report-section">
      <div className="report-section-heading"><span className="section-eyebrow">{eyebrow}</span><h4>{title}</h4></div>
      <ReportValue value={content} />
    </article>
  );
}

function ReportValue({ value, fieldName }) {
  if (value == null) return <p className="report-value-empty">Not reported</p>;
  if (typeof value === "number" && fieldName && /(budget|price|amount|cost|value_inr|investment_inr)/i.test(fieldName)) {
    return <ReportText value={formatCurrency(value)} />;
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return <ReportText value={String(value)} />;
  }
  if (Array.isArray(value)) {
    if (!value.length) return <p className="report-value-empty">No items reported</p>;
    return <div className="report-value-list">{value.map((item, index) => <ReportValue key={index} value={item} />)}</div>;
  }

  const entries = Object.entries(value);
  const titleKey = ["title", "name", "label", "locality", "metric", "headline"].find((key) => value[key] != null);
  const bodyKey = ["claim", "description", "summary", "detail", "text", "explanation", "recommendation"].find((key) => value[key] != null && key !== titleKey);
  const statusKey = ["status", "verdict", "confidence_level"].find((key) => value[key] != null);
  const reserved = new Set([titleKey, bodyKey, statusKey].filter(Boolean));
  const remaining = entries.filter(([key]) => !reserved.has(key));

  return (
    <article className="report-value-card">
      {(titleKey || statusKey) && <div className="report-value-card-heading">
        {titleKey && <h5>{prettyLabel(value[titleKey])}</h5>}
        {statusKey && <span className="report-value-status">{prettyLabel(value[statusKey])}</span>}
      </div>}
      {bodyKey && <div className="report-value-body"><ReportValue value={value[bodyKey]} /></div>}
      {remaining.length > 0 && <dl className="report-value-fields">{remaining.map(([key, child]) => (
        <div className="report-value-field" key={key}>
          <dt>{prettyLabel(key)}</dt>
          <dd>{["evidence_ids", "source_ids", "evidence_refs"].includes(key) && Array.isArray(child)
            ? <div className="evidence-reference-list">{child.map((reference, index) => {
              const label = typeof reference === "object" && reference !== null
                ? reference.evidence_id || reference.source_id || reference.id || reference.title || JSON.stringify(reference)
                : reference;
              return <span className="evidence-reference" key={`${label}-${index}`}>{label}</span>;
            })}</div>
            : <ReportValue value={child} fieldName={key} />}</dd>
        </div>
      ))}</dl>}
    </article>
  );
}

function ReportText({ value }) {
  const parts = value.split(/(https?:\/\/[^\s<]+)/g);
  return <p className="report-value-text">{parts.map((part, index) => /^https?:\/\//.test(part)
    ? <a href={part} target="_blank" rel="noreferrer" key={index}>{part}</a>
    : part)}</p>;
}

function SourcesSection({ sources }) {
  const items = Array.isArray(sources) ? sources : Object.entries(sources).map(([label, value]) => ({ label, value }));
  return <section className="report-sources"><div className="report-group-heading"><span className="section-eyebrow">EVIDENCE & REFERENCES</span><h3>Sources behind the research</h3></div><div className="source-list">{items.map((source, index) => {
    const item = typeof source === "string" ? { title: source } : source || {};
    const href = item.url || item.link || item.source_url;
    const remaining = Object.fromEntries(Object.entries(item).filter(([key]) => !["title", "name", "label", "url", "link", "source_url", "publisher", "source", "date"].includes(key)));
    return <article className="source-item" key={index}><span className="source-number">{String(index + 1).padStart(2, "0")}</span><div className="source-copy"><strong>{item.title || item.name || item.label || href || `Source ${index + 1}`}</strong>{(item.publisher || item.source || item.date) && <span>{[item.publisher, item.source, item.date].filter(Boolean).join(" · ")}</span>}{Object.keys(remaining).length > 0 && <ReportValue value={remaining} />}{href && <a className="source-url" href={href} target="_blank" rel="noreferrer">{href}<ArrowUpRight size={14} /></a>}</div></article>;
  })}</div></section>;
}

function PreferencesPage({ token }) {
  const [form, setForm] = useState(emptyPreferenceForm);
  const [hasSavedPreferences, setHasSavedPreferences] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    apiRequest("/api/v1/preferences/me", { token })
      .then((data) => {
        if (!active) return;
        const preferences = data.preferences || data;
        setForm(preferenceFormFromApi(preferences));
        setHasSavedPreferences(true);
      })
      .catch((requestError) => {
        if (!active) return;
        if (requestError.status === 404) {
          setForm(emptyPreferenceForm());
          setHasSavedPreferences(false);
        }
        else setError(requestError.message);
      })
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [token]);
  const savePreferences = async (event) => {
    event.preventDefault();
    setError("");
    setMessage("");
    setSaving(true);
    try {
      const payload = buildPreferencePayload(form);
      await apiRequest("/api/v1/preferences/me", {
        method: hasSavedPreferences ? "PUT" : "POST",
        token,
        body: JSON.stringify(payload),
      });
      setHasSavedPreferences(true);
      setMessage("Your preferences have been saved.");
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  };
  return <section className="preferences-page">
    <span className="section-eyebrow">YOUR INVESTMENT LENS</span>
    <h1>Preferences, remembered.</h1>
    <p className="preferences-intro">Set or update the details that shape your property research. Every field is required, including your choice to name a locality or ask us to suggest one.</p>
    {error && <Alert kind="error" message={error} onClose={() => setError("")} />}
    {message && <Alert kind="success" message={message} onClose={() => setMessage("")} />}
    {loading ? <div className="detail-loading"><LoaderCircle className="spin" size={22} /><span>Retrieving your saved preferences…</span></div> : (
      <form className="preferences-editor" onSubmit={savePreferences}>
        <PreferenceFields values={form} onChange={setForm} allowMultipleCities />
        <div className="preferences-form-footer">
          <div className="preferences-note"><ShieldCheck size={16} /><p>Your preferences are private to your account.</p></div>
          <button className="primary-button" type="submit" disabled={saving}>{saving ? <><LoaderCircle className="spin" size={15} /> Saving…</> : <>{hasSavedPreferences ? "Update preferences" : "Save preferences"} <Check size={15} /></>}</button>
        </div>
      </form>
    )}
  </section>;
}

function PreferenceFields({ values, onChange, allowMultipleCities = false }) {
  const update = (name, value) => onChange((current) => ({ ...current, [name]: value }));
  return (
    <div className="form-grid preference-fields-grid">
      <label className="form-field">Property type
        <select required value={values.property_type} onChange={(event) => update("property_type", event.target.value)}>
          <option value="" disabled>Choose a property type</option>
          <option value="apartment">Apartment</option>
          <option value="independent_house">Independent house</option>
          <option value="plot">Plot</option>
          <option value="commercial">Commercial property</option>
        </select>
      </label>
      <label className="form-field">{allowMultipleCities ? "Preferred city or cities" : "City"}
        <input required value={values.preferred_cities} onChange={(event) => update("preferred_cities", event.target.value)} placeholder={allowMultipleCities ? "Separate cities with commas" : "e.g. Pune"} autoComplete="address-level2" />
      </label>
      <label className="form-field">Maximum budget (₹)
        <input required type="number" min="1" step="1" value={values.budget_inr} onChange={(event) => update("budget_inr", event.target.value)} placeholder="e.g. 8000000" inputMode="numeric" />
        <span className="field-help">Enter the amount in rupees (₹80 lakh = 8000000).</span>
      </label>
      <label className="form-field">Investment horizon
        <span className="input-suffix"><input required type="number" min="1" max="100" step="1" value={values.investment_horizon_years} onChange={(event) => update("investment_horizon_years", event.target.value)} placeholder="e.g. 5" /><span>years</span></span>
      </label>
      <label className="form-field">Risk tolerance
        <select required value={values.risk_tolerance} onChange={(event) => update("risk_tolerance", event.target.value)}>
          <option value="" disabled>Choose your comfort level</option>
          <option value="low">Low — prioritize stability</option>
          <option value="medium">Medium — balance growth and risk</option>
          <option value="high">High — comfortable with volatility</option>
        </select>
      </label>
      <fieldset className="locality-fieldset">
        <legend>Do you have a preferred locality? <span>Choose one</span></legend>
        <div className="choice-row">
          <label className={`choice-card ${values.locality_choice === "preferred" ? "choice-selected" : ""}`}>
            <input type="radio" name="preferences-locality-choice" value="preferred" required checked={values.locality_choice === "preferred"} onChange={() => onChange((current) => ({ ...current, locality_choice: "preferred" }))} />
            <span><strong>Yes, I have one</strong><small>Enter the locality below.</small></span>
          </label>
          <label className={`choice-card ${values.locality_choice === "suggest" ? "choice-selected" : ""}`}>
            <input type="radio" name="preferences-locality-choice" value="suggest" required checked={values.locality_choice === "suggest"} onChange={() => onChange((current) => ({ ...current, locality_choice: "suggest", preferred_localities: "" }))} />
            <span><strong>No, suggest options</strong><small>Leave locality suggestions to the research.</small></span>
          </label>
        </div>
        {values.locality_choice === "preferred" && <label className="form-field locality-input">{allowMultipleCities ? "Preferred locality or localities" : "Preferred locality"}
          <input required value={values.preferred_localities} onChange={(event) => update("preferred_localities", event.target.value)} placeholder={allowMultipleCities ? "Separate localities with commas" : "e.g. Baner"} />
        </label>}
      </fieldset>
    </div>
  );
}

function Alert({ kind, message, onClose }) {
  if (!message) return null;
  return <div className={`alert alert-${kind}`} role={kind === "error" ? "alert" : "status"}><span>{kind === "error" ? <CircleHelp size={16} /> : <CheckCircle2 size={16} />}</span><p>{message}</p>{onClose && <button onClick={onClose} aria-label="Dismiss notification"><X size={15} /></button>}</div>;
}

export default App;
