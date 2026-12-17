FROM python:3.13-alpine
LABEL io.hass.type="addon" io.hass.name="LED Studio" io.hass.version="0.2.0-alpha.2" io.hass.arch="amd64|aarch64"
WORKDIR /app
COPY server.py govee.py ./
COPY web/ ./web/
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
EXPOSE 8099
CMD ["python", "-u", "/app/server.py"]
