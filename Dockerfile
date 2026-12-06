FROM node:22-alpine

WORKDIR /app
COPY package.json hackathon.config.json server.mjs ./
COPY lib ./lib
COPY public ./public
COPY snapshots ./snapshots

ENV HOST=0.0.0.0
ENV PORT=4173
EXPOSE 4173

CMD ["npm", "start"]
