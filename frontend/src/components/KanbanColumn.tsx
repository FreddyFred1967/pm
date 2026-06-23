import clsx from "clsx";
import { useState } from "react";
import { useDroppable } from "@dnd-kit/core";
import { SortableContext, verticalListSortingStrategy } from "@dnd-kit/sortable";
import type { Card, Column } from "@/lib/kanban";
import { KanbanCard } from "@/components/KanbanCard";
import { NewCardForm } from "@/components/NewCardForm";
import { TrashIcon } from "@/components/icons";

type KanbanColumnProps = {
  column: Column;
  cards: Card[];
  canDelete: boolean;
  onRename: (columnId: string, title: string) => Promise<void>;
  onAddCard: (columnId: string, title: string, details: string) => void;
  onDeleteCard: (cardId: string) => void;
  onEditCard: (cardId: string) => void;
  onDeleteColumn: (columnId: string) => void;
};

export const KanbanColumn = ({
  column,
  cards,
  canDelete,
  onRename,
  onAddCard,
  onDeleteCard,
  onEditCard,
  onDeleteColumn,
}: KanbanColumnProps) => {
  const { setNodeRef, isOver } = useDroppable({ id: column.id });
  const [titleDraft, setTitleDraft] = useState(column.title);
  const [syncedTitle, setSyncedTitle] = useState(column.title);

  // Reset the editable draft when the column title changes upstream
  // (e.g. an AI rename), adjusting state during render rather than in an effect.
  if (column.title !== syncedTitle) {
    setSyncedTitle(column.title);
    setTitleDraft(column.title);
  }

  const commitTitle = () => {
    const nextTitle = titleDraft.trim();
    if (!nextTitle) {
      setTitleDraft(column.title);
      return;
    }
    if (nextTitle === column.title) {
      return;
    }
    void onRename(column.id, nextTitle);
  };

  return (
    <section
      ref={setNodeRef}
      className={clsx(
        "flex h-full min-h-[60vh] w-full flex-col rounded-2xl border border-[var(--stroke)] bg-[var(--surface)] transition",
        isOver && "ring-2 ring-[var(--accent-yellow)]"
      )}
      data-testid={`column-${column.id}`}
    >
      <div className="flex items-center gap-3 border-b border-[var(--stroke)] px-4 py-3">
        <span className="h-6 w-1.5 shrink-0 rounded-full bg-[var(--accent-yellow)]" />
        <input
          value={titleDraft}
          onChange={(event) => setTitleDraft(event.target.value)}
          onBlur={commitTitle}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
          className="w-full min-w-0 bg-transparent font-display text-base font-semibold text-[var(--navy-dark)] outline-none"
          aria-label="Column title"
        />
        <span className="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-white px-2 text-xs font-semibold text-[var(--gray-text)]">
          {cards.length}
        </span>
        {canDelete ? (
          <button
            type="button"
            onClick={() => onDeleteColumn(column.id)}
            aria-label={`Delete ${column.title} column`}
            title="Delete column"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[var(--gray-text)] transition hover:bg-red-50 hover:text-red-600"
          >
            <TrashIcon />
          </button>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto px-3 py-3">
        <SortableContext items={column.cardIds} strategy={verticalListSortingStrategy}>
          {cards.map((card) => (
            <KanbanCard
              key={card.id}
              card={card}
              onDelete={onDeleteCard}
              onEdit={onEditCard}
            />
          ))}
        </SortableContext>
        {cards.length === 0 && (
          <div className="flex flex-1 items-center justify-center rounded-xl border border-dashed border-[var(--stroke)] px-3 py-8 text-center text-xs font-semibold uppercase tracking-[0.2em] text-[var(--gray-text)]">
            Drop a card here
          </div>
        )}
      </div>

      <div className="px-3 pb-3">
        <NewCardForm onAdd={(title, details) => onAddCard(column.id, title, details)} />
      </div>
    </section>
  );
};
