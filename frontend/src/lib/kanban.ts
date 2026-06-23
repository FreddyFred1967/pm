export type Priority = "low" | "medium" | "high";

export type Card = {
  id: string;
  title: string;
  details: string;
  priority: Priority;
  dueDate: string;
  assignee: string;
  labels: string[];
};

export type CardUpdate = {
  title?: string;
  details?: string;
  priority?: Priority;
  dueDate?: string;
  assignee?: string;
  labels?: string[];
};

export type Column = {
  id: string;
  title: string;
  cardIds: string[];
};

export type BoardData = {
  id?: string;
  name?: string;
  columns: Column[];
  cards: Record<string, Card>;
};

export type BoardSummary = {
  id: string;
  name: string;
};
