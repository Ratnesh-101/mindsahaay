import React, { useState, useMemo, useContext } from "react";
import { UNSAFE_NavigationContext, useInRouterContext } from "react-router";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import Icon from "../../shared/ui/Icon";
import { useMoods, useAddMood } from "../../shared/lib/api/moods";
import { detectRisk, type RiskLevel } from "../../domain/risk/lexicon";
import { DemoBadge, DemoDataNotice } from "../demo-data";
import GroundingModal from "../modals/GroundingModal";
import AudioSanctuaryModal from "../modals/AudioSanctuaryModal";

const ELEVATED_RISK_LEVELS: ReadonlySet<RiskLevel> = new Set(["moderate", "high", "imminent"]);

const MOOD_OPTIONS = [
  { label: "Rough", score: 2, icon: "◡", color: "var(--danger)" },
  { label: "Low", score: 4, icon: "⌣", color: "var(--amber)" },
  { label: "Okay", score: 6, icon: "—", color: "var(--primary)" },
  { label: "Good", score: 8, icon: "◡", color: "var(--primary)" },
  { label: "Great", score: 10, icon: "◠", color: "var(--primary-dark)" },
];

const EMOTION_TAGS = [
  "Anxious",
  "Calm",
  "Exhausted",
  "Grateful",
  "Homesick",
  "Overwhelmed",
  "Hopeful",
  "Stressed",
  "Lonely",
  "Focused",
  "Relieved",
  "Burnout",
];

const COPING_RECOMMENDATIONS: Record<
  string,
  {
    title: string;
    desc: string;
    action: string;
    target: { kind: "modal"; modal: "grounding" | "audio" } | { kind: "route"; path: string };
  }
> = {
  Rough: {
    title: "Grounding & Safety Pause",
    desc: "When feeling rough, physiological regulation comes first. Try 5-4-3-2-1 sensory grounding or call a friend.",
    action: "Try 5-4-3-2-1 Sensory Reset",
    target: { kind: "modal", modal: "grounding" },
  },
  Low: {
    title: "Gentle Energy Restoration",
    desc: "Honor your low energy without self-judgment. A 10-minute walk outside or warm tea can gently lift mood.",
    action: "Listen to 432Hz Soundscape",
    target: { kind: "modal", modal: "audio" },
  },
  Okay: {
    title: "Mindful Baseline Balance",
    desc: "Steady days are wonderful foundations. A brief mindful journaling reflection can solidify your equilibrium.",
    action: "Write a 3-Sentence Journal",
    target: { kind: "route", path: "/journal" },
  },
  Good: {
    title: "Positive Momentum Reflection",
    desc: "Notice what supported you today. Celebrating small wins builds resilience for future exam cycles.",
    action: "Log a Micro-Habit Win",
    target: { kind: "route", path: "/dashboard" },
  },
  Great: {
    title: "Cherish & Anchor Energy",
    desc: "Channel your positive vitality into connecting with a peer or exploring campus community stories.",
    action: "Read Campus Voices of Courage",
    target: { kind: "route", path: "/stories" },
  },
};

function useOptionalNavigate(): (path: string) => void {
  const inRouter = useInRouterContext();
  const navContext = useContext(UNSAFE_NavigationContext);
  return (path: string) => {
    if (inRouter && navContext?.navigator) {
      navContext.navigator.push(path);
    } else if (typeof window !== "undefined") {
      window.location.assign(path);
    }
  };
}

