import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AddColumnTile } from "@/components/AddColumnTile";

describe("AddColumnTile", () => {
  it("reveals the form and adds a column", async () => {
    const onAdd = vi.fn();
    render(<AddColumnTile onAdd={onAdd} />);

    await userEvent.click(screen.getByRole("button", { name: /add column/i }));
    await userEvent.type(screen.getByLabelText("New column title"), "Blocked");
    await userEvent.click(screen.getByRole("button", { name: /^add$/i }));

    expect(onAdd).toHaveBeenCalledWith("Blocked");
  });

  it("does not add a blank column and can cancel", async () => {
    const onAdd = vi.fn();
    render(<AddColumnTile onAdd={onAdd} />);

    await userEvent.click(screen.getByRole("button", { name: /add column/i }));
    await userEvent.click(screen.getByRole("button", { name: /^add$/i }));
    expect(onAdd).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: /cancel/i }));
    expect(
      screen.getByRole("button", { name: /add column/i })
    ).toBeInTheDocument();
  });
});
