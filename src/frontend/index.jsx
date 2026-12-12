/**
 * "Why Trail" panel in the Jira issue view (module jira:issueContext).
 *
 * Shows, without opening any chat:
 *   - whether a reason for this work is written down anywhere,
 *   - a warning when a linked Confluence page looks out of date because a
 *     later Jira comment gives a different value,
 *   - the recorded reasons, with links to their sources,
 *   - the full decision trail (issue, comments, page updates) in date order,
 *   - "Ask Why Trail" (opens Rovo chat with our agent) and "Record decision"
 *     (writes a structured comment so the next person finds the reason).
 *
 * UI Kit note: only components exported by @forge/react may be used here.
 * Standard HTML elements such as <div> do not render in UI Kit.
 */
import React, { useEffect, useState, useCallback } from "react";
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  ErrorMessage,
  Form,
  FormFooter,
  FormSection,
  Heading,
  Inline,
  Label,
  Link,
  LoadingButton,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  RequiredAsterisk,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  TextArea,
  Textfield,
  useForm,
  useProductContext,
  xcss,
} from "@forge/react";
import { invoke, rovo } from "@forge/bridge";

// Must match the rovo:agent module key and name in manifest.yml.
const AGENT = { key: "why-trail-agent", name: "Why Trail" };

// How many items to show before "Show all".
const PREVIEW = { reasons: 3, trail: 5 };

/** Dates come from the backend in UTC; show the day, labelled as UTC. */
const day = (iso) => (iso ? `${iso.slice(0, 10)}` : "unknown date");

/**
 * Date of `iso`, plus the time when `other` falls on the same day, so two
 * events on one day still show which came first ("2026-12-08 12:39 UTC").
 */
