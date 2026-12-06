# The real game (task 04). Build context is the repo root:
#   git archive HEAD | docker build -f deploy/Dockerfile -t hakaton-game:<sha> --build-arg VERSION=<sha> -
# Same base image as the backup container (deploy/compose.yml), so both open
# the event table with the same SQLite and share image layers on the server.
FROM node:22.23.5-alpine AS build
WORKDIR /src
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
COPY package.json package-lock.json ./
COPY contract/package.json contract/
COPY sim/package.json sim/
COPY server/package.json server/
COPY client/package.json client/
COPY tablet/package.json tablet/
COPY operator/package.json operator/
COPY tools/package.json tools/
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:22.23.5-alpine
ARG VERSION=dev
ENV APP_VERSION=$VERSION \
    NODE_ENV=production \
    PORT=8080 \
    DATA_DIR=/data \
    STATIC_DIR=/app/web \
    CONTENT_DIR=/app/content
WORKDIR /app
COPY --from=build /src/server/dist/main.mjs ./server.mjs
COPY --from=build /src/dist/web ./web
COPY --from=build /src/content ./content

# The named volume takes this ownership on first mount (uid 1000, "node").
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8080

HEALTHCHECK --interval=5s --timeout=2s --start-period=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.mjs"]
