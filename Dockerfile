# Stage 1: Build frontend (dist/) and bundle production server (server.mjs)
FROM node:26-slim AS builder
WORKDIR /app

COPY package.json ./
RUN npm install --no-audit --no-fund

COPY . .
RUN npm run build:prod

# Stage 2: Install production runtime dependencies only
FROM node:26-slim AS prod-deps
WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

# Stage 3: Minimal non-root runtime image
FROM node:26-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    WA_AUTH_DIR=/data/whatsapp-auth

RUN mkdir -p /data/whatsapp-auth && chown -R node:node /data/whatsapp-auth

COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/dist/ ./dist/
COPY --from=builder --chown=node:node /app/skills/ ./skills/
COPY --from=builder --chown=node:node /app/server.mjs ./server.mjs
COPY --from=builder --chown=node:node /app/package.json ./package.json
COPY --from=builder --chown=node:node /app/firebase-applet-config.json ./firebase-applet-config.json

VOLUME ["/data/whatsapp-auth"]
USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => { if (!r.ok) process.exit(1); }).catch(() => process.exit(1));"]

CMD ["node", "server.mjs"]
