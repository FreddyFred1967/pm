import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import type { Card, Priority } from "@/lib/kanban";
import { EditIcon, TrashIcon } from "@/components/icons";

type KanbanCardProps = {
  card: Card;
  onDelete: (cardId: string) => void;
  onEdit: (cardId: string) => void;
};

const PRIORITY_STYLES: Record<Priority, string> = {
  high: "bg-red-50 text-red-600",
  medium: "bg-[var(--accent-yellow)]/15 text-[var(--accent-yellow)]",
  low: "bg-[var(--primary-blue)]/10 text-[var(--primary-blue)]",
};

const formatDueDate = (value: string) => {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  return parsed.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
};

const isOverdue = (value: string) => {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return false;
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return parsed < today;
};

export const KanbanCard = ({ card, onDelete, onEdit }: KanbanCardProps) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: card.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const overdue = card.dueDate ? isOverdue(card.dueDate) : false;

  return (
    <article
      ref={setNodeRef}
      style={style}
      className={clsx(
        "group relative rounded-2xl border border-[var(--stroke)] bg-white px-4 py-3 shadow-[0_8px_18px_rgba(3,33,71,0.06)]",
        "cursor-grab transition-all duration-150 hover:-translate-y-0.5 hover:border-[var(--primary-blue)]/30 hover:shadow-[0_14px_28px_rgba(3,33,71,0.12)] active:cursor-grabbing",
        isDragging && "opacity-60 shadow-[0_18px_32px_rgba(3,33,71,0.16)]"
      )}
      {...attributes}
      {...listeners}
      data-testid={`card-${card.id}`}
    >
      <div className="flex items-start justify-between gap-2">
        <h4 className="font-display text-sm font-semibold leading-snug text-[var(--navy-dark)]">
          {card.title}
        </h4>
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => onEdit(card.id)}
            className="-mt-1 flex h-7 w-7 items-center justify-center rounded-full text-[var(--gray-text)] opacity-0 transition hover:bg-[var(--surface)] hover:text-[var(--primary-blue)] focus-visible:opacity-100 group-hover:opacity-100"
            aria-label={`Edit ${card.title}`}
            title="Edit card"
          >
            <EditIcon />
          </button>
          <button
            type="button"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={() => onDelete(card.id)}
            className="-mr-1 -mt-1 flex h-7 w-7 items-center justify-center rounded-full text-[var(--gray-text)] opacity-0 transition hover:bg-red-50 hover:text-red-600 focus-visible:opacity-100 group-hover:opacity-100"
            aria-label={`Delete ${card.title}`}
            title="Delete card"
          >
            <TrashIcon />
          </button>
        </div>
      </div>

      {card.details ? (
        <p className="mt-1.5 text-sm leading-6 text-[var(--gray-text)]">
          {card.details}
        </p>
      ) : null}

      {card.labels.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {card.labels.map((label) => (
            <span
              key={label}
              className="rounded-full bg-[var(--surface)] px-2 py-0.5 text-[11px] font-semibold text-[var(--gray-text)]"
            >
              {label}
            </span>
          ))}
        </div>
      ) : null}

      <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px] font-semibold">
        <span
          className={clsx(
            "rounded-full px-2 py-0.5 capitalize",
            PRIORITY_STYLES[card.priority]
          )}
        >
          {card.priority}
        </span>
        {card.dueDate ? (
          <span
            className={clsx(
              "rounded-full px-2 py-0.5",
              overdue
                ? "bg-red-50 text-red-600"
                : "bg-[var(--surface)] text-[var(--gray-text)]"
            )}
            title={card.dueDate}
          >
            {formatDueDate(card.dueDate)}
          </span>
        ) : null}
        {card.assignee ? (
          <span className="ml-auto rounded-full bg-[var(--primary-blue)]/10 px-2 py-0.5 text-[var(--primary-blue)]">
            {card.assignee}
          </span>
        ) : null}
      </div>
    </article>
  );
};
