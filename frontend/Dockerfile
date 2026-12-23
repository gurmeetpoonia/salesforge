FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# Vite reads VITE_* at build time (.env is excluded by .dockerignore)
ARG VITE_GOOGLE_CLIENT_ID
ENV VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID
RUN npm run build

FROM nginx:1.27-alpine
COPY --from=builder /app/dist /usr/share/nginx/html
# nginx fills ${PORT} and ${BACKEND_URL} into this template at start (defaults suit docker compose;
# on Railway PORT is injected and BACKEND_URL=http://<backend service>.railway.internal:3000).
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
ENV PORT=80 \
    BACKEND_URL=http://backend:3000 \
    NGINX_ENVSUBST_FILTER="^(PORT|BACKEND_URL)$"
EXPOSE 80
