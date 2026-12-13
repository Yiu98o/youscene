FROM node:20-alpine
# ffmpeg مطلوب لوضع "الحركة السينمائية" (اختياري — شيل السطر لو مش عايزه)
RUN apk add --no-cache ffmpeg
WORKDIR /app
COPY package.json ./
COPY server.js ./
COPY storage.js ./
COPY enhance.js ./
COPY keys.js ./
COPY usage.js ./
COPY public ./public
COPY data ./data
RUN mkdir -p generated data
ENV PORT=3000
EXPOSE 3000
CMD ["node", "server.js"]
