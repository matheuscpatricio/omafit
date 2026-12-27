# Omafit Sales CRM — single Railway service (rootDirectory: /crm).
# Builds the backend and, when crm/web exists (PR-2), the web app too.
FROM node:22-alpine AS builder
WORKDIR /app
ARG SUPABASE_URL
ARG SUPABASE_ANON_KEY
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY server ./server
RUN npm run build
# Copy the rest of the context (crm/web may or may not exist yet).
COPY . .
RUN if [ -f web/package.json ]; then \
      cd web && (npm ci || npm install) && \
      VITE_SUPABASE_URL="${VITE_SUPABASE_URL:-$SUPABASE_URL}" \
      VITE_SUPABASE_ANON_KEY="${VITE_SUPABASE_ANON_KEY:-$SUPABASE_ANON_KEY}" \
      npm run build; \
    else \
      mkdir -p /app/web/dist && echo "crm/web not present; serving API only"; \
    fi

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
ENV CRM_WEB_DIST=/app/web/dist
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/web/dist ./web/dist
EXPOSE 3000
CMD ["node", "dist/server/src/index.js"]
