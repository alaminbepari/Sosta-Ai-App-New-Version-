FROM node:22-bookworm-slim

WORKDIR /app

# Install Python 3 (for Code Execution) and minimal system tools
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

# Install Playwright Chromium & OS dependencies for Visual Browser Testing
RUN npx playwright install chromium --with-deps

COPY . .

# Build frontend bundle
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["npm", "start"]
