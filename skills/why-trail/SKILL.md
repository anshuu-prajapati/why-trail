---
name: why-trail
description: Before changing, removing or "cleaning up" code, config or tests that look odd (magic numbers, workarounds, disabled checks, unusual limits), find out WHY they were built that way using the Why Trail MCP tools, which read the Jira issues and Confluence pages behind the change. Also use when the user asks why something is the way it is.
---

# Why Trail: check the reason before you change it

Code that looks wrong is often deliberate. A retry limit of 5, a sleep before a
call, a disabled test, a strange default: someone usually chose it for a reason
that lives in a Jira issue or a Confluence page, not in the code.

The **Why Trail** MCP server reads that history for you. Use it before you
change something whose purpose you do not know.

## When to use this skill

Use it **before** you:

- change a constant, limit, timeout, retry count, feature flag or default value;
- remove code that looks unused, redundant or like a workaround;
- delete or skip a test, or loosen a validation;
- "simplify" logic that seems over-complicated;
- and whenever the user asks "why is it like this?"

Do not use it for brand-new code, pure formatting, or changes the user has
already explained the reason for.

## Tools

The server exposes two tools. Your client may prefix their names (for example
`mcp__why-trail__fetch-issue-context`).

| Tool | Input | Use when |
|------|-------|----------|
| `fetch-issue-context` | `issueId`: a Jira key such as `PROJ-123` | You found an issue key |
| `search-decisions` | `query`: 2 to 5 keywords | You have no issue key |

Both return JSON with the issue, its comments, related issues, linked
Confluence pages (with last-updated dates) and a `signals` object:

- `signals.reasonStatements`: sentences that state a reason. Entries with
  `kind: "decision-record"` were written specifically to record a decision.
- `signals.possibleConflicts`: a linked Confluence page that a **newer** Jira
  comment contradicts (for example the page says `retry = 3`, a later comment
  says `5`). The page is probably out of date.

All results respect the signed-in user's Jira and Confluence permissions.

## Steps

1. **Find the issue key in history.** Issue keys look like `ABC-123`.
   - Lines you are about to change:
     `git log -L <start>,<end>:<file> --format="%h %s" -n 10`
   - or `git blame -L <start>,<end> <file>`, then `git show -s --format=%B <sha>`
   - Also check the branch name, PR title and nearby code comments.
2. **Fetch the context.** Call `fetch-issue-context` for each distinct key,
   newest first, at most 3.
3. **No key?** Call `search-decisions` with identifiers from the code
   (`MAX_RETRIES payment`, `webhook timeout`). Use names, not sentences. If
   nothing matches, try once with different words.
4. **Read the evidence**, especially `signals`, the newest comments and any
   decision records.
5. **Decide and tell the user** before editing (see below).

## How to act on the result

- **A reason is recorded and your change would contradict it:** stop. Tell the
  user what the reason is, link the source, and ask whether the reason still
  applies before changing anything.
- **`possibleConflicts` is not empty:** say that the sources disagree, name
  both values, and say which one is newer (compare the comment date with the
  page's `lastUpdated`). Treat the newer source as the current decision, and
  suggest updating the out-of-date page.
- **No reason is recorded:** say so plainly ("No recorded reason found in
  ABC-123"). Proceed carefully, and suggest that the user records the decision
  (the Why Trail panel in Jira has a "Record decision" button).
- **A tool returns `error`:** report it. Do not guess the reason.

Never invent a reason. Only quote what the tools returned, with links.

## Reply format

```
Why: <the reason in 1 to 3 sentences, or "No recorded reason found.">
Evidence: <bullets: source link, author, date (UTC)>
Conflict: <only if sources disagree: both values, which is newer>
Recommendation: <proceed / ask first / update the stale page>
```

## Example

> User: "Set MAX_RETRIES to 3, the queue is too slow."
>
> 1. `git log -L 12,12:src/payments/queue.js` shows commit `a1b2c3 OD-2 raise retries`.
> 2. `fetch-issue-context(OD-2)` shows a comment by Sam (2026-12-01 UTC): "Raised
>    retries to 5 after the provider outage." `possibleConflicts` shows that the
>    "Retry policy" page (2026-11-01) still says 3.
> 3. Reply: "MAX_RETRIES was raised from 3 to 5 in OD-2 after a payment-provider
>    outage lost orders [link]. The Retry policy page still says 3, but the Jira
>    comment is newer, so the page is probably out of date. Do you still want
>    to lower it to 3?"

## Setup

1. Install the Why Trail Forge app on your Atlassian site (see the project
   README).
2. Add the MCP server to your agent. For Claude Code:
   `claude mcp add --transport http why-trail https://mcp.atlassian.com/forge/b7841e7c-d24c-4d70-820d-94609296b3c4`
   Other MCP clients: add the same URL as an HTTP MCP server.
3. On first use, sign in with Atlassian and approve the consent screen.
4. Copy this folder (`skills/why-trail/`) into your agent's skills directory,
   for example `.claude/skills/why-trail/` in your repository.
