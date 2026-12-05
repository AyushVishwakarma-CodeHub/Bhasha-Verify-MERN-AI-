import hmac
from typing import Annotated

from fastapi import Depends, Header, HTTPException, status

from app.core.config import Settings, get_settings


def verify_internal_secret(
    x_internal_secret: Annotated[
        str | None, Header(alias="X-Internal-Secret")
    ] = None,
    settings: Annotated[Settings, Depends(get_settings)] = None,  # type: ignore[assignment]
) -> None:
    """
    Authenticates internal requests arriving from the Node.js API gateway.
    Uses constant-time comparison and rejects unconfigured production secrets.
    """
    expected = settings.internal_service_secret
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "INTERNAL_AUTH_UNCONFIGURED",
                "message": "INTERNAL_SERVICE_SECRET is not configured on ai-service.",
            },
        )

    if not x_internal_secret or not hmac.compare_digest(
        x_internal_secret.encode("utf-8"),
        expected.encode("utf-8"),
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={
                "code": "UNAUTHORIZED_INTERNAL_CALL",
                "message": "Invalid or missing X-Internal-Secret header.",
            },
        )

