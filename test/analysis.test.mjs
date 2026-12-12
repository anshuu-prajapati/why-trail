// Unit tests for the deterministic analysis. Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  extractFacts,
  findConflicts,
  findReasonStatements,
  buildTimeline,
  analyse,
  stem,
} from "../src/analysis.js";

// The demo scenario: page says 3 retries, a later comment raised it to 5.
const od2 = () => ({
  issue: {
    key: "OD-2",
    url: "https://x/browse/OD-2",
    created: "2026-10-01T00:00:00.000Z",
    description: "Add a retry queue for failed payment webhooks.",
  },
  comments: [
    {
      author: "Ana",
      created: "2026-10-05T00:00:00.000Z",
      text: "We chose a queue because the provider drops webhooks during deploys.",
      url: "https://x/c1",
    },
    {
      author: "Sam",
      created: "2026-12-01T00:00:00.000Z",
      text: "Raised retries to 5 after the outage on 2026-11-28.",
      url: "https://x/c2",
    },
  ],
  confluencePages: [
    {
      title: "Retry policy",
      url: "https://x/wiki/pages/111",
      lastUpdated: "2026-11-01T00:00:00.000Z",
      text: "Payments are retried with backoff. Max retries: 3",
    },
  ],
});

test("stem folds simple plurals", () => {
  assert.equal(stem("retries"), "retry");
  assert.equal(stem("timeouts"), "timeout");
  assert.equal(stem("batches"), "batch");
  assert.equal(stem("class"), "class");
});

test("extractFacts reads 'term: n', 'term to n' and 'n term'", () => {
  const has = (text, term, value) =>
    extractFacts(text).some((f) => f.term === term && f.value === value);
  assert.ok(has("Max retries: 3", "retry", "3"));
  assert.ok(has("Raised retries to 5", "retry", "5"));
  assert.ok(has("We allow 5 retries now", "retry", "5"));
  assert.ok(has("timeout is set to 30 seconds", "timeout", "30"));
});

test("extractFacts ignores dates, issue keys, urls and units", () => {
  assert.deepEqual(extractFacts("See OD-2, updated 2026-11-28T10:00:00Z"), []);
  assert.deepEqual(extractFacts("on December 5"), []);
  assert.deepEqual(extractFacts("https://x.atlassian.net/wiki/pages/12345"), []);
  assert.ok(!extractFacts("wait 30 seconds").some((f) => f.term === "second"));
});

test("findConflicts flags a page contradicted by a later comment", () => {
  const conflicts = findConflicts(od2());
  assert.equal(conflicts.length, 1);
  const [c] = conflicts;
  assert.equal(c.term, "retry");
  assert.equal(c.page.value, "3");
  assert.equal(c.newer.value, "5");
  assert.equal(c.newer.author, "Sam");
  assert.match(c.newer.quote, /Raised retries to 5/);
  assert.equal(c.page.quote, "Max retries: 3");
});

test("findConflicts ignores comments older than the page", () => {
  const e = od2();
  e.confluencePages[0].lastUpdated = "2026-12-15T00:00:00.000Z"; // page edited after the comment
  assert.deepEqual(findConflicts(e), []);
});

test("findConflicts ignores comments that agree with the page", () => {
  const e = od2();
  e.comments[1].text = "Confirmed retries stay at 3.";
  assert.deepEqual(findConflicts(e), []);
});

test("findConflicts skips pages that could not be read", () => {
  const e = od2();
  e.confluencePages[0] = { title: "Secret", url: "u", error: "Could not read" };
  assert.deepEqual(findConflicts(e), []);
});

test("findReasonStatements finds 'because' sentences and puts decision records first", () => {
  const e = od2();
  e.comments.push({
    author: "Lee",
    created: "2026-09-01T00:00:00.000Z",
    text: "Decision record\nDecision: Use a queue\nWhy: Webhooks are lost during deploys",
    url: "https://x/c3",
  });
  const reasons = findReasonStatements(e);
  assert.equal(reasons[0].kind, "decision-record");
  assert.match(reasons[0].text, /^Decision: Use a queue/);
  assert.ok(reasons.some((r) => /because the provider drops webhooks/.test(r.text)));
});

test("analyse reports no recorded reason when nothing explains the work", () => {
  const a = analyse({
    issue: { key: "OD-3", created: "2026-10-01T00:00:00.000Z", description: "Change the button colour." },
    comments: [{ author: "Kim", created: "2026-10-02T00:00:00.000Z", text: "Done, merged.", url: "u" }],
    confluencePages: [],
  });
  assert.equal(a.reasonRecorded, false);
  assert.deepEqual(a.conflicts, []);
});

test("analyse returns null for an error result", () => {
  assert.equal(analyse({ error: "nope" }), null);
});

test("buildTimeline is in date order and labels each kind", () => {
  const t = buildTimeline(od2());
  assert.deepEqual(
    t.map((e) => e.kind),
    ["created", "comment", "page", "comment"]
  );
  const dates = t.map((e) => e.date);
  assert.deepEqual(dates, dates.slice().sort());
});

// Regression: real demo data from the dev-site test on 2026-12-11. The page
// says "3 attempts", the comments say "retries"; the panel missed the conflict.
const realOd2 = () => ({
  issue: { key: "OD-2", url: "https://x/browse/OD-2", created: "2026-12-07T10:00:00.000Z", description: "" },
  comments: [
    { author: "Anshu", created: "2026-12-07T11:16:38.000Z", url: "c1",
      text: "We chose a retry queue with 3 attempts instead of direct calls, because timeouts caused duplicate orders." },
    { author: "Anshu", created: "2026-12-08T13:50:00.000Z", url: "c2",
      text: "Update: after the provider outage we raised retries from 3 to 5" },
    { author: "Anshu", created: "2026-12-08T13:59:03.000Z", url: "c3",
      text: "Production runs 5 retries; the design page has not been updated yet." },
  ],
  confluencePages: [
    { title: "Payment retry design", url: "https://x/wiki/pages/1", lastUpdated: "2026-12-08T12:39:43.450Z",
      text: "Decision: use a retry queue with 3 attempts (see OD-2). Why 3 attempts: in testing, the payment provider recovered within two retries in most cases." },
  ],
});

test("synonyms: '3 attempts' on the page conflicts with '5 retries' in a newer comment", () => {
  const conflicts = findConflicts(realOd2());
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].term, "retry");
  assert.equal(conflicts[0].page.value, "3");
  assert.equal(conflicts[0].newer.value, "5");
  assert.match(conflicts[0].page.quote, /3 attempts/);
});

test("'from 3 to 5' gives the 5 the same term as the 3", () => {
  const facts = extractFacts("we raised retries from 3 to 5");
  assert.ok(facts.some((f) => f.term === "retry" && f.value === "3"));
  assert.ok(facts.some((f) => f.term === "retry" && f.value === "5"));
});

test("decision records drop their heading and footer", () => {
  const e = realOd2();
  e.comments.push({ author: "Anshu", created: "2026-12-11T09:00:00.000Z", url: "c4",
    text: "Decision record\nDecision: Test decision\nWhy: Testing Why Trail\nRecorded with Why Trail\n" });
  const r = findReasonStatements(e)[0];
  assert.equal(r.kind, "decision-record");
  assert.equal(r.text, "Decision: Test decision\nWhy: Testing Why Trail");
  const t = buildTimeline(e).find((x) => x.kind === "decision");
  assert.ok(!t.text.includes("Recorded with Why Trail"));
});
