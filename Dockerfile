# One build context for every image: the apps import the workspace packages from their dist/.
FROM node:24.16.0-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/database/package.json packages/database/
COPY packages/notifications/package.json packages/notifications/
COPY packages/url-safety/package.json packages/url-safety/
COPY apps/backend-api/package.json apps/backend-api/
COPY apps/worker/package.json apps/worker/
COPY apps/frontend/package.json apps/frontend/
RUN npm ci --workspace=@statpulse/api --workspace=@statpulse/worker --include-workspace-root

FROM deps AS build
COPY tsconfig.json ./
COPY packages packages
COPY apps/backend-api apps/backend-api
COPY apps/worker apps/worker
RUN npm run build --workspace=@statpulse/database --workspace=@statpulse/url-safety \
      --workspace=@statpulse/notifications --workspace=@statpulse/api --workspace=@statpulse/worker

FROM build AS migrate
WORKDIR /app/packages/database
USER node
CMD ["npx", "prisma", "migrate", "deploy"]

FROM node:24.16.0-bookworm-slim AS prod-deps
WORKDIR /app
COPY --from=deps /app/package.json /app/package-lock.json ./
COPY --from=deps /app/packages packages
COPY --from=deps /app/apps apps
RUN npm ci --omit=dev --workspace=@statpulse/api --workspace=@statpulse/worker && npm cache clean --force
COPY --from=build /app/packages/database/dist packages/database/dist
COPY --from=build /app/packages/notifications/dist packages/notifications/dist
COPY --from=build /app/packages/url-safety/dist packages/url-safety/dist

FROM node:24.16.0-bookworm-slim AS runtime
ENV NODE_ENV=production NODE_OPTIONS=--max-old-space-size=384
WORKDIR /app
COPY --from=prod-deps /app .
USER node

FROM runtime AS api
COPY --from=build /app/apps/backend-api/dist apps/backend-api/dist
WORKDIR /app/apps/backend-api
EXPOSE 3001
CMD ["node", "dist/index.js"]

FROM runtime AS worker
COPY --from=build /app/apps/worker/dist apps/worker/dist
WORKDIR /app/apps/worker
EXPOSE 3002
CMD ["node", "dist/index.js"]

FROM postgres:15-alpine AS backup
RUN apk add --no-cache aws-cli
COPY infra/backup/backup.sh /backup.sh
USER postgres
ENTRYPOINT ["/backup.sh"]
