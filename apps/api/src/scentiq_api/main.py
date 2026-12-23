from collections.abc import AsyncIterator, Iterator, Mapping
from contextlib import asynccontextmanager
from threading import Event, Thread
from time import perf_counter

from azure.core.exceptions import AzureError
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session
from starlette.exceptions import HTTPException as StarletteHTTPException

from scentiq_api.api import create_v1_router
from scentiq_api.auth import SigningKeyResolver
from scentiq_api.config import Settings
from scentiq_api.database import (
    DatabaseProbe,
    create_database_engine,
    create_database_probe,
    create_session_factory,
    dispose_database_probe,
    instrument_queries,
    query_stats,
)
from scentiq_api.errors import (
    ApiError,
    handle_api_error,
    handle_http_exception,
    handle_validation_error,
)
from scentiq_api.health import create_health_router
from scentiq_api.integrations.calendar import CalendarProvider
from scentiq_api.integrations.weather import WeatherProvider
from scentiq_api.logging import (
    RequestLoggingMiddleware,
    configure_runtime_logging,
    diagnostic_logger,
    format_runtime_event,
)
from scentiq_api.services.cutouts import load_stored
from scentiq_api.services.shelves import keep_warm
from scentiq_api.storage.images import image_storage


def create_app(
    settings: Settings | None = None,
    database_probe: DatabaseProbe | None = None,
    signing_key_resolver: SigningKeyResolver | None = None,
    weather_provider: WeatherProvider | None = None,
    calendar_providers: Mapping[str, CalendarProvider] | None = None,
) -> FastAPI:
    resolved_settings = settings or Settings()
    owns_database_probe = database_probe is None
    resolved_database_probe = (
        create_database_probe(resolved_settings.database_url_value)
        if database_probe is None
        else database_probe
    )
    database_engine = create_database_engine(resolved_settings.database_url_value)
    instrument_queries(database_engine)
    session_factory = create_session_factory(database_engine)

    def get_session() -> Iterator[Session]:
        if (stats := query_stats.get()) is not None:
            stats.dispatch_ms = (perf_counter() - stats.started) * 1000
        with session_factory() as session:
            try:
                yield session
            except Exception:
                session.rollback()
                raise

    def warming_failed() -> None:
        diagnostic_logger.error(format_runtime_event("shelves_refresh_failed", "ERROR"))

    def load_cutouts() -> None:
        """The stored pictures stay as they are when this fails; the next start tries again."""
        try:
            with session_factory() as session:
                summary = load_stored(session, image_storage(resolved_settings))
        except ApiError:
            return  # No image storage is set up, as on a developer's machine.
        except (AzureError, OSError, SQLAlchemyError, ValueError) as error:
            diagnostic_logger.error(
                format_runtime_event("cutouts_load_failed", "ERROR", error=type(error).__name__)
            )
            return
        diagnostic_logger.info(format_runtime_event("cutouts_loaded", "INFO", **(summary or {})))

    def prepare(stop: Event) -> None:
        # Pictures first, so the shared shelves are built with them.
        load_cutouts()
        keep_warm(session_factory, stop, warming_failed)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        configure_runtime_logging()
        stop = Event()
        if resolved_settings.environment != "test":
            Thread(
                target=prepare,
                args=(stop,),
                name="prepare",
                daemon=True,
            ).start()
        try:
            yield
        finally:
            stop.set()
            database_engine.dispose()
            if owns_database_probe:
                dispose_database_probe(resolved_database_probe)

    application = FastAPI(lifespan=lifespan)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=resolved_settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    application.add_middleware(RequestLoggingMiddleware)

    @application.exception_handler(SQLAlchemyError)
    async def handle_database_error(request: Request, _: Exception) -> JSONResponse:
        diagnostic_logger.error(
            format_runtime_event(
                "database_request_failed",
                "ERROR",
                method=request.method,
                path=request.url.path,
            )
        )
        return JSONResponse(
            status_code=500,
            content={"code": "internal_error", "message": "Internal server error"},
        )

    # Every failure leaves through the same {code, message, field_errors?,
    # request_id} envelope, whichever layer raised it.
    application.add_exception_handler(ApiError, handle_api_error)
    application.add_exception_handler(RequestValidationError, handle_validation_error)
    application.add_exception_handler(StarletteHTTPException, handle_http_exception)

    application.include_router(create_health_router(resolved_database_probe))
    application.include_router(
        create_v1_router(
            get_session,
            resolved_settings,
            signing_key_resolver,
            weather_provider,
            calendar_providers,
        )
    )
    return application


app = create_app()
