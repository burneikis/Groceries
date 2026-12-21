FROM node:22-alpine AS frontend-build

WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm install
COPY frontend/ ./
RUN npm run build

FROM node:22-alpine AS backend-build

RUN apk add --no-cache python3 make g++
WORKDIR /app/backend
COPY backend/package*.json ./
RUN npm install --production

FROM node:22-alpine

WORKDIR /app
COPY backend/ ./
COPY --from=backend-build /app/backend/node_modules ./node_modules
COPY --from=frontend-build /app/frontend/dist ./public

# Command-line access for people and agents: `docker exec groceries groceries list`
RUN chmod +x bin/groceries.js && ln -s /app/bin/groceries.js /usr/local/bin/groceries

ENV NODE_ENV=production
ENV PORT=3000
ENV DATABASE_PATH=./data/grocery.db

EXPOSE 3000

CMD ["node", "src/server.js"]
