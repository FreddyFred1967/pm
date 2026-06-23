import json
import secrets
import sqlite3
from pathlib import Path

from app.ai_board_ops import (
    CreateCardOperation,
    DeleteCardOperation,
    MoveCardOperation,
    RenameColumnOperation,
    UpdateCardOperation,
)
from app.security import hash_password, verify_password


def _now_sql() -> str:
    return "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"


VALID_PRIORITIES = ("low", "medium", "high")


def _serialize_labels(labels: list[str]) -> str:
    seen: set[str] = set()
    result: list[str] = []
    for label in labels:
        cleaned = str(label).strip()
        if cleaned and cleaned.lower() not in seen:
            seen.add(cleaned.lower())
            result.append(cleaned)
    return json.dumps(result)


def _parse_labels(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        value = json.loads(raw)
    except (ValueError, TypeError):
        return []
    if isinstance(value, list):
        return [str(item) for item in value]
    return []


class KanbanStore:
    def __init__(self, db_path: str) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        # MVP constraint: a single shared connection serves all requests
        # (check_same_thread=False). Fine for the single-user MVP, but under
        # real write concurrency this risks "database is locked"; move to a
        # connection-per-request (+ WAL) if concurrency grows.
        self.conn = sqlite3.connect(self.db_path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON")

    def bootstrap(self) -> None:
        self._create_schema()
        self._migrate_schema()
        with self.conn:
            self._ensure_user("user", "password")
            user_id = self._get_user_id("user")
            board_id = self._ensure_board(user_id)
            self._ensure_default_columns(board_id)
            self._ensure_default_cards(board_id)
            self._ensure_initial_snapshot(board_id)

    def _migrate_schema(self) -> None:
        # Older databases predate some columns; add any that are missing.
        self._add_column_if_missing("users", "password_hash", "TEXT")
        self._add_column_if_missing(
            "cards", "priority", "TEXT NOT NULL DEFAULT 'medium'"
        )
        self._add_column_if_missing("cards", "due_date", "TEXT NOT NULL DEFAULT ''")
        self._add_column_if_missing("cards", "assignee", "TEXT NOT NULL DEFAULT ''")
        self._add_column_if_missing("cards", "labels", "TEXT NOT NULL DEFAULT '[]'")

    def _add_column_if_missing(self, table: str, column: str, definition: str) -> None:
        existing = {
            row["name"]
            for row in self.conn.execute(f"PRAGMA table_info({table})").fetchall()
        }
        if column not in existing:
            with self.conn:
                self.conn.execute(
                    f"ALTER TABLE {table} ADD COLUMN {column} {definition}"
                )

    def _ensure_user(self, username: str, password: str) -> int:
        row = self.conn.execute(
            "SELECT id, password_hash FROM users WHERE username = ?", (username,)
        ).fetchone()
        if row is None:
            cursor = self.conn.execute(
                f"""
                INSERT INTO users (username, password_hash, created_at, updated_at)
                VALUES (?, ?, {_now_sql()}, {_now_sql()})
                """,
                (username, hash_password(password)),
            )
            return int(cursor.lastrowid)
        if row["password_hash"] is None:
            self.conn.execute(
                f"UPDATE users SET password_hash = ?, updated_at = {_now_sql()} WHERE id = ?",
                (hash_password(password), int(row["id"])),
            )
        return int(row["id"])

    def create_user(self, username: str, password: str) -> dict:
        with self.conn:
            existing = self.conn.execute(
                "SELECT id FROM users WHERE username = ?", (username,)
            ).fetchone()
            if existing is not None:
                raise ValueError("Username already taken")

            cursor = self.conn.execute(
                f"""
                INSERT INTO users (username, password_hash, created_at, updated_at)
                VALUES (?, ?, {_now_sql()}, {_now_sql()})
                """,
                (username, hash_password(password)),
            )
            user_id = int(cursor.lastrowid)
            board_id = self._ensure_board(user_id)
            self._ensure_default_columns(board_id)
            self._ensure_default_cards(board_id)
            self._ensure_initial_snapshot(board_id)

        return {"username": username}

    def verify_credentials(self, username: str, password: str) -> bool:
        row = self.conn.execute(
            "SELECT password_hash FROM users WHERE username = ?", (username,)
        ).fetchone()
        if row is None or row["password_hash"] is None:
            return False
        return verify_password(password, row["password_hash"])

    def user_exists(self, username: str) -> bool:
        row = self.conn.execute(
            "SELECT 1 FROM users WHERE username = ?", (username,)
        ).fetchone()
        return row is not None

    def get_board(self, username: str, board_ref: str | None = None) -> dict:
        board_id = self._resolve_board_id(username, board_ref)
        return self._build_board_state(board_id)

    def list_boards(self, username: str) -> list[dict]:
        user_id = self._get_user_id(username)
        rows = self.conn.execute(
            "SELECT id, groupname FROM boards WHERE user_id = ? ORDER BY id",
            (user_id,),
        ).fetchall()
        return [
            {"id": f"board-{int(row['id'])}", "name": row["groupname"]} for row in rows
        ]

    def create_board(self, username: str, name: str) -> dict:
        user_id = self._get_user_id(username)
        clean_name = name.strip()
        if not clean_name:
            raise ValueError("Board name is required")

        with self.conn:
            existing = self.conn.execute(
                "SELECT 1 FROM boards WHERE user_id = ? AND groupname = ?",
                (user_id, clean_name),
            ).fetchone()
            if existing is not None:
                raise ValueError("A board with that name already exists")

            cursor = self.conn.execute(
                f"""
                INSERT INTO boards (user_id, groupname, created_at, updated_at)
                VALUES (?, ?, {_now_sql()}, {_now_sql()})
                """,
                (user_id, clean_name),
            )
            board_id = int(cursor.lastrowid)
            self._ensure_default_columns(board_id)
            self._ensure_initial_snapshot(board_id)

        return {"id": f"board-{board_id}", "name": clean_name}

    def rename_board(self, username: str, board_ref: str, name: str) -> dict:
        user_id = self._get_user_id(username)
        board_id = self._resolve_board_id(username, board_ref)
        clean_name = name.strip()
        if not clean_name:
            raise ValueError("Board name is required")

        with self.conn:
            conflict = self.conn.execute(
                "SELECT 1 FROM boards WHERE user_id = ? AND groupname = ? AND id != ?",
                (user_id, clean_name, board_id),
            ).fetchone()
            if conflict is not None:
                raise ValueError("A board with that name already exists")
            self.conn.execute(
                f"UPDATE boards SET groupname = ?, updated_at = {_now_sql()} WHERE id = ?",
                (clean_name, board_id),
            )

        return {"id": f"board-{board_id}", "name": clean_name}

    def delete_board(self, username: str, board_ref: str) -> list[dict]:
        user_id = self._get_user_id(username)
        board_id = self._resolve_board_id(username, board_ref)

        with self.conn:
            count_row = self.conn.execute(
                "SELECT COUNT(1) AS c FROM boards WHERE user_id = ?", (user_id,)
            ).fetchone()
            if int(count_row["c"]) <= 1:
                raise ValueError("Cannot delete the only board")
            self.conn.execute("DELETE FROM boards WHERE id = ?", (board_id,))

        return self.list_boards(username)

    def rename_column(
        self, username: str, column_ref: str, title: str, board_ref: str | None = None
    ) -> dict:
        board_id = self._resolve_board_id(username, board_ref)
        column_id = self._parse_ref(column_ref, "col")

        with self.conn:
            result = self.conn.execute(
                f"""
                UPDATE columns
                SET title = ?, updated_at = {_now_sql()}
                WHERE id = ? AND board_id = ?
                """,
                (title, column_id, board_id),
            )
            if result.rowcount == 0:
                raise ValueError("Column not found")
            self._save_snapshot(board_id, "rename_column")

        return self._build_board_state(board_id)

    def add_column(
        self, username: str, title: str, board_ref: str | None = None
    ) -> dict:
        board_id = self._resolve_board_id(username, board_ref)
        clean_title = title.strip()
        if not clean_title:
            raise ValueError("Column title is required")

        with self.conn:
            row = self.conn.execute(
                """
                SELECT COALESCE(MAX(position), -1) + 1 AS next_pos
                FROM columns
                WHERE board_id = ?
                """,
                (board_id,),
            ).fetchone()
            next_pos = int(row["next_pos"])
            # stable_key is only required to be unique within the board; a random
            # suffix avoids collisions without coordinating with existing keys.
            stable_key = f"custom_{secrets.token_hex(4)}"

            self.conn.execute(
                f"""
                INSERT INTO columns (board_id, stable_key, title, position, created_at, updated_at)
                VALUES (?, ?, ?, ?, {_now_sql()}, {_now_sql()})
                """,
                (board_id, stable_key, clean_title, next_pos),
            )
            self._save_snapshot(board_id, "add_column")

        return self._build_board_state(board_id)

    def delete_column(
        self, username: str, column_ref: str, board_ref: str | None = None
    ) -> dict:
        board_id = self._resolve_board_id(username, board_ref)
        column_id = self._parse_ref(column_ref, "col")

        with self.conn:
            count_row = self.conn.execute(
                "SELECT COUNT(1) AS c FROM columns WHERE board_id = ?", (board_id,)
            ).fetchone()
            if int(count_row["c"]) <= 1:
                raise ValueError("Cannot delete the only column")

            result = self.conn.execute(
                "DELETE FROM columns WHERE id = ? AND board_id = ?",
                (column_id, board_id),
            )
            if result.rowcount == 0:
                raise ValueError("Column not found")
            # Cards on the column are removed by ON DELETE CASCADE. Remaining
            # column positions may now have a gap, which is fine: reads order by
            # position and new columns always take MAX(position) + 1.
            self._save_snapshot(board_id, "delete_column")

        return self._build_board_state(board_id)

    def create_card(
        self,
        username: str,
        column_ref: str,
        title: str,
        details: str,
        board_ref: str | None = None,
    ) -> dict:
        board_id = self._resolve_board_id(username, board_ref)
        column_id = self._parse_ref(column_ref, "col")

        with self.conn:
            row = self.conn.execute(
                """
                SELECT COALESCE(MAX(position), -1) + 1 AS next_pos
                FROM cards
                WHERE column_id = ?
                """,
                (column_id,),
            ).fetchone()
            next_pos = int(row["next_pos"])

            self.conn.execute(
                f"""
                INSERT INTO cards (board_id, column_id, title, details, position, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, {_now_sql()}, {_now_sql()})
                """,
                (board_id, column_id, title, details or "No details yet.", next_pos),
            )
            self._save_snapshot(board_id, "create_card")

        return self._build_board_state(board_id)

    def update_card(
        self,
        username: str,
        card_ref: str,
        title: str | None,
        details: str | None,
        board_ref: str | None = None,
        *,
        priority: str | None = None,
        due_date: str | None = None,
        assignee: str | None = None,
        labels: list[str] | None = None,
    ) -> dict:
        board_id = self._resolve_board_id(username, board_ref)
        card_id = self._parse_ref(card_ref, "card")

        row = self.conn.execute(
            """
            SELECT title, details, priority, due_date, assignee, labels
            FROM cards
            WHERE id = ? AND board_id = ?
            """,
            (card_id, board_id),
        ).fetchone()
        if row is None:
            raise ValueError("Card not found")

        if priority is not None and priority not in VALID_PRIORITIES:
            raise ValueError("Invalid priority")

        next_title = title if title is not None else row["title"]
        next_details = details if details is not None else row["details"]
        next_priority = priority if priority is not None else row["priority"]
        next_due_date = due_date.strip() if due_date is not None else row["due_date"]
        next_assignee = assignee.strip() if assignee is not None else row["assignee"]
        next_labels = (
            _serialize_labels(labels) if labels is not None else row["labels"]
        )

        with self.conn:
            self.conn.execute(
                f"""
                UPDATE cards
                SET title = ?, details = ?, priority = ?, due_date = ?,
                    assignee = ?, labels = ?, updated_at = {_now_sql()}
                WHERE id = ? AND board_id = ?
                """,
                (
                    next_title,
                    next_details,
                    next_priority,
                    next_due_date,
                    next_assignee,
                    next_labels,
                    card_id,
                    board_id,
                ),
            )
            self._save_snapshot(board_id, "update_card")

        return self._build_board_state(board_id)

    def delete_card(
        self, username: str, card_ref: str, board_ref: str | None = None
    ) -> dict:
        board_id = self._resolve_board_id(username, board_ref)
        card_id = self._parse_ref(card_ref, "card")

        row = self.conn.execute(
            "SELECT column_id, position FROM cards WHERE id = ? AND board_id = ?",
            (card_id, board_id),
        ).fetchone()
        if row is None:
            raise ValueError("Card not found")

        column_id = int(row["column_id"])
        position = int(row["position"])

        with self.conn:
            self.conn.execute(
                "DELETE FROM cards WHERE id = ? AND board_id = ?",
                (card_id, board_id),
            )
            self.conn.execute(
                """
                UPDATE cards
                SET position = position - 1
                WHERE column_id = ? AND position > ?
                """,
                (column_id, position),
            )
            self._save_snapshot(board_id, "delete_card")

        return self._build_board_state(board_id)

    def move_card(
        self,
        username: str,
        card_ref: str,
        target_column_ref: str,
        target_index: int | None,
        board_ref: str | None = None,
    ) -> dict:
        board_id = self._resolve_board_id(username, board_ref)
        card_id = self._parse_ref(card_ref, "card")
        target_column_id = self._parse_ref(target_column_ref, "col")

        row = self.conn.execute(
            """
            SELECT id, column_id, position
            FROM cards
            WHERE id = ? AND board_id = ?
            """,
            (card_id, board_id),
        ).fetchone()
        if row is None:
            raise ValueError("Card not found")

        source_column_id = int(row["column_id"])
        source_position = int(row["position"])

        count_row = self.conn.execute(
            "SELECT COUNT(1) AS card_count FROM cards WHERE column_id = ?",
            (target_column_id,),
        ).fetchone()
        card_count = int(count_row["card_count"])
        if source_column_id == target_column_id:
            max_index = max(0, card_count - 1)
            insert_index = (
                max_index if target_index is None else max(0, min(target_index, max_index))
            )
        else:
            max_index = card_count
            insert_index = (
                max_index if target_index is None else max(0, min(target_index, max_index))
            )

        with self.conn:
            temp_offset = 1000000

            # Move the card out of normal position space first to avoid UNIQUE conflicts.
            self.conn.execute(
                """
                UPDATE cards
                SET position = -1
                WHERE id = ? AND board_id = ?
                """,
                (card_id, board_id),
            )

            self.conn.execute(
                """
                UPDATE cards
                SET position = position - 1
                WHERE column_id = ? AND position > ?
                """,
                (source_column_id, source_position),
            )

            self.conn.execute(
                """
                UPDATE cards
                SET position = position + ?
                WHERE column_id = ? AND position >= ?
                """,
                (temp_offset, target_column_id, insert_index),
            )

            self.conn.execute(
                """
                UPDATE cards
                SET position = position - ? + 1
                WHERE column_id = ? AND position >= ?
                """,
                (temp_offset, target_column_id, temp_offset),
            )

            self.conn.execute(
                """
                UPDATE cards
                SET column_id = ?, position = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                WHERE id = ? AND board_id = ?
                """,
                (target_column_id, insert_index, card_id, board_id),
            )

            self._save_snapshot(board_id, "move_card")

        return self._build_board_state(board_id)

    def apply_ai_operations(
        self, username: str, operations: list[object], board_ref: str | None = None
    ) -> dict:
        board_id = self._resolve_board_id(username, board_ref)

        with self.conn:
            for operation in operations:
                if isinstance(operation, CreateCardOperation):
                    self._create_card_internal(
                        board_id,
                        operation.column_id,
                        operation.title.strip(),
                        operation.details.strip(),
                    )
                elif isinstance(operation, UpdateCardOperation):
                    self._update_card_internal(
                        board_id,
                        operation.card_id,
                        operation.title.strip() if operation.title is not None else None,
                        operation.details.strip() if operation.details is not None else None,
                    )
                elif isinstance(operation, MoveCardOperation):
                    self._move_card_internal(
                        board_id,
                        operation.card_id,
                        operation.target_column_id,
                        operation.target_index,
                    )
                elif isinstance(operation, DeleteCardOperation):
                    self._delete_card_internal(board_id, operation.card_id)
                elif isinstance(operation, RenameColumnOperation):
                    self._rename_column_internal(
                        board_id,
                        operation.column_id,
                        operation.new_title.strip(),
                    )
                else:
                    raise ValueError("Unsupported AI operation")

            if operations:
                self._save_snapshot(board_id, "ai_operations")

        return self._build_board_state(board_id)

    def _rename_column_internal(self, board_id: int, column_ref: str, title: str) -> None:
        column_id = self._parse_ref(column_ref, "col")
        result = self.conn.execute(
            f"""
            UPDATE columns
            SET title = ?, updated_at = {_now_sql()}
            WHERE id = ? AND board_id = ?
            """,
            (title, column_id, board_id),
        )
        if result.rowcount == 0:
            raise ValueError("Column not found")

    def _create_card_internal(
        self,
        board_id: int,
        column_ref: str,
        title: str,
        details: str,
    ) -> None:
        column_id = self._parse_ref(column_ref, "col")
        column_row = self.conn.execute(
            "SELECT id FROM columns WHERE id = ? AND board_id = ?",
            (column_id, board_id),
        ).fetchone()
        if column_row is None:
            raise ValueError("Column not found")

        row = self.conn.execute(
            """
            SELECT COALESCE(MAX(position), -1) + 1 AS next_pos
            FROM cards
            WHERE column_id = ?
            """,
            (column_id,),
        ).fetchone()
        next_pos = int(row["next_pos"])

        self.conn.execute(
            f"""
            INSERT INTO cards (board_id, column_id, title, details, position, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, {_now_sql()}, {_now_sql()})
            """,
            (board_id, column_id, title, details or "No details yet.", next_pos),
        )

    def _update_card_internal(
        self,
        board_id: int,
        card_ref: str,
        title: str | None,
        details: str | None,
    ) -> None:
        card_id = self._parse_ref(card_ref, "card")
        row = self.conn.execute(
            "SELECT id, title, details FROM cards WHERE id = ? AND board_id = ?",
            (card_id, board_id),
        ).fetchone()
        if row is None:
            raise ValueError("Card not found")

        next_title = title if title is not None else row["title"]
        next_details = details if details is not None else row["details"]

        self.conn.execute(
            f"""
            UPDATE cards
            SET title = ?, details = ?, updated_at = {_now_sql()}
            WHERE id = ? AND board_id = ?
            """,
            (next_title, next_details, card_id, board_id),
        )

    def _delete_card_internal(self, board_id: int, card_ref: str) -> None:
        card_id = self._parse_ref(card_ref, "card")

        row = self.conn.execute(
            "SELECT column_id, position FROM cards WHERE id = ? AND board_id = ?",
            (card_id, board_id),
        ).fetchone()
        if row is None:
            raise ValueError("Card not found")

        column_id = int(row["column_id"])
        position = int(row["position"])

        self.conn.execute(
            "DELETE FROM cards WHERE id = ? AND board_id = ?",
            (card_id, board_id),
        )
        self.conn.execute(
            """
            UPDATE cards
            SET position = position - 1
            WHERE column_id = ? AND position > ?
            """,
            (column_id, position),
        )

    def _move_card_internal(
        self,
        board_id: int,
        card_ref: str,
        target_column_ref: str,
        target_index: int | None,
    ) -> None:
        card_id = self._parse_ref(card_ref, "card")
        target_column_id = self._parse_ref(target_column_ref, "col")

        target_column = self.conn.execute(
            "SELECT id FROM columns WHERE id = ? AND board_id = ?",
            (target_column_id, board_id),
        ).fetchone()
        if target_column is None:
            raise ValueError("Column not found")

        row = self.conn.execute(
            """
            SELECT id, column_id, position
            FROM cards
            WHERE id = ? AND board_id = ?
            """,
            (card_id, board_id),
        ).fetchone()
        if row is None:
            raise ValueError("Card not found")

        source_column_id = int(row["column_id"])
        source_position = int(row["position"])

        count_row = self.conn.execute(
            "SELECT COUNT(1) AS card_count FROM cards WHERE column_id = ?",
            (target_column_id,),
        ).fetchone()
        card_count = int(count_row["card_count"])
        if source_column_id == target_column_id:
            max_index = max(0, card_count - 1)
            insert_index = (
                max_index if target_index is None else max(0, min(target_index, max_index))
            )
        else:
            max_index = card_count
            insert_index = (
                max_index if target_index is None else max(0, min(target_index, max_index))
            )

        temp_offset = 1000000

        self.conn.execute(
            """
            UPDATE cards
            SET position = -1
            WHERE id = ? AND board_id = ?
            """,
            (card_id, board_id),
        )
        self.conn.execute(
            """
            UPDATE cards
            SET position = position - 1
            WHERE column_id = ? AND position > ?
            """,
            (source_column_id, source_position),
        )
        self.conn.execute(
            """
            UPDATE cards
            SET position = position + ?
            WHERE column_id = ? AND position >= ?
            """,
            (temp_offset, target_column_id, insert_index),
        )
        self.conn.execute(
            """
            UPDATE cards
            SET position = position - ? + 1
            WHERE column_id = ? AND position >= ?
            """,
            (temp_offset, target_column_id, temp_offset),
        )
        self.conn.execute(
            """
            UPDATE cards
            SET column_id = ?, position = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            WHERE id = ? AND board_id = ?
            """,
            (target_column_id, insert_index, card_id, board_id),
        )

    def _create_schema(self) -> None:
        with self.conn:
            self.conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS schema_version (
                  version INTEGER NOT NULL PRIMARY KEY,
                  applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                );

                CREATE TABLE IF NOT EXISTS users (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  username TEXT NOT NULL UNIQUE,
                  password_hash TEXT,
                  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                );

                CREATE TABLE IF NOT EXISTS boards (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  user_id INTEGER NOT NULL,
                  groupname TEXT NOT NULL,
                  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
                );

                CREATE UNIQUE INDEX IF NOT EXISTS ux_boards_user_id_groupname
                  ON boards(user_id, groupname);

                CREATE TABLE IF NOT EXISTS columns (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  board_id INTEGER NOT NULL,
                  stable_key TEXT NOT NULL,
                  title TEXT NOT NULL,
                  position INTEGER NOT NULL,
                  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                  FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE,
                  UNIQUE (board_id, stable_key),
                  UNIQUE (board_id, position)
                );

                CREATE INDEX IF NOT EXISTS ix_columns_board_id
                  ON columns(board_id);

                -- position is an ordering hint maintained by the application
                -- (reads always ORDER BY position). It is intentionally NOT
                -- declared UNIQUE: relative position shifts (e.g. "position - 1"
                -- on delete/move) would otherwise trip a transient UNIQUE
                -- collision mid-statement when positions are non-contiguous.
                CREATE TABLE IF NOT EXISTS cards (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  board_id INTEGER NOT NULL,
                  column_id INTEGER NOT NULL,
                  title TEXT NOT NULL,
                  details TEXT NOT NULL,
                  priority TEXT NOT NULL DEFAULT 'medium',
                  due_date TEXT NOT NULL DEFAULT '',
                  assignee TEXT NOT NULL DEFAULT '',
                  labels TEXT NOT NULL DEFAULT '[]',
                  position INTEGER NOT NULL,
                  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                  FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE,
                  FOREIGN KEY (column_id) REFERENCES columns(id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS ix_cards_board_id
                  ON cards(board_id);

                CREATE INDEX IF NOT EXISTS ix_cards_column_id
                  ON cards(column_id);

                CREATE TABLE IF NOT EXISTS board_snapshots (
                  id INTEGER PRIMARY KEY AUTOINCREMENT,
                  board_id INTEGER NOT NULL,
                  snapshot_json TEXT NOT NULL,
                  reason TEXT NOT NULL,
                  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
                  FOREIGN KEY (board_id) REFERENCES boards(id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS ix_snapshots_board_created
                  ON board_snapshots(board_id, created_at DESC);
                """
            )

    def _get_user_id(self, username: str) -> int:
        row = self.conn.execute(
            "SELECT id FROM users WHERE username = ?", (username,)
        ).fetchone()
        if row is None:
            raise ValueError("User not found")
        return int(row["id"])

    def _ensure_board(self, user_id: int) -> int:
        row = self.conn.execute(
            "SELECT id FROM boards WHERE user_id = ? ORDER BY id LIMIT 1", (user_id,)
        ).fetchone()
        if row is not None:
            return int(row["id"])

        cursor = self.conn.execute(
            f"""
            INSERT INTO boards (user_id, groupname, created_at, updated_at)
            VALUES (?, ?, {_now_sql()}, {_now_sql()})
            """,
            (user_id, "Primary Board"),
        )
        return int(cursor.lastrowid)

    def _ensure_default_columns(self, board_id: int) -> None:
        row = self.conn.execute(
            "SELECT COUNT(1) AS c FROM columns WHERE board_id = ?", (board_id,)
        ).fetchone()
        if int(row["c"]) > 0:
            return

        defaults = [
            ("backlog", "Backlog", 0),
            ("discovery", "Discovery", 1),
            ("in_progress", "In Progress", 2),
            ("review", "Review", 3),
            ("done", "Done", 4),
        ]

        for stable_key, title, position in defaults:
            self.conn.execute(
                f"""
                INSERT INTO columns (board_id, stable_key, title, position, created_at, updated_at)
                VALUES (?, ?, ?, ?, {_now_sql()}, {_now_sql()})
                """,
                (board_id, stable_key, title, position),
            )

    def _ensure_default_cards(self, board_id: int) -> None:
        row = self.conn.execute(
            "SELECT COUNT(1) AS c FROM cards WHERE board_id = ?", (board_id,)
        ).fetchone()
        if int(row["c"]) > 0:
            return

        columns = self.conn.execute(
            "SELECT id, stable_key FROM columns WHERE board_id = ?", (board_id,)
        ).fetchall()
        key_to_column_id = {row["stable_key"]: int(row["id"]) for row in columns}

        defaults = [
            (
                "backlog",
                0,
                "Align roadmap themes",
                "Draft quarterly themes with impact statements and metrics.",
            ),
            (
                "backlog",
                1,
                "Gather customer signals",
                "Review support tags, sales notes, and churn feedback.",
            ),
            (
                "discovery",
                0,
                "Prototype analytics view",
                "Sketch initial dashboard layout and key drill-downs.",
            ),
            (
                "in_progress",
                0,
                "Refine status language",
                "Standardize column labels and tone across the board.",
            ),
            (
                "in_progress",
                1,
                "Design card layout",
                "Add hierarchy and spacing for scanning dense lists.",
            ),
            (
                "review",
                0,
                "QA micro-interactions",
                "Verify hover, focus, and loading states.",
            ),
            (
                "done",
                0,
                "Ship marketing page",
                "Final copy approved and asset pack delivered.",
            ),
            (
                "done",
                1,
                "Close onboarding sprint",
                "Document release notes and share internally.",
            ),
        ]

        for key, position, title, details in defaults:
            self.conn.execute(
                f"""
                INSERT INTO cards (board_id, column_id, title, details, position, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, {_now_sql()}, {_now_sql()})
                """,
                (board_id, key_to_column_id[key], title, details, position),
            )

    def _ensure_initial_snapshot(self, board_id: int) -> None:
        row = self.conn.execute(
            "SELECT COUNT(1) AS c FROM board_snapshots WHERE board_id = ?", (board_id,)
        ).fetchone()
        if int(row["c"]) == 0:
            self._save_snapshot(board_id, "bootstrap")

    def _save_snapshot(self, board_id: int, reason: str) -> None:
        snapshot = self._build_board_state(board_id)
        self.conn.execute(
            """
            INSERT INTO board_snapshots (board_id, snapshot_json, reason)
            VALUES (?, ?, ?)
            """,
            (board_id, json.dumps(snapshot), reason),
        )

    def _build_board_state(self, board_id: int) -> dict:
        board_row = self.conn.execute(
            "SELECT id, groupname FROM boards WHERE id = ?", (board_id,)
        ).fetchone()

        columns_rows = self.conn.execute(
            """
            SELECT id, title
            FROM columns
            WHERE board_id = ?
            ORDER BY position
            """,
            (board_id,),
        ).fetchall()

        cards_rows = self.conn.execute(
            """
            SELECT id, column_id, title, details, priority, due_date, assignee, labels
            FROM cards
            WHERE board_id = ?
            ORDER BY column_id, position
            """,
            (board_id,),
        ).fetchall()

        cards: dict[str, dict] = {}
        card_ids_by_column: dict[int, list[str]] = {
            int(row["id"]): [] for row in columns_rows
        }

        for row in cards_rows:
            card_ref = f"card-{int(row['id'])}"
            cards[card_ref] = {
                "id": card_ref,
                "title": row["title"],
                "details": row["details"],
                "priority": row["priority"],
                "dueDate": row["due_date"],
                "assignee": row["assignee"],
                "labels": _parse_labels(row["labels"]),
            }
            card_ids_by_column[int(row["column_id"])].append(card_ref)

        columns: list[dict] = []
        for row in columns_rows:
            column_id = int(row["id"])
            columns.append(
                {
                    "id": f"col-{column_id}",
                    "title": row["title"],
                    "cardIds": card_ids_by_column[column_id],
                }
            )

        return {
            "id": f"board-{board_id}",
            "name": board_row["groupname"] if board_row is not None else "",
            "columns": columns,
            "cards": cards,
        }

    def _get_board_id_for_user(self, username: str) -> int:
        row = self.conn.execute(
            """
            SELECT b.id
            FROM boards b
            JOIN users u ON u.id = b.user_id
            WHERE u.username = ?
            ORDER BY b.id
            LIMIT 1
            """,
            (username,),
        ).fetchone()
        if row is None:
            raise ValueError("Board not found")
        return int(row["id"])

    def _resolve_board_id(self, username: str, board_ref: str | None) -> int:
        # No reference means operate on the user's first board (single-board
        # callers and backward compatibility).
        if board_ref is None:
            return self._get_board_id_for_user(username)

        board_id = self._parse_ref(board_ref, "board")
        user_id = self._get_user_id(username)
        row = self.conn.execute(
            "SELECT id FROM boards WHERE id = ? AND user_id = ?",
            (board_id, user_id),
        ).fetchone()
        if row is None:
            raise ValueError("Board not found")
        return board_id

    def _parse_ref(self, value: str, prefix: str) -> int:
        token = f"{prefix}-"
        if not value.startswith(token):
            raise ValueError(f"Invalid {prefix} id")
        raw = value.removeprefix(token)
        if not raw.isdigit():
            raise ValueError(f"Invalid {prefix} id")
        return int(raw)