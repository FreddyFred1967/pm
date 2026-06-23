import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { KanbanBoard } from "@/components/KanbanBoard";
import * as boardApi from "@/lib/boardApi";

vi.mock("@/lib/boardApi");

const boardFixture = {
  id: "board-1",
  name: "Primary Board",
  columns: [
    { id: "col-backlog", title: "Backlog", cardIds: ["card-1"] },
    { id: "col-review", title: "Review", cardIds: [] },
    { id: "col-done", title: "Done", cardIds: [] },
    { id: "col-extra-1", title: "Extra 1", cardIds: [] },
    { id: "col-extra-2", title: "Extra 2", cardIds: [] },
  ],
  cards: {
    "card-1": {
      id: "card-1",
      title: "Existing card",
      details: "Notes",
      priority: "medium" as const,
      dueDate: "",
      assignee: "",
      labels: [] as string[],
    },
  },
};

const cardDefaults = {
  priority: "medium" as const,
  dueDate: "",
  assignee: "",
  labels: [] as string[],
};

const boardsFixture = [{ id: "board-1", name: "Primary Board" }];

describe("KanbanBoard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(boardApi.fetchBoards).mockResolvedValue(boardsFixture);
    vi.mocked(boardApi.fetchBoard).mockResolvedValue(boardFixture);
    vi.mocked(boardApi.renameColumn).mockResolvedValue(boardFixture);
    vi.mocked(boardApi.createCard).mockResolvedValue(boardFixture);
    vi.mocked(boardApi.deleteCard).mockResolvedValue(boardFixture);
    vi.mocked(boardApi.updateCard).mockResolvedValue(boardFixture);
    vi.mocked(boardApi.addColumn).mockResolvedValue(boardFixture);
    vi.mocked(boardApi.deleteColumn).mockResolvedValue(boardFixture);
    vi.mocked(boardApi.moveCard).mockResolvedValue(boardFixture);
    vi.mocked(boardApi.submitAIBoardPrompt).mockResolvedValue({
      assistant_message: "Done.",
      operations: [],
      board: boardFixture,
      model: "openai/gpt-oss-120b",
    });
  });

  it("renders five columns", async () => {
    render(<KanbanBoard accessToken="token123" />);
    expect(await screen.findAllByTestId(/column-/i)).toHaveLength(5);
  });

  it("renames a column", async () => {
    render(<KanbanBoard accessToken="token123" />);
    const column = (await screen.findAllByTestId(/column-/i))[0];
    const input = within(column).getByLabelText("Column title");
    await userEvent.clear(input);
    await userEvent.type(input, "New Name");
    await userEvent.tab();

    expect(boardApi.renameColumn).toHaveBeenCalledWith(
      "col-backlog",
      "New Name",
      "token123",
      "board-1"
    );
  });

  it("adds and removes a card", async () => {
    vi.mocked(boardApi.createCard).mockResolvedValueOnce({
      ...boardFixture,
      columns: [
        {
          ...boardFixture.columns[0],
          cardIds: ["card-1", "card-2"],
        },
        ...boardFixture.columns.slice(1),
      ],
      cards: {
        ...boardFixture.cards,
        "card-2": {
          id: "card-2",
          title: "New card",
          details: "Notes",
          ...cardDefaults,
        },
      },
    });
    vi.mocked(boardApi.deleteCard).mockResolvedValueOnce(boardFixture);

    render(<KanbanBoard accessToken="token123" />);
    const column = (await screen.findAllByTestId(/column-/i))[0];
    const addButton = within(column).getByRole("button", {
      name: /add a card/i,
    });
    await userEvent.click(addButton);

    const titleInput = within(column).getByPlaceholderText(/card title/i);
    await userEvent.type(titleInput, "New card");
    const detailsInput = within(column).getByPlaceholderText(/details/i);
    await userEvent.type(detailsInput, "Notes");

    await userEvent.click(within(column).getByRole("button", { name: /add card/i }));

    expect(within(column).getByText("New card")).toBeInTheDocument();
    expect(boardApi.createCard).toHaveBeenCalledWith(
      "col-backlog",
      "New card",
      "Notes",
      "token123",
      "board-1"
    );

    const deleteButton = within(column).getByRole("button", {
      name: /delete new card/i,
    });
    await userEvent.click(deleteButton);

    expect(within(column).queryByText("New card")).not.toBeInTheDocument();
    expect(boardApi.deleteCard).toHaveBeenCalledWith(
      "card-2",
      "token123",
      "board-1"
    );
  });

  it("filters cards with the search box", async () => {
    render(<KanbanBoard accessToken="token123" />);
    expect(await screen.findByText("Existing card")).toBeInTheDocument();

    const search = screen.getByLabelText("Search cards");
    await userEvent.type(search, "nothing-matches");
    expect(screen.queryByText("Existing card")).not.toBeInTheDocument();

    await userEvent.clear(search);
    await userEvent.type(search, "existing");
    expect(screen.getByText("Existing card")).toBeInTheDocument();
  });

  it("adds a new column", async () => {
    render(<KanbanBoard accessToken="token123" />);

    await userEvent.click(
      await screen.findByRole("button", { name: /add column/i })
    );
    await userEvent.type(
      screen.getByLabelText("New column title"),
      "Blocked"
    );
    await userEvent.click(screen.getByRole("button", { name: /^add$/i }));

    expect(boardApi.addColumn).toHaveBeenCalledWith(
      "Blocked",
      "token123",
      "board-1"
    );
  });

  it("edits a card's metadata through the editor", async () => {
    render(<KanbanBoard accessToken="token123" />);

    const card = await screen.findByTestId("card-card-1");
    await userEvent.click(within(card).getByRole("button", { name: /edit existing card/i }));

    const dialog = await screen.findByRole("dialog", { name: /edit card/i });
    await userEvent.selectOptions(within(dialog).getByLabelText("Priority"), "high");
    await userEvent.type(within(dialog).getByLabelText("Assignee"), "Dirk");
    await userEvent.type(within(dialog).getByLabelText("Labels"), "urgent, backend");
    await userEvent.click(within(dialog).getByRole("button", { name: /save changes/i }));

    expect(boardApi.updateCard).toHaveBeenCalledWith(
      "card-1",
      expect.objectContaining({
        priority: "high",
        assignee: "Dirk",
        labels: ["urgent", "backend"],
      }),
      "token123",
      "board-1"
    );
  });

  it("toggles the mobile AI assistant drawer", async () => {
    render(<KanbanBoard accessToken="token123" />);

    await userEvent.click(
      await screen.findByRole("button", { name: /open ai assistant/i })
    );
    const drawer = await screen.findByRole("dialog", { name: /ai assistant/i });
    expect(drawer).toBeInTheDocument();

    await userEvent.click(
      within(drawer).getByRole("button", { name: /close ai assistant/i })
    );
    expect(
      screen.queryByRole("dialog", { name: /ai assistant/i })
    ).not.toBeInTheDocument();
  });

  it("shows AI loading and success messages", async () => {
    let resolvePrompt: ((value: boardApi.AIBoardOpsResult) => void) | undefined;
    const controlledPromise = new Promise<boardApi.AIBoardOpsResult>((resolve) => {
      resolvePrompt = resolve;
    });
    vi.mocked(boardApi.submitAIBoardPrompt).mockReturnValueOnce(controlledPromise);

    render(<KanbanBoard accessToken="token123" />);

    const messageInput = await screen.findByLabelText("AI message");
    await userEvent.type(messageInput, "Add a card for release notes");
    await userEvent.click(screen.getByRole("button", { name: /send to ai/i }));

    expect(await screen.findByRole("button", { name: /sending/i })).toBeDisabled();

    resolvePrompt?.({
      assistant_message: "Created task.",
      operations: [{ type: "create_card" }],
      board: boardFixture,
      model: "openai/gpt-oss-120b",
    });

    expect(await screen.findByText(/created task\./i)).toBeInTheDocument();
    expect(boardApi.submitAIBoardPrompt).toHaveBeenCalledWith(
      "Add a card for release notes",
      "token123",
      "board-1"
    );
  });

  it("shows AI error state", async () => {
    vi.mocked(boardApi.submitAIBoardPrompt).mockRejectedValueOnce(
      new Error("AI service request failed")
    );

    render(<KanbanBoard accessToken="token123" />);

    const messageInput = await screen.findByLabelText("AI message");
    await userEvent.type(messageInput, "Move this to done");
    await userEvent.click(screen.getByRole("button", { name: /send to ai/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "AI service request failed"
    );
  });

  it("refreshes board from AI operations result", async () => {
    const aiBoard = {
      ...boardFixture,
      columns: [
        {
          ...boardFixture.columns[0],
          cardIds: ["card-1", "card-77"],
        },
        ...boardFixture.columns.slice(1),
      ],
      cards: {
        ...boardFixture.cards,
        "card-77": {
          id: "card-77",
          title: "AI Task",
          details: "Created via AI",
          ...cardDefaults,
        },
      },
    };

    vi.mocked(boardApi.submitAIBoardPrompt).mockResolvedValueOnce({
      assistant_message: "I added the task.",
      operations: [{ type: "create_card", column_id: "col-backlog", title: "AI Task" }],
      board: aiBoard,
      model: "openai/gpt-oss-120b",
    });

    render(<KanbanBoard accessToken="token123" />);

    const messageInput = await screen.findByLabelText("AI message");
    await userEvent.type(messageInput, "Create AI Task");
    await userEvent.click(screen.getByRole("button", { name: /send to ai/i }));

    expect(await screen.findByText("AI Task")).toBeInTheDocument();
  });
});
