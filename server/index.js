const express = require("express");
const cors = require("cors");
const multer = require("multer");
const XLSX = require("xlsx");
const path = require("path");
const fs = require("fs");

const app = express();
app.use(cors());
app.use(express.json());

const uploadDir = path.join(__dirname, "..", "uploads");
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);

const upload = multer({ dest: uploadDir });

// In-memory store: { fileId: { name, sheets: { sheetName: [ {row}, ... ] } } }
const files = new Map();

app.post("/api/upload", upload.single("file"), (req, res) => {
  try {
    const workbook = XLSX.readFile(req.file.path);
    const sheets = {};
    for (const name of workbook.SheetNames) {
      sheets[name] = XLSX.utils.sheet_to_json(workbook.Sheets[name], {
        defval: "",
      });
    }
    const fileId = req.file.filename;
    files.set(fileId, {
      name: req.file.originalname,
      sheets,
    });
    // Clean up uploaded file from disk
    fs.unlinkSync(req.file.path);

    const sheetSummaries = Object.entries(sheets).map(([name, rows]) => ({
      name,
      rows: rows.length,
      columns: rows.length > 0 ? Object.keys(rows[0]) : [],
    }));

    res.json({ fileId, fileName: req.file.originalname, sheets: sheetSummaries });
  } catch (err) {
    res.status(400).json({ error: "Failed to parse Excel file: " + err.message });
  }
});

app.get("/api/files", (_req, res) => {
  const list = [];
  for (const [id, f] of files) {
    list.push({
      fileId: id,
      fileName: f.name,
      sheets: Object.keys(f.sheets),
    });
  }
  res.json(list);
});

// Question-answering endpoint
app.post("/api/ask", (req, res) => {
  const { fileId, question } = req.body;
  if (!fileId || !question) {
    return res.status(400).json({ error: "fileId and question are required" });
  }
  const file = files.get(fileId);
  if (!file) {
    return res.status(404).json({ error: "File not found. Please upload again." });
  }

  try {
    const answer = answerQuestion(file, question.toLowerCase().trim());
    res.json({ answer });
  } catch (err) {
    res.json({ answer: "Sorry, I couldn't process that question: " + err.message });
  }
});

