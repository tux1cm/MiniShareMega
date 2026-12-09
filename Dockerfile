FROM node:22-bookworm-slim AS web
WORKDIR /app/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY web/ ./
RUN npm run build && npm run check

FROM rust:1-slim-bookworm AS rust
RUN apt-get update && apt-get install -y --no-install-recommends pkg-config libssl-dev build-essential && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY src/ src/
COPY web/public/ web/public/
COPY --from=web /app/web/public/vendor/ web/public/vendor/
RUN cargo build --release --locked

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 minishare
WORKDIR /app
COPY --from=rust /app/target/release/minishare-mega /app/minishare-mega
USER minishare
ENV MINISHARE_DATA_DIR=/home/minishare/data
ENV MINISHARE_BIND=0.0.0.0 MINISHARE_ALLOW_SETUP=false
EXPOSE 8788
ENTRYPOINT ["/app/minishare-mega"]
