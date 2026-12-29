# --- Builder stage ---
FROM node:24-bookworm-slim AS builder

RUN apt-get update && apt-get install -y \
    python3 \
    make \
    g++ \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY packages ./packages

WORKDIR /app/apps/web

COPY apps/web/package*.json ./

ARG NEXT_PUBLIC_BASE_URL
ARG NEXT_PUBLIC_GRAPHQL_HTTP
ARG NEXT_PUBLIC_GRAPHQL_WS
ARG NEXT_PUBLIC_GRAPHQL_WS_SECURE_PATH
ARG NEXT_PUBLIC_BMS_BANK_RECONCILIATION_ENABLED
ARG NEXT_PUBLIC_GOOGLE_CLIENT_ID

ARG NEXT_PUBLIC_FACEBOOK_APP_ID
ARG NEXT_PUBLIC_SUPPORT_URL
ARG NEXT_PUBLIC_SUPPORT_TO_EMAIL

ARG COOKIE_SECURE
ARG WEB_NAME

ARG DEBUG_LOG
ARG DB_LOG
ARG DB_LOG_LEVELS

ARG TARGETARCH
ARG NEXT_BUILD_CPUS=2
ARG NODE_BUILD_MAX_OLD_SPACE_SIZE=4096
ARG NEXT_SERVER_SOURCE_MAPS=0

ENV NEXT_PUBLIC_BASE_URL=$NEXT_PUBLIC_BASE_URL
ENV NEXT_PUBLIC_GRAPHQL_HTTP=$NEXT_PUBLIC_GRAPHQL_HTTP
ENV NEXT_PUBLIC_GRAPHQL_WS=$NEXT_PUBLIC_GRAPHQL_WS
ENV NEXT_PUBLIC_GRAPHQL_WS_SECURE_PATH=$NEXT_PUBLIC_GRAPHQL_WS_SECURE_PATH
ENV NEXT_PUBLIC_BMS_BANK_RECONCILIATION_ENABLED=$NEXT_PUBLIC_BMS_BANK_RECONCILIATION_ENABLED
ENV NEXT_PUBLIC_GOOGLE_CLIENT_ID=$NEXT_PUBLIC_GOOGLE_CLIENT_ID

ENV NEXT_PUBLIC_FACEBOOK_APP_ID=$NEXT_PUBLIC_FACEBOOK_APP_ID
ENV NEXT_PUBLIC_SUPPORT_URL=$NEXT_PUBLIC_SUPPORT_URL
ENV NEXT_PUBLIC_SUPPORT_TO_EMAIL=$NEXT_PUBLIC_SUPPORT_TO_EMAIL

ENV COOKIE_SECURE=$COOKIE_SECURE
ENV WEB_NAME=$WEB_NAME

ENV DEBUG_LOG=$DEBUG_LOG
ENV DB_LOG=$DB_LOG
ENV DB_LOG_LEVELS=$DB_LOG_LEVELS

RUN npm ci --include=optional

RUN cd /app/packages/realtime && npm ci --omit=dev

RUN case "$TARGETARCH" in \
      arm64) sharp_cpu=arm64 ;; \
      amd64) sharp_cpu=x64 ;; \
      *) echo "Unsupported Docker target architecture: $TARGETARCH" >&2; exit 1 ;; \
    esac \
 && npm install --os=linux --cpu="$sharp_cpu" sharp@0.35.5 --force --ignore-scripts=false --no-save
RUN npm rebuild sharp --force || true

COPY apps/web ./

# Build concurrency and V8 heap are build-host policy, not runtime settings. Production hosts that
# cannot consume prebuilt images can lower both without editing a tracked Dockerfile.
ENV NEXT_BUILD_CPUS=$NEXT_BUILD_CPUS
# "1" names source lines in error logs but needs more than 6.5 GB free while compiling.
ENV NEXT_SERVER_SOURCE_MAPS=$NEXT_SERVER_SOURCE_MAPS
ENV NODE_OPTIONS=--max-old-space-size=$NODE_BUILD_MAX_OLD_SPACE_SIZE
ENV NEXT_TELEMETRY_DISABLED=1

# The runner takes this folder whole. The build's own packages (compiler, type checker, browser test
# tools), cache and trace files stay behind; the packages the app runs with come from "deps".
RUN npm run build \
 && rm -rf node_modules .next/cache/webpack .next/trace .next/trace-build .next/types

# --- Runtime packages ---
# Depends on the lockfile only, so releases with the same packages share one layer on the server.
FROM node:24-bookworm-slim AS deps
WORKDIR /app/apps/web
COPY apps/web/package*.json ./
# The Next.js compiler and the source maps of libraries are never read by the running server.
# tsx stays: Retail Local runs its provisioning scripts from this image.
RUN npm ci --omit=dev --include=optional --ignore-scripts \
 && rm -rf node_modules/@next/swc-* \
 && find node_modules -name '*.map' -type f -delete \
 && node -e "require('sharp')" \
 && node --import tsx -e ""

# Scheduler uses this Dockerfile but does not compile Next.js or carry database code.
# Node 24 runs the shared Redis client's erasable TypeScript directly.
FROM node:24-bookworm-slim AS scheduler
WORKDIR /app/apps/web
COPY apps/web/package*.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY apps/web/lib/cache.ts ./lib/cache.ts
COPY apps/web/scheduler ./scheduler
COPY apps/web/scheduler.mjs ./scheduler.mjs
ARG BMS_SOURCE_COMMIT=unknown
LABEL org.opencontainers.image.revision=$BMS_SOURCE_COMMIT
ENV NODE_ENV=production
USER node
CMD ["node", "scheduler.mjs"]

# --- Runner stage ---
FROM node:24-bookworm-slim AS runner

# Publishing BMS Kiosk installers verifies Authenticode against the system CA
# bundle. Missing verifier or trust roots fail closed and keep releases in draft.
RUN apt-get update && apt-get install -y --no-install-recommends osslsigncode ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app/apps/web

# Before anything that changes with a commit, so this layer stays the same.
COPY --from=deps /app/apps/web/node_modules ./node_modules

ARG BMS_SOURCE_COMMIT=unknown
LABEL org.opencontainers.image.revision=$BMS_SOURCE_COMMIT
# Digest of the NEXT_PUBLIC_* values compiled into the browser bundle, never the values. The deploy script
# builds again when they no longer match .env.prod, because the commit alone does not show it.
ARG BMS_PUBLIC_CONFIG_DIGEST=unknown
LABEL bms.public-config=$BMS_PUBLIC_CONFIG_DIGEST
# Readable by the process, so every server log row names the commit it came from.
ENV BMS_SOURCE_COMMIT=$BMS_SOURCE_COMMIT

ENV NODE_ENV=production

COPY --from=builder /app/apps/web ./
COPY --from=builder /app/packages /app/packages
COPY db /app/db

EXPOSE 3000

CMD ["npm", "run", "start"]
