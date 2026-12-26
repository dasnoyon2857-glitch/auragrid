FROM node:22-bookworm-slim

WORKDIR /app

# Install Chromium system dependencies required by Playwright
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    fonts-noto-color-emoji \
    fonts-noto-core \
    fonts-lohit-beng \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm ci

# Install Playwright Chromium browser matching the exact installed playwright version
RUN npx playwright install chromium --with-deps

COPY . .

# Build the React frontend into dist/
RUN npm run build

# Persistent volume for SQLite DB, isolated Chromium profiles, and generated images
ENV DATA_DIR=/data
ENV PORT=3000
ENV NODE_ENV=production
VOLUME ["/data"]

EXPOSE 3000

CMD ["node", "server.ts"]
