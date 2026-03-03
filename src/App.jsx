import React, { useState, useRef, useEffect } from "react";

const SUGGESTIONS = [
  "Show columns",
  "How many rows?",
  "Show first 5 rows",
  "Show last 5 rows",
];

function markdownToHtml(text) {
  return text
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\n/g, "<br/>")
    .replace(
      /\|(.+)\|/g,
      (match) => {
        const cells = match.split("|").filter(Boolean);
        if (cells.every((c) => /^[\s-]+$/.test(c))) return "";
        return (
          "<tr>" + cells.map((c) => `<td style="padding:4px 10px;border:1px solid #e2e8f0">${c.trim()}</td>`).join("") + "</tr>"
        );
      }
    )
    .replace(/(<tr>.*<\/tr>)/s, (match) => `<table style="border-collapse:collapse;margin:8px 0;font-size:13px">${match}</table>`);
}

export default function App() {
  const [file, setFile] = useState(null);
  const [fileId, setFileId] = useState(null);
  const [fileName, setFileName] = useState("");
  const [sheets, setSheets] = useState([]);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const chatEndRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function handleUpload(selectedFile) {
    if (!selectedFile) return;
    setUploading(true);
    const formData = new FormData();
    formData.append("file", selectedFile);
    try {
      const res = await fetch("/api/upload", { method: "POST", body: formData });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      setFileId(data.fileId);
      setFileName(data.fileName);
      setSheets(data.sheets);
      setMessages([
        {
          role: "system",
          text: `Uploaded **${data.fileName}** with ${data.sheets.length} sheet(s):\n${data.sheets.map((s) => `- **${s.name}**: ${s.rows} rows, ${s.columns.length} columns`).join("\n")}\n\nAsk me anything about your data!`,
        },
      ]);
    } catch (err) {
      setMessages([{ role: "system", text: `Upload failed: ${err.message}` }]);
    }
    setUploading(false);
  }

  async function handleAsk(question) {
    if (!question.trim() || !fileId) return;
    const q = question.trim();
    setInput("");
    setMessages((prev) => [...prev, { role: "user", text: q }]);
    setLoading(true);
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileId, question: q }),
      });
      const data = await res.json();
      setMessages((prev) => [...prev, { role: "assistant", text: data.answer || data.error }]);
    } catch (err) {
      setMessages((prev) => [...prev, { role: "assistant", text: "Error: " + err.message }]);
    }
    setLoading(false);
    inputRef.current?.focus();
  }

  function handleDrop(e) {
    e.preventDefault();
    setDragOver(false);
    const droppedFile = e.dataTransfer.files[0];
    if (droppedFile) handleUpload(droppedFile);
  }

  return (
    <div style={styles.container}>
      <style>{`
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #f0f2f5; }
        ::placeholder { color: #a0aec0; }
        table { width: 100%; }
        td:first-child { font-weight: 600; }
      `}</style>

      {/* Header */}
      <div style={styles.header}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={styles.logo}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
              <polyline points="14 2 14 8 20 8"/>
              <line x1="16" y1="13" x2="8" y2="13"/>
              <line x1="16" y1="17" x2="8" y2="17"/>
              <polyline points="10 9 9 9 8 9"/>
            </svg>
          </div>
          <div>
            <h1 style={styles.title}>Excel Q&A</h1>
            <p style={styles.subtitle}>Upload a spreadsheet and ask questions about your data</p>
          </div>
        </div>
        {fileName && (
          <div style={styles.fileBadge}>
            {fileName}
            <button
              onClick={() => { setFileId(null); setFileName(""); setSheets([]); setMessages([]); }}
              style={styles.clearBtn}
            >
              ×
            </button>
          </div>
        )}
      </div>

      {/* Main area */}
      <div style={styles.main}>
        {!fileId ? (
          <div
            style={{ ...styles.dropzone, ...(dragOver ? styles.dropzoneActive : {}) }}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={handleDrop}
          >
            <div style={styles.dropIcon}>
              <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#667eea" strokeWidth="1.5">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="17 8 12 3 7 8"/>
                <line x1="12" y1="3" x2="12" y2="15"/>
              </svg>
            </div>
            <p style={{ fontSize: 18, fontWeight: 600, color: "#2d3748" }}>
              {uploading ? "Uploading..." : "Drop your Excel file here"}
            </p>
            <p style={{ color: "#718096", marginTop: 4 }}>or click to browse</p>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => handleUpload(e.target.files[0])}
              style={styles.fileInput}
            />
            <div style={styles.formats}>
              <span style={styles.formatBadge}>.xlsx</span>
              <span style={styles.formatBadge}>.xls</span>
              <span style={styles.formatBadge}>.csv</span>
            </div>
          </div>
        ) : (
          <div style={styles.chatContainer}>
            <div style={styles.chatMessages}>
              {messages.map((msg, i) => (
                <div key={i} style={{ display: "flex", justifyContent: msg.role === "user" ? "flex-end" : "flex-start", marginBottom: 12 }}>
                  <div
                    style={{
                      ...styles.bubble,
                      ...(msg.role === "user" ? styles.userBubble : styles.assistantBubble),
                    }}
                    dangerouslySetInnerHTML={{ __html: markdownToHtml(msg.text) }}
                  />
                </div>
              ))}
              {loading && (
                <div style={{ display: "flex", justifyContent: "flex-start", marginBottom: 12 }}>
                  <div style={{ ...styles.bubble, ...styles.assistantBubble }}>
                    <div style={styles.dots}>
                      <span style={styles.dot} />
                      <span style={{ ...styles.dot, animationDelay: "0.2s" }} />
                      <span style={{ ...styles.dot, animationDelay: "0.4s" }} />
                    </div>
                  </div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {/* Suggestions */}
            {messages.length <= 1 && (
              <div style={styles.suggestions}>
                {SUGGESTIONS.map((s) => (
                  <button key={s} style={styles.suggestionBtn} onClick={() => handleAsk(s)}>
                    {s}
                  </button>
                ))}
              </div>
            )}

            {/* Input */}
            <div style={styles.inputBar}>
              <input
                ref={inputRef}
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleAsk(input)}
                placeholder="Ask a question about your data..."
                style={styles.input}
                disabled={loading}
              />
              <button
                onClick={() => handleAsk(input)}
                disabled={loading || !input.trim()}
                style={{
                  ...styles.sendBtn,
                  opacity: loading || !input.trim() ? 0.5 : 1,
                }}
              >
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2">
                  <line x1="22" y1="2" x2="11" y2="13"/>
                  <polygon points="22 2 15 22 11 13 2 9 22 2"/>
                </svg>
              </button>
            </div>
          </div>
        )}
      </div>

      <style>{`
        @keyframes bounce {
          0%, 80%, 100% { transform: scale(0); }
          40% { transform: scale(1); }
        }
      `}</style>
    </div>
  );
}

