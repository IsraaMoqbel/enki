# Enki's site: the app built with Vite, served by Caddy, which passes /api to the compile server (deploy/Caddyfile).
# compose.prod.yaml builds it from the repository root, so the server needs only Docker, not Node.
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM caddy:2.11.6-alpine
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /app/dist /srv
