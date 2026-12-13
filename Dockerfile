# Recova: one container serving the console, the API, Twilio webhooks and the voice bridge.
FROM node:22-slim AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PORT=8080
WORKDIR /app/backend
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ .
COPY --from=web /web/dist /app/frontend/dist
# Fresh demo portfolio on every start; SQLite lives in the container.
CMD python manage.py migrate --noinput && python manage.py seed && \
    exec uvicorn server:app --host 0.0.0.0 --port ${PORT} --ws-ping-interval 20
