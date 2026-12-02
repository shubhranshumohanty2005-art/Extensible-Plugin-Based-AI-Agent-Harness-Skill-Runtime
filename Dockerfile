# syntax=docker/dockerfile:1
FROM node:22-alpine AS base
RUN apk add --no-cache python3 make g++ git
RUN npm install -g pnpm@12.25.1
WORKDIR /app

FROM base AS build
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/store/package.json packages/store/package.json
COPY packages/auth/package.json packages/auth/package.json
COPY packages/sandbox/package.json packages/sandbox/package.json
COPY packages/skills/package.json packages/skills/package.json
COPY packages/core/package.json packages/core/package.json
COPY packages/server/package.json packages/server/package.json
COPY packages/web/package.json packages/web/package.json

RUN pnpm install --frozen-lockfile

COPY packages packages
COPY plugins plugins
COPY skills skills
COPY samples samples
COPY docs/screenshots/studio-dag.png docs/screenshots/studio-dag.png
COPY harness.config.ts ./

RUN pnpm -r build && CI=true pnpm prune --prod

FROM node:22-alpine AS runtime
RUN apk upgrade --no-cache \
    && apk add --no-cache git \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3100 \
    DB_PATH=/app/data/harness.db \
    SANDBOX_MODE=local

COPY --from=build /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/plugins ./plugins
COPY --from=build /app/skills ./skills
COPY --from=build /app/samples ./samples
COPY --from=build /app/harness.config.ts ./

RUN mkdir -p /app/data /app/workspaces && chown -R node:node /app
USER node

VOLUME ["/app/data"]
EXPOSE 3100

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3100/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "packages/server/dist/bin.js"]
