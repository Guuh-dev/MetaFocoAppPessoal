# Stage 0: Reproducible dependency install from the official lockfile (matches CI).
FROM oven/bun:1.4.0-slim AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

FROM oven/bun:1.4.0-slim AS prod-deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# Stage 1: Build frontend (dist/) and bundle production server (server.mjs)
FROM node:22-slim AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json bun.lock ./

COPY . .

# Forward optional build-time Vite config (used by staging to isolate Firebase & API origin)
ARG VITE_FIREBASE_ENV=""
ARG VITE_FIREBASE_PROJECT_ID=""
ARG VITE_FIREBASE_API_KEY=""
ARG VITE_FIREBASE_AUTH_DOMAIN=""
ARG VITE_FIREBASE_APP_ID=""
ARG VITE_FIREBASE_FIRESTORE_DATABASE_ID=""
ARG VITE_FIREBASE_STORAGE_BUCKET=""
ARG VITE_FIREBASE_MESSAGING_SENDER_ID=""
ARG VITE_FIREBASE_MEASUREMENT_ID=""
ARG VITE_API_BASE_URL=""

ENV VITE_FIREBASE_ENV=$VITE_FIREBASE_ENV \
    VITE_FIREBASE_PROJECT_ID=$VITE_FIREBASE_PROJECT_ID \
    VITE_FIREBASE_API_KEY=$VITE_FIREBASE_API_KEY \
    VITE_FIREBASE_AUTH_DOMAIN=$VITE_FIREBASE_AUTH_DOMAIN \
    VITE_FIREBASE_APP_ID=$VITE_FIREBASE_APP_ID \
    VITE_FIREBASE_FIRESTORE_DATABASE_ID=$VITE_FIREBASE_FIRESTORE_DATABASE_ID \
    VITE_FIREBASE_STORAGE_BUCKET=$VITE_FIREBASE_STORAGE_BUCKET \
    VITE_FIREBASE_MESSAGING_SENDER_ID=$VITE_FIREBASE_MESSAGING_SENDER_ID \
    VITE_FIREBASE_MEASUREMENT_ID=$VITE_FIREBASE_MEASUREMENT_ID \
    VITE_API_BASE_URL=$VITE_API_BASE_URL

# Fail closed at build time if staging is requested without an isolated Firebase project
RUN node --input-type=module -e "import fs from 'node:fs'; if ((process.env.VITE_FIREBASE_ENV || '').trim().toLowerCase() === 'staging') { const req = ['VITE_FIREBASE_PROJECT_ID','VITE_FIREBASE_API_KEY','VITE_FIREBASE_AUTH_DOMAIN','VITE_FIREBASE_APP_ID']; const missing = req.filter((k) => !(process.env[k] || '').trim()); if (missing.length) { console.error('FIREBASE_STAGING_CONFIG_MISSING:', missing.join(', ')); process.exit(1); } const prod = JSON.parse(fs.readFileSync('firebase-applet-config.json', 'utf8')); if ((process.env.VITE_FIREBASE_PROJECT_ID || '').trim() === String(prod.projectId || '').trim()) { console.error('FIREBASE_STAGING_MUST_BE_ISOLATED'); process.exit(1); } }"

RUN npm run build:prod

# Stage 3: Minimal non-root runtime image
FROM node:22-slim AS runner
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
