/**
 * Lightweight zero-dependency multi-document YAML parser for Kubernetes manifests.
 * Handles mappings, sequences (- item and - key: val), inline arrays/objects,
 * quoted scalars, comments, and --- document separators.
 */

function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === "\\" && quote === '"') {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
    } else {
      if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === "#" && (i === 0 || /\s/.test(line[i - 1]))) {
        return line.slice(0, i);
      }
    }
  }
  return line;
}

function splitTopLevel(text, delimiter = ",") {
  const parts = [];
  let current = "";
  let quote = null;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      current += ch;
      if (ch === "\\" && quote === '"') {
        if (i + 1 < text.length) current += text[++i];
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === "[" || ch === "{") {
      depth++;
      current += ch;
    } else if (ch === "]" || ch === "}") {
      depth--;
      current += ch;
    } else if (ch === delimiter && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim() !== "") parts.push(current.trim());
  return parts;
}

function parseScalar(raw) {
  const s = raw.trim();
  if (s === "" || s === "null" || s === "~") return null;
  if (s === "true") return true;
  if (s === "false") return false;
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  if (s.startsWith("[") && s.endsWith("]")) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevel(inner).map(parseScalar);
  }
  if (s.startsWith("{") && s.endsWith("}")) {
    const inner = s.slice(1, -1).trim();
    const obj = {};
    if (!inner) return obj;
    for (const pair of splitTopLevel(inner)) {
      const idx = findColonIndex(pair);
      if (idx !== -1) {
        const k = parseScalar(pair.slice(0, idx));
        const v = parseScalar(pair.slice(idx + 1));
        obj[String(k)] = v;
      }
    }
    return obj;
  }
  return s;
}

function findColonIndex(text) {
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && quote === '"') {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
    } else {
      if (ch === '"' || ch === "'") quote = ch;
      else if (ch === ":" && (i + 1 === text.length || /\s/.test(text[i + 1]))) {
        return i;
      }
    }
  }
  return -1;
}

function parseLines(lines) {
  const tokens = [];
  for (let i = 0; i < lines.length; i++) {
    const cleaned = stripComment(lines[i]).replace(/\s+$/, "");
    if (!cleaned.trim()) continue;
    const indent = cleaned.length - cleaned.trimStart().length;
    tokens.push({ indent, text: cleaned.trimStart(), line: i + 1 });
  }
  if (tokens.length === 0) return null;

  let pos = 0;

  function parseBlock(minIndent) {
    if (pos >= tokens.length) return null;
    const first = tokens[pos];
    if (first.text.startsWith("- ") || first.text === "-") {
      return parseSequence(first.indent);
    }
    return parseMapping(minIndent);
  }

  function parseSequence(seqIndent) {
    const arr = [];
    while (pos < tokens.length) {
      const tok = tokens[pos];
      if (tok.indent < seqIndent) break;
      if (tok.indent > seqIndent) break;
      if (!(tok.text.startsWith("- ") || tok.text === "-")) break;

      const rest = tok.text === "-" ? "" : tok.text.slice(2).trimStart();
      pos++;

      if (rest === "") {
        if (pos < tokens.length && tokens[pos].indent > seqIndent) {
          arr.push(parseBlock(tokens[pos].indent));
        } else {
          arr.push(null);
        }
        continue;
      }

      const colonIdx = findColonIndex(rest);
      if (colonIdx !== -1) {
        const key = String(parseScalar(rest.slice(0, colonIdx)));
        const valPart = rest.slice(colonIdx + 1).trim();
        const itemObj = {};
        const itemIndent = seqIndent + 2;
        if (valPart !== "") {
          itemObj[key] = parseScalar(valPart);
        } else if (pos < tokens.length && tokens[pos].indent > itemIndent) {
          itemObj[key] = parseBlock(tokens[pos].indent);
        } else {
          itemObj[key] = null;
        }
        if (pos < tokens.length && tokens[pos].indent >= itemIndent) {
          const more = parseMapping(tokens[pos].indent);
          Object.assign(itemObj, more);
        }
        arr.push(itemObj);
      } else {
        arr.push(parseScalar(rest));
      }
    }
    return arr;
  }

  function parseMapping(mapIndent) {
    const obj = {};
    while (pos < tokens.length) {
      const tok = tokens[pos];
      if (tok.indent < mapIndent) break;
      if (tok.text.startsWith("- ") || tok.text === "-") break;

      const colonIdx = findColonIndex(tok.text);
      if (colonIdx === -1) {
        pos++;
        continue;
      }

      const key = String(parseScalar(tok.text.slice(0, colonIdx)));
      const valPart = tok.text.slice(colonIdx + 1).trim();
      pos++;

      if (valPart === "|" || valPart === ">") {
        const blockLines = [];
        const baseIndent = pos < tokens.length ? tokens[pos].indent : tok.indent + 2;
        while (pos < tokens.length && tokens[pos].indent >= baseIndent) {
          blockLines.push(tokens[pos].text);
          pos++;
        }
        obj[key] = blockLines.join(valPart === "|" ? "\n" : " ");
      } else if (valPart !== "") {
        obj[key] = parseScalar(valPart);
      } else if (pos < tokens.length && tokens[pos].indent > tok.indent) {
        obj[key] = parseBlock(tokens[pos].indent);
      } else if (
        pos < tokens.length &&
        tokens[pos].indent === tok.indent &&
        (tokens[pos].text.startsWith("- ") || tokens[pos].text === "-")
      ) {
        obj[key] = parseSequence(tokens[pos].indent);
      } else {
        obj[key] = null;
      }
    }
    return obj;
  }

  return parseBlock(tokens[0].indent);
}

/**
 * Parses single or multi-document YAML text into an array of non-empty objects/values.
 * @param {string} text
 * @returns {Array<any>}
 */
export function parseYamlDocuments(text) {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      // Fall through to YAML parser
    }
  }

  const lines = text.split(/\r?\n/);
  const docs = [];
  let current = [];
  for (const line of lines) {
    if (/^---\s*(#.*)?$/.test(line)) {
      if (current.length > 0) {
        const doc = parseLines(current);
        if (doc !== null) docs.push(doc);
        current = [];
      }
    } else if (/^\.\.\.\s*(#.*)?$/.test(line)) {
      if (current.length > 0) {
        const doc = parseLines(current);
        if (doc !== null) docs.push(doc);
        current = [];
      }
    } else {
      current.push(line);
    }
  }
  if (current.length > 0) {
    const doc = parseLines(current);
    if (doc !== null) docs.push(doc);
  }
  return docs;
}
