FROM node:24-slim AS build

WORKDIR /app

# VITE_* vars injected as build args — Vite reads them from process.env.
# To add a new VITE_ var: add it to .env, then add ARG line here.
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY

ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL
ENV VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY

COPY package.json package-lock.json* ./
RUN npm install

COPY . .
RUN npm run build

FROM node:24-slim AS serve

RUN npm install -g serve
WORKDIR /app

COPY --from=build /app/dist ./dist

EXPOSE 3000

CMD ["serve", "-s", "dist", "-l", "3000"]
