/**
 * Deterministic analysis of the evidence gathered for one issue.
 *
 * The Rovo agent can reason about evidence on its own, but a language model
 * may overlook things. This module finds two signals with plain code, so they
 * are identical every time and can be shown in the issue panel without AI:
 *
 *   1. Reason statements: sentences that explain a choice ("because",
 *      "to avoid", "decided", ...), plus "Decision record" comments written
 *      with the panel's Record decision form.
 *
 *   2. Possible conflicts: a Jira comment written AFTER a linked Confluence
 *      page was last updated, giving a different number for the same thing.
 *      Example: the page says "Max retries: 3" (updated 1 Nov) and a comment
 *      on 1 Dec says "Raised retries to 5". The page is probably stale.
 *
 * Everything here is pure (no API calls), so it is covered by unit tests.
 */

// Heading used by the Record decision form. Comments that start with it are
// treated as the strongest kind of evidence.
export const DECISION_RECORD_TITLE = "Decision record";
// Footer line the form adds; not part of the decision itself.
export const DECISION_RECORD_FOOTER = "Recorded with Why Trail";

// Words and phrases that usually introduce a reason.
const REASON_PATTERN =
  /\b(because|due to|so that|in order to|reason|decided|decision|to avoid|to prevent|trade-?off|instead of|we chose|chose|rationale|required by|after the|caused by|otherwise)\b/i;

// Words that sit between a term and its number ("retries are set to 5").
const FILLER = new Set([
  "to", "is", "are", "was", "were", "be", "of", "at", "set", "now", "from", "max",
  "maximum", "min", "minimum", "up", "the", "a", "an", "our", "default", "limit", "value",
  "raised", "lowered", "increased", "decreased", "reduced", "changed", "bumped", "it",
]);

// Words that should never be treated as the "thing" a number describes:
// units, dates and generic nouns would create false conflicts.
const IGNORED_TERMS = new Set([
  "second", "sec", "ms", "millisecond", "minute", "min", "hour", "hr", "day", "week",
  "month", "year", "time", "percent", "pct", "x", "s", "m", "h", "k", "mb", "gb", "kb",
  "january", "february", "march", "april", "may", "june", "july", "august",
  "september", "october", "november", "december", "jan", "feb", "mar", "apr", "jun",
  "jul", "aug", "sep", "sept", "oct", "nov", "dec", "page", "version", "step", "item",
  "comment", "issue", "section", "phase", "sprint", "line", "option", "point", "v",
  "and", "or", "for", "with", "than", "about", "around", "after", "before", "over",
  "under", "only", "least", "most", "by", "in", "on", "we", "i", "see", "per", "each",
  "every", "all", "out", "into", "then", "also", "about",
]);

/**
 * Words people use interchangeably for the same setting. A page that says
 * "3 attempts" and a comment that says "5 retries" are talking about the same
 * thing, so both map to one canonical term. Keys and values are stemmed.
 */
const SYNONYMS = {
  attempt: "retry",
  try: "retry",
  reattempt: "retry",
  "time-out": "timeout",
  ttl: "timeout",
  instance: "replica",
  node: "replica",
};

/**
 * Very small English stemmer: "retries" -> "retry", "timeouts" -> "timeout",
 * then mapped to a canonical synonym ("attempts" -> "attempt" -> "retry").
 */
