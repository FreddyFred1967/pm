"use client";

import { FormEvent, useState } from "react";
import { PlusIcon } from "@/components/icons";

type AddColumnTileProps = {
  onAdd: (title: string) => void;
};

export const AddColumnTile = ({ onAdd }: AddColumnTileProps) => {
  const [isEditing, setIsEditing] = useState(false);
  const [title, setTitle] = useState("");

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const next = title.trim();
    if (!next) {
      return;
    }
    onAdd(next);
    setTitle("");
    setIsEditing(false);
  };

  if (!isEditing) {
    return (
      <button
        type="button"
        onClick={() => setIsEditing(true)}
        className="flex h-full min-h-[60vh] w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--stroke)] bg-[var(--surface)]/40 text-sm font-semibold text-[var(--gray-text)] transition hover:border-[var(--primary-blue)]/40 hover:text-[var(--primary-blue)]"
      >
        <PlusIcon />
        Add column
      </button>
    );
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="flex h-full min-h-[60vh] w-full flex-col gap-3 rounded-2xl border border-[var(--stroke)] bg-[var(--surface)] p-4"
    >
      <input
        autoFocus
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        placeholder="Column title"
        aria-label="New column title"
        className="w-full rounded-xl border border-[var(--stroke)] px-3 py-2 text-sm outline-none focus:border-[var(--primary-blue)]"
      />
      <div className="flex gap-2">
        <button
          type="submit"
          className="rounded-xl bg-[var(--secondary-purple)] px-3 py-2 text-xs font-semibold text-white"
        >
          Add
        </button>
        <button
          type="button"
          onClick={() => {
            setIsEditing(false);
            setTitle("");
          }}
          className="rounded-xl border border-[var(--stroke)] px-3 py-2 text-xs font-semibold text-[var(--navy-dark)]"
        >
          Cancel
        </button>
      </div>
    </form>
  );
};
