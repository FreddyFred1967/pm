"use client";

import { FormEvent, useState } from "react";
import type { BoardSummary } from "@/lib/kanban";
import { PlusIcon, TrashIcon } from "@/components/icons";

type BoardSwitcherProps = {
  boards: BoardSummary[];
  currentBoardId: string | null;
  onSelect: (boardId: string) => void;
  onCreate: (name: string) => Promise<void>;
  onRename: (boardId: string, name: string) => Promise<void>;
  onDelete: (boardId: string) => Promise<void>;
};

export const BoardSwitcher = ({
  boards,
  currentBoardId,
  onSelect,
  onCreate,
  onRename,
  onDelete,
}: BoardSwitcherProps) => {
  const [newName, setNewName] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  const current = boards.find((board) => board.id === currentBoardId) ?? null;

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = newName.trim();
    if (!name) {
      return;
    }
    setIsCreating(true);
    try {
      await onCreate(name);
      setNewName("");
    } finally {
      setIsCreating(false);
    }
  };

  const handleRename = async () => {
    if (!current) {
      return;
    }
    const next = window.prompt("Rename board", current.name);
    if (next && next.trim() && next.trim() !== current.name) {
      await onRename(current.id, next.trim());
    }
  };

  const handleDelete = async () => {
    if (!current) {
      return;
    }
    if (boards.length <= 1) {
      return;
    }
    if (window.confirm(`Delete board "${current.name}"? This cannot be undone.`)) {
      await onDelete(current.id);
    }
  };

  return (
    <div className="flex w-full flex-col gap-3 sm:flex-row sm:items-center">
      <label className="flex flex-1 flex-col gap-1 text-xs font-semibold uppercase tracking-[0.2em] text-[var(--gray-text)]">
        Board
        <select
          aria-label="Select board"
          className="rounded-xl border border-[var(--stroke)] bg-white px-3 py-2 text-sm font-medium normal-case tracking-normal text-[var(--navy-dark)] outline-none focus:border-[var(--primary-blue)]"
          value={currentBoardId ?? ""}
          onChange={(event) => onSelect(event.target.value)}
        >
          {boards.map((board) => (
            <option key={board.id} value={board.id}>
              {board.name}
            </option>
          ))}
        </select>
      </label>

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={handleRename}
          disabled={!current}
          className="rounded-xl border border-[var(--stroke)] bg-white px-3 py-2 text-xs font-semibold text-[var(--navy-dark)] transition hover:text-[var(--primary-blue)] disabled:opacity-40"
        >
          Rename
        </button>
        <button
          type="button"
          onClick={handleDelete}
          disabled={boards.length <= 1}
          aria-label="Delete board"
          className="rounded-xl border border-[var(--stroke)] bg-white p-2 text-[var(--gray-text)] transition hover:text-red-600 disabled:opacity-40"
        >
          <TrashIcon />
        </button>
      </div>

      <form onSubmit={handleCreate} className="flex items-center gap-2">
        <input
          aria-label="New board name"
          value={newName}
          onChange={(event) => setNewName(event.target.value)}
          placeholder="New board"
          className="w-full rounded-xl border border-[var(--stroke)] px-3 py-2 text-sm outline-none focus:border-[var(--primary-blue)] sm:w-36"
        />
        <button
          type="submit"
          disabled={isCreating || !newName.trim()}
          aria-label="Create board"
          className="flex items-center gap-1 rounded-xl bg-[var(--secondary-purple)] px-3 py-2 text-xs font-semibold text-white transition disabled:opacity-50"
        >
          <PlusIcon />
          Add
        </button>
      </form>
    </div>
  );
};