export function stem(word) {
  let w = word.toLowerCase();
  if (w.length > 4 && w.endsWith("ies")) w = w.slice(0, -3) + "y";
  else if (w.length > 4 && /(s|x|z|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) w = w.slice(0, -1);
  return SYNONYMS[w] || w;
}

/**
 * Extract "term = number" facts from free text.
 *   "Max retries: 3"          -> [{ term: "retry", value: "3" }]
 *   "Raised retries to 5"     -> [{ term: "retry", value: "5" }]
 *   "We allow 5 retries"      -> [{ term: "retry", value: "5" }]
 * Dates, issue keys (OD-2) and unit words are ignored on purpose.
 */
export function extractFacts(text) {
  const cleaned = String(text || "")
    // ISO dates/times would otherwise look like several numbers.
    .replace(/\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?/g, " ")
    // URLs contain ids that are not facts.
    .replace(/https?:\/\/\S+/g, " ");
  // Words (may contain - or _ so "OD-2" stays one token) and plain numbers.
  const tokens = cleaned.match(/[A-Za-z][A-Za-z0-9_-]*|\d+(?:\.\d+)?/g) || [];
  const isNumber = (t) => /^\d/.test(t);
  const isTerm = (t) => t && !isNumber(t) && t.length >= 3 && !IGNORED_TERMS.has(stem(t)) && !/\d/.test(t);

  const facts = [];
  // Remembers which term each number token was attached to, so that in
  // "raised retries from 3 to 5" the 5 inherits "retries" from the 3.
  const termOfNumber = new Map();
  tokens.forEach((tok, i) => {
    if (!isNumber(tok)) return;

    // A number may describe the word before it ("retries: 5") or after it
    // ("5 retries"). We cannot tell which, so we record both. That is safe:
    // a conflict needs the SAME term on both sides, so an extra unrelated
    // pair like "allow = 5" never matches anything on the page.
    for (let j = i - 1, steps = 0; j >= 0 && steps < 4; j--, steps++) {
      if (FILLER.has(tokens[j].toLowerCase())) continue; // skip "to", "is", ...
      if (isNumber(tokens[j])) {
        // "from 3 to 5": reuse the term the earlier number belongs to.
        if (termOfNumber.has(j)) {
          facts.push({ term: termOfNumber.get(j), value: tok });
          termOfNumber.set(i, termOfNumber.get(j));
        }
      } else if (isTerm(tokens[j])) {
        facts.push({ term: stem(tokens[j]), value: tok });
        termOfNumber.set(i, stem(tokens[j]));
      }
      break;
    }
    const next = tokens[i + 1];
    if (isTerm(next) && !FILLER.has(next.toLowerCase())) {
      facts.push({ term: stem(next), value: tok });
      if (!termOfNumber.has(i)) termOfNumber.set(i, stem(next));
    }
  });
  // Remove duplicate pairs.
  const seen = new Set();
  return facts.filter((f) => {
    const id = `${f.term}=${f.value}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/**
 * Split text into sentences or lines. `minLength` drops short fragments
 * ("OK.", "Done.") that cannot be a reason on their own.
 */
function sentences(text, minLength = 15) {
  return String(text || "")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= minLength);
}

/**
 * The sentence around the first place `value` appears, for display. Short
 * lines count here: "Max retries: 3" is exactly what we want to quote.
 */
function sentenceWith(text, value) {
  const pattern = new RegExp(`\\b${value.replace(".", "\\.")}\\b`);
  return sentences(text, 1).find((s) => pattern.test(s)) || "";
}

const isDecisionRecord = (text) => String(text || "").trim().startsWith(DECISION_RECORD_TITLE);

/** The body of a decision record, without its heading and footer. */
const decisionBody = (text) =>
  String(text || "")
    .trim()
    .replace(DECISION_RECORD_TITLE, "")
    .replace(DECISION_RECORD_FOOTER, "")
    .trim();

/**
 * Find sentences that state a reason. Decision records come first because a
 * person wrote them specifically to explain a decision.
 */
export function findReasonStatements(evidence) {
  const out = [];
  const issue = evidence.issue || {};

  for (const s of sentences(issue.description)) {
    if (REASON_PATTERN.test(s)) {
      out.push({ text: s, source: "Issue description", date: issue.created, url: issue.url, kind: "statement" });
    }
  }
  for (const c of evidence.comments || []) {
    if (isDecisionRecord(c.text)) {
      out.push({
        text: decisionBody(c.text),
        source: `Decision record by ${c.author || "unknown"}`,
        author: c.author,
        date: c.created,
        url: c.url,
        kind: "decision-record",
      });
      continue;
    }
    for (const s of sentences(c.text)) {
      if (REASON_PATTERN.test(s)) {
        out.push({ text: s, source: `Comment by ${c.author || "unknown"}`, author: c.author, date: c.created, url: c.url, kind: "statement" });
      }
    }
  }
  // Decision records first, then newest first.
  return out.sort((a, b) =>
    a.kind !== b.kind ? (a.kind === "decision-record" ? -1 : 1) : String(b.date).localeCompare(String(a.date))
  );
}

/**
 * Find Confluence pages that look out of date compared with later comments.
 * Returns one entry per page + term, using the newest disagreeing comment.
 */
export function findConflicts(evidence) {
  const conflicts = [];
  for (const page of evidence.confluencePages || []) {
    if (page.error || !page.lastUpdated) continue;

    // What the page says, e.g. { retry: Set{"3"} }.
    const pageFacts = new Map();
    for (const f of extractFacts(page.text)) {
      if (!pageFacts.has(f.term)) pageFacts.set(f.term, new Set());
      pageFacts.get(f.term).add(f.value);
    }
    if (pageFacts.size === 0) continue;

    // Only comments written after the page's last edit can make it stale.
    const later = (evidence.comments || [])
      .filter((c) => c.created && c.created > page.lastUpdated)
      .sort((a, b) => b.created.localeCompare(a.created)); // newest first

    const seenTerms = new Set();
    for (const c of later) {
      for (const f of extractFacts(c.text)) {
        const pageValues = pageFacts.get(f.term);
        if (!pageValues || pageValues.has(f.value) || seenTerms.has(f.term)) continue;
        seenTerms.add(f.term);
        const pageValue = [...pageValues][0];
        conflicts.push({
          term: f.term,
          page: { title: page.title, url: page.url, lastUpdated: page.lastUpdated, value: pageValue, quote: sentenceWith(page.text, pageValue) },
          newer: { author: c.author, date: c.created, url: c.url, value: f.value, quote: sentenceWith(c.text, f.value) },
        });
      }
    }
  }
  return conflicts;
}

/**
 * Build a single chronological list of everything that happened, for the
 * "Trail" section of the panel.
 */
export function buildTimeline(evidence) {
  const issue = evidence.issue || {};
  const events = [];
  if (issue.created) {
    events.push({ date: issue.created, kind: "created", label: "Issue created", text: issue.description, url: issue.url });
  }
  for (const c of evidence.comments || []) {
    events.push({
      date: c.created,
      kind: isDecisionRecord(c.text) ? "decision" : "comment",
      label: isDecisionRecord(c.text) ? `Decision recorded by ${c.author}` : `Comment by ${c.author}`,
      text: isDecisionRecord(c.text) ? decisionBody(c.text) : c.text,
      url: c.url,
    });
  }
  for (const p of evidence.confluencePages || []) {
    if (p.error || !p.lastUpdated) continue;
    events.push({ date: p.lastUpdated, kind: "page", label: `Page updated: ${p.title}`, text: p.text, url: p.url });
  }
  return events.filter((e) => e.date).sort((a, b) => a.date.localeCompare(b.date));
}

/** Everything the panel and the actions need, in one call. */
export function analyse(evidence) {
  if (!evidence || evidence.error) return null;
  const reasons = findReasonStatements(evidence);
  return {
    reasonRecorded: reasons.length > 0,
    reasons,
    conflicts: findConflicts(evidence),
    timeline: buildTimeline(evidence),
  };
}
