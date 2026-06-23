import tempfile
from pathlib import Path

from app.kanban_store import KanbanStore


def _fresh_store() -> KanbanStore:
    db_path = Path(tempfile.mkdtemp(prefix="pm-pos-")) / "kanban.db"
    store = KanbanStore(str(db_path))
    store.bootstrap()
    return store


def _column_card_ids(board: dict, column_id: str) -> list[str]:
    column = next(c for c in board["columns"] if c["id"] == column_id)
    return column["cardIds"]


def test_delete_survives_positions_inverted_against_row_id() -> None:
    # Regression for the dropped UNIQUE(column_id, position) constraint.
    # Moves can leave a column whose position order is the reverse of row-id
    # order. A later delete shifts "position - 1", and because SQLite checks
    # uniqueness per row (ascending row id), the lower-id/higher-position card
    # lands on a position still held by the next card -> a transient collision
    # that previously raised IntegrityError. With the constraint gone it must
    # simply renumber correctly.
    store = _fresh_store()
    board = store.get_board("user")
    column_id = board["columns"][0]["id"]
    numeric_column_id = int(column_id.removeprefix("col-"))

    # Ensure at least three cards so the decrement shifts two cards past each
    # other (a two-card column would just vacate the deleted slot).
    while len(_column_card_ids(store.get_board("user"), column_id)) < 3:
        store.create_card("user", column_id, "Filler", "")

    card_ids = _column_card_ids(store.get_board("user"), column_id)
    numeric_ids = sorted(int(c.removeprefix("card-")) for c in card_ids)

    # Invert: lowest row id gets the highest position.
    with store.conn:
        for position, card_id in enumerate(reversed(numeric_ids)):
            store.conn.execute(
                "UPDATE cards SET position = ? WHERE id = ? AND column_id = ?",
                (position, card_id, numeric_column_id),
            )

    # The card now at position 0 is the highest row id; deleting it forces the
    # lower-id / higher-position cards to shift down through each other.
    board_at_pos0 = _column_card_ids(store.get_board("user"), column_id)
    deleted_card = board_at_pos0[0]

    remaining = _column_card_ids(store.delete_card("user", deleted_card), column_id)

    assert deleted_card not in remaining
    # Remaining cards keep their relative (position) order with no gaps/dupes.
    assert remaining == board_at_pos0[1:]
