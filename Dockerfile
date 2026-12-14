# Dependencies come from bun.lock, which AI Studio keeps in sync with package.json.
FROM oven/bun:1 AS bun

FROM node:24-slim AS build
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY . .
RUN npm run build

FROM node:24-slim
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
ENV NODE_ENV=production
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production && rm -rf /root/.bun /usr/local/bin/bun
COPY --from=build /app/dist ./dist
COPY server.ts ./
COPY server ./server
USER node
CMD ["node", "server.ts"]