const styles = {
  container: {
    minHeight: "100vh",
    display: "flex",
    flexDirection: "column",
    background: "#f0f2f5",
  },
  header: {
    background: "linear-gradient(135deg, #667eea 0%, #764ba2 100%)",
    padding: "16px 24px",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    boxShadow: "0 2px 10px rgba(0,0,0,0.1)",
  },
  logo: {
    width: 40,
    height: 40,
    borderRadius: 10,
    background: "rgba(255,255,255,0.2)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  title: { color: "white", fontSize: 20, fontWeight: 700 },
  subtitle: { color: "rgba(255,255,255,0.8)", fontSize: 13 },
  fileBadge: {
    background: "rgba(255,255,255,0.2)",
    color: "white",
    padding: "6px 14px",
    borderRadius: 20,
    fontSize: 13,
    display: "flex",
    alignItems: "center",
    gap: 8,
  },
  clearBtn: {
    background: "rgba(255,255,255,0.3)",
    border: "none",
    color: "white",
    borderRadius: "50%",
    width: 20,
    height: 20,
    cursor: "pointer",
    fontSize: 14,
    lineHeight: "20px",
    textAlign: "center",
    padding: 0,
  },
  main: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    maxWidth: 900,
    width: "100%",
    margin: "0 auto",
    padding: "20px",
  },
  dropzone: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    border: "2px dashed #cbd5e0",
    borderRadius: 16,
    background: "white",
    padding: 40,
    cursor: "pointer",
    position: "relative",
    transition: "all 0.2s",
    minHeight: 400,
  },
  dropzoneActive: {
    borderColor: "#667eea",
    background: "#f0f0ff",
  },
  dropIcon: {
    width: 80,
    height: 80,
    borderRadius: "50%",
    background: "#eef2ff",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
  },
  fileInput: {
    position: "absolute",
    inset: 0,
    opacity: 0,
    cursor: "pointer",
  },
  formats: { display: "flex", gap: 8, marginTop: 16 },
  formatBadge: {
    background: "#eef2ff",
    color: "#667eea",
    padding: "4px 12px",
    borderRadius: 12,
    fontSize: 12,
    fontWeight: 600,
  },
  chatContainer: {
    flex: 1,
    display: "flex",
    flexDirection: "column",
    background: "white",
    borderRadius: 16,
    overflow: "hidden",
    boxShadow: "0 1px 3px rgba(0,0,0,0.1)",
  },
  chatMessages: {
    flex: 1,
    padding: 20,
    overflowY: "auto",
    minHeight: 300,
    maxHeight: "calc(100vh - 260px)",
  },
  bubble: {
    maxWidth: "80%",
    padding: "12px 16px",
    borderRadius: 16,
    fontSize: 14,
    lineHeight: 1.5,
    wordBreak: "break-word",
    overflowX: "auto",
  },
  userBubble: {
    background: "linear-gradient(135deg, #667eea, #764ba2)",
    color: "white",
    borderBottomRightRadius: 4,
  },
  assistantBubble: {
    background: "#f7fafc",
    color: "#2d3748",
    border: "1px solid #e2e8f0",
    borderBottomLeftRadius: 4,
  },
  suggestions: {
    display: "flex",
    flexWrap: "wrap",
    gap: 8,
    padding: "0 20px 12px",
  },
  suggestionBtn: {
    background: "#eef2ff",
    color: "#667eea",
    border: "1px solid #c7d2fe",
    borderRadius: 20,
    padding: "6px 14px",
    fontSize: 13,
    cursor: "pointer",
    fontWeight: 500,
    transition: "all 0.15s",
  },
  inputBar: {
    display: "flex",
    gap: 8,
    padding: "12px 20px",
    borderTop: "1px solid #e2e8f0",
    background: "#fafafa",
  },
  input: {
    flex: 1,
    padding: "10px 16px",
    borderRadius: 24,
    border: "1px solid #e2e8f0",
    fontSize: 14,
    outline: "none",
    background: "white",
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: "50%",
    background: "linear-gradient(135deg, #667eea, #764ba2)",
    border: "none",
    cursor: "pointer",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    transition: "opacity 0.15s",
  },
  dots: { display: "flex", gap: 4 },
  dot: {
    width: 8,
    height: 8,
    borderRadius: "50%",
    background: "#a0aec0",
    animation: "bounce 1.4s infinite ease-in-out both",
    display: "inline-block",
  },
};
