/**
 * Rovo action handlers (also exposed to external agents as MCP tools through
 * the rovo:mcp module in manifest.yml).
 *
 *   fetch-issue-context  -> fetchIssueContext()  : the caller knows the issue key.
 *   search-decisions     -> searchDecisions()    : the caller only has keywords.
 *
 * These functions only COLLECT evidence and attach deterministic "signals"
 * (reason statements and possible conflicts, see analysis.js). They never
 * decide what the reason is: the Rovo agent, or a coding agent over MCP,
 * reads the JSON and writes the explanation, citing the links we include.
 */
import api, { route } from "@forge/api";
import { LIMITS, gatherIssueEvidence, getSiteUrl, readConfluencePage } from "./evidence";
import { analyse } from "./analysis";
import { toUtc, toKeywords, normaliseIssueKey, confluencePageIdFromUrl, searchTerms, matchScore } from "./text";

/**
 * Add the deterministic signals to an evidence object. We leave out the
 * timeline (the panel uses it) because the model already has the raw items.
 */
function withSignals(evidence) {
  const a = analyse(evidence);
  if (!a) return evidence;
  return {
    ...evidence,
    signals: {
      reasonStatements: a.reasons.slice(0, 5),
      possibleConflicts: a.conflicts,
    },
  };
}

/**
 * Action "fetch-issue-context". Rovo passes the action's inputs as top-level
 * properties of `payload` (older versions nested them under `inputs`).
 */
export async function fetchIssueContext(payload) {
  const raw = payload?.issueId ?? payload?.inputs?.issueId;
  if (!raw) return { error: "No issue key was provided." };

  // Accept "OD-2", " od-2 " or a numeric id. Anything else is probably a
  // question, so point the caller at search-decisions.
  const key = normaliseIssueKey(raw);
  if (!key) {
    return {
      error: `"${raw}" is not a Jira issue key (expected something like PROJ-123). Use the search-decisions action with keywords instead.`,
    };
  }
  return withSignals(await gatherIssueEvidence(key));
}

/**
 * Run one Jira search (JQL) and one Confluence search (CQL) in parallel with
 * the same text condition, e.g. `text ~ "retry payment"`.
 * Returns the matches plus human-readable failure messages, never throws.
 */
async function runSearch(textCondition, max, siteUrl) {
  // /rest/api/3/search/jql is the current Jira search endpoint; route``
  // encodes the URLSearchParams safely.
  const jqlParams = new URLSearchParams({
    jql: `${textCondition} ORDER BY updated DESC`,
    fields: "summary,status,updated",
    maxResults: String(max),
  });
  // Confluence search (CQL), pages only, most recently changed first.
  const cqlParams = new URLSearchParams({
    cql: `type = page AND ${textCondition} ORDER BY lastmodified DESC`,
    limit: String(max),
  });

  // .catch((e) => e) turns a network failure into a value, so one failed
  // search does not stop the other from being used.
  const [jiraRes, confRes] = await Promise.all([
    api.asUser().requestJira(route`/rest/api/3/search/jql?${jqlParams}`).catch((e) => e),
    api.asUser().requestConfluence(route`/wiki/rest/api/search?${cqlParams}`).catch((e) => e),
  ]);

  const failures = [];
  let issues = [];
  if (jiraRes?.ok) {
    issues = ((await jiraRes.json()).issues || []).map((i) => ({
      key: i.key,
      summary: i.fields?.summary,
      status: i.fields?.status?.name,
      updated: toUtc(i.fields?.updated),
      url: `${siteUrl}/browse/${i.key}`,
    }));
  } else {
    console.error("jira search failed", jiraRes?.status ?? jiraRes);
    failures.push(`Jira search failed${jiraRes?.status ? ` (HTTP ${jiraRes.status})` : ""}.`);
  }

  let pages = [];
  if (confRes?.ok) {
    pages = ((await confRes.json()).results || [])
      .filter((r) => r.content?.id)
      .map((r) => ({
        pageId: r.content.id,
        title: r.content.title || r.title,
        lastUpdated: toUtc(r.lastModified),
        url: `${siteUrl}/wiki${r.content._links?.webui || r.url || ""}`,
      }));
  } else {
    console.error("confluence search failed", confRes?.status ?? confRes);
    failures.push(
      `Confluence search failed${confRes?.status ? ` (HTTP ${confRes.status})` : ""}. Confluence may not be installed.`
    );
  }
  return { issues, pages, failures };
}

