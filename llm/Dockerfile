FROM public.ecr.aws/docker/library/python:3.11-slim

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY . .
USER nobody

ENV PORT=5001
EXPOSE $PORT
CMD exec uvicorn app:app --host "" --port $PORT

