FROM node:20-alpine

ENV NODE_ENV=production
ENV PORT=8790
WORKDIR /app

COPY package.json server.js ./
COPY public ./public

USER node
EXPOSE 8790

CMD ["node", "server.js"]
