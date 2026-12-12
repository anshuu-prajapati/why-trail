/**
 * Pure text helpers shared by the actions, the issue panel and the tests.
 *
 * Nothing in this file calls an Atlassian API, so it can be unit tested with
 * plain Node (see test/). Keep it that way: put API calls in evidence.js.
 */

/**
 * Convert Atlassian Document Format (ADF, the JSON tree Jira and Confluence
 * use for rich text) into plain text a person or a language model can read.
 */
export function adfToText(node) {
  if (!node) return "";
  if (typeof node === "string") return node;
  if (node.type === "text") return node.text || "";
  if (node.type === "mention") return node.attrs?.text || "";
  // Smart links ("cards") have no text of their own, only a URL.
  if (["inlineCard", "blockCard", "embedCard"].includes(node.type)) return node.attrs?.url || "";
  if (node.type === "hardBreak") return "\n";
  const inner = (node.content || []).map(adfToText).join("");
  const blocks = ["paragraph", "heading", "listItem", "codeBlock", "blockquote", "tableRow"];
  return blocks.includes(node.type) ? inner + "\n" : inner;
}

/**
 * Collect every URL inside an ADF tree: smart-link cards and ordinary
 * hyperlinks (stored as a "link" mark on a piece of text). Used to find
 * Confluence pages pasted into a description or comment instead of being
 * added as a formal "remote link" on the issue.
 */
export function collectAdfUrls(node, urls = []) {
  if (!node || typeof node !== "object") return urls;
  if (["inlineCard", "blockCard", "embedCard"].includes(node.type) && node.attrs?.url) {
    urls.push(node.attrs.url);
  }
  for (const mark of node.marks || []) {
    if (mark.type === "link" && mark.attrs?.href) urls.push(mark.attrs.href);
  }
  for (const child of node.content || []) collectAdfUrls(child, urls);
  return urls;
}

/** Shorten long text and mark the cut with an ellipsis. */
export const clip = (s, n = 1500) => (s && s.length > n ? s.slice(0, n) + "…" : s || "");

/** Normalise any date Jira/Confluence gives us to ISO 8601 in UTC. */
export const toUtc = (d) => (d ? new Date(d).toISOString() : d);

/**
 * Pull a Confluence page id out of a URL, e.g.
 *   https://site.atlassian.net/wiki/spaces/OD/pages/12345/Retry+policy -> "12345"
 *   https://site.atlassian.net/wiki/pages/viewpage.action?pageId=12345 -> "12345"
 * Returns null for anything that is not a Confluence page URL.
 */
export function confluencePageIdFromUrl(url) {
  if (!url || !url.includes("/wiki/")) return null;
  const pathMatch = url.match(/\/pages\/(\d+)/);
  if (pathMatch) return pathMatch[1];
  const queryMatch = url.match(/[?&]pageId=(\d+)/);
  return queryMatch ? queryMatch[1] : null;
}

/**
 * Turn a free-text question into safe search keywords.
 * JQL and CQL treat characters such as + - ! ( ) " \ as syntax, and a stray
 * one makes the whole search fail, so we keep only letters, digits and
 * spaces. \p{L} and \p{N} also keep non-English letters and digits.
 */
export function toKeywords(query) {
  return String(query || "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100);
}

// Question words and filler that never help a search ("why do we ...").
const STOPWORDS = new Set([
  "why", "what", "how", "when", "who", "which", "where", "do", "does", "did", "we",
  "you", "they", "is", "are", "was", "were", "be", "been", "the", "a", "an", "this",
  "that", "these", "those", "our", "their", "it", "its", "of", "to", "in", "on", "for",
  "with", "and", "or", "so", "built", "build", "way", "decided", "decide", "reason",
]);

/**
 * The meaningful words of a query, for the broader "any word" search:
 * "Why do we retry payment webhooks?" -> ["retry", "payment", "webhooks"].
 * At most 6 words, to keep the search query small.
 */
export function searchTerms(query) {
  return toKeywords(query)
    .toLowerCase()
    .split(" ")
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w))
    .slice(0, 6);
}

/**
 * How many of the search terms appear in a piece of text. Compares the first
 * 5 letters so "retries" matches "retry" and "payments" matches "payment".
 */
export function matchScore(text, terms) {
  const words = String(text || "").toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const prefixes = new Set(words.map((w) => w.slice(0, 5)));
  return terms.filter((t) => prefixes.has(t.slice(0, 5))).length;
}

/**
 * Normalise an issue key typed by a person or an agent ("  od-2 " -> "OD-2").
 * Returns null if it does not look like a key (PROJ-123) or a numeric id.
 */
export function normaliseIssueKey(raw) {
  const key = String(raw || "").trim().toUpperCase();
  if (/^[A-Z][A-Z0-9_]*-\d+$/.test(key) || /^\d+$/.test(key)) return key;
  return null;
}
