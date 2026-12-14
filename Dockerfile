# ── Build stage ──
FROM node:22-bookworm-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/print-agent/package.json apps/print-agent/
RUN npm ci
COPY . .
RUN npm run build -w packages/shared && npm run build -w apps/server && npm run build -w apps/web

# ── Runtime stage ──
FROM node:22-bookworm-slim
ENV NODE_ENV=production TZ=Asia/Bangkok
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates tzdata && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY apps/print-agent/package.json apps/print-agent/
RUN npm ci --omit=dev -w apps/server --include-workspace-root=false && npm cache clean --force
COPY --from=build /app/apps/server/dist apps/server/dist
COPY --from=build /app/apps/server/prisma apps/server/prisma
COPY --from=build /app/apps/web/dist apps/web/dist
COPY --from=build /app/node_modules/.prisma node_modules/.prisma
COPY docker/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh && mkdir -p /data/uploads /data/backups && chown -R node:node /data /app/apps/server
USER node
WORKDIR /app/apps/server
ENV PORT=3000 HOST=0.0.0.0 UPLOAD_DIR=/data/uploads BACKUP_DIR=/data/backups WEB_DIST_DIR=/app/apps/web/dist
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/entrypoint.sh"]
