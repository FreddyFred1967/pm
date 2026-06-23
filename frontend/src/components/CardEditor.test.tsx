import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CardEditor } from "@/components/CardEditor";
import type { Card } from "@/lib/kanban";

const baseCard: Card = {
  id: "card-1",
  title: "Existing card",
  details: "Some details",
  priority: "low",
  dueDate: "2026-07-01",
  assignee: "Dirk",
  labels: ["urgent", "backend"],
};

describe("CardEditor", () => {
  it("prefills fields from the card", () => {
    render(<CardEditor card={baseCard} onSave={vi.fn()} onClose={vi.fn()} />);

    expect(screen.getByLabelText("Card title")).toHaveValue("Existing card");
    expect(screen.getByLabelText("Priority")).toHaveValue("low");
    expect(screen.getByLabelText("Due date")).toHaveValue("2026-07-01");
    expect(screen.getByLabelText("Assignee")).toHaveValue("Dirk");
    expect(screen.getByLabelText("Labels")).toHaveValue("urgent, backend");
  });

  it("saves edited values and parses labels", async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const onClose = vi.fn();
    render(<CardEditor card={baseCard} onSave={onSave} onClose={onClose} />);

    await userEvent.selectOptions(screen.getByLabelText("Priority"), "high");
    const labels = screen.getByLabelText("Labels");
    await userEvent.clear(labels);
    await userEvent.type(labels, "alpha, beta , ");
    await userEvent.click(screen.getByRole("button", { name: /save changes/i }));

    expect(onSave).toHaveBeenCalledWith(
      "card-1",
      expect.objectContaining({
        title: "Existing card",
        priority: "high",
        labels: ["alpha", "beta"],
      })
    );
    expect(onClose).toHaveBeenCalled();
  });

  it("closes without saving on cancel", async () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    render(<CardEditor card={baseCard} onSave={onSave} onClose={onClose} />);

    await userEvent.click(screen.getByRole("button", { name: /cancel/i }));

    expect(onSave).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("does not save when the title is empty", async () => {
    const onSave = vi.fn();
    render(<CardEditor card={baseCard} onSave={onSave} onClose={vi.fn()} />);

    await userEvent.clear(screen.getByLabelText("Card title"));
    await userEvent.click(screen.getByRole("button", { name: /save changes/i }));

    expect(onSave).not.toHaveBeenCalled();
  });
});
