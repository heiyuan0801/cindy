FROM node:24-bookworm-slim
WORKDIR /opt/openmo
COPY packages/device-link-relay/dist/relay.mjs ./relay.mjs
USER node
RUN node relay.mjs --version
ENTRYPOINT ["node", "/opt/openmo/relay.mjs"]
