# The PWA, built and served by Caddy with HTTPS, which also proxies /v1 to the API
# (stage 7.4). Build from the repository root:
#   docker build -f infra/docker/web.Dockerfile -t setorsampah-web .
FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NPM_CONFIG_UPDATE_NOTIFIER=false NPM_CONFIG_FUND=false
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN npm ci --workspace @setorsampah/web --include=dev --no-audit
COPY packages/shared packages/shared
COPY apps/web apps/web
# Map tiles for production (stage 7.5): a provider whose terms allow the traffic.
ARG VITE_TILE_URL=
ARG VITE_TILE_ATTRIBUTION=
ENV VITE_TILE_URL=$VITE_TILE_URL VITE_TILE_ATTRIBUTION=$VITE_TILE_ATTRIBUTION
# svelte-kit sync writes .svelte-kit/tsconfig.json, which apps/web/tsconfig.json extends.
RUN cd apps/web && npx svelte-kit sync && npm run build

FROM caddy:2-alpine
COPY infra/docker/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/apps/web/build /srv
EXPOSE 80 443
