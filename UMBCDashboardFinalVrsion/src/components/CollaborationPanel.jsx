import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";

// Collaboration: channels (General + one per department) and direct messages between teammates.
// New messages arrive by asking the server every few seconds, so there is nothing extra to run.
// Message text is shown as plain text (React escapes it).
const POLL_MS = 5000;
const MAX = 2000;
const GROUP_MS = 5 * 60 * 1000; // messages from one person within 5 minutes stack under one header

const SHORT_ROLE = { admin: "Admin", department_head: "Head", department_worker: "Worker" };
const TONES = [["#f0d772", "#1e1e1e"], ["#dbc469", "#1e1e1e"], ["#a89131", "#ffffff"], ["#7d6c1e", "#ffffff"], ["#5e5a5a", "#ffffff"], ["#9a9696", "#1e1e1e"], ["#1e1e1e", "#f0d772"]];

const person = (p) => p.fullName || p.name;
const initials = (s) => s.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
function tone(name) {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TONES[h % TONES.length];
}
const clock = (iso) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const dayKey = (iso) => new Date(iso).toDateString();
function dayLabel(iso) {
  const d = new Date(iso), today = new Date(), yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
}

function Avatar({ name, size = "md" }) {
  const [bg, fg] = tone(name);
  return <span className={`cav cav--${size}`} style={{ background: bg, color: fg }} aria-hidden="true">{initials(name)}</span>;
}
const RolePill = ({ role }) => (SHORT_ROLE[role] ? <span className={`crole crole--${role}`}>{SHORT_ROLE[role]}</span> : null);

