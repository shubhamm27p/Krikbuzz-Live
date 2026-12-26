FROM node:22-alpine
WORKDIR /app

COPY package.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/

RUN npm install --workspace=@krikbuzz/shared --workspace=@krikbuzz/api

COPY packages/shared packages/shared
COPY apps/api apps/api

RUN npm -w @krikbuzz/shared run build && npm -w @krikbuzz/api run build

EXPOSE 4001
CMD ["node", "apps/api/dist/server.js"]
