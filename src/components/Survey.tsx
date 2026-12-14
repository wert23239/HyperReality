"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { questions } from "@/lib/questions";
import { questionToSection } from "@/lib/chapters";

const STORAGE_KEY = "hr-survey";
const MAX_READER_NAME_LENGTH = 60;

const pastelBgs = [
  "hover:bg-blue-50 hover:border-accent-blue",
  "hover:bg-red-50 hover:border-accent-red",
  "hover:bg-stone-100 hover:border-accent-warm",
];

// Only these prompts map to variable book sections. Extra prompts can stay in the
// question bank for future expansion, but the live survey should not ask
// questions that don't affect the generated book code.
const surveyQuestions = questions.slice(0, questionToSection.length);

function cleanReaderName(name: unknown) {
  return String(name ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_READER_NAME_LENGTH);
}

function loadSaved(): { current: number; answers: Record<number, string>; readerName: string; returnToResultsAfterEdit: boolean } {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const answers = Object.fromEntries(
        Object.entries(parsed.answers ?? {}).filter(([key, value]) => {
          const index = Number(key);
          return Number.isInteger(index) && index >= 0 && index < surveyQuestions.length && ["A", "B", "C"].includes(String(value));
        })
      ) as Record<number, string>;
      const readerName = cleanReaderName(parsed.readerName);
      const savedCurrent = Number(parsed.current);
      const current = Number.isInteger(savedCurrent)
        ? Math.min(Math.max(savedCurrent, 0), surveyQuestions.length - 1)
        : 0;
      return { current, answers, readerName, returnToResultsAfterEdit: parsed.returnToResultsAfterEdit === true };
    }
  } catch {}
  return { current: 0, answers: {}, readerName: "", returnToResultsAfterEdit: false };
}

function save(current: number, answers: Record<number, string>, readerName = "", returnToResultsAfterEdit = false) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ current, answers, readerName, returnToResultsAfterEdit }));
    return true;
  } catch {
    return false;
  }
}

// Storage can be blocked even when the in-memory survey is usable.
// Optional persistence must not prevent restarting or viewing results.
function clearSavedSurvey() {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {}
}

