# Node 24 runs the TypeScript as it is, and there are no packages to install.
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
COPY collector ./collector
COPY src ./src
COPY web ./web
EXPOSE 8787
CMD ["node", "src/start.ts"]