// ── Question answering engine ──────────────────────────────────────────
function answerQuestion(file, question) {
  // Combine all sheets into one dataset for simplicity; pick the first sheet by default
  const sheetNames = Object.keys(file.sheets);
  let targetSheet = sheetNames[0];

  // Check if user mentions a specific sheet
  for (const name of sheetNames) {
    if (question.includes(name.toLowerCase())) {
      targetSheet = name;
      break;
    }
  }

  const data = file.sheets[targetSheet];
  if (!data || data.length === 0) {
    return `The sheet "${targetSheet}" is empty.`;
  }

  const columns = Object.keys(data[0]);
  const colLower = columns.map((c) => c.toLowerCase());

  // ── "show columns" / "what columns" ──
  if (
    question.includes("column") ||
    question.includes("field") ||
    question.includes("header")
  ) {
    return `**Columns in "${targetSheet}":** ${columns.join(", ")}\n\n**Total rows:** ${data.length}`;
  }

  // ── "how many rows" ──
  if (question.includes("how many rows") || question.includes("row count") || question.includes("number of rows") || question.includes("total rows")) {
    return `There are **${data.length}** rows in "${targetSheet}".`;
  }

  // ── "how many sheets" ──
  if (question.includes("how many sheets") || question.includes("sheet")) {
    return `**Sheets:** ${sheetNames.join(", ")} (${sheetNames.length} total)`;
  }

  // ── "show first / show top / preview" ──
  if (question.includes("first") || question.includes("top") || question.includes("preview") || question.includes("sample")) {
    const n = extractNumber(question) || 5;
    return formatTable(data.slice(0, n), columns);
  }

  // ── "show last / bottom" ──
  if (question.includes("last") || question.includes("bottom")) {
    const n = extractNumber(question) || 5;
    return formatTable(data.slice(-n), columns);
  }

  // ── Aggregations: sum, average, min, max, count ──
  const aggMatch = question.match(
    /\b(sum|total|average|avg|mean|min|minimum|max|maximum|count)\b/
  );
  if (aggMatch) {
    const aggType = aggMatch[1];
    const col = findColumnReference(question, columns, colLower);
    if (!col) {
      return `I detected an aggregation request but couldn't identify which column. Available columns: ${columns.join(", ")}`;
    }
    const values = data
      .map((r) => parseFloat(r[col]))
      .filter((v) => !isNaN(v));
    if (values.length === 0) {
      return `Column "${col}" doesn't contain numeric data.`;
    }

    switch (aggType) {
      case "sum":
      case "total":
        return `**Sum of ${col}:** ${values.reduce((a, b) => a + b, 0).toLocaleString()}`;
      case "average":
      case "avg":
      case "mean":
        return `**Average of ${col}:** ${(values.reduce((a, b) => a + b, 0) / values.length).toFixed(2)}`;
      case "min":
      case "minimum":
        return `**Min of ${col}:** ${Math.min(...values)}`;
      case "max":
      case "maximum":
        return `**Max of ${col}:** ${Math.max(...values)}`;
      case "count":
        return `**Count of non-empty values in ${col}:** ${values.length}`;
    }
  }

  // ── "unique" / "distinct" ──
  if (question.includes("unique") || question.includes("distinct")) {
    const col = findColumnReference(question, columns, colLower);
    if (!col) {
      return `Couldn't identify which column. Available: ${columns.join(", ")}`;
    }
    const unique = [...new Set(data.map((r) => r[col]))];
    if (unique.length > 50) {
      return `**${unique.length} unique values** in "${col}". Showing first 50:\n${unique.slice(0, 50).join(", ")}`;
    }
    return `**Unique values in "${col}" (${unique.length}):**\n${unique.join(", ")}`;
  }

  // ── "sort by" ──
  if (question.includes("sort")) {
    const col = findColumnReference(question, columns, colLower);
    if (!col) {
      return `Couldn't identify which column to sort by. Available: ${columns.join(", ")}`;
    }
    const desc = question.includes("desc") || question.includes("high") || question.includes("largest");
    const sorted = [...data].sort((a, b) => {
      const va = isNaN(parseFloat(a[col])) ? a[col] : parseFloat(a[col]);
      const vb = isNaN(parseFloat(b[col])) ? b[col] : parseFloat(b[col]);
      if (va < vb) return desc ? 1 : -1;
      if (va > vb) return desc ? -1 : 1;
      return 0;
    });
    const n = extractNumber(question) || 10;
    return `**Sorted by ${col} (${desc ? "desc" : "asc"}), top ${n}:**\n${formatTable(sorted.slice(0, n), columns)}`;
  }

  // ── Filter: "where X is Y" / "filter" ──
  if (question.includes("where") || question.includes("filter") || question.includes("find")) {
    const col = findColumnReference(question, columns, colLower);
    if (col) {
      // Try to extract the value after "is", "=", "equals", or after the column name
      const valMatch = question.match(
        /(?:is|=|equals|equal to|contains|has)\s+["']?(.+?)["']?\s*$/
      );
      if (valMatch) {
        const searchVal = valMatch[1].trim();
        const filtered = data.filter((r) => {
          const cell = String(r[col]).toLowerCase();
          return cell.includes(searchVal);
        });
        if (filtered.length === 0) {
          return `No rows found where "${col}" contains "${searchVal}".`;
        }
        return `**Found ${filtered.length} rows where "${col}" contains "${searchVal}":**\n${formatTable(filtered.slice(0, 20), columns)}${filtered.length > 20 ? `\n\n...and ${filtered.length - 20} more rows.` : ""}`;
      }
    }
  }

  // ── "group by" ──
  if (question.includes("group by") || question.includes("breakdown") || question.includes("distribution")) {
    const col = findColumnReference(question, columns, colLower);
    if (!col) {
      return `Couldn't identify which column to group by. Available: ${columns.join(", ")}`;
    }
    const groups = {};
    for (const row of data) {
      const key = String(row[col]);
      groups[key] = (groups[key] || 0) + 1;
    }
    const sorted = Object.entries(groups).sort((a, b) => b[1] - a[1]);
    const lines = sorted
      .slice(0, 30)
      .map(([k, v]) => `| ${k} | ${v} |`);
    return `**Distribution of "${col}":**\n| Value | Count |\n|---|---|\n${lines.join("\n")}${sorted.length > 30 ? `\n\n...and ${sorted.length - 30} more groups.` : ""}`;
  }

  // ── Fallback: show summary ──
  return buildSummary(data, columns, targetSheet);
}

function buildSummary(data, columns, sheetName) {
  let summary = `**Sheet:** ${sheetName}\n**Rows:** ${data.length} | **Columns:** ${columns.length}\n\n`;
  summary += `**Columns:** ${columns.join(", ")}\n\n`;
  summary += "**Column types & stats:**\n";
  for (const col of columns) {
    const values = data.map((r) => r[col]).filter((v) => v !== "" && v !== null && v !== undefined);
    const nums = values.map((v) => parseFloat(v)).filter((v) => !isNaN(v));
    if (nums.length > values.length * 0.5 && nums.length > 0) {
      const sum = nums.reduce((a, b) => a + b, 0);
      summary += `- **${col}** (numeric): min=${Math.min(...nums)}, max=${Math.max(...nums)}, avg=${(sum / nums.length).toFixed(2)}\n`;
    } else {
      const unique = new Set(values).size;
      summary += `- **${col}** (text): ${unique} unique values\n`;
    }
  }
  summary += `\n**Try asking:** "show first 5 rows", "sum of [column]", "unique values in [column]", "sort by [column]", "where [column] is [value]", "group by [column]"`;
  return summary;
}

function findColumnReference(question, columns, colLower) {
  // Try exact match first (longest match wins)
  let best = null;
  let bestLen = 0;
  for (let i = 0; i < columns.length; i++) {
    const cl = colLower[i];
    if (question.includes(cl) && cl.length > bestLen) {
      best = columns[i];
      bestLen = cl.length;
    }
  }
  if (best) return best;

  // Try partial word match
  for (let i = 0; i < columns.length; i++) {
    const words = colLower[i].split(/[\s_]+/);
    for (const w of words) {
      if (w.length > 2 && question.includes(w)) {
        return columns[i];
      }
    }
  }
  return null;
}

function extractNumber(str) {
  const m = str.match(/\b(\d+)\b/);
  return m ? parseInt(m[1], 10) : null;
}

function formatTable(rows, columns) {
  if (rows.length === 0) return "No data.";
  // Limit columns shown if too many
  const showCols = columns.length > 8 ? columns.slice(0, 8) : columns;
  const header = `| ${showCols.join(" | ")} |`;
  const sep = `| ${showCols.map(() => "---").join(" | ")} |`;
  const body = rows
    .map((r) => `| ${showCols.map((c) => String(r[c] ?? "")).join(" | ")} |`)
    .join("\n");
  const extra = columns.length > 8 ? `\n\n*...and ${columns.length - 8} more columns*` : "";
  return `${header}\n${sep}\n${body}${extra}`;
}

// Serve static frontend in production
const distPath = path.join(__dirname, "..", "dist");
if (fs.existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get("*", (_req, res) => {
    res.sendFile(path.join(distPath, "index.html"));
  });
}

const PORT = process.env.PORT || 3001;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
});
