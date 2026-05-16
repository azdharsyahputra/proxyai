FROM oven/bun:1-slim

WORKDIR /app

# Copy dependency files
COPY package*.json ./

# Install dependencies pakai Bun (lebih cepet!)
RUN bun install

# Copy semua file kode
COPY . .

# Tidak perlu tsc! Bun jalanin TS langsung.
# Pastikan config.json ada
RUN if [ ! -f config.json ]; then echo "{}" > config.json; fi

EXPOSE 18766

# Jalankan pakai Bun
CMD ["bun", "run", "src/server.ts"]
