FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
# Lets `docker compose exec backend npm run race-demo` work without installing anything locally.
COPY scripts/race-demo.ts ./scripts/
USER node
EXPOSE 3000
# Run node directly, not through npm, so that it receives SIGTERM and can shut down cleanly.
CMD ["node", "dist/server.js"]
