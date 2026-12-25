FROM node:20-bookworm-slim

# ca-certificates é necessário para o binário cloudflared validar TLS ao baixar e abrir o túnel
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /srv/app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY src ./src
COPY bancos ./bancos
COPY scripts ./scripts

# Na Shard Cloud, o volume persistente é montado em /app.
# Por isso o código fica em /srv/app e os dados/bancos/binário cloudflared ficam em /app/*.
ENV NODE_ENV=production
ENV PORT=80
ENV ADMIN_PORT=80
ENV ADMIN_HOST=0.0.0.0
ENV DATA_DIR=/app/data
ENV BANCOS_DIR=/app/bancos
ENV CLOUDFLARE_TUNNEL=true

EXPOSE 80

CMD ["node", "src/index.js"]
