FROM node:22-slim
WORKDIR /app
COPY backend/ ./backend/
ENV NODE_ENV=production
EXPOSE 8080
CMD ["node", "backend/server.js"]
