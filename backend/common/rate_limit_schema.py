"""Describe middleware admission responses on every documented API operation."""


def add_rate_limit_responses(result, generator, request, public):
    body = {
        "application/json": {
            "schema": {
                "type": "object",
                "required": ["detail"],
                "properties": {"detail": {"type": "string"}},
            },
        },
    }
    for path, item in result.get("paths", {}).items():
        if not path.startswith("/api/v1/"):
            continue
        for method, operation in item.items():
            if method not in {"get", "post", "put", "patch", "delete", "head", "options"}:
                continue
            operation.setdefault("responses", {}).setdefault(
                "429",
                {
                    "description": "Rate limit exceeded; retry after the indicated seconds.",
                    "headers": {
                        "Retry-After": {
                            "required": True,
                            "schema": {"type": "integer", "minimum": 1},
                        },
                    },
                    "content": body,
                },
            )
            operation["responses"].setdefault(
                "503",
                {
                    "description": "Service or security counter backend unavailable.",
                    "content": body,
                },
            )
    return result
