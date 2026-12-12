/**
 * Backend for the "Why Trail" issue panel (src/frontend/index.jsx).
 *
 * In UI Kit, the frontend cannot call product APIs with our shared evidence
 * code directly, so it calls these "resolver" functions with invoke() from
 * @forge/bridge. Forge passes a `context` object describing where the panel
 * is shown, including the current issue's key.
 */
import Resolver from "@forge/resolver";
import api, { route } from "@forge/api";
import { gatherIssueEvidence } from "./evidence";
import { analyse, DECISION_RECORD_TITLE, DECISION_RECORD_FOOTER } from "./analysis";

const resolver = new Resolver();

/** Read the current issue key from the panel's context. */
function issueKeyFrom(context) {
  return context?.extension?.issue?.key;
}

/**
 * getTrail: everything the panel shows. Returns { evidence, analysis } or
 * { error }. Uses .asUser(), so the panel shows only what this viewer can see.
 */
resolver.define("getTrail", async ({ context }) => {
  const key = issueKeyFrom(context);
  if (!key) return { error: "This panel only works on a Jira issue." };

  const evidence = await gatherIssueEvidence(key);
  if (evidence.error) return { error: evidence.error };
  return { evidence, analysis: analyse(evidence) };
});

// Limits for the Record decision form, to keep comments readable.
const MAX_FIELD = { decision: 300, why: 2000, alternatives: 1000 };

/** Build an ADF paragraph like "**Why:** text". */
const labelled = (label, text) => ({
  type: "paragraph",
  content: [
    { type: "text", text: `${label}: `, marks: [{ type: "strong" }] },
    { type: "text", text },
  ],
});

/**
 * recordDecision: posts a structured "Decision record" comment on the issue,
 * written as the current user (so it shows their name and respects their
 * permission to comment). analysis.js recognises these comments as the
 * strongest kind of evidence.
 */
resolver.define("recordDecision", async ({ payload, context }) => {
  const key = issueKeyFrom(context);
  if (!key) return { error: "This panel only works on a Jira issue." };

  // Validate on the backend too: never trust input from the browser.
  const clean = (v, max) => String(v || "").trim().slice(0, max);
  const decision = clean(payload?.decision, MAX_FIELD.decision);
  const why = clean(payload?.why, MAX_FIELD.why);
  const alternatives = clean(payload?.alternatives, MAX_FIELD.alternatives);
  if (!decision || !why) return { error: "Both 'Decision' and 'Why' are required." };

  const content = [
    { type: "heading", attrs: { level: 3 }, content: [{ type: "text", text: DECISION_RECORD_TITLE }] },
    labelled("Decision", decision),
    labelled("Why", why),
  ];
  if (alternatives) content.push(labelled("Alternatives considered", alternatives));
  content.push({
    type: "paragraph",
    content: [{ type: "text", text: DECISION_RECORD_FOOTER, marks: [{ type: "em" }] }],
  });

  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${key}/comment`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ body: { type: "doc", version: 1, content } }),
  });
  if (!res.ok) {
    console.error("record decision failed", res.status, (await res.text()).slice(0, 300));
    return {
      error:
        res.status === 403
          ? "You do not have permission to comment on this issue."
          : `Could not save the decision (HTTP ${res.status}).`,
    };
  }
  return { ok: true };
});

export const handler = resolver.getDefinitions();
