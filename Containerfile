FROM docker.io/library/node:24-bookworm-slim

ENV NODE_ENV=production HOST=0.0.0.0 PORT=3210 DATA_DIR=/data
WORKDIR /app
RUN install -d -m 0700 -o node -g node /data
COPY package.json server.mjs game.mjs awards.mjs photos.mjs content.mjs facts.mjs ./
COPY public/ ./public/

USER node
VOLUME ["/data"]
EXPOSE 3210/tcp
CMD ["node", "server.mjs"]