export default function CollaborationPanel() {
  const [channels, setChannels] = useState([]);
  const [people, setPeople] = useState([]);
  const [filter, setFilter] = useState("");
  const [active, setActive] = useState({ kind: "channel", id: "General" });
  const [messages, setMessages] = useState(null); // null = loading
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [newCount, setNewCount] = useState(0); // messages that arrived while scrolled up
  const listRef = useRef(null);
  const boxRef = useRef(null);
  const stickRef = useRef(true); // keep the view at the newest message unless the reader scrolled up
  const activeKey = `${active.kind}:${active.id}`;
  const keyRef = useRef(activeKey);
  const lastIdRef = useRef(0);

  const query = useCallback((a, after) => {
    const who = a.kind === "channel" ? `channel=${encodeURIComponent(a.id)}` : `with=${encodeURIComponent(a.id)}`;
    return `/api/collab/messages?${who}${after ? `&after=${after}` : ""}`;
  }, []);

  useEffect(() => {
    api.get("/api/collab/channels").then((d) => setChannels(d.channels)).catch((e) => setLoadError(e.message));
    api.get("/api/collab/people").then((d) => setPeople(d.people)).catch((e) => setLoadError(e.message));
  }, []);

  // Open a conversation: load its latest messages, then keep asking for newer ones.
  useEffect(() => {
    keyRef.current = activeKey;
    lastIdRef.current = 0;
    stickRef.current = true;
    setMessages(null);
    setError("");
    setNewCount(0);
    let live = true;
    api
      .get(query(active, 0))
      .then((d) => {
        if (!live) return;
        setMessages(d.messages);
        lastIdRef.current = d.messages.at(-1)?.id || 0;
      })
      .catch((e) => live && (setMessages([]), setError(e.message)));
    const timer = setInterval(async () => {
      if (document.hidden) return;
      try {
        const d = await api.get(query(active, lastIdRef.current));
        if (!live || keyRef.current !== activeKey || !d.messages.length) return;
        lastIdRef.current = d.messages.at(-1).id;
        if (!stickRef.current) setNewCount((n) => n + d.messages.filter((x) => !x.mine).length);
        setMessages((m) => [...(m || []), ...d.messages.filter((x) => !(m || []).some((y) => y.id === x.id))]);
      } catch {
        /* a missed check is fine: the next one tries again */
      }
    }, POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [activeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = listRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  // The message box grows with what you type (up to a limit).
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [draft]);

  function onScroll() {
    const el = listRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
    if (stickRef.current) setNewCount(0);
  }

  function jumpToLatest() {
    const el = listRef.current;
    stickRef.current = true;
    setNewCount(0);
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }

  async function send() {
    const text = draft.trim();
    if (!text || sending) return;
    setSending(true);
    setError("");
    try {
      const body = active.kind === "channel" ? { channel: active.id, body: text } : { to: active.id, body: text };
      const d = await api.post("/api/collab/messages", body);
      stickRef.current = true;
      lastIdRef.current = Math.max(lastIdRef.current, d.message.id);
      setMessages((m) => [...(m || []).filter((x) => x.id !== d.message.id), d.message]);
      setDraft("");
      setNewCount(0);
      boxRef.current?.focus();
    } catch (e) {
      setError(e.message || "Couldn't send that message.");
    } finally {
      setSending(false);
    }
  }

  function onKeyDown(e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }

  const byName = useMemo(() => Object.fromEntries(people.map((p) => [p.name, p])), [people]);
  const shownPeople = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? people.filter((p) => `${person(p)} ${p.name} ${p.department || ""} ${SHORT_ROLE[p.role] || ""}`.toLowerCase().includes(q)) : people;
  }, [people, filter]);

  const other = active.kind === "dm" ? byName[active.id] : null;
  const isChannel = active.kind === "channel";
  const title = isChannel ? active.id : other ? person(other) : active.id;
  const target = isChannel ? `#${active.id}` : person(other || { name: active.id });

  // Lay the messages out: a day divider whenever the day changes, and consecutive messages from the
  // same person within a few minutes share one header.
  const rows = [];
  let prev = null;
  (messages || []).forEach((m) => {
    const who = m.from?.name ?? "~deleted";
    const newDay = !prev || dayKey(prev.at) !== dayKey(m.at);
    if (newDay) rows.push(<div className="cday" key={`d${m.id}`}><span>{dayLabel(m.at)}</span></div>);
    const grouped = !newDay && (prev.from?.name ?? "~deleted") === who && new Date(m.at) - new Date(prev.at) < GROUP_MS;
    const name = m.from ? person(m.from) : "Deleted user";
    const role = m.from ? byName[m.from.name]?.role : null;
    rows.push(
      <div key={m.id} className={`cmsg${m.mine ? " is-mine" : ""}${grouped ? " is-grouped" : ""}`}>
        {!m.mine && (grouped ? <span className="cmsg__spacer" /> : <Avatar name={name} size="sm" />)}
        <div className="cmsg__col">
          {!grouped && (
            <div className="cmsg__meta">
              {!m.mine && <strong>{name}</strong>}
              {!m.mine && role && <RolePill role={role} />}
              <time dateTime={m.at}>{clock(m.at)}</time>
            </div>
          )}
          <div className="cmsg__bubble" title={new Date(m.at).toLocaleString()}>{m.body}</div>
        </div>
      </div>
    );
    prev = m;
  });

  return (
    <div className="collab card">
      <aside className="collab__side" aria-label="Conversations">
        <div className="collab__brand">
          <span className="collab__logo" aria-hidden="true">💬</span>
          <div><strong>Collaboration</strong><small>Message your team</small></div>
        </div>
        <input className="collab__search" type="search" value={filter} placeholder="Search people" aria-label="Search people"
          onChange={(e) => setFilter(e.target.value)} />

        <h3>Channels</h3>
        {channels.map((c) => {
          const on = isChannel && active.id === c;
          const [bg, fg] = c === "General" ? ["#1e1e1e", "#f0d772"] : tone(c);
          return (
            <button key={c} className={`collab__item${on ? " is-active" : ""}`} aria-current={on ? "true" : undefined}
              onClick={() => setActive({ kind: "channel", id: c })}>
              <span className="chan-tile" style={{ background: bg, color: fg }} aria-hidden="true">#</span>
              <span className="collab__who">{c}<small>{c === "General" ? "Everyone" : "Department channel"}</small></span>
            </button>
          );
        })}

        <h3>Direct messages</h3>
        {people.length === 0 && <p className="collab__none">No one else can be messaged yet.</p>}
        {people.length > 0 && shownPeople.length === 0 && <p className="collab__none">No one matches “{filter}”.</p>}
        {shownPeople.map((p) => {
          const on = !isChannel && active.id === p.name;
          return (
            <button key={p.name} className={`collab__item${on ? " is-active" : ""}`} aria-current={on ? "true" : undefined}
              onClick={() => setActive({ kind: "dm", id: p.name })}>
              <Avatar name={person(p)} />
              <span className="collab__who">{person(p)}<small>{SHORT_ROLE[p.role] ?? p.role}{p.department ? ` · ${p.department}` : ""}</small></span>
            </button>
          );
        })}
      </aside>

      <section className="collab__main">
        <header className="collab__head">
          {isChannel
            ? <span className="chan-tile chan-tile--lg" style={{ background: active.id === "General" ? "#1e1e1e" : tone(active.id)[0], color: active.id === "General" ? "#f0d772" : tone(active.id)[1] }} aria-hidden="true">#</span>
            : <Avatar name={title} size="lg" />}
          <div className="collab__headtext">
            <h2>{isChannel ? `# ${title}` : title}</h2>
            <small>
              {isChannel
                ? active.id === "General" ? "Everyone on the team can see this channel" : `Messages about ${active.id}`
                : other ? <>{<RolePill role={other.role} />}{other.department ? ` ${other.department}` : ""} · only you two can see this conversation</> : ""}
            </small>
          </div>
        </header>
        {loadError && <p className="docs__warn">{loadError}</p>}

        <div className="collab__logwrap">
          <div className="collab__log" ref={listRef} onScroll={onScroll} role="log" aria-live="polite" aria-label={`Messages in ${title}`}>
            {messages === null && <p className="collab__none">Loading…</p>}
            {messages && messages.length === 0 && (
              <div className="collab__empty">
                <span aria-hidden="true">{isChannel ? "👋" : "✉️"}</span>
                <strong>{isChannel ? `Welcome to #${active.id}` : `Start a conversation with ${title}`}</strong>
                <p>{isChannel ? "No messages yet. Say hello to get things going." : "Your messages here are private to the two of you."}</p>
              </div>
            )}
            {rows}
          </div>
          {newCount > 0 && <button className="collab__jump" onClick={jumpToLatest}>↓ {newCount} new message{newCount === 1 ? "" : "s"}</button>}
        </div>

        <div className="collab__compose">
          {error && <p className="form-error" role="alert">{error}</p>}
          <div className="collab__box">
            <textarea ref={boxRef} value={draft} maxLength={MAX} rows={1} disabled={sending}
              placeholder={`Message ${target}`} aria-label="Write a message"
              onChange={(e) => { setDraft(e.target.value); setError(""); }} onKeyDown={onKeyDown} />
            <button className="collab__send" onClick={send} disabled={sending || !draft.trim()} aria-label="Send message" title="Send">
              {sending ? "…" : "➤"}
            </button>
          </div>
          <small className="collab__hint">Enter to send · Shift+Enter for a new line{draft.length > MAX - 200 ? ` · ${MAX - draft.length} characters left` : ""}</small>
        </div>
      </section>
    </div>
  );
}
