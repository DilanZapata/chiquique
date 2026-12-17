FROM node:22-alpine
WORKDIR /app
COPY server.js index.html ./
ENV NODE_ENV=production PORT=80 DATA_DIR=/data
VOLUME /data
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1/api/session >/dev/null || exit 1
CMD ["node", "server.js"]
