FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY server.mjs store.mjs views.mjs style.css ./
RUN mkdir /data && chown node:node /data
USER node
CMD ["node", "server.mjs"]
