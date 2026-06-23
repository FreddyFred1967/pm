import secrets

from fastapi.testclient import TestClient

from app.main import app


client = TestClient(app)


def _register() -> dict[str, str]:
    username = "boards_" + secrets.token_hex(4)
    body = client.post(
        "/api/auth/register",
        json={"username": username, "password": "password123"},
    ).json()
    return {"Authorization": f"Bearer {body['access_token']}"}


def test_new_user_starts_with_one_board() -> None:
    headers = _register()
    response = client.get("/api/boards", headers=headers)
    assert response.status_code == 200
    boards = response.json()["boards"]
    assert len(boards) == 1
    assert boards[0]["id"].startswith("board-")
    assert boards[0]["name"] == "Primary Board"


def test_create_additional_board_with_default_columns() -> None:
    headers = _register()
    created = client.post(
        "/api/boards", json={"name": "Marketing"}, headers=headers
    )
    assert created.status_code == 201
    board_id = created.json()["id"]
    assert created.json()["name"] == "Marketing"

    listing = client.get("/api/boards", headers=headers).json()["boards"]
    assert len(listing) == 2

    board = client.get(f"/api/board?board_id={board_id}", headers=headers).json()
    assert board["id"] == board_id
    assert board["name"] == "Marketing"
    assert len(board["columns"]) == 5


def test_duplicate_board_name_rejected() -> None:
    headers = _register()
    client.post("/api/boards", json={"name": "Roadmap"}, headers=headers)
    duplicate = client.post("/api/boards", json={"name": "Roadmap"}, headers=headers)
    assert duplicate.status_code == 400


def test_rename_board() -> None:
    headers = _register()
    board_id = client.post(
        "/api/boards", json={"name": "Old Name"}, headers=headers
    ).json()["id"]

    renamed = client.patch(
        "/api/boards/rename",
        json={"board_id": board_id, "name": "New Name"},
        headers=headers,
    )
    assert renamed.status_code == 200
    assert renamed.json()["name"] == "New Name"


def test_delete_board_and_cannot_delete_last() -> None:
    headers = _register()
    extra_id = client.post(
        "/api/boards", json={"name": "Disposable"}, headers=headers
    ).json()["id"]

    deleted = client.request(
        "DELETE", "/api/boards", json={"board_id": extra_id}, headers=headers
    )
    assert deleted.status_code == 200
    assert len(deleted.json()["boards"]) == 1

    remaining_id = deleted.json()["boards"][0]["id"]
    cannot_delete = client.request(
        "DELETE", "/api/boards", json={"board_id": remaining_id}, headers=headers
    )
    assert cannot_delete.status_code == 400


def test_cards_are_isolated_per_board() -> None:
    headers = _register()
    primary = client.get("/api/board", headers=headers).json()
    primary_id = primary["id"]
    secondary_id = client.post(
        "/api/boards", json={"name": "Second"}, headers=headers
    ).json()["id"]

    secondary = client.get(
        f"/api/board?board_id={secondary_id}", headers=headers
    ).json()
    column_id = secondary["columns"][0]["id"]

    client.post(
        "/api/board/cards",
        json={
            "column_id": column_id,
            "title": "Second board card",
            "details": "",
            "board_id": secondary_id,
        },
        headers=headers,
    )

    primary_after = client.get(
        f"/api/board?board_id={primary_id}", headers=headers
    ).json()
    titles = [card["title"] for card in primary_after["cards"].values()]
    assert "Second board card" not in titles

    secondary_after = client.get(
        f"/api/board?board_id={secondary_id}", headers=headers
    ).json()
    titles = [card["title"] for card in secondary_after["cards"].values()]
    assert "Second board card" in titles


def test_cannot_access_another_users_board() -> None:
    owner_headers = _register()
    owner_board_id = client.post(
        "/api/boards", json={"name": "Private"}, headers=owner_headers
    ).json()["id"]

    intruder_headers = _register()
    response = client.get(
        f"/api/board?board_id={owner_board_id}", headers=intruder_headers
    )
    assert response.status_code == 404
