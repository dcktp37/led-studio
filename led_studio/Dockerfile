FROM python:3.13-alpine
LABEL io.hass.type="addon" io.hass.name="LED Studio" io.hass.version="0.1.0-alpha.7" io.hass.arch="amd64|aarch64"
WORKDIR /app
COPY server.py govee.py ./
COPY web/ ./web/
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
EXPOSE 8099
CMD ["python", "-u", "/app/server.py"]
