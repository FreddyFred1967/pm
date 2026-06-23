import secrets

from fastapi.testclient import TestClient

from app.main import app
from app.security import hash_password, verify_password


client = TestClient(app)


def _unique_username() -> str:
    return "user_" + secrets.token_hex(4)


def test_password_hash_roundtrip() -> None:
    encoded = hash_password("s3cret-pass")
    assert encoded != "s3cret-pass"
    assert verify_password("s3cret-pass", encoded)
    assert not verify_password("wrong", encoded)


def test_password_verify_rejects_malformed_hash() -> None:
    assert not verify_password("anything", "not-a-valid-hash")


def test_register_creates_user_with_token_and_board() -> None:
    username = _unique_username()
    response = client.post(
        "/api/auth/register",
        json={"username": username, "password": "password123"},
    )
    assert response.status_code == 201
    body = response.json()
    assert body["username"] == username
    assert len(body["access_token"]) > 10

    headers = {"Authorization": f"Bearer {body['access_token']}"}
    session = client.get("/api/auth/session", headers=headers)
    assert session.status_code == 200
    assert session.json()["username"] == username

    board = client.get("/api/board", headers=headers)
    assert board.status_code == 200
    assert len(board.json()["columns"]) == 5


def test_register_rejects_duplicate_username() -> None:
    username = _unique_username()
    first = client.post(
        "/api/auth/register",
        json={"username": username, "password": "password123"},
    )
    assert first.status_code == 201

    duplicate = client.post(
        "/api/auth/register",
        json={"username": username, "password": "password123"},
    )
    assert duplicate.status_code == 409


def test_register_validates_username_and_password_length() -> None:
    short_user = client.post(
        "/api/auth/register",
        json={"username": "ab", "password": "password123"},
    )
    assert short_user.status_code == 400

    short_password = client.post(
        "/api/auth/register",
        json={"username": _unique_username(), "password": "123"},
    )
    assert short_password.status_code == 400


def test_login_with_registered_credentials() -> None:
    username = _unique_username()
    client.post(
        "/api/auth/register",
        json={"username": username, "password": "password123"},
    )

    good = client.post(
        "/api/auth/login",
        json={"username": username, "password": "password123"},
    )
    assert good.status_code == 200
    assert good.json()["username"] == username

    bad = client.post(
        "/api/auth/login",
        json={"username": username, "password": "wrong-password"},
    )
    assert bad.status_code == 401


def test_logout_invalidates_token() -> None:
    username = _unique_username()
    registered = client.post(
        "/api/auth/register",
        json={"username": username, "password": "password123"},
    ).json()
    headers = {"Authorization": f"Bearer {registered['access_token']}"}

    assert client.get("/api/auth/session", headers=headers).status_code == 200

    logout = client.post("/api/auth/logout", headers=headers)
    assert logout.status_code == 200

    assert client.get("/api/auth/session", headers=headers).status_code == 401


def test_users_have_isolated_boards() -> None:
    alice = client.post(
        "/api/auth/register",
        json={"username": _unique_username(), "password": "password123"},
    ).json()
    bob = client.post(
        "/api/auth/register",
        json={"username": _unique_username(), "password": "password123"},
    ).json()

    alice_headers = {"Authorization": f"Bearer {alice['access_token']}"}
    bob_headers = {"Authorization": f"Bearer {bob['access_token']}"}

    alice_board = client.get("/api/board", headers=alice_headers).json()
    column_id = alice_board["columns"][0]["id"]
    client.post(
        "/api/board/cards",
        json={"column_id": column_id, "title": "Alice only card", "details": ""},
        headers=alice_headers,
    )

    bob_board = client.get("/api/board", headers=bob_headers).json()
    bob_titles = [card["title"] for card in bob_board["cards"].values()]
    assert "Alice only card" not in bob_titles
