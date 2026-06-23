"use client";

import clsx from "clsx";
import { useEffect, useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  closestCorners,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { KanbanColumn } from "@/components/KanbanColumn";
import { KanbanCardPreview } from "@/components/KanbanCardPreview";
import {
  addColumn,
  createBoard,
  createCard,
  deleteBoard,
  deleteCard,
  deleteColumn,
  fetchBoard,
  fetchBoards,
  moveCard as moveCardApi,
  renameBoard,
  renameColumn,
  submitAIBoardPrompt,
  updateCard,
} from "@/lib/boardApi";
import type { BoardData, BoardSummary, CardUpdate } from "@/lib/kanban";
import { AISidebar } from "@/components/AISidebar";
import { BoardSwitcher } from "@/components/BoardSwitcher";
import { CardEditor } from "@/components/CardEditor";
import { AddColumnTile } from "@/components/AddColumnTile";
import { CloseIcon, SparkleIcon } from "@/components/icons";

type KanbanBoardProps = {
  accessToken: string;
};

type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};

const findColumnForCard = (board: BoardData, cardId: string) =>
  board.columns.find((column) => column.cardIds.includes(cardId));

const cardMatchesQuery = (
  card: BoardData["cards"][string],
  query: string
) => {
  const haystack = [
    card.title,
    card.details,
    card.assignee,
    card.priority,
    ...card.labels,
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
};

export const KanbanBoard = ({ accessToken }: KanbanBoardProps) => {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const [currentBoardId, setCurrentBoardId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");
  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [isAIPanelOpen, setIsAIPanelOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatError, setChatError] = useState("");
  const [isSubmittingAI, setIsSubmittingAI] = useState(false);

  // Separate sensors per input type: the mouse drags after a small movement,
  // while touch requires a short press-and-hold so vertical/horizontal scroll
  // gestures on phones are not hijacked by the drag.
  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 200, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  // Load the user's board list once, then select the first board.
  useEffect(() => {
    let cancelled = false;

    const loadBoards = async () => {
      try {
        const summaries = await fetchBoards(accessToken);
        if (cancelled) {
          return;
        }
        setBoards(summaries);
        setCurrentBoardId((existing) => existing ?? summaries[0]?.id ?? null);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Unable to load boards.");
          setIsLoading(false);
        }
      }
    };

    void loadBoards();

    return () => {
      cancelled = true;
    };
  }, [accessToken]);

  // Load the selected board's contents whenever the selection changes.
  useEffect(() => {
    if (!currentBoardId) {
      return;
    }
    let cancelled = false;

    const loadBoard = async () => {
      setIsLoading(true);
      setError("");
      try {
        const nextBoard = await fetchBoard(currentBoardId, accessToken);
        if (!cancelled) {
          setBoard(nextBoard);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Unable to load board.");
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
      }
    };

    void loadBoard();

    return () => {
      cancelled = true;
    };
  }, [accessToken, currentBoardId]);

  const boardId = currentBoardId ?? undefined;

  const cardsById = useMemo(() => board?.cards ?? {}, [board]);

  const handleDragStart = (event: DragStartEvent) => {
    setActiveCardId(event.active.id as string);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveCardId(null);

    if (!board || !over || active.id === over.id) {
      return;
    }

    const activeCardId = active.id as string;
    const overId = over.id as string;
    const targetColumn = board.columns.find((column) => column.id === overId) ??
      findColumnForCard(board, overId);
    if (!targetColumn) {
      return;
    }

    const isOverColumn = targetColumn.id === overId;
    const targetIndex = isOverColumn
      ? targetColumn.cardIds.length
      : Math.max(0, targetColumn.cardIds.indexOf(overId));

    setIsSaving(true);
    setError("");
    void moveCardApi(activeCardId, targetColumn.id, targetIndex, accessToken, boardId)
      .then((nextBoard) => {
        setBoard(nextBoard);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Unable to move card.");
      })
      .finally(() => {
        setIsSaving(false);
      });
  };

  const handleRenameColumn = async (columnId: string, title: string) => {
    if (!board) {
      return;
    }
    setIsSaving(true);
    setError("");
    try {
      const nextBoard = await renameColumn(columnId, title, accessToken, boardId);
      setBoard(nextBoard);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to rename column.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddCard = async (columnId: string, title: string, details: string) => {
    setIsSaving(true);
    setError("");
    try {
      const nextBoard = await createCard(
        columnId,
        title,
        details,
        accessToken,
        boardId
      );
      setBoard(nextBoard);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to add card.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteCard = async (cardId: string) => {
    setIsSaving(true);
    setError("");
    try {
      const nextBoard = await deleteCard(cardId, accessToken, boardId);
      setBoard(nextBoard);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to remove card.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleSelectBoard = (nextBoardId: string) => {
    if (nextBoardId === currentBoardId) {
      return;
    }
    setChatMessages([]);
    setChatError("");
    setCurrentBoardId(nextBoardId);
  };

  const handleCreateBoard = async (name: string) => {
    setError("");
    try {
      const created = await createBoard(name, accessToken);
      setBoards((current) => [...current, created]);
      handleSelectBoard(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to create board.");
    }
  };

  const handleRenameBoard = async (targetBoardId: string, name: string) => {
    setError("");
    try {
      const updated = await renameBoard(targetBoardId, name, accessToken);
      setBoards((current) =>
        current.map((item) => (item.id === updated.id ? updated : item))
      );
      setBoard((current) =>
        current && current.id === updated.id
          ? { ...current, name: updated.name }
          : current
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to rename board.");
    }
  };

  const handleDeleteBoard = async (targetBoardId: string) => {
    setError("");
    try {
      const remaining = await deleteBoard(targetBoardId, accessToken);
      setBoards(remaining);
      if (targetBoardId === currentBoardId) {
        setChatMessages([]);
        setCurrentBoardId(remaining[0]?.id ?? null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete board.");
    }
  };

  const handleUpdateCard = async (cardId: string, update: CardUpdate) => {
    setIsSaving(true);
    setError("");
    try {
      const nextBoard = await updateCard(cardId, update, accessToken, boardId);
      setBoard(nextBoard);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update card.");
      throw err;
    } finally {
      setIsSaving(false);
    }
  };

  const handleAddColumn = async (title: string) => {
    setIsSaving(true);
    setError("");
    try {
      const nextBoard = await addColumn(title, accessToken, boardId);
      setBoard(nextBoard);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to add column.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleDeleteColumn = async (columnId: string) => {
    if (
      typeof window !== "undefined" &&
      !window.confirm("Delete this column and all of its cards?")
    ) {
      return;
    }
    setIsSaving(true);
    setError("");
    try {
      const nextBoard = await deleteColumn(columnId, accessToken, boardId);
      setBoard(nextBoard);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete column.");
    } finally {
      setIsSaving(false);
    }
  };

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleColumns = useMemo(() => {
    if (!board) {
      return [];
    }
    if (!normalizedQuery) {
      return board.columns;
    }
    return board.columns.map((column) => ({
      ...column,
      cardIds: column.cardIds.filter((cardId) =>
        cardMatchesQuery(board.cards[cardId], normalizedQuery)
      ),
    }));
  }, [board, normalizedQuery]);

  const activeCard = activeCardId ? cardsById[activeCardId] : null;
  const editingCard = editingCardId ? cardsById[editingCardId] ?? null : null;

  const handleAISubmit = async (message: string) => {
    setIsSubmittingAI(true);
    setChatError("");
    setChatMessages((current) => [...current, { role: "user", content: message }]);
    try {
      const result = await submitAIBoardPrompt(message, accessToken, boardId);
      setBoard(result.board);
      setChatMessages((current) => [
        ...current,
        {
          role: "assistant",
          content: result.assistant_message,
        },
      ]);
    } catch (err) {
      setChatError(err instanceof Error ? err.message : "Unable to send AI message.");
    } finally {
      setIsSubmittingAI(false);
    }
  };

  const totalCards = useMemo(
    () => (board ? Object.keys(board.cards).length : 0),
    [board]
  );

  if (isLoading) {
    return (
      <main className="mx-auto flex min-h-screen max-w-[520px] items-center px-6">
        <p className="text-sm text-[var(--gray-text)]">Loading board...</p>
      </main>
    );
  }

  if (!board) {
    return (
      <main className="mx-auto flex min-h-screen max-w-[640px] items-center px-6">
        <section className="w-full rounded-3xl border border-[var(--stroke)] bg-white p-8 shadow-[var(--shadow)]">
          <h2 className="font-display text-2xl font-semibold text-[var(--navy-dark)]">
            Could not load your board
          </h2>
          <p className="mt-3 text-sm text-[var(--gray-text)]">
            {error || "Please refresh and try again."}
          </p>
        </section>
      </main>
    );
  }

  return (
    <div className="relative overflow-hidden">
      <div className="pointer-events-none absolute left-0 top-0 h-[420px] w-[420px] -translate-x-1/3 -translate-y-1/3 rounded-full bg-[radial-gradient(circle,_rgba(32,157,215,0.25)_0%,_rgba(32,157,215,0.05)_55%,_transparent_70%)]" />
      <div className="pointer-events-none absolute bottom-0 right-0 h-[520px] w-[520px] translate-x-1/4 translate-y-1/4 rounded-full bg-[radial-gradient(circle,_rgba(117,57,145,0.18)_0%,_rgba(117,57,145,0.05)_55%,_transparent_75%)]" />

      <main className="relative mx-auto flex min-h-screen max-w-[1600px] flex-col gap-6 px-4 pb-12 pt-8 sm:px-6 sm:pt-10">
        <header className="flex flex-col gap-4 rounded-2xl border border-[var(--stroke)] bg-white/80 px-4 py-4 shadow-[var(--shadow)] backdrop-blur sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3 pr-0 sm:pr-32">
            <div className="flex items-baseline gap-4">
              <h1 className="font-display text-xl font-semibold text-[var(--navy-dark)] sm:text-2xl">
                {board.name || "Kanban Studio"}
              </h1>
              <p className="hidden text-sm text-[var(--gray-text)] lg:block">
                Drag cards between stages and keep momentum visible.
              </p>
            </div>
            <div className="flex items-center gap-3">
              {error ? (
                <p className="text-sm text-red-600" role="alert">
                  {error}
                </p>
              ) : null}
              <span className="rounded-full bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--gray-text)]">
                {totalCards} cards
              </span>
              <span
                className={clsx(
                  "flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold",
                  isSaving
                    ? "bg-[var(--accent-yellow)]/15 text-[var(--accent-yellow)]"
                    : "bg-[var(--primary-blue)]/10 text-[var(--primary-blue)]"
                )}
              >
                <span
                  className={clsx(
                    "h-2 w-2 rounded-full",
                    isSaving ? "bg-[var(--accent-yellow)]" : "bg-[var(--primary-blue)]"
                  )}
                />
                {isSaving ? "Saving..." : "Synced"}
              </span>
            </div>
          </div>
          <BoardSwitcher
            boards={boards}
            currentBoardId={currentBoardId}
            onSelect={handleSelectBoard}
            onCreate={handleCreateBoard}
            onRename={handleRenameBoard}
            onDelete={handleDeleteBoard}
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Search cards by title, label, assignee..."
            aria-label="Search cards"
            className="w-full rounded-xl border border-[var(--stroke)] bg-white px-3 py-2 text-sm outline-none focus:border-[var(--primary-blue)]"
          />
        </header>

        <section className="flex flex-1 flex-col items-start gap-6 lg:flex-row">
          <DndContext
            sensors={sensors}
            collisionDetection={closestCorners}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
          >
            <div className="flex w-full flex-1 snap-x gap-4 overflow-x-auto pb-2">
              {visibleColumns.map((column) => (
                <div
                  key={column.id}
                  className="flex w-[80vw] shrink-0 snap-start sm:w-auto sm:min-w-[220px] sm:flex-1"
                >
                  <KanbanColumn
                    column={column}
                    cards={column.cardIds.map((cardId) => board.cards[cardId])}
                    canDelete={board.columns.length > 1}
                    onRename={handleRenameColumn}
                    onAddCard={handleAddCard}
                    onDeleteCard={handleDeleteCard}
                    onEditCard={setEditingCardId}
                    onDeleteColumn={handleDeleteColumn}
                  />
                </div>
              ))}
              <div className="flex w-[70vw] shrink-0 snap-start sm:w-[220px]">
                <AddColumnTile onAdd={handleAddColumn} />
              </div>
            </div>
            <DragOverlay>
              {activeCard ? (
                <div className="w-[240px]">
                  <KanbanCardPreview card={activeCard} />
                </div>
              ) : null}
            </DragOverlay>
          </DndContext>
          <div className="hidden w-full shrink-0 lg:sticky lg:top-6 lg:block lg:w-[340px]">
            <AISidebar
              messages={chatMessages}
              isSubmitting={isSubmittingAI}
              error={chatError}
              onSubmit={handleAISubmit}
            />
          </div>
        </section>
      </main>

      {/* Small-screen AI assistant: a floating button opens a bottom-sheet
          drawer so the assistant does not push the board off-screen. */}
      <button
        type="button"
        onClick={() => setIsAIPanelOpen(true)}
        aria-label="Open AI assistant"
        className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-[var(--secondary-purple)] px-4 py-3 text-sm font-semibold text-white shadow-[var(--shadow)] lg:hidden"
      >
        <SparkleIcon width={18} height={18} />
        AI
      </button>

      {isAIPanelOpen ? (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end bg-black/40 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="AI assistant"
          onClick={() => setIsAIPanelOpen(false)}
        >
          <div
            className="max-h-[88vh] overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-4"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-3 flex items-center justify-between">
              <p className="font-display text-base font-semibold text-[var(--navy-dark)]">
                AI Assistant
              </p>
              <button
                type="button"
                onClick={() => setIsAIPanelOpen(false)}
                aria-label="Close AI assistant"
                className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--gray-text)] hover:bg-white"
              >
                <CloseIcon />
              </button>
            </div>
            <AISidebar
              messages={chatMessages}
              isSubmitting={isSubmittingAI}
              error={chatError}
              onSubmit={handleAISubmit}
            />
          </div>
        </div>
      ) : null}

      {editingCard ? (
        <CardEditor
          card={editingCard}
          onSave={handleUpdateCard}
          onClose={() => setEditingCardId(null)}
        />
      ) : null}
    </div>
  );
};