const dayOrTime = (iso, other) =>
  iso && other && iso.slice(0, 10) === other.slice(0, 10)
    ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`
    : day(iso);

/** Keep one line of text short enough for the narrow sidebar. */
const shorten = (s, n = 140) => {
  const one = String(s || "").replace(/\s+/g, " ").trim();
  return one.length > n ? one.slice(0, n) + "…" : one;
};

// A subtle card style for each trail entry.
const cardStyle = xcss({
  padding: "space.100",
  borderRadius: "border.radius",
  backgroundColor: "color.background.neutral.subtle.hovered",
});

/** Coloured label for each kind of trail entry. */
const KIND_LOZENGE = {
  created: { text: "Issue", appearance: "default" },
  comment: { text: "Comment", appearance: "default" },
  decision: { text: "Decision", appearance: "success" },
  page: { text: "Confluence", appearance: "inprogress" },
};

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

/** Warning shown for each possibly stale Confluence page. */
function ConflictWarning({ conflict }) {
  const { page, newer } = conflict;
  return (
    <SectionMessage appearance="warning" title="Linked page may be out of date">
      <Stack space="space.100">
        <Text>
          <Link href={page.url} openNewTab>
            {page.title}
          </Link>{" "}
          (updated {dayOrTime(page.lastUpdated, newer.date)}) says <Strong>{conflict.term} = {page.value}</Strong>, but{" "}
          <Link href={newer.url} openNewTab>
            {newer.author}'s comment
          </Link>{" "}
          on {dayOrTime(newer.date, page.lastUpdated)} says <Strong>{newer.value}</Strong>.
        </Text>
        {newer.quote ? <Text color="color.text.subtle">“{shorten(newer.quote)}”</Text> : null}
        <Text size="small" color="color.text.subtle">
          Newer source: Jira comment. Consider updating the page.
        </Text>
      </Stack>
    </SectionMessage>
  );
}

/** One recorded reason, with its source. */
function Reason({ reason }) {
  return (
    <Stack space="space.050">
      <Text>“{shorten(reason.text, 220)}”</Text>
      <Inline space="space.100" alignBlock="center" shouldWrap>
        {reason.kind === "decision-record" ? <Lozenge appearance="success">Decision record</Lozenge> : null}
        <Text size="small" color="color.text.subtle">
          {reason.source} · {day(reason.date)}
        </Text>
        <Link href={reason.url} openNewTab>
          View
        </Link>
      </Inline>
    </Stack>
  );
}

/** One entry in the chronological trail. */
function TrailEntry({ event }) {
  const kind = KIND_LOZENGE[event.kind] || KIND_LOZENGE.comment;
  return (
    <Box xcss={cardStyle}>
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Lozenge appearance={kind.appearance}>{kind.text}</Lozenge>
          <Text size="small" color="color.text.subtle">
            {day(event.date)}
          </Text>
        </Inline>
        <Link href={event.url} openNewTab>
          {event.label}
        </Link>
        {event.text ? <Text size="small">{shorten(event.text)}</Text> : null}
      </Stack>
    </Box>
  );
}

/** Modal form that posts a structured "Decision record" comment. */
function RecordDecisionModal({ onClose, onSaved }) {
  const { handleSubmit, register, formState } = useForm();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (values) => {
    setSaving(true);
    setError(null);
    // invoke() returns whatever the resolver returned: { ok } or { error }.
    const result = /** @type {{ ok?: boolean, error?: string }} */ (await invoke("recordDecision", values));
    setSaving(false);
    if (result?.error) {
      setError(result.error);
      return;
    }
    onSaved();
  };

  return (
    <Modal onClose={onClose}>
      <Form onSubmit={handleSubmit(submit)}>
        <ModalHeader>
          <ModalTitle>Record a decision</ModalTitle>
        </ModalHeader>
        <ModalBody>
          <FormSection>
            <Text>
              Write down what was decided and why, so the next person (or AI agent) does not have to guess.
              It is saved as a comment on this issue, under your name.
            </Text>
            <Label labelFor="decision">
              Decision
              <RequiredAsterisk />
            </Label>
            <Textfield
              id="decision"
              placeholder="e.g. Retry failed payments up to 5 times"
              {...register("decision", { required: true, maxLength: 300 })}
            />
            {formState.errors.decision ? <ErrorMessage>Please describe the decision (max 300 characters).</ErrorMessage> : null}

            <Label labelFor="why">
              Why
              <RequiredAsterisk />
            </Label>
            <TextArea
              id="why"
              placeholder="e.g. The payment provider had a 20-minute outage; 3 retries lost orders."
              {...register("why", { required: true, maxLength: 2000 })}
            />
            {formState.errors.why ? <ErrorMessage>Please explain why (max 2000 characters).</ErrorMessage> : null}

            <Label labelFor="alternatives">Alternatives considered</Label>
            <TextArea
              id="alternatives"
              placeholder="Optional: what else was considered, and why not"
              {...register("alternatives", { maxLength: 1000 })}
            />
            {error ? <ErrorMessage>{error}</ErrorMessage> : null}
          </FormSection>
        </ModalBody>
        <ModalFooter>
          <FormFooter>
            <ButtonGroup>
              <Button appearance="subtle" onClick={onClose}>
                Cancel
              </Button>
              <LoadingButton appearance="primary" type="submit" isLoading={saving}>
                Save decision
              </LoadingButton>
            </ButtonGroup>
          </FormFooter>
        </ModalFooter>
      </Form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Main panel
// ---------------------------------------------------------------------------

function App() {
  const context = useProductContext();
  const issueKey = context?.extension?.issue?.key;

  const [data, setData] = useState(null); // { evidence, analysis } or { error }
  const [loading, setLoading] = useState(true);
  const [rovoEnabled, setRovoEnabled] = useState(false);
  const [showModal, setShowModal] = useState(false);
  const [showAllTrail, setShowAllTrail] = useState(false);
  const [showAllReasons, setShowAllReasons] = useState(false);
  const [savedNote, setSavedNote] = useState(false);

  /** Load (or reload) the trail from the resolver. */
  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await invoke("getTrail"));
    } catch (err) {
      console.error(err);
      setData({ error: "Could not load the trail. Please try again." });
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
    // Only offer "Ask Why Trail" when Rovo is turned on for this site.
    rovo.isEnabled().then(setRovoEnabled).catch(() => setRovoEnabled(false));
  }, [load]);

  /**
   * Open Rovo chat with the Why Trail agent and the question pre-filled. If
   * Rovo cannot open our agent (for example in an unsupported view), fall
   * back to the default Rovo chat with the same question, so the click is
   * never a dead end.
   */
  const askRovo = async () => {
    const prompt = `Why was ${issueKey || "this issue"} built or decided this way?`;
    try {
      await rovo.open({ type: "forge", agentKey: AGENT.key, agentName: AGENT.name, prompt });
    } catch (err) {
      console.error("Opening the Why Trail agent failed, using default Rovo", err);
      await rovo.open({ type: "default", prompt: `Use the Why Trail agent. ${prompt}` }).catch(() => {});
    }
  };

  if (loading) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" />
        <Text>Following the trail…</Text>
      </Inline>
    );
  }

  if (!data || data.error) {
    return (
      <Stack space="space.100">
        <SectionMessage appearance="error" title="Why Trail could not load">
          <Text>{data?.error || "Unknown error."}</Text>
        </SectionMessage>
        <Button onClick={load}>Try again</Button>
      </Stack>
    );
  }

  const { analysis } = data;
  const reasons = showAllReasons ? analysis.reasons : analysis.reasons.slice(0, PREVIEW.reasons);
  // Newest first in the panel: the latest change is what people need most.
  const trailNewestFirst = analysis.timeline.slice().reverse();
  const trail = showAllTrail ? trailNewestFirst : trailNewestFirst.slice(0, PREVIEW.trail);

  return (
    <Stack space="space.200">
      {/* Status line */}
      <Inline space="space.100" shouldWrap>
        {analysis.reasonRecorded ? (
          <Lozenge appearance="success">Reason recorded</Lozenge>
        ) : (
          <Lozenge appearance="moved">No recorded reason</Lozenge>
        )}
        {analysis.conflicts.length > 0 ? (
          <Lozenge appearance="removed">
            {analysis.conflicts.length === 1 ? "1 possible conflict" : `${analysis.conflicts.length} possible conflicts`}
          </Lozenge>
        ) : null}
      </Inline>

      {savedNote ? (
        <SectionMessage appearance="success">
          <Text>Decision saved as a comment. Thank you, future you says hi.</Text>
        </SectionMessage>
      ) : null}

      {/* Stale page warnings */}
      {analysis.conflicts.map((c) => (
        <ConflictWarning key={`${c.page.url}-${c.term}`} conflict={c} />
      ))}

      {/* Why */}
      <Stack space="space.100">
        <Heading size="xsmall">Why</Heading>
        {reasons.length > 0 ? (
          reasons.map((r, i) => <Reason key={`${r.url}-${i}`} reason={r} />)
        ) : (
          <Text color="color.text.subtle">
            Nobody has written down why this was done. Record the decision while the people involved still remember.
          </Text>
        )}
        {analysis.reasons.length > PREVIEW.reasons ? (
          <Button appearance="subtle" spacing="compact" onClick={() => setShowAllReasons(!showAllReasons)}>
            {showAllReasons ? "Show fewer" : `Show all ${analysis.reasons.length}`}
          </Button>
        ) : null}
      </Stack>

      {/* Actions */}
      <ButtonGroup>
        {rovoEnabled ? (
          <Button appearance="primary" onClick={askRovo}>
            Ask Why Trail
          </Button>
        ) : null}
        <Button onClick={() => { setSavedNote(false); setShowModal(true); }}>Record decision</Button>
      </ButtonGroup>

      {/* Trail */}
      <Stack space="space.100">
        <Heading size="xsmall">Trail</Heading>
        {trail.map((e, i) => (
          <TrailEntry key={`${e.url}-${i}`} event={e} />
        ))}
        {trailNewestFirst.length > PREVIEW.trail ? (
          <Button appearance="subtle" spacing="compact" onClick={() => setShowAllTrail(!showAllTrail)}>
            {showAllTrail ? "Show fewer" : `Show all ${trailNewestFirst.length}`}
          </Button>
        ) : null}
        {data.evidence.truncated?.length ? (
          <Text size="small" color="color.text.subtle">
            {data.evidence.truncated.join(" ")}
          </Text>
        ) : null}
      </Stack>

      <Text size="small" color="color.text.subtle">
        Read with your own permissions. Dates are UTC.
      </Text>

      <ModalTransition>
        {showModal ? (
          <RecordDecisionModal
            onClose={() => setShowModal(false)}
            onSaved={() => {
              setShowModal(false);
              setSavedNote(true);
              load();
            }}
          />
        ) : null}
      </ModalTransition>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
