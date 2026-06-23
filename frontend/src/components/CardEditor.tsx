"use client";

import { FormEvent, useState } from "react";
import type { Card, CardUpdate, Priority } from "@/lib/kanban";
import { CloseIcon } from "@/components/icons";

type CardEditorProps = {
  card: Card;
  onSave: (cardId: string, update: CardUpdate) => Promise<void>;
  onClose: () => void;
};

const PRIORITIES: Priority[] = ["low", "medium", "high"];

export const CardEditor = ({ card, onSave, onClose }: CardEditorProps) => {
  const [title, setTitle] = useState(card.title);
  const [details, setDetails] = useState(card.details);
  const [priority, setPriority] = useState<Priority>(card.priority);
  const [dueDate, setDueDate] = useState(card.dueDate);
  const [assignee, setAssignee] = useState(card.assignee);
  const [labelsText, setLabelsText] = useState(card.labels.join(", "));
  const [isSaving, setIsSaving] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!title.trim()) {
      return;
    }
    const labels = labelsText
      .split(",")
      .map((label) => label.trim())
      .filter((label) => label.length > 0);

    setIsSaving(true);
    try {
      await onSave(card.id, {
        title: title.trim(),
        details: details.trim(),
        priority,
        dueDate: dueDate.trim(),
        assignee: assignee.trim(),
        labels,
      });
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  const fieldClass =
    "mt-1.5 w-full rounded-xl border border-[var(--stroke)] px-3 py-2 text-sm outline-none focus:border-[var(--primary-blue)]";

  return (
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Edit card"
      onClick={onClose}
    >
      <div
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-6 shadow-[var(--shadow)] sm:rounded-3xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold text-[var(--navy-dark)]">
            Edit card
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close editor"
            className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--gray-text)] hover:bg-[var(--surface)]"
          >
            <CloseIcon />
          </button>
        </div>

        <form className="mt-5 space-y-4" onSubmit={handleSubmit}>
          <label className="block text-sm font-medium text-[var(--navy-dark)]">
            Title
            <input
              className={fieldClass}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              aria-label="Card title"
            />
          </label>

          <label className="block text-sm font-medium text-[var(--navy-dark)]">
            Details
            <textarea
              className={fieldClass}
              rows={3}
              value={details}
              onChange={(event) => setDetails(event.target.value)}
              aria-label="Card details"
            />
          </label>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="block text-sm font-medium text-[var(--navy-dark)]">
              Priority
              <select
                className={fieldClass}
                value={priority}
                onChange={(event) => setPriority(event.target.value as Priority)}
                aria-label="Priority"
              >
                {PRIORITIES.map((value) => (
                  <option key={value} value={value}>
                    {value.charAt(0).toUpperCase() + value.slice(1)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-sm font-medium text-[var(--navy-dark)]">
              Due date
              <input
                type="date"
                className={fieldClass}
                value={dueDate}
                onChange={(event) => setDueDate(event.target.value)}
                aria-label="Due date"
              />
            </label>
          </div>

          <label className="block text-sm font-medium text-[var(--navy-dark)]">
            Assignee
            <input
              className={fieldClass}
              value={assignee}
              onChange={(event) => setAssignee(event.target.value)}
              placeholder="Unassigned"
              aria-label="Assignee"
            />
          </label>

          <label className="block text-sm font-medium text-[var(--navy-dark)]">
            Labels
            <input
              className={fieldClass}
              value={labelsText}
              onChange={(event) => setLabelsText(event.target.value)}
              placeholder="Comma separated, e.g. urgent, backend"
              aria-label="Labels"
            />
          </label>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[var(--stroke)] px-4 py-2 text-sm font-semibold text-[var(--navy-dark)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving || !title.trim()}
              className="rounded-xl bg-[var(--secondary-purple)] px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
            >
              {isSaving ? "Saving..." : "Save changes"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
