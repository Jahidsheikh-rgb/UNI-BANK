FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY src ./src
COPY scripts ./scripts
# Run as an unprivileged user; /data is the persistent upload volume.
RUN mkdir -p /data/uploads && chown -R node:node /app /data
USER node
ENV UPLOAD_DIR=/data/uploads
EXPOSE 5000
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:5000/health || exit 1
CMD ["node", "src/server.js"]
