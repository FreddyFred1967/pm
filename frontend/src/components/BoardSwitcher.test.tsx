import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BoardSwitcher } from "@/components/BoardSwitcher";

const boards = [
  { id: "board-1", name: "Primary Board" },
  { id: "board-2", name: "Marketing" },
];

const makeProps = () => ({
  boards,
  currentBoardId: "board-1",
  onSelect: vi.fn(),
  onCreate: vi.fn().mockResolvedValue(undefined),
  onRename: vi.fn().mockResolvedValue(undefined),
  onDelete: vi.fn().mockResolvedValue(undefined),
});

describe("BoardSwitcher", () => {
  it("lists boards and selects another", async () => {
    const props = makeProps();
    render(<BoardSwitcher {...props} />);

    const select = screen.getByLabelText("Select board");
    await userEvent.selectOptions(select, "board-2");

    expect(props.onSelect).toHaveBeenCalledWith("board-2");
  });

  it("creates a new board from the input", async () => {
    const props = makeProps();
    render(<BoardSwitcher {...props} />);

    await userEvent.type(screen.getByLabelText("New board name"), "Roadmap");
    await userEvent.click(screen.getByRole("button", { name: /create board/i }));

    expect(props.onCreate).toHaveBeenCalledWith("Roadmap");
  });

  it("disables delete when only one board exists", () => {
    const props = { ...makeProps(), boards: [boards[0]] };
    render(<BoardSwitcher {...props} />);

    expect(screen.getByRole("button", { name: /delete board/i })).toBeDisabled();
  });
});
