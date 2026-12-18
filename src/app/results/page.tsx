"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { buildBookCode, getAnswersFromBookCode, getChaptersFromCode, getVersionNumberFromCode, isValidBookCode, normalizeBookCode, questionToSection } from "@/lib/chapters";
import { questions } from "@/lib/questions";
import { rememberLastResult } from "@/lib/last-result";
import { copyTextToClipboard } from "@/lib/clipboard";
import Link from "next/link";
import CodeEntry from "@/components/CodeEntry";

const SURVEY_STORAGE_KEY = "hr-survey";
const LAST_RESULT_STORAGE_KEY = "hr-last-result";
const MAX_READER_NAME_LENGTH = 60;
const STATUS_RESET_DELAY = 2000;
const UNIQUE_VERSIONS = Math.pow(3, questionToSection.length);

function getHashSearchParams() {
  if (typeof window === "undefined") return null;

  // Only the first question mark separates the route from its query. Later
  // question marks are valid query values, including reader-name punctuation.
  const hashQuery = window.location.hash.split("?").slice(1).join("?");
  return hashQuery ? new URLSearchParams(hashQuery) : null;
}


function ResultsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [hashParams, setHashParams] = useState<URLSearchParams | null>(() => getHashSearchParams());
  const [revealed, setRevealed] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
  const [copyLinkStatus, setCopyLinkStatus] = useState<"idle" | "copied" | "failed">("idle");
  const [copyCodeStatus, setCopyCodeStatus] = useState<"idle" | "copied" | "failed">("idle");
  const [shareStatus, setShareStatus] = useState<"idle" | "shared" | "copied" | "failed">("idle");
  const [sharing, setSharing] = useState(false);
  const [copying, setCopying] = useState<"chapters" | "link" | "code" | null>(null);
  const shareOrCopyPendingRef = useRef(false);
  const [readerName, setReaderName] = useState("");
  const [nameInput, setNameInput] = useState("");
  const readerNameInputRef = useRef<HTMLInputElement>(null);
  const chapterListRef = useRef<HTMLElement>(null);
  const [nameStatus, setNameStatus] = useState<"idle" | "saved" | "removed">("idle");
  const nameFeedbackTokenRef = useRef({});
  const [reviseFailed, setReviseFailed] = useState(false);
  const [siteOrigin, setSiteOrigin] = useState("");
  const [downloadFailed, setDownloadFailed] = useState(false);
  const cleanNameInput = cleanReaderName(nameInput);
  const nameCharactersRemaining = MAX_READER_NAME_LENGTH - cleanNameInput.length;
  const effectiveSearchParams = new URLSearchParams(searchParams.toString());
  // Next can remove the hash through history.replaceState without firing
  // hashchange. Do not merge cached fragment values back into the clean URL
  // after canonicalization (for example, restoring a cleared reader name).
  const activeHashParams = typeof window !== "undefined" && window.location.hash ? hashParams : null;
  activeHashParams?.forEach((value, key) => {
    if (!effectiveSearchParams.has(key)) {
      effectiveSearchParams.set(key, value);
    }
  });

  // Support direct code param (from "Have a code?" flow) or answer params
  const directCode = effectiveSearchParams.get("code");
  let code: string;
  if (directCode) {
    code = normalizeBookCode(directCode);
  } else {
    const answers: Record<number, string> = {};
    effectiveSearchParams.forEach((v, k) => {
      const idx = Number(k);
      const value = v.trim().toUpperCase();
      if (Number.isInteger(idx) && idx >= 0 && idx < questionToSection.length && ["A", "B", "C"].includes(value)) {
        answers[idx] = value;
      }
    });

    const hasAllSurveyAnswers = questionToSection.every((_, i) => Boolean(answers[i]));

    code = hasAllSurveyAnswers ? buildBookCode(answers) : "";
  }
  const isValid = isValidBookCode(code);
  const chapters = isValid ? getChaptersFromCode(code) : [];
  const versionNumber = isValid ? getVersionNumberFromCode(code) : null;
  const readerNameParam = effectiveSearchParams.get("name") ?? "";
  // Clipboard/share promises may settle after navigation. Their feedback (and
  // fallback copies) belong only to the result where the action started.
  const feedbackKey = JSON.stringify([code, cleanReaderName(readerNameParam)]);
  const feedbackRef = useRef({ key: feedbackKey, token: {} });
  if (feedbackRef.current.key !== feedbackKey) {
    feedbackRef.current = { key: feedbackKey, token: {} };
  }
  const feedbackToken = feedbackRef.current.token;

  function showFeedback<T extends string>(setStatus: (status: T | "idle") => void, status: T) {
    if (feedbackRef.current.token !== feedbackToken) return;
    setStatus(status);
    window.setTimeout(() => {
      if (feedbackRef.current.token === feedbackToken) setStatus("idle");
    }, STATUS_RESET_DELAY);
  }

  useEffect(() => {
    setCopyStatus("idle");
    setCopyLinkStatus("idle");
    setCopyCodeStatus("idle");
    setShareStatus("idle");
    setDownloadFailed(false);
  }, [feedbackKey]);

  const answerRecap = isValid
    ? Object.entries(getAnswersFromBookCode(code) ?? {}).map(([questionIndex, value]) => {
        const question = questions[Number(questionIndex)];
        const option = question?.options.find((candidate) => candidate.value === value);
        return question && option
          ? { index: Number(questionIndex), question: question.text, label: option.label, answer: option.text }
          : null;
      }).filter((item): item is { index: number; question: string; label: string; answer: string } => Boolean(item))
    : [];

  function cleanReaderName(name: string) {
    return name.replace(/\s+/g, " ").trim().slice(0, MAX_READER_NAME_LENGTH);
  }

  useEffect(() => {
    setSiteOrigin(window.location.origin);
  }, []);

  // Keep browser tabs, bookmarks, and screen-reader page announcements specific
  // to the current result, including when another book opens without a reload.
  useEffect(() => {
    const previousTitle = document.title;
    const name = cleanReaderName(readerNameParam);
    document.title = isValid && versionNumber
      ? `${name ? `${name}'s book · ` : ""}Version ${versionNumber.toLocaleString()} | Hyper Reality`
      : "Code not found | Hyper Reality";

    return () => { document.title = previousTitle; };
  }, [isValid, versionNumber, readerNameParam]);

  function getDownloadFileName() {
    // Keep international names recognizable without allowing path separators
    // or filename punctuation. Count code points so truncation cannot split a
    // supplementary-plane letter into an invalid surrogate.
    const nameSlug = Array.from(readerName
      .normalize("NFC")
      .toLowerCase()
      .replace(new RegExp("[^\\p{L}\\p{N}\\p{M}]+", "gu"), "-")
      .replace(/^-|-$/g, ""))
      .slice(0, 40).join("")
      .replace(/-$/g, "");

    return `hyper-reality-${nameSlug ? `${nameSlug}-` : ""}${code.toLowerCase()}.txt`;
  }

  useEffect(() => {
    const readHashParams = () => {
      setHashParams(getHashSearchParams());
    };

    readHashParams();
    window.addEventListener("hashchange", readHashParams);
    return () => window.removeEventListener("hashchange", readHashParams);
  }, []);

  useEffect(() => {
    if (!isValid) return;

    const canonicalParams = new URLSearchParams({ code });
    const normalizedReaderName = cleanReaderName(readerNameParam);
    if (normalizedReaderName) {
      canonicalParams.set("name", normalizedReaderName);
    }
    const canonicalQuery = canonicalParams.toString();
    if (searchParams.toString() !== canonicalQuery) {
      router.replace(`/results?${canonicalQuery}`, { scroll: false });
    }
  }, [code, isValid, readerNameParam, router, searchParams]);

  useEffect(() => {
    // Drafts belong to this book, even when the next URL has the same name.
    const normalizedReaderName = cleanReaderName(readerNameParam);
    setReaderName(normalizedReaderName);
    setNameInput(normalizedReaderName);
  }, [code, readerNameParam]);

  useEffect(() => {
    nameFeedbackTokenRef.current = {};
    setNameStatus("idle");
    return () => { nameFeedbackTokenRef.current = {}; };
  }, [code]);

  useEffect(() => {
    if (!isValid) return;

    // Survey cleanup and remembering a book are independent, optional operations.
    try {
      sessionStorage.removeItem(SURVEY_STORAGE_KEY);
    } catch {}
    rememberLastResult(code, cleanReaderName(readerNameParam));
  }, [code, isValid, readerNameParam]);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    const updatePreference = () => setReducedMotion(mediaQuery.matches);

    updatePreference();
    mediaQuery.addEventListener("change", updatePreference);
    return () => mediaQuery.removeEventListener("change", updatePreference);
  }, []);

  useEffect(() => {
    setRevealed(reducedMotion ? chapters.length : 0);
  }, [code, chapters.length, reducedMotion]);

  useEffect(() => {
    if (reducedMotion) {
      setRevealed(chapters.length);
      return;
    }

    if (revealed < chapters.length) {
      const timer = setTimeout(() => setRevealed((r) => r + 1), 300);
      return () => clearTimeout(timer);
    }
  }, [revealed, chapters.length, reducedMotion]);

  function getChapterListText() {
    return [
      `Hyper Reality book code: ${code}`,
      ...(versionNumber ? [`Version: ${versionNumber.toLocaleString()} of ${UNIQUE_VERSIONS.toLocaleString()}`] : []),
      `Results link: ${getResultsLink()}`,
      ...(readerName ? [`Reader name: ${readerName}`] : []),
      "",
      ...(answerRecap.length > 0
        ? [
            "Answer recap:",
            ...answerRecap.map((item, index) => `${index + 1}. ${item.question} ${item.label}) ${item.answer}`),
            "",
          ]
        : []),
      ...chapters.map((ch) => `${ch.key}. ${ch.title}`),
    ].join("\n");
  }

  function getResultsLink() {
    const params = new URLSearchParams({ code });
    if (readerName) {
      params.set("name", readerName);
    }

    return `${window.location.origin}/results?${params.toString()}`;
  }

  function showNameFeedback(status: "saved" | "removed") {
    // Give each confirmation its full display time. An older save/removal
    // timer must not clear feedback for a newer action or a different book.
    const token = {};
    nameFeedbackTokenRef.current = token;
    setNameStatus(status);
    window.setTimeout(() => {
      if (nameFeedbackTokenRef.current === token) setNameStatus("idle");
    }, STATUS_RESET_DELAY);
  }

  function saveReaderName() {
    const normalizedReaderName = cleanReaderName(nameInput);
    setReaderName(normalizedReaderName);
    setNameInput(normalizedReaderName);
    showNameFeedback(normalizedReaderName ? "saved" : "removed");

    const params = new URLSearchParams({ code });
    if (normalizedReaderName) {
      params.set("name", normalizedReaderName);
    }
    router.replace(`/results?${params.toString()}`, { scroll: false });
  }

  function clearReaderName() {
    // Clear disappears after reset; keep keyboard focus in the name editor.
    readerNameInputRef.current?.focus({ preventScroll: true });
    setNameInput("");
    setReaderName("");
    showNameFeedback("removed");
    router.replace(`/results?${new URLSearchParams({ code }).toString()}`, { scroll: false });
  }

  async function copyResult(
    action: "chapters" | "link" | "code",
    text: string,
    setStatus: (status: "idle" | "copied" | "failed") => void,
  ) {
    // Guard synchronously: rapid clicks can arrive before disabled controls render.
    // Copy buttons and the share fallback use the same clipboard and must not race.
    if (shareOrCopyPendingRef.current) return;
    shareOrCopyPendingRef.current = true;
    setCopying(action);
    try {
      await copyTextToClipboard(text);
      showFeedback(setStatus, "copied");
    } catch {
      showFeedback(setStatus, "failed");
    } finally {
      shareOrCopyPendingRef.current = false;
      setCopying(null);
    }
  }

  function copyChapterList() {
    return copyResult("chapters", getChapterListText(), setCopyStatus);
  }

  function copyResultsLink() {
    return copyResult("link", getResultsLink(), setCopyLinkStatus);
  }

  function copyBookCode() {
    return copyResult("code", code, setCopyCodeStatus);
  }

  async function shareResults() {
    if (shareOrCopyPendingRef.current) return;
    shareOrCopyPendingRef.current = true;
    setSharing(true);
    try {
      const url = getResultsLink();
      const title = readerName ? `${readerName}'s Hyper Reality book` : "My Hyper Reality book";

      if (navigator.share) {
        try {
          await navigator.share({
            title,
            text: `Hyper Reality book code: ${code}`,
            url,
          });
          showFeedback(setShareStatus, "shared");
          return;
        } catch (error) {
          if (error instanceof DOMException && error.name === "AbortError") {
            return;
          }
        }
      }

      if (feedbackRef.current.token !== feedbackToken) return;
      try {
        await copyTextToClipboard(url);
        showFeedback(setShareStatus, "copied");
      } catch {
        showFeedback(setShareStatus, "failed");
      }
    } finally {
      shareOrCopyPendingRef.current = false;
      setSharing(false);
    }
  }

  function downloadChapterList() {
    setDownloadFailed(false);
    try {
      const blob = new Blob([getChapterListText()], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = getDownloadFileName();
        document.body.appendChild(link);
        try {
          link.click();
        } finally {
          document.body.removeChild(link);
        }
      } finally {
        // Downloads may consume the blob asynchronously. Keep the URL alive
        // briefly, and clean it up even if creating or clicking the link fails.
        window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
      }
    } catch {
      // Some browser contexts block blob URLs or downloads. Keep the book
      // usable and offer the existing export alternatives instead of throwing.
      setDownloadFailed(true);
    }
  }

  function reviseAnswers(startAt?: number) {
    const answers = getAnswersFromBookCode(code);
    if (!answers) return;

    const isFocusedEdit = typeof startAt === "number";
    const current = Math.min(Math.max(startAt ?? 0, 0), answerRecap.length - 1);
    try {
      sessionStorage.setItem(SURVEY_STORAGE_KEY, JSON.stringify({ current, answers, readerName, returnToResultsAfterEdit: isFocusedEdit }));
    } catch {
      // Do not open a blank survey when the decoded answers cannot be saved.
      setReviseFailed(true);
      return;
    }
    setReviseFailed(false);
    router.push("/survey");
  }

  function startOver() {
    try {
      sessionStorage.removeItem(SURVEY_STORAGE_KEY);
    } catch {}

    // Storage areas can fail independently; still hide the remembered book
    // (and its reader name) when clearing survey progress is blocked.
    try {
      localStorage.removeItem(LAST_RESULT_STORAGE_KEY);
    } catch {}

    router.push("/");
  }

  if (!isValid) {
    return (
      <main className="min-h-screen flex flex-col items-center justify-center px-6 py-16">
        <div className="max-w-md w-full text-center space-y-6">
          <h1 className="font-hand text-5xl text-gray-900">Code not found</h1>
          <p className="font-body text-gray-500 leading-relaxed">
            That link doesn't match a real Hyper Reality book code. Paste the code again below, or take the survey to generate a fresh one.
          </p>
          <CodeEntry defaultOpen initialCode={directCode ?? ""} initialReaderName={readerNameParam} />
          <Link
            href="/survey"
            className="inline-block border-2 border-accent-blue text-accent-blue px-8 py-3 rounded-full font-hand text-2xl hover:bg-accent-blue hover:text-white transition-all duration-300 hover:scale-105"
          >
            Take the survey
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen flex flex-col items-center px-6 py-16">
      <div className="max-w-lg w-full space-y-10">
        {/* Header */}
        <div className="text-center space-y-3">
          <h1 className="font-hand text-5xl text-gray-900">Your Book</h1>
          {readerName && (
            <p className="font-hand text-2xl text-gray-500">
              Prepared for {readerName}
            </p>
          )}
          <p className="font-body text-sm text-gray-400 tracking-wider uppercase">
            110 pages, unique to you
          </p>
          {versionNumber && (
            <p className="font-body text-xs text-gray-400">
              Version {versionNumber.toLocaleString()} of {UNIQUE_VERSIONS.toLocaleString()}
            </p>
          )}
        </div>

        {/* Code */}
        <div className="text-center space-y-3">
          <p className="font-hand text-2xl text-accent-blue tracking-wide">{code}</p>
          {siteOrigin && (
            <p className="hidden print:block break-words font-body text-xs text-gray-600">
              Reopen this book:{" "}
              <a href={getResultsLink()}>{getResultsLink()}</a>
            </p>
          )}
          <div className="no-print flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="font-body text-sm text-gray-400 underline underline-offset-4 hover:text-gray-600 transition-colors"
            >
              Print / save this chapter list
            </button>
            <button
              type="button"
              onClick={copyChapterList}
              disabled={copying !== null || sharing}
              aria-busy={copying === "chapters"}
              className="font-body text-sm text-gray-400 underline underline-offset-4 hover:text-gray-600 transition-colors disabled:cursor-wait disabled:opacity-60"
              aria-live="polite"
            >
              {copying === "chapters" ? "Copying…" : copyStatus === "copied" ? "Copied chapter list" : "Copy chapter list"}
            </button>
            <button
              type="button"
              onClick={copyResultsLink}
              disabled={copying !== null || sharing}
              aria-busy={copying === "link"}
              className="font-body text-sm text-gray-400 underline underline-offset-4 hover:text-gray-600 transition-colors disabled:cursor-wait disabled:opacity-60"
              aria-live="polite"
            >
              {copying === "link" ? "Copying…" : copyLinkStatus === "copied" ? "Copied results link" : "Copy results link"}
            </button>
            <button
              type="button"
              onClick={shareResults}
              disabled={sharing || copying !== null}
              aria-busy={sharing}
              className="font-body text-sm text-gray-400 underline underline-offset-4 hover:text-gray-600 transition-colors"
              aria-live="polite"
            >
              {sharing
                ? "Sharing…"
                : shareStatus === "shared"
                  ? "Shared results"
                  : shareStatus === "copied"
                    ? "Copied share link"
                    : "Share results"}
            </button>
            <button
              type="button"
              onClick={copyBookCode}
              disabled={copying !== null || sharing}
              aria-busy={copying === "code"}
              className="font-body text-sm text-gray-400 underline underline-offset-4 hover:text-gray-600 transition-colors disabled:cursor-wait disabled:opacity-60"
              aria-live="polite"
            >
              {copying === "code" ? "Copying…" : copyCodeStatus === "copied" ? "Copied book code" : "Copy book code"}
            </button>
            <button
              type="button"
              onClick={downloadChapterList}
              className="font-body text-sm text-gray-400 underline underline-offset-4 hover:text-gray-600 transition-colors"
            >
              Download .txt
            </button>
            <button
              type="button"
              onClick={() => reviseAnswers()}
              className="font-body text-sm text-gray-400 underline underline-offset-4 hover:text-gray-600 transition-colors"
            >
              Revise answers
            </button>
          </div>
          {copyStatus === "failed" && (
            <p className="no-print font-body text-xs text-red-400" role="alert">
              Copy failed — try Print / save instead.
            </p>
          )}
          {copyLinkStatus === "failed" && (
            <p className="no-print font-body text-xs text-red-400" role="alert">
              Link copy failed — copy the address from your browser instead.
            </p>
          )}
          {shareStatus === "failed" && (
            <p className="no-print font-body text-xs text-red-400" role="alert">
              Share failed — copy the results link instead.
            </p>
          )}
          {copyCodeStatus === "failed" && (
            <p className="no-print font-body text-xs text-red-400" role="alert">
              Book code copy failed — select the code above and copy it manually.
            </p>
          )}
          {downloadFailed && (
            <p className="no-print font-body text-xs text-red-400" role="alert">
              Download could not start — try again, or use Copy chapter list or Print / save instead.
            </p>
          )}
          {reviseFailed && (
            <p className="no-print font-body text-xs text-red-400" role="alert">
              Could not open your answers because browser storage is unavailable or full.
              Enable site storage or free up space, then try again. Your book is unchanged.
            </p>
          )}
        </div>

        <form
          className="no-print mx-auto max-w-sm space-y-3 rounded-xl border-2 border-gray-100 bg-gray-50/50 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            saveReaderName();
          }}
        >
          <label htmlFor="reader-name" className="block text-center font-hand text-2xl text-gray-900">
            Personalize the cover name
          </label>
          <div className="flex gap-2">
            <input
              ref={readerNameInputRef}
              id="reader-name"
              value={nameInput}
              onChange={(event) => setNameInput(event.target.value)}
              onKeyDown={(event) => {
                // Confirming Japanese/Chinese/Korean input must not implicitly
                // save an unfinished name. Safari may report composition as
                // finished on this keydown, but still marks it with code 229.
                if (event.key === "Enter" && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)) {
                  event.preventDefault();
                }
              }}
              maxLength={MAX_READER_NAME_LENGTH}
              placeholder="Reader name"
              aria-describedby="reader-name-help reader-name-count"
              className="min-w-0 flex-1 rounded-lg border-2 border-gray-200 px-3 py-2 font-body text-sm text-gray-700 outline-none focus:border-accent-blue"
            />
            <button
              type="submit"
              className="rounded-lg bg-accent-blue px-4 py-2 font-hand text-lg text-white transition-opacity hover:opacity-90"
            >
              Save
            </button>
            {(readerName || nameInput) && (
              <button
                type="button"
                onClick={clearReaderName}
                className="rounded-lg border-2 border-gray-200 px-3 py-2 font-hand text-lg text-gray-500 transition-colors hover:border-gray-300 hover:text-gray-700"
              >
                Clear
              </button>
            )}
          </div>
          <p id="reader-name-help" className="text-center font-body text-xs text-gray-400" aria-live="polite">
            {cleanReaderName(nameInput) !== readerName
              ? "Unsaved name — select Save to include it in shared links, downloads, and printouts."
              : nameStatus === "saved"
              ? "Name saved to this results link and download."
              : nameStatus === "removed"
                ? "Name removed from this results link and download."
                : "Optional, but useful for personalized print fulfillment."}
          </p>
          <p id="reader-name-count" className="text-center font-body text-[11px] text-gray-300">
            {nameCharactersRemaining} characters remaining
          </p>
        </form>

        {answerRecap.length > 0 && (
          <details className="no-print rounded-xl border-2 border-gray-100 bg-gray-50/50 p-4">
            <summary className="cursor-pointer text-center font-hand text-2xl text-gray-900">
              Review your answers
            </summary>
            <ol className="mt-4 space-y-3">
              {answerRecap.map((item, index) => (
                <li key={item.question} className="font-body text-sm text-gray-600">
                  <p className="text-gray-400">
                    {index + 1}. {item.question}
                  </p>
                  <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                    <p className="text-gray-700">
                      <span className="font-hand text-accent-blue">{item.label})</span> {item.answer}
                    </p>
                    <button
                      type="button"
                      onClick={() => reviseAnswers(item.index)}
                      className="font-body text-xs text-gray-400 underline underline-offset-4 transition-colors hover:text-gray-600"
                    >
                      Edit this answer
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          </details>
        )}

        {/* Chapters */}
        <section
          ref={chapterListRef}
          tabIndex={-1}
          aria-label="Book chapters"
          className="space-y-3"
          aria-live="polite"
        >
          {chapters.map((ch, i) => (
            <div
              key={ch.key}
              className={`chapter-row flex items-baseline gap-4 transition-all duration-500 ${
                i < revealed ? "opacity-100 translate-x-0" : "opacity-0 -translate-x-4"
              }`}
            >
              <span className="font-hand text-2xl text-gray-300 w-8 text-right shrink-0">
                {ch.key.replace(/[ABC]/, "")}
              </span>
              <span className="font-body text-gray-700">{ch.title}</span>
              {ch.key.match(/[ABC]/) && (
                <span className="font-hand text-sm text-accent-warm">
                  {ch.key.slice(-1)}
                </span>
              )}
            </div>
          ))}
        </section>

        {/* Closed disclosure content is not reliably printed by browsers. Keep
            a separate, non-interactive recap for printed/PDF fulfillment. */}
        {answerRecap.length > 0 && (
          <section aria-label="Printed answer recap" className="hidden print:block space-y-3">
            <h2 className="font-hand text-2xl text-gray-900">Your answers</h2>
            <ol className="space-y-3">
              {answerRecap.map((item, index) => (
                <li key={item.question} className="break-inside-avoid font-body text-sm text-gray-700">
                  <p>{index + 1}. {item.question}</p>
                  <p className="mt-1">{item.label}) {item.answer}</p>
                </li>
              ))}
            </ol>
          </section>
        )}

        {!reducedMotion && revealed < chapters.length && (
          <div className="no-print text-center">
            <button
              type="button"
              onClick={() => {
                setRevealed(chapters.length);
                // The skip button disappears; keep focus at the revealed content.
                chapterListRef.current?.focus({ preventScroll: true });
              }}
              className="font-body text-sm text-gray-400 underline underline-offset-4 hover:text-gray-600 transition-colors"
            >
              Show all chapters now
            </button>
          </div>
        )}

        {/* Divider */}
        <div className="no-print border-t border-gray-100 pt-8 space-y-6">
          <h2 className="font-hand text-3xl text-center text-gray-900">Get Your Copy</h2>

          <div className="grid grid-cols-2 gap-4">
            <div
              role="status"
              aria-label="PDF ordering is coming soon"
              className="text-center p-6 rounded-xl border-2 border-gray-200 bg-gray-50/60"
            >
              <p className="font-hand text-2xl text-gray-900">PDF</p>
              <p className="font-body text-sm text-gray-500 mt-1">$20 via Venmo</p>
              <p className="font-body text-xs text-gray-400 mt-3">Ordering opens soon</p>
            </div>
            <div
              role="status"
              aria-label="Print ordering is coming soon"
              className="text-center p-6 rounded-xl border-2 border-gray-200 bg-gray-50/60"
            >
              <p className="font-hand text-2xl text-gray-900">Print</p>
              <p className="font-body text-sm text-gray-500 mt-1">$5 on Amazon</p>
              <p className="font-body text-xs text-gray-400 mt-3">Ordering opens soon</p>
            </div>
          </div>
        </div>

        {/* Back */}
        <div className="no-print text-center pt-4">
          <button
            type="button"
            onClick={startOver}
            className="font-hand text-lg text-gray-400 hover:text-gray-600 transition-colors"
          >
            ← Start over
          </button>
        </div>
      </div>
    </main>
  );
}

export default function Results() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center font-hand text-2xl text-gray-300">Loading...</div>}>
      <ResultsContent />
    </Suspense>
  );
}
