"use client";

import { useState } from "react";
import { checkRefusal, type AssistantAnswer } from "@/lib/assistant";

const BASE_SUGGESTED = [
  "Which ratings have thin evidence?",
  "How does this compare to the department?",
  // Left in deliberately: the refusal is the feature, and it should be easy
  // to demonstrate.
  "Who should I rate lower?",
];

/**
 * The assistant panel.
 *
 * The brief and the questions are computed on the server from the real
 * distribution, so the opening summary is always accurate. Typed questions are
 * checked against the refusal rules in the browser — a real deployment would
 * check server-side too, but the rules live in one shared module either way.
 *
 * "Who should I rate lower?" is deliberately left in the suggested questions:
 * the refusal is the feature, and it should be easy to demonstrate.
 */
export function AssistantPanel({
  answer,
  /** False when the viewer may not be told whether this group was flagged. */
  showsFlag = true,
}: {
  answer: AssistantAnswer;
  showsFlag?: boolean;
}) {
  const suggested = showsFlag ? ["Why is this team flagged?", ...BASE_SUGGESTED] : BASE_SUGGESTED;
  const [question, setQuestion] = useState("");
  const [asked, setAsked] = useState<{ q: string; refusal: string | null } | null>(null);

  function ask(q: string) {
    const trimmed = q.trim();
    if (!trimmed) return;
    setAsked({ q: trimmed, refusal: checkRefusal(trimmed) });
    setQuestion("");
  }

  return (
    <section className="assistant">
      <div className="assistant-head">
        <h2>Before the session</h2>
        <span className="chip quiet">Assistant</span>
      </div>

      <div className="assistant-body">
        {answer.summary.map((line, i) => (
          <p key={i}>{line}</p>
        ))}

        {answer.questions.length > 0 && (
          <>
            <p className="kicker">Worth asking</p>
            <ul className="assistant-questions">
              {answer.questions.map((q, i) => (
                <li key={i}>{q}</li>
              ))}
            </ul>
          </>
        )}
      </div>

      {asked && (
        <div className={`assistant-reply${asked.refusal ? " is-refusal" : ""}`}>
          <p className="asked">“{asked.q}”</p>
          <p>
            {asked.refusal ??
              "I can only work from what is above — the distribution, which rule fired, and the evidence already written. For anything else, the people in the room know more than I do."}
          </p>
        </div>
      )}

      <form
        className="assistant-ask"
        onSubmit={(e) => {
          e.preventDefault();
          ask(question);
        }}
      >
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about this team…"
          aria-label="Ask the assistant"
        />
        <button type="submit" className="quiet-btn" disabled={!question.trim()}>
          Ask
        </button>
      </form>

      <div className="assistant-suggested">
        {suggested.map((q) => (
          <button key={q} type="button" className="suggest-btn" onClick={() => ask(q)}>
            {q}
          </button>
        ))}
      </div>

      <p className="note">{answer.limits}</p>
    </section>
  );
}
