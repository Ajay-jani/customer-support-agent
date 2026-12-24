# Not Alpine: the library behind search by meaning needs glibc.
FROM node:26-slim
WORKDIR /app
COPY package.json package-lock.json ./
# The search library brings files for Mac, Windows and browsers too: 340 MB that is never used here.
RUN npm ci --omit=dev && npm cache clean --force \
  && rm -rf node_modules/onnxruntime-node/bin/napi-v*/darwin node_modules/onnxruntime-node/bin/napi-v*/win32 node_modules/onnxruntime-web/dist/*.wasm node_modules/onnxruntime-web/dist/*.map
COPY src ./src
COPY widget ./widget
COPY setup ./setup
COPY integrations ./integrations
# Websites added on the setup page, limits, logs and the search model are all kept in /config
RUN mkdir -p /config && chown node /config
USER node
ENV SITES_DIR=/config/sites
EXPOSE 4000
HEALTHCHECK CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "src/server.ts"]
