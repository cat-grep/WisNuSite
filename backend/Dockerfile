# GDAL and numpy come from the same pinned image the import pipeline uses.
FROM ghcr.io/osgeo/gdal:ubuntu-small-3.12.0
RUN apt-get update && apt-get install -y --no-install-recommends python3-pip \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt constraints.txt .
# constraints.txt pins the transitive packages too.
RUN pip install --no-cache-dir --break-system-packages -r requirements.txt -c constraints.txt
COPY app ./app
COPY tests ./tests
RUN useradd --create-home appuser
USER appuser
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
