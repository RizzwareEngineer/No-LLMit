FROM public.ecr.aws/docker/library/golang:1.25-alpine AS builder

WORKDIR /app
COPY go.mod go.sum ./
RUN go mod download
COPY . .
ARG RAILWAY_GIT_COMMIT_SHA
ARG ENGINE_COMMIT=$RAILWAY_GIT_COMMIT_SHA
RUN test -n "$ENGINE_COMMIT" || echo "warning: no ENGINE_COMMIT or RAILWAY_GIT_COMMIT_SHA build arg, hand records will carry an empty engine_commit" >&2
RUN CGO_ENABLED=0 GOOS=linux go build -ldflags "-X github.com/rizzwareengineer/no-LLMit/engine/api.engineCommit=$ENGINE_COMMIT" -o server .

FROM public.ecr.aws/docker/library/alpine:latest
RUN apk --no-cache add ca-certificates
WORKDIR /app
COPY --from=builder /app/server .
RUN mkdir data && chown nobody data
USER nobody
EXPOSE 8080
CMD ["./server"]

