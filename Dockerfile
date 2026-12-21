# The keeper: serves Dive with on-chain play on Solana devnet and MagicBlock's private rollup.
# Devnet and test tokens only. See docs/hosting.md.
#   podman build -t dive .        (or docker build)
#   podman run -p 8080:8080 -e DIVE_KEYS_JSON="$(cat ~/.dive-server/DIVE_KEYS_JSON.txt)" dive
# The keys are never part of the image: they come in at run time, as a secret setting.

# The rules as WebAssembly, for the browser's replay check and the keeper.
FROM docker.io/library/rust:1-slim AS rules
RUN rustup target add wasm32-unknown-unknown
WORKDIR /src/chain
COPY chain/Cargo.toml chain/Cargo.lock ./
COPY chain/rules rules
COPY chain/rules-wasm rules-wasm
COPY chain/program program
RUN cargo build --locked --release --target wasm32-unknown-unknown -p dive-rules-wasm

FROM docker.io/library/node:22-slim
WORKDIR /app
COPY package.json ./
COPY scripts scripts
COPY src src
RUN node scripts/build.js
COPY chain/package.json chain/package-lock.json chain/
RUN cd chain && npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY chain/keeper.mjs chain/
COPY chain/client chain/client
COPY docs/media/dive-demo.mp4 docs/media/dive-token.png docs/media/
COPY --from=rules /src/chain/target/wasm32-unknown-unknown/release/dive_rules_wasm.wasm chain/target/wasm32-unknown-unknown/release/
RUN mkdir -p chain/results && chown node chain/results
ENV NODE_ENV=production PORT=8080 DIVE_HOST=keeper TRUST_PROXY=1
EXPOSE 8080
USER node
CMD ["node", "chain/keeper.mjs"]
