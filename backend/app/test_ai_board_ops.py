import json
import subprocess
import sys
from pathlib import Path

from fastapi.testclient import TestClient

from app.ai_board_ops import parse_structured_ai_response
from app.main import ACCESS_TOKEN, app, store


client = TestClient(app)
store.bootstrap()


def _auth_headers() -> dict[str, str]:
    return {"Authorization": f"Bearer {ACCESS_TOKEN}"}


def _board() -> dict:
    response = client.get("/api/board", headers=_auth_headers())
    assert response.status_code == 200
    return response.json()


def test_structured_schema_validation_accepts_and_rejects() -> None:
    valid = {
        "assistant_message": "Done.",
        "operations": [
            {
                "type": "create_card",
                "column_id": "col-1",
                "title": "New Task",
                "details": "Details",
            }
        ],
    }
    parsed = parse_structured_ai_response(valid)
    assert parsed.assistant_message == "Done."
    assert len(parsed.operations) == 1

    invalid = {
        "assistant_message": "Bad",
        "operations": [
            {
                "type": "move_card",
                "card_id": "card-1",
                "target_index": 1,
            }
        ],
    }
    try:
        parse_structured_ai_response(invalid)
    except ValueError:
        pass
    else:
        assert False, "Expected invalid structured payload to raise ValueError"


def test_create_card_ignores_stray_card_id() -> None:
    # The model sometimes invents a card_id on a create_card. The extra key
    # must be dropped rather than rejected.
    parsed = parse_structured_ai_response(
        {
            "assistant_message": "Created.",
            "operations": [
                {
                    "type": "create_card",
                    "column_id": "col-1",
                    "card_id": "card-2",
                    "title": "New Task",
                    "details": "Details",
                }
            ],
        }
    )
    operation = parsed.operations[0]
    assert operation.type == "create_card"
    assert not hasattr(operation, "card_id")


def test_each_operation_type_mutates_board() -> None:
    board_before = _board()
    source_column = board_before["columns"][0]
    target_column = board_before["columns"][1]
    source_card_id = source_column["cardIds"][0]

    created = store.apply_ai_operations(
        "user",
        parse_structured_ai_response(
            {
                "assistant_message": "Created.",
                "operations": [
                    {
                        "type": "create_card",
                        "column_id": source_column["id"],
                        "title": "AI Added",
                        "details": "From AI",
                    }
                ],
            }
        ).operations,
    )
    created_card_id = next(
        card_id
        for card_id, card in created["cards"].items()
        if card["title"] == "AI Added"
    )

    updated = store.apply_ai_operations(
        "user",
        parse_structured_ai_response(
            {
                "assistant_message": "Updated.",
                "operations": [
                    {
                        "type": "update_card",
                        "card_id": source_card_id,
                        "title": "Renamed by AI",
                    }
                ],
            }
        ).operations,
    )

    moved = store.apply_ai_operations(
        "user",
        parse_structured_ai_response(
            {
                "assistant_message": "Moved.",
                "operations": [
                    {
                        "type": "move_card",
                        "card_id": source_card_id,
                        "target_column_id": target_column["id"],
                        "target_index": 0,
                    }
                ],
            }
        ).operations,
    )

    renamed = store.apply_ai_operations(
        "user",
        parse_structured_ai_response(
            {
                "assistant_message": "Renamed.",
                "operations": [
                    {
                        "type": "rename_column",
                        "column_id": target_column["id"],
                        "new_title": "AI Review",
                    }
                ],
            }
        ).operations,
    )

    deleted = store.apply_ai_operations(
        "user",
        parse_structured_ai_response(
            {
                "assistant_message": "Deleted.",
                "operations": [
                    {
                        "type": "delete_card",
                        "card_id": created_card_id,
                    }
                ],
            }
        ).operations,
    )

    assert updated["cards"][source_card_id]["title"] == "Renamed by AI"
    moved_target = next(c for c in moved["columns"] if c["id"] == target_column["id"])
    assert moved_target["cardIds"][0] == source_card_id
    renamed_target = next(c for c in renamed["columns"] if c["id"] == target_column["id"])
    assert renamed_target["title"] == "AI Review"
    assert created_card_id not in deleted["cards"]


def test_malformed_operation_payloads_are_rejected_and_rolled_back() -> None:
    board_before = _board()
    col_id = board_before["columns"][0]["id"]

    operations = parse_structured_ai_response(
        {
            "assistant_message": "Try updates.",
            "operations": [
                {
                    "type": "create_card",
                    "column_id": col_id,
                    "title": "Should Roll Back",
                    "details": "temp",
                },
                {
                    "type": "move_card",
                    "card_id": "card-999999",
                    "target_column_id": col_id,
                    "target_index": 0,
                },
            ],
        }
    ).operations

    try:
        store.apply_ai_operations("user", operations)
    except ValueError:
        pass
    else:
        assert False, "Expected malformed operation to be rejected"

    board_after = _board()
    assert board_after == board_before


def test_chat_history_resets_when_session_restarts() -> None:
    backend_root = Path(__file__).resolve().parents[1]

    script = """
import json
import app.main as main
main.chat_history_by_user['user'] = [
    {'role': 'user', 'content': 'hello'},
    {'role': 'assistant', 'content': 'hi'},
]
print(json.dumps({'history_size': len(main.chat_history_by_user.get('user', []))}))
""".strip()
    output = subprocess.check_output(
        [sys.executable, "-c", script],
        text=True,
        cwd=backend_root,
    ).strip()
    parsed = json.loads(output)
    assert parsed["history_size"] == 2

    script_fresh = """
import json
import app.main as main
print(json.dumps({'history_size': len(main.chat_history_by_user.get('user', []))}))
""".strip()
    output_fresh = subprocess.check_output(
        [sys.executable, "-c", script_fresh],
        text=True,
        cwd=backend_root,
    ).strip()
    parsed_fresh = json.loads(output_fresh)
    assert parsed_fresh["history_size"] == 0


def test_integration_ai_response_updates_persisted_board(monkeypatch) -> None:
    board_before = _board()
    col_id = board_before["columns"][0]["id"]

    async def fake_prompt_messages_for_json(messages):
        assert isinstance(messages, list)
        return {
            "assistant_message": "Added one card.",
            "operations": [
                {
                    "type": "create_card",
                    "column_id": col_id,
                    "title": "Persisted AI Card",
                    "details": "generated",
                }
            ],
        }

    monkeypatch.setattr(
        "app.main.ai_service.prompt_messages_for_json",
        fake_prompt_messages_for_json,
    )

    response = client.post(
        "/api/ai/board-ops",
        json={"message": "Please add a card"},
        headers=_auth_headers(),
    )

    assert response.status_code == 200
    body = response.json()
    assert body["assistant_message"] == "Added one card."
    assert body["operations"][0]["type"] == "create_card"

    persisted_board = _board()
    assert any(
        card["title"] == "Persisted AI Card"
        for card in persisted_board["cards"].values()
    )