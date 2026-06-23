from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator


# Ignore (rather than forbid) unexpected keys: the model occasionally emits
# stray keys that are irrelevant to the operation type (for example a made-up
# card_id on a create_card). Dropping them keeps otherwise-valid operations
# usable; required fields are still enforced per operation type.
class _BaseModel(BaseModel):
    model_config = ConfigDict(extra="ignore")


class CreateCardOperation(_BaseModel):
    type: Literal["create_card"]
    column_id: str
    title: str
    details: str = ""

    @model_validator(mode="after")
    def _validate_strings(self) -> "CreateCardOperation":
        if not self.column_id.strip():
            raise ValueError("column_id is required")
        if not self.title.strip():
            raise ValueError("title is required")
        return self


class UpdateCardOperation(_BaseModel):
    type: Literal["update_card"]
    card_id: str
    title: str | None = None
    details: str | None = None

    @model_validator(mode="after")
    def _validate_fields(self) -> "UpdateCardOperation":
        if not self.card_id.strip():
            raise ValueError("card_id is required")
        if self.title is None and self.details is None:
            raise ValueError("at least one of title or details is required")
        if self.title is not None and not self.title.strip():
            raise ValueError("title cannot be blank")
        return self


class MoveCardOperation(_BaseModel):
    type: Literal["move_card"]
    card_id: str
    target_column_id: str
    target_index: int | None = None

    @model_validator(mode="after")
    def _validate_fields(self) -> "MoveCardOperation":
        if not self.card_id.strip():
            raise ValueError("card_id is required")
        if not self.target_column_id.strip():
            raise ValueError("target_column_id is required")
        if self.target_index is not None and self.target_index < 0:
            raise ValueError("target_index cannot be negative")
        return self


class DeleteCardOperation(_BaseModel):
    type: Literal["delete_card"]
    card_id: str

    @model_validator(mode="after")
    def _validate_fields(self) -> "DeleteCardOperation":
        if not self.card_id.strip():
            raise ValueError("card_id is required")
        return self


class RenameColumnOperation(_BaseModel):
    type: Literal["rename_column"]
    column_id: str
    new_title: str

    @model_validator(mode="after")
    def _validate_fields(self) -> "RenameColumnOperation":
        if not self.column_id.strip():
            raise ValueError("column_id is required")
        if not self.new_title.strip():
            raise ValueError("new_title is required")
        return self


BoardOperation = Annotated[
    CreateCardOperation
    | UpdateCardOperation
    | MoveCardOperation
    | DeleteCardOperation
    | RenameColumnOperation,
    Field(discriminator="type"),
]


class AIStructuredBoardResponse(_BaseModel):
    assistant_message: str
    operations: list[BoardOperation] = Field(default_factory=list)

    @model_validator(mode="after")
    def _validate_fields(self) -> "AIStructuredBoardResponse":
        if not self.assistant_message.strip():
            raise ValueError("assistant_message is required")
        return self


def parse_structured_ai_response(payload: object) -> AIStructuredBoardResponse:
    try:
        return AIStructuredBoardResponse.model_validate(payload)
    except ValidationError as exc:
        raise ValueError("Invalid structured AI response") from exc