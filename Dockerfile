FROM node:22.16.0-bookworm-slim AS frontend
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/index.html frontend/tsconfig*.json frontend/vite.config.ts ./
COPY frontend/build ./build
COPY frontend/src ./src
COPY frontend/public ./public
RUN npm run build

FROM caddy:2.10.2 AS caddy
FROM python:3.13.5-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    DJANGO_SETTINGS_MODULE=config.railway_settings
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgdal32 libgeos-c1v5 libproj25 gosu ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 bims && useradd --uid 10001 --gid bims --create-home bims
WORKDIR /app/backend
COPY backend/requirements.lock backend/requirements-security.txt backend/requirements-production.txt ./
RUN pip install --no-cache-dir -r requirements-production.txt
RUN python -c "from django.contrib.gis.gdal import GDAL_VERSION; from django.contrib.gis.geos import geos_version; print(GDAL_VERSION, geos_version())"
COPY backend/ ./
COPY --from=frontend /build/frontend/dist /srv/frontend
COPY --from=caddy /usr/bin/caddy /usr/bin/caddy
COPY infra/railway/ /app/deploy/
RUN python -c "from pathlib import Path; assert b'\r' not in Path('/app/deploy/entrypoint.sh').read_bytes(), 'Deployment entrypoint requires LF'"
RUN chmod 755 /app/deploy/entrypoint.sh && mkdir -p /data/private-media \
    && chown bims:bims /data/private-media
ENTRYPOINT ["/app/deploy/entrypoint.sh"]

