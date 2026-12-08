FROM node:20-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg curl ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux -o /usr/local/bin/yt-dlp \
 && chmod +x /usr/local/bin/yt-dlp
WORKDIR /app
COPY server.mjs .
ENV PORT=8080
EXPOSE 8080
# yt-dlp breaks often when sites change, so update it on every start
CMD ["sh", "-c", "yt-dlp -U || true; node server.mjs"]
