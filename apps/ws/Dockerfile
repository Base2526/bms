FROM node:24-bookworm-slim

WORKDIR /app

# Copy manifests first so source edits keep the dependency layers cached.
COPY apps/ws/package*.json ./apps/ws/
COPY packages/realtime/package*.json ./packages/realtime/
COPY packages/graphql-core/package*.json ./packages/graphql-core/

# Nothing here is compiled, so no toolchain and no development packages. tsx is a runtime dependency.
RUN npm --prefix ./apps/ws ci --omit=dev \
 && npm --prefix ./packages/realtime ci --omit=dev \
 && npm --prefix ./packages/graphql-core ci --omit=dev

# The gateway only imports these three source trees. Keeping the build context
# narrow avoids transferring the web/mobile workspaces and local artifacts.
COPY apps/ws ./apps/ws
COPY packages/realtime ./packages/realtime
COPY packages/graphql-core ./packages/graphql-core

WORKDIR /app/apps/ws

ENV NODE_ENV=production

# Last, so a new commit does not rebuild the dependency layers above.
ARG BMS_SOURCE_COMMIT=unknown
LABEL org.opencontainers.image.revision=$BMS_SOURCE_COMMIT
# Readable by the process, so every server log row names the commit it came from.
ENV BMS_SOURCE_COMMIT=$BMS_SOURCE_COMMIT

EXPOSE 8080

# Node itself must be the first process. Under "npm run start" the stop signal never reached ws.ts, so
# clients were cut off instead of being told to reconnect.
CMD ["node", "--import", "tsx", "src/ws.ts"]