export default function MoodCheckIn() {
  const navigateTo = useOptionalNavigate();
  const [selectedScore, setSelectedScore] = useState<number>(6);
  const [selectedTags, setSelectedTags] = useState<string[]>(["Calm"]);
  const [notes, setNotes] = useState<string>("");
  const [timeRange, setTimeRange] = useState<"7" | "30" | "90">("7");
  const [crisisAlert, setCrisisAlert] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [activeModal, setActiveModal] = useState<"grounding" | "audio" | null>(null);

  const { data: dbMoods, isLoading: loadingMoods, isError: moodsError, refetch: refetchMoods } = useMoods({ limit: 100 });
  const addMoodMutation = useAddMood();

  const allMoods = useMemo(() => dbMoods ?? [], [dbMoods]);

  const toggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  };

  const handleNotesChange = (val: string) => {
    setNotes(val);
    if (val.trim()) {
      const risk = detectRisk(val);
      if (ELEVATED_RISK_LEVELS.has(risk.level)) {
        setCrisisAlert(
          "We noticed phrases of acute distress in your notes. Please remember confidential support is available 24/7.",
        );
      } else {
        setCrisisAlert(null);
      }
    } else {
      setCrisisAlert(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const currentOption = MOOD_OPTIONS.find((m) => m.score === selectedScore) || MOOD_OPTIONS[2];

    // Check crisis in notes before submission
    if (notes.trim()) {
      const risk = detectRisk(notes);
      if (ELEVATED_RISK_LEVELS.has(risk.level)) {
        setCrisisAlert(
          "MindSahaay detected acute distress keywords. Please connect with immediate professional help below.",
        );
      }
    }

    setSaveSuccess(false);
    setSaveError(null);

    try {
      await addMoodMutation.mutateAsync({
        mood: currentOption.label,
        score: currentOption.score,
        tags: selectedTags,
        notes: notes.trim() || undefined,
      });

      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
      setNotes("");
    } catch {
      setSaveError("We could not save your mood check-in. Please try again.");
    }
  };

  // Filter moods for trend chart
  const chartData = useMemo(() => {
    const days = Number.parseInt(timeRange, 10);
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    const filtered = allMoods.filter((m) => new Date(m.created_at).getTime() >= cutoff);

    // Sort ascending for chronological chart
    const sorted = [...filtered].sort(
      (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime(),
    );

    return sorted.map((entry) => ({
      date: new Date(entry.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric" }),
      score: entry.score,
      mood: entry.mood,
      isDemo: entry.is_demo === true,
    }));
  }, [allMoods, timeRange]);

  const currentMoodObj = MOOD_OPTIONS.find((m) => m.score === selectedScore) || MOOD_OPTIONS[2];
  const coping = COPING_RECOMMENDATIONS[currentMoodObj.label] || COPING_RECOMMENDATIONS.Okay;

  return (
    <div className="page mood-page" style={{ maxWidth: 960, margin: "0 auto" }}>
      <header className="directory-head" style={{ marginBottom: 20 }}>
        <div>
          <span className="eyebrow green">DAILY CHECK-IN</span>
          <h1>How are you feeling today?</h1>
          <p className="muted" style={{ marginTop: 4 }}>
            Log in 3 taps to recognize emotional patterns and receive tailored micro-coping strategies.
          </p>
        </div>
      </header>

      {/* Immediate Crisis Alert if distress words detected */}
      {crisisAlert && (
        <section
          className="care-step"
          role="alert"
          aria-live="assertive"
          style={{
            background: "color-mix(in oklch, var(--danger) 15%, var(--white))",
            borderColor: "var(--danger)",
            padding: "16px 20px",
            marginBottom: 24,
          }}
        >
          <span className="soft-icon" style={{ background: "var(--danger)", color: "#fff" }}>
            <Icon name="phone" size={20} />
          </span>
          <div style={{ flex: 1 }}>
            <strong style={{ color: "var(--danger)", fontSize: 16 }}>Immediate Crisis Support Available</strong>
            <p style={{ marginTop: 4, lineHeight: 1.5 }}>{crisisAlert}</p>
            <div style={{ display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap" }}>
              <a href="tel:14416" className="primary-btn" style={{ background: "var(--danger)", textDecoration: "none" }}>
                Call Tele-MANAS (14416)
              </a>
              <a href="tel:18005990019" className="primary-btn" style={{ background: "var(--danger)", textDecoration: "none" }}>
                Call KIRAN (1800-599-0019)
              </a>
              <a href="tel:112" className="outline-btn" style={{ textDecoration: "none" }}>
                Emergency 112
              </a>
            </div>
          </div>
        </section>
      )}

      {/* Mood Check-In Form */}
      <section className="panel" style={{ marginBottom: 28 }}>
        <form onSubmit={handleSubmit}>
          {/* Step 1: 5-point scale */}
          <div style={{ marginBottom: 24 }}>
            <span className="field-label" id="mood-scale-prompt" style={{ fontSize: 15, marginBottom: 12 }}>
              1. Select your current mood state:
            </span>
            <div className="moods" role="group" aria-labelledby="mood-scale-prompt">
              {MOOD_OPTIONS.map((opt) => (
                <button
                  key={opt.label}
                  type="button"
                  className={selectedScore === opt.score ? "selected" : ""}
                  onClick={() => setSelectedScore(opt.score)}
                  aria-pressed={selectedScore === opt.score}
                  aria-label={`${opt.label} (score ${opt.score} out of 10)`}
                  style={{ minWidth: 80 }}
                >
                  <span style={{ fontSize: 24 }}>{opt.icon}</span>
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Step 2: Emotion tags */}
          <div style={{ marginBottom: 24 }}>
            <span className="field-label" id="emotion-tags-prompt" style={{ fontSize: 15, marginBottom: 12 }}>
              2. What feelings describe your experience right now? (Select tags)
            </span>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }} role="group" aria-labelledby="emotion-tags-prompt">
              {EMOTION_TAGS.map((tag) => {
                const active = selectedTags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggleTag(tag)}
                    aria-pressed={active}
                    className={`quick-pill ${active ? "active" : ""}`}
                    style={{
                      borderRadius: 20,
                      padding: "6px 14px",
                      fontSize: 13,
                      background: active ? "var(--primary)" : "var(--canvas)",
                      color: active ? "var(--white)" : "var(--ink)",
                      border: "1px solid var(--line)",
                    }}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step 3: Optional notes with crisis checking */}
          <div style={{ marginBottom: 20 }}>
            <label className="field-label" htmlFor="mood-notes">
              3. Private notes (optional, up to 500 characters):
            </label>
            <textarea
              id="mood-notes"
              value={notes}
              onChange={(e) => handleNotesChange(e.target.value.slice(0, 500))}
              placeholder="What made you feel this way? (e.g. assignments, hostel environment, friendships...)"
              rows={3}
              style={{
                width: "100%",
                padding: "12px",
                borderRadius: 10,
                border: "1px solid var(--line)",
                background: "var(--white)",
                color: "var(--ink)",
                lineHeight: 1.5,
              }}
            />
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
              <span>Encrypted on-device · Private to you</span>
              <span>{notes.length}/500</span>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
            <button
              type="submit"
              className="primary-btn"
              disabled={addMoodMutation.isPending}
              style={{ minWidth: 160 }}
            >
              <Icon name="check" size={16} />
              {addMoodMutation.isPending ? "Saving…" : "Log Daily Mood"}
            </button>
            {saveSuccess && (
              <span className="saved-label" role="status" aria-live="polite">
                ✓ Mood logged successfully!
              </span>
            )}
            {saveError && (
              <span role="alert" style={{ color: "var(--danger)", fontWeight: 600, fontSize: 13 }}>
                {saveError}
              </span>
            )}
          </div>
        </form>
      </section>

      {/* Coping Recommendation */}
      <section
        className="panel recommendation"
        style={{ marginBottom: 28, borderLeft: "4px solid var(--primary)" }}
        aria-label="Suggested coping activity"
      >
        <div style={{ display: "flex", alignItems: "flex-start", gap: 16 }}>
          <span className="soft-icon mint large"><Icon name="sparkles" size={24} /></span>
          <div>
            <span className="eyebrow green">SUGGESTED SELF-CARE</span>
            <h3 style={{ margin: "4px 0 6px" }}>{coping.title}</h3>
            <p className="muted" style={{ lineHeight: 1.5, marginBottom: 12 }}>{coping.desc}</p>
            <button
              type="button"
              className="outline-btn"
              onClick={() => {
                if (coping.target.kind === "modal") {
                  setActiveModal(coping.target.modal);
                } else {
                  navigateTo(coping.target.path);
                }
              }}
            >
              {coping.action} <Icon name="arrow" size={16} />
            </button>
          </div>
        </div>
      </section>

      {/* 7/30/90-Day Trend Chart using Recharts */}
      <section className="panel" aria-label="Mood trend chart">
        <div className="panel-head" style={{ marginBottom: 16 }}>
          <div>
            <h3>Mood Trend & Rhythm</h3>
            <p className="muted">Track your emotional fluctuations across days and weeks.</p>
          </div>
          <div className="segment" role="group" aria-label="Select trend duration">
            {(["7", "30", "90"] as const).map((range) => (
              <button
                key={range}
                type="button"
                className={timeRange === range ? "active" : ""}
                onClick={() => setTimeRange(range)}
                aria-pressed={timeRange === range}
              >
                {range} Days
              </button>
            ))}
          </div>
        </div>

        {loadingMoods ? (
          <p className="muted" role="status">Loading mood logs…</p>
        ) : moodsError ? (
          <div role="alert" style={{ padding: "16px 0" }}>
            <p style={{ color: "var(--danger)", fontWeight: 600 }}>
              We could not load your mood history. Please try again.
            </p>
            <button
              type="button"
              className="primary-btn"
              style={{ marginTop: 8 }}
              onClick={() => void refetchMoods()}
            >
              Try again
            </button>
          </div>
        ) : chartData.length === 0 ? (
          <p className="muted" style={{ padding: 30, textAlign: "center" }}>
            No mood logs found for the selected {timeRange}-day period.
          </p>
        ) : (
          <div>
            {chartData.some((d) => d.isDemo) && <DemoDataNotice />}
            <div style={{ width: "100%", height: 260 }} role="img" aria-label={`Mood trend line chart for last ${timeRange} days`}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData} margin={{ top: 10, right: 20, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--line)" opacity={0.6} />
                  <XAxis dataKey="date" stroke="var(--muted)" fontSize={12} tickLine={false} />
                  <YAxis
                    domain={[0, 10]}
                    ticks={[2, 4, 6, 8, 10]}
                    stroke="var(--muted)"
                    fontSize={11}
                    tickFormatter={(v) => {
                      if (v <= 2) return "Rough";
                      if (v <= 4) return "Low";
                      if (v <= 6) return "Okay";
                      if (v <= 8) return "Good";
                      return "Great";
                    }}
                  />
                  <Tooltip
                    contentStyle={{
                      background: "var(--white)",
                      border: "1px solid var(--line)",
                      borderRadius: 8,
                      color: "var(--ink)",
                      fontSize: 12,
                    }}
                    formatter={(val) => [`Score: ${val}/10`, "Mood"]}
                  />
                  <Line
                    type="monotone"
                    dataKey="score"
                    stroke="oklch(0.53 0.115 170)"
                    strokeWidth={3}
                    dot={{ r: 4, fill: "oklch(0.53 0.115 170)" }}
                    activeDot={{ r: 7 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>

            {/* Accessible Screen Reader Table Fallback (WCAG 2.2 AA) */}
            <details style={{ marginTop: 16 }}>
              <summary style={{ cursor: "pointer", fontSize: 13, color: "var(--primary)", fontWeight: 600 }}>
                View accessible data table alternative
              </summary>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12, marginTop: 10 }}>
                <thead>
                  <tr style={{ borderBottom: "1px solid var(--line)", textAlign: "left" }}>
                    <th style={{ padding: 6 }}>Date</th>
                    <th style={{ padding: 6 }}>Mood Label</th>
                    <th style={{ padding: 6 }}>Score</th>
                  </tr>
                </thead>
                <tbody>
                  {chartData.map((d, idx) => (
                    <tr key={`${d.date}-${idx}`} style={{ borderBottom: "1px solid var(--line)" }}>
                      <td style={{ padding: 6 }}>
                        {d.date}
                        {d.isDemo && <DemoBadge />}
                      </td>
                      <td style={{ padding: 6 }}>{d.mood}</td>
                      <td style={{ padding: 6 }}>{d.score}/10</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          </div>
        )}
      </section>

      {activeModal === "grounding" && (
        <GroundingModal onClose={() => setActiveModal(null)} />
      )}
      {activeModal === "audio" && (
        <AudioSanctuaryModal onClose={() => setActiveModal(null)} />
      )}
    </div>
  );
}
