"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { getVersionNumberFromCode, isValidBookCode, normalizeBookCode, questionToSection } from "@/lib/chapters";

const LAST_RESULT_STORAGE_KEY = "hr-last-result";
const MAX_READER_NAME_LENGTH = 60;
const UNIQUE_VERSIONS = Math.pow(3, questionToSection.length);

type LastResult = {
  code?: unknown;
  readerName?: unknown;
  updatedAt?: unknown;
};

function cleanReaderName(name: unknown) {
  return String(name ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_READER_NAME_LENGTH);
}

function getSavedDateLabel(updatedAt: unknown) {
  const date = new Date(String(updatedAt ?? ""));
  if (Number.isNaN(date.getTime())) return "";

  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date);
}

function getLastResultLink(saved: LastResult): { href: string; code: string; readerName: string; versionNumber: number | null; savedDateLabel: string } | null {
  const code = normalizeBookCode(String(saved.code ?? ""));
  if (!isValidBookCode(code)) return null;

  const params = new URLSearchParams({ code });
  const readerName = cleanReaderName(saved.readerName);
  if (readerName) {
    params.set("name", readerName);
  }

  return {
    href: `/results?${params.toString()}`,
    code,
    readerName,
    versionNumber: getVersionNumberFromCode(code),
    savedDateLabel: getSavedDateLabel(saved.updatedAt),
  };
}

export default function LastResultHint() {
  const [lastResult, setLastResult] = useState<{ href: string; code: string; readerName: string; versionNumber: number | null; savedDateLabel: string } | null>(null);

  const [clearFailed, setClearFailed] = useState(false);

  useEffect(() => {
    function refreshLastResult() {
      try {
        const raw = localStorage.getItem(LAST_RESULT_STORAGE_KEY);
        setLastResult(raw ? getLastResultLink(JSON.parse(raw)) : null);
        setClearFailed(false);
      } catch {
        setLastResult(null);
      }
    }

    function onStorage(event: StorageEvent) {
      // A null key means another tab cleared all local storage.
      if (event.storageArea === localStorage &&
          (event.key === LAST_RESULT_STORAGE_KEY || event.key === null)) {
        refreshLastResult();
      }
    }

    refreshLastResult();
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  function clearLastResult() {
    try {
      localStorage.removeItem(LAST_RESULT_STORAGE_KEY);
    } catch {
      // Keep the shortcut visible so a failed removal can be retried rather
      // than claiming it is hidden while it will reappear after a refresh.
      setClearFailed(true);
      return;
    }

    setClearFailed(false);
    setLastResult(null);
  }

  if (!lastResult) return null;

  return (
    <p className="font-body text-xs text-gray-400">
      Last book found.{" "}
      <Link href={lastResult.href} className="text-accent-blue underline underline-offset-4 hover:text-blue-700">
        Reopen {lastResult.readerName ? `${lastResult.readerName}'s book` : lastResult.code}
      </Link>
      {lastResult.versionNumber && (
        <span className="ml-2 text-gray-300">
          version {lastResult.versionNumber.toLocaleString()} of {UNIQUE_VERSIONS.toLocaleString()}
        </span>
      )}
      {lastResult.savedDateLabel && (
        <span className="ml-2 text-gray-300">
          saved {lastResult.savedDateLabel}
        </span>
      )}
      <span className="mx-2 text-gray-300">/</span>
      <button
        type="button"
        onClick={clearLastResult}
        className="text-gray-400 underline underline-offset-4 hover:text-gray-600"
      >
        Hide
      </button>
      {clearFailed && (
        <span role="alert" className="mt-2 block text-red-400">
          Could not hide this saved book. Check browser storage permissions, then try Hide again.
        </span>
      )}
    </p>
  );
}
