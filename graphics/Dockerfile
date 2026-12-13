FROM node:24.19.0-bookworm-slim@sha256:e5a8dee7bc1e6a215d224a7ef8206f7e77271bc3cabd5febf2beafac0674f174
RUN apt-get update && apt-get install -y --no-install-recommends libasound2 libatk-bridge2.0-0 libcups2 libdrm2 libgbm1 libgtk-3-0 libnss3 libxcomposite1 libxdamage1 libxfixes3 libxkbcommon0 libxrandr2 libvulkan1 fonts-liberation && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/prism
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY worker.mjs ./
COPY tools ./tools
RUN chmod -R a+rX /opt/prism
ENV HOME=/tmp TZ=UTC
USER node
ENTRYPOINT ["node","/opt/prism/worker.mjs"]
