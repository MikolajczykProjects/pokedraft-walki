# Official Pokémon Showdown server software + the PokéDraft hand-off plugin. Listens on $PORT (default 8000), plain HTTP: the host adds HTTPS.
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /ps
ARG PS_COMMIT=afbe26a9c78cc285ce394a07bd4b69607ef8b91b
RUN git init -q . && git remote add origin https://github.com/smogon/pokemon-showdown.git && git fetch -q --depth 1 origin $PS_COMMIT && git checkout -q FETCH_HEAD \
 && npm install --omit=dev --omit=optional --no-audit --no-fund
COPY pokedraft.ts server/chat-plugins/pokedraft.ts
COPY config-pokedraft.js /tmp/config-pokedraft.js
RUN cat config/config-example.js /tmp/config-pokedraft.js > config/config.js
RUN node build
ENV NODE_ENV=production
CMD ["sh", "-c", "node pokemon-showdown start --skip-build ${PORT:-8000}"]
