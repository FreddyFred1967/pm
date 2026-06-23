"use client";

import { FormEvent, useState } from "react";
import { SendIcon, SparkleIcon } from "@/components/icons";

type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};

type AISidebarProps = {
  messages: ChatMessage[];
  isSubmitting: boolean;
  error: string;
  onSubmit: (message: string) => Promise<void>;
};

export const AISidebar = ({
  messages,
  isSubmitting,
  error,
  onSubmit,
}: AISidebarProps) => {
  const [draft, setDraft] = useState("");

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextDraft = draft.trim();
    if (!nextDraft || isSubmitting) {
      return;
    }
    setDraft("");
    await onSubmit(nextDraft);
  };

  return (
    <aside
      className="rounded-3xl border border-[var(--stroke)] bg-white p-5 shadow-[var(--shadow)]"
      data-testid="ai-sidebar"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--secondary-purple)]/10 text-[var(--secondary-purple)]">
            <SparkleIcon width={20} height={20} />
          </span>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[var(--gray-text)]">
              AI Assistant
            </p>
            <h2 className="font-display text-lg font-semibold text-[var(--navy-dark)]">
              Update Board
            </h2>
          </div>
        </div>
        <span className="rounded-full bg-[var(--surface)] px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--gray-text)]">
          {isSubmitting ? "Working" : "Ready"}
        </span>
      </div>

      <div className="mt-4 h-[clamp(200px,38vh,380px)] overflow-y-auto rounded-2xl border border-[var(--stroke)] bg-[var(--surface)] p-3">
        {messages.length === 0 ? (
          <p className="text-sm text-[var(--gray-text)]">
            Ask for changes like: move a card to Review, create a backlog task, or rename a column.
          </p>
        ) : (
          <ul className="space-y-3">
            {messages.map((message, index) => (
              <li
                key={`${message.role}-${index}`}
                className={
                  message.role === "user"
                    ? "ml-8 rounded-2xl bg-[var(--primary-blue)] px-3 py-2 text-sm text-white"
                    : "mr-8 rounded-2xl bg-white px-3 py-2 text-sm text-[var(--navy-dark)]"
                }
              >
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.16em] opacity-75">
                  {message.role}
                </p>
                <p className="whitespace-pre-wrap">{message.content}</p>
              </li>
            ))}
          </ul>
        )}
      </div>

      {error ? (
        <p className="mt-3 text-sm text-red-600" role="alert">
          {error}
        </p>
      ) : null}

      <form className="mt-4 space-y-3" onSubmit={handleSubmit}>
        <label className="block text-sm font-medium text-[var(--navy-dark)]">
          Message
          <textarea
            className="mt-2 h-24 w-full resize-none rounded-xl border border-[var(--stroke)] px-3 py-2 text-sm outline-none focus:border-[var(--primary-blue)] disabled:bg-[var(--surface)]"
            placeholder="Tell AI what to change"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            aria-label="AI message"
            disabled={isSubmitting}
          />
        </label>
        <button
          type="submit"
          className="flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--secondary-purple)] px-4 py-2 text-sm font-semibold text-white transition hover:brightness-110 disabled:opacity-60"
          disabled={isSubmitting || !draft.trim()}
        >
          <SendIcon width={16} height={16} />
          {isSubmitting ? "Sending..." : "Send to AI"}
        </button>
      </form>
    </aside>
  );
};
