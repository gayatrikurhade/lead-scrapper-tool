import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import "./AIAssistant.css";

const SUGGESTIONS = [
  { icon: "📊", title: "Total leads", q: "How many total leads are there?" },
  { icon: "🔥", title: "High priority", q: "Show high priority leads" },
  { icon: "✉️", title: "Emails", q: "How many emails found?" },
  { icon: "📞", title: "Phone numbers", q: "How many phone numbers found?" },
];

// **bold** text
function Rich({ text }) {
  return String(text ?? "").split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**")
      ? <strong key={i}>{part.slice(2, -2)}</strong>
      : <span key={i}>{part}</span>
  );
}

export default function AIAssistant() {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(null);
  const endRef = useRef(null);
  const inputRef = useRef(null);
  const chatId = useRef(0); // ignore old replies after "New chat"

  useEffect(() => {
    if (messages.length) endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages, busy]);

  const send = async (text) => {
    const message = (text ?? input).trim();
    if (!message || busy) return;
    const id = chatId.current;
    setInput("");
    setMessages((m) => [...m, { role: "user", content: message }]);
    setBusy(true);

    let reply;
    try {
      const r = await api.post("/api/ai/chat", { message });
      reply = { role: "assistant", content: r.reply };
    } catch (e) {
      reply = { role: "assistant", content: `Sorry, something went wrong: ${e.message}`, retry: message };
    }

    if (id !== chatId.current) return;
    setMessages((m) => [...m, reply]);
    setBusy(false);
  };

  const newChat = () => {
    chatId.current += 1;
    setMessages([]);
    setInput("");
    setBusy(false);
    inputRef.current?.focus();
  };

  const copy = async (text, i) => {
    try {
      await navigator.clipboard.writeText(text.replace(/\*\*/g, ""));
      setCopied(i);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      setCopied(null);
    }
  };

  return (
    <div className={`kma-page${messages.length === 0 ? " empty" : ""}`}>
      {messages.length > 0 && (
        <div className="kma-top">
          <button onClick={newChat}>New chat</button>
        </div>
      )}

      <div className="kma-log">
        {messages.length === 0 && (
          <div className="kma-hero">
            <div className="kma-orb">✦</div>
            <span className="kma-badge">Kunash AI</span>
            <h2>How can I <em>help you</em> today?</h2>
            <p>Your smart assistant for leads, contacts and companies.</p>
            <div className="kma-suggest">
              {SUGGESTIONS.map(({ icon, title, q }) => (
                <button key={q} disabled={busy} onClick={() => send(q)}>
                  <span className="kma-card-icon">{icon}</span>
                  <strong>{title}</strong>
                  <small>{q}</small>
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`kma-row ${m.role}`}>
            <div className="kma-msg"><Rich text={m.content} /></div>
            {m.role === "assistant" && (
              <div className="kma-tools">
                {m.retry
                  ? <button disabled={busy} onClick={() => send(m.retry)}>Retry</button>
                  : <button onClick={() => copy(String(m.content), i)}>{copied === i ? "Copied" : "Copy"}</button>}
              </div>
            )}
          </div>
        ))}
        {busy && <div className="kma-typing"><span /><span /><span /></div>}
        <div ref={endRef} />
      </div>

      <div className="kma-input">
        <input
          ref={inputRef}
          autoFocus
          value={input}
          placeholder="Ask a question or paste a company website link…"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && send()}
        />
        <button disabled={busy || !input.trim()} onClick={() => send()} aria-label="Send">➤</button>
      </div>
    </div>
  );
}