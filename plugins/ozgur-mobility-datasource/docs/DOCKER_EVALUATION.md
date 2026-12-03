# Evaluation: running the WebSocket server in Docker (option O5)

**Status:** evaluation only. No Docker file was added, and the shared `docker-compose.yml` was not
changed. If the team wants container support, the files proposed in §4 can be added in an approved step.

## 1. Current set-up

| Component   | Runs                                                                                                                 | Started with                                                                |
| ----------- | -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Grafana     | Docker container `mis233-grafana` (shared `docker-compose.yml` plus a personal override that binds `127.0.0.1:3000`) | `docker compose -f docker-compose.yml -f ~/Projects/mis233-local.yml up -d` |
| ws-server   | Node.js 24 on the Mac                                                                                                | `cd ws-server && npm start`                                                 |
| Plugin code | Loaded by Grafana from `plugins/`, executed in the **browser**                                                       | —                                                                           |

## 2. The key point: the browser connects, not Grafana

The plugin is frontend-only. The WebSocket to `ws://127.0.0.1:8080/v1/stream` is opened by the browser
on the Mac, not by the Grafana container. Consequences:

- The current set-up needs **no Docker change**: the browser reaches the server on the Mac directly.
- If the server runs in a container, its port must be **published to the host**, because the browser
  connects to the host. A private network between the containers would not help.
- The Grafana container never needs to reach the server, so no `depends_on` is required, and no
  Docker service name such as `ws://ws-server:8080` may be used as the endpoint: the browser cannot
  resolve container names.

## 3. Requirements for a containerised server

| Requirement                                       | Why                                                                              | How                                                                                    |
| ------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Listen on all interfaces **inside** the container | `127.0.0.1` inside a container is not reachable through a published port         | `WS_HOST=0.0.0.0`. The server logs its non-loopback warning, which is expected here    |
| Publish on the host's loopback only               | Keeps the unauthenticated service off the network                                | `ports: ["127.0.0.1:8080:8080"]`, never `"8080:8080"`                                  |
| Origin allow-list unchanged                       | The browser's origin is still `http://localhost:3000` or `http://127.0.0.1:3000` | The defaults of `ALLOWED_ORIGINS` already fit                                          |
| Reproducible image                                | The same Node version as development                                             | A pinned base image such as `node:24-alpine`, `npm ci --omit=dev` and `ignore-scripts` |
| Health check                                      | Docker can report readiness                                                      | `GET /healthz` with Node's built-in `fetch` (no curl in Alpine)                        |
| Graceful stop                                     | Clients receive close code 1001                                                  | Docker sends SIGTERM, which the server already handles                                 |
| Not root                                          | Least privilege                                                                  | `USER node` in the image                                                               |

## 4. Proposed files (not created)

All of them would live in `ws-server/`, so the shared compose file stays unchanged.

`ws-server/Dockerfile`:

```dockerfile
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc tsconfig.json tsconfig.build.json ./
RUN npm ci
COPY src ./src
RUN npm run build

FROM node:24-alpine
ENV NODE_ENV=production WS_HOST=0.0.0.0 WS_PORT=8080
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "dist/index.js"]
```

`ws-server/compose.ws.yml` (an overlay file, used together with the shared file):

```yaml
services:
  ws-server:
    build: ./ws-server # paths are relative to the first compose file (repository root)
    container_name: mis233-ws-server
    ports:
      - '127.0.0.1:8080:8080'
    environment:
      LOG_LEVEL: info
    restart: unless-stopped
```

Start everything:

```bash
docker compose -f docker-compose.yml -f ~/Projects/mis233-local.yml -f ws-server/compose.ws.yml up -d --build
```

The contract files are inside `ws-server/src/contract/`, so they are included in the image by `COPY src`.
The `.dockerignore` would exclude `node_modules`, `dist`, `coverage` and logs.

## 5. Assessment

| Aspect              | Native Node.js (current)                             | Container (proposed)                                                                                   |
| ------------------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Set-up for the team | Node 24 required                                     | Only Docker required                                                                                   |
| Demo visibility     | Server log in a Terminal window; stop with Ctrl + C  | `docker logs -f mis233-ws-server`; stop with `docker stop`                                             |
| Security            | Loopback by default                                  | Safe only with the `127.0.0.1:` port prefix; inside the container the server listens on all interfaces |
| Development loop    | `npm run dev` restarts on change                     | Rebuild the image after each change                                                                    |
| Tests               | Jest and Playwright start their own server processes | Unchanged; the container is not used by the tests                                                      |
| Shared files        | none changed                                         | none changed (separate overlay file)                                                                   |

**Recommendation.** Keep the native server for development, testing and the recorded demo: stopping
and restarting it in a visible Terminal shows the recovery behaviour most clearly. Add the container
files only if a teammate needs to run the stack without Node.js. That would be a small, separately
approved change in `ws-server/` (three files and a README section), tested with a build, `/healthz` and
one end-to-end run against the container.

## 6. Note on the plugin's scaffold compose file

`plugins/ozgur-mobility-datasource/docker-compose.yaml` and `npm run server` come from the Grafana
plugin template. They start a **second** Grafana (container `ozgur-mobility-datasource`) on port 3000,
published on all interfaces. This project does not use them. Running them would collide with
`mis233-grafana` on port 3000. Use the shared compose file with the personal override instead.