/**
 * Action "search-decisions". For when the caller has no issue key, only a
 * topic ("retry count", "payment timeout"). Searches Jira and Confluence
 * text, then gathers full evidence for the best-matching issues.
 */
export async function searchDecisions(payload) {
  const raw = payload?.query ?? payload?.inputs?.query;
  const keywords = toKeywords(raw);
  if (!keywords) return { error: "No search keywords were provided." };

  const siteUrl = await getSiteUrl();
  const errors = [];

  // Pass 1, "all words": precise. Jira and Confluence only return items that
  // contain every keyword.
  let mode = "all words";
  let { issues: matchingIssues, pages: matchingPages, failures } = await runSearch(
    `text ~ "${keywords}"`,
    5,
    siteUrl
  );

  // Pass 2, "any word": if nothing matched, people probably used a word the
  // team never wrote ("webhooks" when the issue says "payments"). Search for
  // any meaningful word, then rank by how many words each result matches.
  const terms = searchTerms(keywords);
  if (matchingIssues.length === 0 && matchingPages.length === 0 && terms.length > 1) {
    mode = "any word";
    const anyWord = terms.map((t) => `text ~ "${t}"`).join(" OR ");
    ({ issues: matchingIssues, pages: matchingPages, failures } = await runSearch(
      `(${anyWord})`,
      10,
      siteUrl
    ));
    // Stable sort: best keyword match first, keeping "most recent" order
    // among equally good matches. Drop results matching only one word when
    // better ones exist.
    const rank = (list, textOf) => {
      const scored = list.map((item) => ({ item, score: matchScore(textOf(item), terms) }));
      const best = Math.max(0, ...scored.map((x) => x.score));
      return scored
        .filter((x) => best < 2 || x.score >= 2)
        .sort((a, b) => b.score - a.score)
        .map((x) => x.item)
        .slice(0, 5);
    };
    matchingIssues = rank(matchingIssues, (i) => i.summary);
    matchingPages = rank(matchingPages, (p) => p.title);
  }
  errors.push(...failures);

  // Full evidence (with signals) for the top issues. Each one already
  // includes its own linked Confluence pages.
  const issueEvidence = await Promise.all(
    matchingIssues
      .slice(0, LIMITS.searchIssues)
      .map(async (i) => withSignals(await gatherIssueEvidence(i.key, siteUrl)))
  );

  // Read matching Confluence pages that the issues did not already cover.
  const alreadyRead = new Set(
    issueEvidence.flatMap((e) =>
      (e.confluencePages || []).map((p) => confluencePageIdFromUrl(p.url)).filter(Boolean)
    )
  );
  const pagesToRead = matchingPages
    .filter((p) => !alreadyRead.has(p.pageId))
    .slice(0, LIMITS.searchPages);
  const confluencePages = await Promise.all(
    pagesToRead.map((p) => readConfluencePage(p.pageId, p.title, p.url))
  );

  console.log(
    "search",
    JSON.stringify({ keywords, mode, issues: matchingIssues.length, pages: matchingPages.length })
  );

  return {
    keywords,
    // "any word" means the precise search found nothing and these results
    // are looser matches: check that they are really about the question.
    searchMode: mode,
    matchingIssues,
    matchingPages: matchingPages.map(({ pageId, ...rest }) => rest),
    issueEvidence,
    confluencePages,
    errors,
    note:
      matchingIssues.length === 0 && matchingPages.length === 0
        ? "Nothing matched these keywords. Try fewer or different words, or ask for the issue key."
        : undefined,
  };
}
