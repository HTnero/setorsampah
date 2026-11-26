# The API, the worker and the migration runner: one image, three commands (stage 7.4).
# Build from the repository root:
#   docker build -f infra/docker/api.Dockerfile -t setorsampah-api .
FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false
WORKDIR /app

# Dependencies first, so source changes don't reinstall them. The API runs its
# TypeScript with tsx, so the workspace's dev dependencies are installed too.
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --workspace @setorsampah/api --include=dev --no-audit \
    && npm cache clean --force

COPY packages/shared packages/shared
COPY apps/api apps/api
COPY db db

USER node
EXPOSE 3000
# Override with the worker or the migration runner in docker-compose.prod.yml.
CMD ["node_modules/.bin/tsx", "apps/api/src/server.ts"]