export default function Survey() {
  const router = useRouter();
  const [savedSurvey] = useState(() => loadSaved());
  const [current, setCurrent] = useState(savedSurvey.current);
  const [answers, setAnswers] = useState<Record<number, string>>(savedSurvey.answers);
  const [readerName, setReaderName] = useState(savedSurvey.readerName);
  const [returnToResultsAfterEdit, setReturnToResultsAfterEdit] = useState(savedSurvey.returnToResultsAfterEdit);
  const [animating, setAnimating] = useState(false);
  // Delayed answer transitions must use the latest personalization, not the
  // name captured before the reader clicked Clear name.
  const readerNameRef = useRef(readerName);
  readerNameRef.current = readerName;
  // Track each entry's distance from the resume boundary, not whether we ever advanced.
  const surveyHistoryDepthRef = useRef(0);
  const [reducedMotion, setReducedMotion] = useState(false);
  const questionHeadingRef = useRef<HTMLHeadingElement>(null);
  const hasMountedRef = useRef(false);
  const transitionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelTransition = useCallback(() => {
    if (transitionTimerRef.current !== null) {
      clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
  }, []);

  // A delayed answer must not navigate after browser Back or leaving the page.
  useEffect(() => cancelTransition, [cancelTransition]);

  const [saveFailed, setSaveFailed] = useState(false);

  // Warn before a refresh/tab close discards the only copy of an unsaved draft.
  // Only subscribe while persistence is failing, keeping normal exits seamless.
  useEffect(() => {
    if (!saveFailed) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeLeaving);
    return () => window.removeEventListener("beforeunload", warnBeforeLeaving);
  }, [saveFailed]);

  const q = surveyQuestions[current];
  const total = surveyQuestions.length;
  const allAnswersComplete = surveyQuestions.every((_, index) => ["A", "B", "C"].includes(answers[index]));
  const progress = ((current) / total) * 100;

  // Identify the active prompt in browser tabs and screen-reader page titles.
  useEffect(() => {
    const previousTitle = document.title;
    document.title = `Question ${current + 1} of ${total} | Hyper Reality`;
    return () => { document.title = previousTitle; };
  }, [current, total]);

  // Sync to sessionStorage on change
  useEffect(() => {
    setSaveFailed(!save(current, answers, readerName, returnToResultsAfterEdit));
  }, [current, answers, readerName, returnToResultsAfterEdit]);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updatePreference = () => setReducedMotion(mediaQuery.matches);

    updatePreference();
    mediaQuery.addEventListener("change", updatePreference);
    return () => mediaQuery.removeEventListener("change", updatePreference);
  }, []);

  // Move keyboard/screen-reader focus to the new prompt after answer/back navigation.
  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }

    questionHeadingRef.current?.focus({ preventScroll: true });
  }, [current]);

  // Push browser history entries per question so back/forward buttons work
  useEffect(() => {
    const initial = window.history.state?.surveyQ;
    const savedDepth = window.history.state?.surveyDepth;
    surveyHistoryDepthRef.current = Number.isInteger(savedDepth) && savedDepth >= 0 ? savedDepth : 0;
    if (initial === undefined) {
      window.history.replaceState({ surveyQ: current, surveyDepth: 0 }, "");
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const navigateTo = useCallback((q: number) => {
    cancelTransition();
    if (reducedMotion) {
      setCurrent(q);
      setAnimating(false);
      return;
    }

    setAnimating(true);
    transitionTimerRef.current = setTimeout(() => {
      transitionTimerRef.current = null;
      setCurrent(q);
      setAnimating(false);
    }, 300);
  }, [reducedMotion, cancelTransition]);

  // Listen for browser back/forward
  useEffect(() => {
    function onPop(e: PopStateEvent) {
      cancelTransition();
      setAnimating(false);
      const depth = e.state?.surveyDepth;
      surveyHistoryDepthRef.current = Number.isInteger(depth) && depth >= 0 ? depth : 0;
      const q = e.state?.surveyQ;
      if (typeof q === "number" && q >= 0 && q < total) {
        navigateTo(q);
      }
    }
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [total, navigateTo, cancelTransition]);

  function goBack() {
    if (current === 0 || animating) return;

    if (surveyHistoryDepthRef.current > 0) {
      window.history.back();
      return;
    }

    // A resumed survey can land on question 2+ without per-question history
    // entries, so the visible Back control should still move to the previous
    // question instead of sending the reader away from the survey.
    const previousQ = current - 1;
    window.history.replaceState({ surveyQ: previousQ, surveyDepth: 0 }, "");
    navigateTo(previousQ);
  }

  function restartSurvey() {
    if (animating) return;

    const hasAnyAnswer = Object.keys(answers).length > 0;
    if (hasAnyAnswer && !window.confirm("Clear your current answers and restart the survey?")) {
      return;
    }

    clearSavedSurvey();
    window.history.replaceState({ surveyQ: 0, surveyDepth: 0 }, "");
    surveyHistoryDepthRef.current = 0;
    setAnswers({});
    setReaderName("");
    setReturnToResultsAfterEdit(false);
    setCurrent(0);
    // On question one, current does not change, so the navigation focus effect
    // will not run. Start over disappears when answers clear; avoid leaving
    // keyboard focus on the document body after its button is removed.
    if (current === 0) questionHeadingRef.current?.focus({ preventScroll: true });
  }

  function saveAndExit() {
    if (animating) return;
    // Save synchronously before leaving: a failed write must not discard the
    // in-memory draft by navigating away from the only usable copy.
    if (!save(current, answers, readerName, returnToResultsAfterEdit)) {
      setSaveFailed(true);
      return;
    }
    setSaveFailed(false);
    router.push("/");
  }

  function goToResults(nextAnswers = answers) {
    // Clear saved state and go to results
    clearSavedSurvey();
    const params = new URLSearchParams();
    surveyQuestions.forEach((_, index) => params.set(String(index), nextAnswers[index]));
    if (readerNameRef.current) {
      params.set("name", readerNameRef.current);
    }
    router.push(`/results?${params.toString()}`);
  }

  function select(value: string) {
    if (animating) return;
    setAnimating(true);
    const next = { ...answers, [current]: value };
    setAnswers(next);

    const advance = () => {
      transitionTimerRef.current = null;
      if (returnToResultsAfterEdit && allAnswersComplete) {
        goToResults(next);
        return;
      }

      if (current < total - 1) {
        const nextQ = current + 1;
        surveyHistoryDepthRef.current += 1;
        window.history.pushState({ surveyQ: nextQ, surveyDepth: surveyHistoryDepthRef.current }, "");
        setCurrent(nextQ);
        setAnimating(false);
        return;
      }

      const firstUnanswered = surveyQuestions.findIndex((_, index) => !["A", "B", "C"].includes(next[index]));
      if (firstUnanswered !== -1) {
        surveyHistoryDepthRef.current += 1;
        window.history.pushState({ surveyQ: firstUnanswered, surveyDepth: surveyHistoryDepthRef.current }, "");
        setCurrent(firstUnanswered);
        setAnimating(false);
        return;
      }

      goToResults(next);
    };

    if (reducedMotion) {
      advance();
    } else {
      transitionTimerRef.current = setTimeout(advance, 400);
    }
  }

  return (
    <main className="min-h-screen flex flex-col items-center justify-center px-6 py-16">
      {/* Progress */}
      <div className="w-full max-w-md mb-12">
        <div
          className="h-1 bg-gray-100 rounded-full overflow-hidden"
          role="progressbar"
          aria-label="Survey progress"
          aria-valuemin={1}
          aria-valuemax={total}
          aria-valuenow={current + 1}
          aria-valuetext={`Question ${current + 1} of ${total}`}
        >
          <div
            className="h-full bg-accent-blue transition-all duration-500 rounded-full"
            style={{ width: `${progress}%` }}
          />
        </div>
        <p className="text-xs text-gray-400 mt-2 text-right font-body" aria-live="polite">
          Question {current + 1} of {total}
        </p>
        {saveFailed && (
          <div role="alert" className="mt-3 text-center font-body text-xs text-red-500">
            Your progress could not be saved. You can keep answering, but refreshing or leaving may lose your changes.{" "}
            <button
              type="button"
              onClick={() => {
                const saved = save(current, answers, readerName, returnToResultsAfterEdit);
                setSaveFailed(!saved);
                // Successful retries remove this focused button. Return to the
                // active prompt instead of stranding focus on the page body.
                if (saved) questionHeadingRef.current?.focus({ preventScroll: true });
              }}
              className="underline underline-offset-4"
            >
              Retry saving
            </button>
          </div>
        )}
        {readerName && (
          <p className="mt-3 text-center font-body text-xs text-gray-400">
            Prepared for <span className="text-gray-600">{readerName}</span>
            <button
              type="button"
              onClick={() => {
                setReaderName("");
                // This button disappears after clearing; keep keyboard and
                // screen-reader users oriented at the current question.
                questionHeadingRef.current?.focus({ preventScroll: true });
              }}
              className="ml-2 text-accent-blue underline underline-offset-4 hover:text-blue-700"
            >
              Clear name
            </button>
          </p>
        )}
      </div>

      <button
        type="button"
        onClick={saveAndExit}
        disabled={animating}
        className="mb-6 font-body text-sm text-gray-400 underline underline-offset-4 hover:text-gray-600 disabled:opacity-60 disabled:cursor-wait"
      >
        Save &amp; exit
      </button>

      {/* Question */}
      <div
        className={`max-w-md w-full transition-all ${reducedMotion ? "duration-0" : "duration-300"} ${
          animating ? "opacity-0 translate-y-4" : "opacity-100 translate-y-0"
        }`}
        aria-busy={animating}
      >
        <h2
          ref={questionHeadingRef}
          tabIndex={-1}
          className="font-hand text-3xl md:text-4xl text-gray-900 mb-8 text-center leading-relaxed outline-none"
        >
          {q.text}
        </h2>

        <div className="space-y-4">
          {q.options.map((opt, i) => {
            const selected = answers[current] === opt.value;

            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => select(opt.value)}
                disabled={animating}
                aria-pressed={selected}
                className={`w-full text-left p-5 rounded-xl border-2 transition-all disabled:cursor-wait disabled:pointer-events-none ${reducedMotion ? "duration-0" : "duration-200"} ${
                  selected
                    ? "border-accent-blue bg-blue-50 shadow-sm"
                    : `border-gray-200 ${pastelBgs[i]}`
                } group`}
              >
                <span className={`font-hand text-lg mr-3 ${selected ? "text-accent-blue" : "text-gray-400 group-hover:text-gray-600"}`}>
                  {opt.label})
                </span>
                <span className={`font-body ${selected ? "text-gray-900" : "text-gray-700 group-hover:text-gray-900"}`}>
                  {opt.text}
                </span>
              </button>
            );
          })}
        </div>

        <div className="mt-6 flex items-center justify-center gap-4 font-body text-sm">
          {current > 0 && (
            <button
              type="button"
              onClick={goBack}
              className={`flex items-center gap-2 text-gray-400 hover:text-gray-600 transition-colors ${reducedMotion ? "duration-0" : "duration-200"}`}
            >
              <span>←</span> Back
            </button>
          )}
          {allAnswersComplete && (
            <button
              type="button"
              onClick={() => goToResults()}
              disabled={animating}
              className={`text-accent-blue underline underline-offset-4 hover:text-blue-700 transition-colors disabled:cursor-wait disabled:opacity-60 ${reducedMotion ? "duration-0" : "duration-200"}`}
            >
              See results
            </button>
          )}
          {Object.keys(answers).length > 0 && (
            <button
              type="button"
              onClick={restartSurvey}
              className={`text-gray-400 underline underline-offset-4 hover:text-gray-600 transition-colors ${reducedMotion ? "duration-0" : "duration-200"}`}
            >
              Start over
            </button>
          )}
        </div>
      </div>
    </main>
  );
}
