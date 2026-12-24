"""Suppress credential-bearing locals throughout production request tracebacks."""

from collections.abc import Iterable, Mapping
from types import FrameType

from django.http import HttpRequest
from django.views.debug import SafeExceptionReporterFilter


class CredentialExceptionReporterFilter(SafeExceptionReporterFilter):
    """Decorators cannot cover copies held by framework/caller stack frames."""

    def credential_request(self, request: HttpRequest | None) -> bool:
        path = getattr(request, "path_info", "")
        return self.is_active(request) and (
            path.startswith("/api/v1/auth/") or path.startswith("/api/v1/administration/")
        )

    def get_traceback_frame_variables(
        self, request: HttpRequest | None, tb_frame: FrameType
    ) -> Iterable[tuple[str, object]]:
        if self.credential_request(request):
            return [(name, self.cleansed_substitute) for name in tb_frame.f_locals]
        return super().get_traceback_frame_variables(request, tb_frame)

    def get_post_parameters(self, request: HttpRequest | None) -> Mapping[str, object]:
        if self.credential_request(request):
            return {name: self.cleansed_substitute for name in request.POST}
        return super().get_post_parameters(request)
