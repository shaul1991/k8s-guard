FROM node:latest
WORKDIR /app
COPY . .
ENV JWT_SECRET=dev_secret_exposed
CMD ["node", "server.js"]
